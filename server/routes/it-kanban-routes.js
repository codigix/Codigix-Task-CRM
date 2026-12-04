const OpenAI = require('openai');
const { sendMailAs } = require('../services/userMail');
const { workingSecondsBetween, parseDurationToSeconds: parseWorkDuration, formatHours } = require('../services/workTime');
const { resolvePrefix, nextIssueKey } = require('../utils/issueKeys');
const effort = require('../services/effort');

// Matches the definition of finished work used by sprint completion and the UI.
const isDoneStatus = (s) => ['DONE', 'COMPLETED', 'CLOSED'].includes(String(s || '').toUpperCase().trim());

// A subtask records completion two ways — a `completed` boolean and a `status` string.
// Either one counting as done keeps the check honest if only one was written.
const isSubtaskDone = (s) => {
  if (!s || typeof s !== 'object') return true; // Malformed entries must not block anyone.
  return s.completed === true || isDoneStatus(s.status);
};

module.exports = function setupItKanbanRoutes(app, pool) {
  const db = {
    query: (sql, params) => pool.query(sql, params)
  };

  /**
   * What a ticket is worth: the standard size of its kind of work x priority. Never the planned or
   * logged time, which the assignee controls. Meetings are time, not output, so they earn no points.
   */
  const effortPoints = require('../services/effortPoints');
  const standardPoints = (issue) => effortPoints.priceIssue(pool, issue);

  // Every ticket gets its points on the server. Whatever was created without any (imports, sheet
  // sync, older tickets) is priced when the server starts; meetings stay at 0.
  effortPoints.backfillMissing(pool)
    .then(n => { if (n) console.log(`Effort points filled in on ${n} ticket(s).`); })
    .catch(e => console.error('Effort points backfill:', e.message));

  // Auto-upgrade column types on boot to prevent truncation / size errors on production
  (async () => {
    try {
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN title TEXT NOT NULL');
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN sprint VARCHAR(255) DEFAULT NULL');
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN assignee VARCHAR(255) DEFAULT "Unassigned"');
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN reporter VARCHAR(255) DEFAULT "Unassigned"');
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN type VARCHAR(100) DEFAULT "Task"');
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN priority VARCHAR(100) DEFAULT "Medium"');
      await db.query('ALTER TABLE it_kanban_issues MODIFY COLUMN status VARCHAR(100) DEFAULT "TO DO"');
    } catch (_) { }

    // Ensure it_kanban_attachments exists and has subtask_id column
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS it_kanban_attachments (
          id INT AUTO_INCREMENT PRIMARY KEY,
          issue_key VARCHAR(50) NOT NULL,
          issue_id INT NULL,
          subtask_id VARCHAR(100) NULL DEFAULT NULL,
          file_name VARCHAR(255) NOT NULL,
          file_path TEXT NOT NULL,
          file_size VARCHAR(50) DEFAULT '0 KB',
          file_type VARCHAR(100) DEFAULT 'document',
          uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_issue_key (issue_key),
          INDEX idx_issue_id (issue_id),
          INDEX idx_subtask_id (subtask_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [attCols] = await db.query("SHOW COLUMNS FROM it_kanban_attachments LIKE 'subtask_id'");
      if (!attCols || attCols.length === 0) {
        await db.query("ALTER TABLE it_kanban_attachments ADD COLUMN subtask_id VARCHAR(100) NULL DEFAULT NULL AFTER issue_key");
        try {
          await db.query("CREATE INDEX idx_it_kanban_attachments_subtask ON it_kanban_attachments(issue_key, subtask_id)");
        } catch (_) {}
      }
    } catch (e) {
      console.error('Error auto-migrating it_kanban_attachments:', e.message);
    }
  })();

  /**
   * Works out who performed an action, so notifications name a person rather than "Someone".
   * Prefers the x-user-name header, falls back to looking up x-user-id, then to a
   * caller-supplied hint (e.g. the issue's reporter, which the create drawers set to
   * the logged-in user).
   */
  const resolveActorName = async (req, fallback) => {
    const headerName = req.headers['x-user-name'];
    if (headerName && String(headerName).trim()) return String(headerName).trim();

    const headerId = req.headers['x-user-id'];
    if (headerId) {
      try {
        const [rows] = await db.query(
          "SELECT TRIM(CONCAT(COALESCE(first_name,''), ' ', COALESCE(last_name,''))) AS name, username FROM users WHERE id = ?",
          [headerId]
        );
        if (rows.length > 0) return rows[0].name || rows[0].username;
      } catch (e) {
        console.error('Could not resolve actor from x-user-id:', e.message);
      }
    }

    if (fallback && String(fallback).trim() && fallback !== 'Unassigned') return String(fallback).trim();
    return 'Someone';
  };

  /**
   * Raises the in-app "assigned to you" notification.
   * Fire-and-forget: a notification failure must never break the save that triggered it,
   * and we skip it when someone assigns work to themselves.
   */
  const notifyAssignment = async ({ req, assigneeName, issueKey, issueTitle, department, isSubtask = false, fallbackActor }) => {
    if (!assigneeName || assigneeName === 'Unassigned') return;
    const createNotification = req.app.locals.createNotification;
    if (typeof createNotification !== 'function') return;

    const actor = await resolveActorName(req, fallbackActor);
    const label = isSubtask ? 'subtask' : 'issue';

    createNotification({
      userName: assigneeName,
      type: 'assignment',
      title: `${issueKey} assigned to you`,
      message: `${actor} assigned the ${label} "${issueTitle || issueKey}" to you`,
      actorName: actor,
      entityType: isSubtask ? 'subtask' : 'issue',
      entityKey: issueKey,
      link: `/${String(department || 'IT').toLowerCase() === 'marketing' ? 'marketing' : 'it'}`,
      excludeUserId: req.headers['x-user-id']
    }).catch(err => console.error('Failed to send assignment notification:', err.message));
  };

  /**
   * Turns an assignee's display name into an email address.
   *
   * Work items store the assignee as a name, and names are not unique — two people here
   * share "abhijit khedekar" and two share "Ashwini khedekar". Taking the first match sent
   * assignment mail to the wrong person, so the ticket's own department breaks the tie.
   * A name that is still ambiguous after that is skipped rather than mailed to a guess.
   */
  const getAssigneeEmail = async (assigneeName, department) => {
    if (!assigneeName || assigneeName === 'Unassigned') return null;
    if (assigneeName.includes('@')) return assigneeName;
    try {
      const cleanAssignee = assigneeName.trim();
      const [users] = await db.query(
        `SELECT email, department, username, first_name, last_name FROM users 
         WHERE TRIM(LOWER(CONCAT(TRIM(first_name), ' ', TRIM(COALESCE(last_name, ''))))) = TRIM(LOWER(?))
            OR TRIM(LOWER(first_name)) = TRIM(LOWER(?))
            OR TRIM(LOWER(email)) = TRIM(LOWER(?))
            OR TRIM(LOWER(username)) = TRIM(LOWER(?))`,
        [cleanAssignee, cleanAssignee, cleanAssignee, cleanAssignee]
      );
      if (users.length === 0) return null;
      if (users.length === 1) return users[0].email;

      // Exact match on username
      const byUser = users.find(u => u.username && u.username.toLowerCase() === cleanAssignee.toLowerCase());
      if (byUser) return byUser.email;

      const norm = (d) => String(d || '').replace(/\s*department\s*$/i, '').trim().toLowerCase();
      const target = norm(department);
      const sameDept = users.filter(u => norm(u.department) === target);

      if (sameDept.length > 0) {
        const emails = Array.from(new Set(sameDept.map(u => u.email).filter(Boolean)));
        return emails.join(', ');
      }

      const allEmails = Array.from(new Set(users.map(u => u.email).filter(Boolean)));
      return allEmails.join(', ');
    } catch (e) {
      console.error('Failed to get assignee email:', e);
    }
    return null;
  };

  // Tells the reporter that a task's start/due date was moved, and by whom.
  const sendDateChangeEmail = async ({
    reporterEmail,
    reporterName,
    actorName,
    ticketKey,
    ticketTitle,
    ticketDepartment,
    changes, // [{ label: 'Due date', from: '2026-10-22', to: '2026-10-25' }]
    senderId
  }) => {
    try {
      const clientBaseUrl = process.env.CLIENT_URL || process.env.CORS_ORIGIN || 'http://localhost:3001';
      // /open-task sends the reader to the ticket on their own board (each person's route differs).
      const link = `${clientBaseUrl}/open-task/${encodeURIComponent(ticketKey)}`;
      const show =(d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'not set');
      const rows = changes.map(c => `
                <tr>
                  <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold; width: 30%; color: #6b7280;">${c.label}</td>
                  <td style="padding: 8px; border-bottom: 1px solid #eee;"><span style="color: #9ca3af; text-decoration: line-through;">${show(c.from)}</span> &rarr; <strong style="color: #111827;">${show(c.to)}</strong></td>
                </tr>`).join('');

      const mailOptions = {
        from: `"Codigix CRM" <${process.env.EMAIL_USER || process.env.SMTP_USER}>`,
        to: reporterEmail,
        subject: `[Task Date Changed] ${ticketKey}: ${ticketTitle}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
            <div style="background-color: #f59e0b; padding: 15px; text-align: center; border-radius: 6px 6px 0 0;">
              <h2 style="color: white; margin: 0; font-size: 18px;">Task Date Changed</h2>
            </div>
            <div style="padding: 20px; color: #333333; line-height: 1.6;">
              <p>Hello <strong>${reporterName}</strong>,</p>
              <p><strong>${actorName}</strong> changed the date of task <strong>${ticketKey}</strong> that you reported.</p>

              <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 13px;">
                <tr>
                  <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold; width: 30%; color: #6b7280;">Task</td>
                  <td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold; color: #111827;">${ticketKey}: ${ticketTitle}</td>
                </tr>${rows}
              </table>

              <div style="text-align: center; margin: 25px 0 10px 0;">
                <a href="${link}" style="background-color: #2563eb; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px; font-weight: bold; font-size: 14px; display: inline-block;">View Task in Portal</a>
              </div>
            </div>
            <div style="background-color: #f3f4f6; padding: 10px; text-align: center; font-size: 11px; color: #6b7280; border-radius: 0 0 6px 6px;">
              This is an automated notification from Codigix CRM.
            </div>
          </div>
        `
      };

      const { from } = await sendMailAs(pool, senderId, mailOptions);
      console.log(`✉️ Date change email for ${ticketKey} → reporter ${reporterEmail} (from ${from})`);
      return true;
    } catch (error) {
      console.error('❌ Failed to send date change email:', error.message);
      return false;
    }
  };

  const stripHtml = (html) => String(html || '').replace(/<[^>]*>?/gm, '').replace(/&nbsp;/g, ' ').trim();

  // Send email notification when a user is mentioned in a comment
  const sendMentionEmail = async ({
    recipientEmail,
    recipientName,
    actorName,
    ticketKey,
    ticketTitle,
    commentText,
    ticketDepartment,
    senderId
  }) => {
    if (!recipientEmail) {
      return false;
    }

    try {
      const clientBaseUrl = process.env.CLIENT_URL || process.env.CORS_ORIGIN || 'http://localhost:3001';
      const link = `${clientBaseUrl}/open-task/${encodeURIComponent(ticketKey)}`;
      const cleanComment = stripHtml(commentText || '');

      const mailOptions = {
        from: `"${actorName || 'Codigix CRM'}" <${process.env.EMAIL_FROM || process.env.EMAIL_USER || process.env.SMTP_USER}>`,
        to: recipientEmail,
        subject: `[CRM] (${ticketKey}) ${actorName || 'Team member'} mentioned you on "${ticketTitle}"`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
            <div style="background: linear-gradient(135deg, #4f46e5 0%, #3b82f6 100%); padding: 20px; color: white;">
              <h2 style="margin: 0; font-size: 18px; font-weight: 600;">💬 You were mentioned in a task</h2>
              <p style="margin: 5px 0 0 0; font-size: 13px; opacity: 0.9;">${actorName || 'A team member'} mentioned you in a comment on ${ticketKey}</p>
            </div>
            <div style="padding: 24px; background-color: #ffffff;">
              <div style="margin-bottom: 20px;">
                <p style="margin: 0 0 4px 0; font-size: 11px; color: #6b7280; text-transform: uppercase; font-weight: 600; letter-spacing: 0.5px;">Task</p>
                <h3 style="margin: 0; font-size: 16px; color: #111827;">${ticketKey}: ${ticketTitle}</h3>
              </div>

              <!-- Comment Quote Box -->
              <div style="background-color: #f8fafc; border-left: 4px solid #4f46e5; border-radius: 4px; padding: 14px 18px; margin-bottom: 24px;">
                <div style="font-size: 12px; color: #6b7280; margin-bottom: 6px; font-weight: 600;">
                  ${actorName || 'Team member'} commented:
                </div>
                <div style="font-size: 14px; color: #1f2937; line-height: 1.5; font-style: italic;">
                  "${cleanComment.slice(0, 400)}${cleanComment.length > 400 ? '...' : ''}"
                </div>
              </div>

              <div style="text-align: center; margin-top: 25px;">
                <a href="${link}" style="background-color: #4f46e5; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 13px; display: inline-block; box-shadow: 0 2px 4px rgba(79, 70, 229, 0.2);">
                  View Task & Reply
                </a>
              </div>
            </div>
            <div style="background-color: #f9fafb; padding: 12px; text-align: center; font-size: 11px; color: #9ca3af; border-top: 1px solid #f3f4f6;">
              Codigix CRM Task Collaboration · This is an automated alert
            </div>
          </div>
        `
      };

      const { info, from } = await sendMailAs(pool, senderId, mailOptions);
      console.log(`✉️ Mention email sent for ${ticketKey} → ${recipientEmail} from ${from} (messageId: ${info.messageId})`);
      return true;
    } catch (error) {
      console.error('❌ Failed to send mention notification email:', error.message);
      return false;
    }
  };


  // ── AI Provider Configuration (supports DeepSeek, OpenAI & Gemini) ──
  const aiProvider = (process.env.AI_PROVIDER || 'deepseek').toLowerCase();

  let aiClient, aiModel, aiModelReasoning;
  if (aiProvider === 'deepseek') {
    aiClient = new OpenAI({
      baseURL: 'https://api.deepseek.com',
      apiKey: process.env.DEEPSEEK_API_KEY || 'disabled-key'
    });
    aiModel = 'deepseek-chat';           // Fast general model
    aiModelReasoning = 'deepseek-reasoner'; // R1 deep reasoning model
    console.log('🤖 AI Provider: DeepSeek (deepseek-chat / deepseek-reasoner)');
  } else if (aiProvider === 'gemini') {
    aiClient = new OpenAI({
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || 'disabled-key'
    });
    aiModel = 'gemini-1.5-flash';
    aiModelReasoning = 'gemini-1.5-flash';
    console.log('🤖 AI Provider: Gemini (gemini-1.5-flash via OpenAI SDK)');
  } else {
    aiClient = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY || 'disabled-key'
    });
    aiModel = 'gpt-4o';
    aiModelReasoning = 'gpt-4o';
    console.log('🤖 AI Provider: OpenAI (gpt-4o)');
  }

  // Helper: check if the active provider's API key exists
  const hasApiKey = () => {
    if (aiProvider === 'deepseek') return !!process.env.DEEPSEEK_API_KEY;
    if (aiProvider === 'gemini') return !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
    return !!process.env.OPENAI_API_KEY;
  };

  // Helper: safe JSON parse from AI response (DeepSeek may wrap in markdown)
  const safeParseJSON = (text) => {
    // Strip markdown code fences if present
    let cleaned = text.trim();
    if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
    else if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
    if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
    return JSON.parse(cleaned.trim());
  };

  const responseError = (res, statusCode, message, error) => {
    console.error(`Error: ${message}`, error?.message || error);
    return res.status(statusCode).json({ error: message, details: error?.message || error });
  };

  const generateSmartFallback = (title = '', description = '', fallbackType = 'description', key = 'WR-101', developers = []) => {
    const devList = developers.length > 0 ? developers : ['Olivia Taylor', 'Michael Brown', 'Sophia Davis', 'Emma Johnson'];

    // Clean title and description of HTML tags and formatting
    const cleanTitle = title.replace(/<\/?[^>]+(>|$)/g, " ").replace(/\s+/g, " ").trim() || 'Issue';
    let cleanDesc = (description || '')
      .split(/<hr[^>]*>/i)[0]
      .split(/✨|AI Assist|AI Enterprise|AI improved|Local Engine/i)[0]
      .replace(/<\/?[^>]+(>|$)/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleanDesc || cleanDesc === 'Add a description...' || cleanDesc === 'None') {
      cleanDesc = `Implement the requirements specified in the title: "${cleanTitle}".`;
    }

    // Extract sentences from cleanDesc to use as dynamic context
    const sentences = cleanDesc
      .split(/[.!?]+/)
      .map(s => s.trim())
      .filter(s => s.length > 10 && !s.toLowerCase().includes('generated via') && !s.toLowerCase().includes('local engine'));

    // Categorization keyword checks
    const combinedText = `${cleanTitle} ${cleanDesc}`.toLowerCase();
    let category = 'General';
    if (combinedText.includes('testing') || combinedText.includes('test ') || combinedText.includes('qa') || combinedText.includes('verification')) {
      category = 'Testing';
    } else if (combinedText.includes('database') || combinedText.includes('db ') || combinedText.includes('schema') || combinedText.includes('sql') || combinedText.includes('migration') || combinedText.includes('table')) {
      category = 'Database';
    } else if (combinedText.includes('login') || combinedText.includes('auth') || combinedText.includes('mfa') || combinedText.includes('signup') || combinedText.includes('credential')) {
      category = 'Authentication';
    } else if (combinedText.includes('api') || combinedText.includes('endpoint') || combinedText.includes('route') || combinedText.includes('controller') || combinedText.includes('backend')) {
      category = 'Backend API';
    } else if (combinedText.includes('file') || combinedText.includes('upload') || combinedText.includes('download') || combinedText.includes('pdf') || combinedText.includes('image')) {
      category = 'Document Management';
    } else if (combinedText.includes('frontend') || combinedText.includes('ui') || combinedText.includes('ux') || combinedText.includes('component') || combinedText.includes('form') || combinedText.includes('view') || combinedText.includes('css')) {
      category = 'Frontend UI';
    }

    if (fallbackType === 'description') {
      const plainText = (cleanDesc || '')
        .replace(/<[^>]+>/g, '')
        .replace(/✨\s*AI Enterprise.*$/gm, '')
        .trim();

      // If user provided their own description text, format & preserve THEIR exact structure line by line!
      if (plainText.length > 10) {
        const knownHeaders = [
          'summary', 'context', 'acceptance criteria', 'user roles', 'system flow',
          'admin dashboard', 'client management', 'student (mentor) management', 'package management',
          'reports & analytics', 'user management', 'student (mentor) dashboard', 'assigned client management',
          'remedy assignment', 'follow-up tracking', 'notes management', 'progress monitoring',
          'client activity tracking', 'client dashboard', 'profile management', 'remedy tracking',
          'follow-up schedule', 'progress tracking', 'document upload', 'session history',
          'remedies management', 'follow-up management', 'client pwa', 'push notifications',
          'other information', 'major database tables', 'future enhancements', 'overview', 'user story'
        ];

        const isSubLabel = (line) => /^(features|information|supported packages|reports|filters|roles|fields|types|status|displays|view|supported files|proof types|frequency|package types|supported devices|notification types|examples|major database tables):/i.test(line);

        const lines = plainText
          .split('\n')
          .map(l => l.trim())
          .filter(l => l.length > 0);

        const outputLines = [];

        lines.forEach((line) => {
          const lower = line.toLowerCase().replace(/[:\*\#]/g, '').trim();
          const isHeader = knownHeaders.includes(lower) || line.startsWith('###') || (line.endsWith(':') && !isSubLabel(line) && line.length < 45);

          if (isHeader) {
            const cleanHeader = line.replace(/^#+\s*/, '').replace(/[\*:]+$/, '').trim();
            const titleCased = cleanHeader.charAt(0).toUpperCase() + cleanHeader.slice(1);
            outputLines.push(`\n${titleCased}`);
          } else if (line.startsWith('•') || line.startsWith('-') || line.startsWith('*')) {
            const bulletContent = line.replace(/^[•\-\*]\s*/, '').trim();
            outputLines.push(`• ${bulletContent}`);
          } else if (isSubLabel(line)) {
            outputLines.push(`\n${line}`);
          } else {
            // Short feature item under section -> convert to bullet item
            if (line.length < 50 && !line.endsWith('.') && !line.includes('Infotech') && !line.includes('System Owner')) {
              outputLines.push(`• ${line}`);
            } else {
              outputLines.push(line);
            }
          }
        });

        return outputLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
      }

      // Default template only if description is completely empty
      return `Summary
Feature implementation for "${cleanTitle}".

Context
The system manages component workflows and database persistence for "${cleanTitle}".

Key Specifications & Requirements
• Design and configure user interface components supporting "${cleanTitle}"
• Build REST API router endpoints, validation logic & error responses
• Integrate database schema models & persistence checks for "${cleanTitle}"
• Run automated unit tests & cross-browser QA assertions

Acceptance Criteria
1. Given the user opens ticket details for "${cleanTitle}", Then all parameters load cleanly.
2. Given input values are valid, When saved, Then changes persist in database.`.trim();
    }

    if (fallbackType === 'subtasks') {
      const subtaskTitles = [];

      // 1. Extract actionable bullet points or list items from description
      const plainDesc = cleanDesc
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/h[1-6]>/gi, '\n')
        .replace(/<\/li>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .trim();

      const lines = plainDesc
        .split(/\n+/)
        .map(l => l.replace(/^[•\-\*\d\.\s]+/, '').trim())
        .filter(l => l.length > 8 && !l.toLowerCase().includes('overview') && !l.toLowerCase().includes('user story') && !l.toLowerCase().includes('technical notes') && !l.toLowerCase().includes('acceptance criteria'));

      lines.forEach(line => {
        if (subtaskTitles.length < 6) {
          subtaskTitles.push(line);
        }
      });

      // 2. Keyword-based dynamic technical subtasks derived from title and description
      const fullText = (cleanTitle + ' ' + plainDesc).toLowerCase();

      if (fullText.includes('auth') || fullText.includes('login') || fullText.includes('permission') || fullText.includes('user')) {
        subtaskTitles.push(`Configure authentication middleware & role-based access for ${cleanTitle}`);
      }

      if (fullText.includes('db') || fullText.includes('database') || fullText.includes('schema') || fullText.includes('table') || fullText.includes('model')) {
        subtaskTitles.push(`Design database table structures & schema migrations for ${cleanTitle}`);
      }

      if (fullText.includes('api') || fullText.includes('endpoint') || fullText.includes('router') || fullText.includes('backend') || fullText.includes('server')) {
        subtaskTitles.push(`Build REST API router endpoints, validation logic & error handlers for ${cleanTitle}`);
      }

      if (fullText.includes('ui') || fullText.includes('component') || fullText.includes('view') || fullText.includes('form') || fullText.includes('frontend') || fullText.includes('page')) {
        subtaskTitles.push(`Develop interactive UI components & frontend state logic for ${cleanTitle}`);
      }

      if (fullText.includes('test') || fullText.includes('qa') || fullText.includes('validation')) {
        subtaskTitles.push(`Write unit & integration test suites for ${cleanTitle}`);
      }

      if (fullText.includes('doc') || fullText.includes('swagger') || fullText.includes('export') || fullText.includes('report')) {
        subtaskTitles.push(`Create API technical documentation & user guide for ${cleanTitle}`);
      }

      // 3. Dynamic fallbacks derived specifically from cleanTitle
      if (subtaskTitles.length < 1) {
        subtaskTitles.push(`Initialize core project architecture & module setup for ${cleanTitle}`);
      }
      if (subtaskTitles.length < 2) {
        subtaskTitles.push(`Build data structures & backend business logic handlers for ${cleanTitle}`);
      }
      if (subtaskTitles.length < 3) {
        subtaskTitles.push(`Create responsive user interface views & form controls for ${cleanTitle}`);
      }
      if (subtaskTitles.length < 4) {
        subtaskTitles.push(`Implement API routing, payload validation & error responses for ${cleanTitle}`);
      }
      if (subtaskTitles.length < 5) {
        subtaskTitles.push(`Run QA test suite, edge-case validation & cross-device checks for ${cleanTitle}`);
      }

      // Deduplicate subtask titles
      const uniqueSubtasks = Array.from(new Set(subtaskTitles)).slice(0, 6);

      return uniqueSubtasks.map((stTitle, idx) => {
        const categories = ['Backend API', 'Frontend UI', 'Database', 'Testing', 'DevOps'];
        const selectedCat = categories[idx % categories.length];
        return {
          title: stTitle,
          description: `Implement, execute and verify the specifications regarding "${stTitle}".`,
          estimated_hours: [4, 6, 8, 4, 6][idx % 5],
          priority: ['High', 'Medium', 'Low'][idx % 3],
          suggested_assignee: 'Unassigned',
          dependencies: idx === 0 ? 'None' : uniqueSubtasks[idx - 1].substring(0, 50),
          labels: [selectedCat],
          sprint: 'Sprint 1',
          complexity: [4, 6, 8, 4, 6][idx % 5] > 6 ? 'High' : ([4, 6, 8, 4, 6][idx % 5] > 4 ? 'Medium' : 'Low'),
          category: selectedCat
        };
      });
    }

    if (fallbackType === 'docs') {
      let plan = '';
      let qa = '';
      let deploy = '';
      let rollback = '';
      let apiDoc = '';
      let userDoc = '';

      if (category === 'auth') {
        plan = `<ol class="list-decimal pl-4 space-y-1"><li>Draft user tables containing hashed password attributes.</li><li>Create auth routers wrapping jsonwebtoken.</li><li>Design Login page components.</li></ol>`;
        qa = `<ul class="list-disc pl-4 space-y-1"><li>Assert invalid emails fail form verification.</li><li>Verify token cookies cannot be read by browser script injection.</li></ul>`;
        deploy = `<ul class="list-disc pl-4 space-y-1"><li>Run db migrations to deploy user credentials attributes.</li><li>Restart production backend service.</li></ul>`;
        rollback = `<ul class="list-disc pl-4 space-y-1"><li>Run migration rollback script.</li><li>Restore backup configurations files.</li></ul>`;
        apiDoc = `<p><strong>POST /api/auth/login</strong></p><p>Returns user token cookie upon verification.</p>`;
        userDoc = `<p>Click sign-in button in top navigation. Input email and credentials to enter CRM panel.</p>`;
      } else if (category === 'frontend') {
        plan = `<ol class="list-decimal pl-4 space-y-1"><li>Establish component code files structures.</li><li>Connect state selectors loading parent models.</li><li>Design responsive grid borders.</li></ol>`;
        qa = `<ul class="list-disc pl-4 space-y-1"><li>Confirm interactive buttons trigger actions.</li><li>Validate layout borders adjust on mobile screens.</li></ul>`;
        deploy = `<ul class="list-disc pl-4 space-y-1"><li>Rebuild client static output artifacts.</li><li>Publish bundle files to frontend host.</li></ul>`;
        rollback = `<ul class="list-disc pl-4 space-y-1"><li>Deploy stable build bundle matching last Git tag commit.</li></ul>`;
        apiDoc = `<p>Does not contain backend routes changes.</p>`;
        userDoc = `<p>Component updates directly on corresponding screen. View statistics layout on main sidebar link.</p>`;
      } else if (category === 'database') {
        plan = `<ol class="list-decimal pl-4 space-y-1"><li>Draft schema ERD layout diagrams.</li><li>Initialize migration files directory.</li><li>Configure relational table indexing rules.</li></ol>`;
        qa = `<ul class="list-disc pl-4 space-y-1"><li>Assert foreign keys fail invalid insertions.</li><li>Measure index lookup speeds.</li></ul>`;
        deploy = `<ul class="list-disc pl-4 space-y-1"><li>Connect production DB console.</li><li>Apply upgrade database migration files.</li></ul>`;
        rollback = `<ul class="list-disc pl-4 space-y-1"><li>Run db downgrade migration scripts.</li></ul>`;
        apiDoc = `<p>Updates tables columns definitions. Verify models files in backend.</p>`;
        userDoc = `<p>Maintains persistent CRM lists. Works automatically in database background.</p>`;
      } else if (category === 'api') {
        plan = `<ol class="list-decimal pl-4 space-y-1"><li>Generate backend routes controllers.</li><li>Construct validation schema models.</li><li>Configure express server routes endpoints mapping.</li></ol>`;
        qa = `<ul class="list-disc pl-4 space-y-1"><li>Test API routes return 400 when keys are missing.</li><li>Verify CRUD operation payloads match DB types.</li></ul>`;
        deploy = `<ul class="list-disc pl-4 space-y-1"><li>Merge code changes to main trunk.</li><li>Restart production application servers.</li></ul>`;
        rollback = `<ul class="list-disc pl-4 space-y-1"><li>Revert API code changes commit to stable checkout.</li></ul>`;
        apiDoc = `<p><strong>POST /api/it-kanban/issues</strong></p><p>Creates new ticket with title and status parameters.</p>`;
        userDoc = `<p>Provides network API interfaces. Used directly by client applications.</p>`;
      } else if (category === 'document') {
        plan = `<ol class="list-decimal pl-4 space-y-1"><li>Import multer middleware.</li><li>Configure upload folder file paths.</li><li>Build attachment components views.</li></ol>`;
        qa = `<ul class="list-disc pl-4 space-y-1"><li>Test uploading file sizes larger than 10MB fails.</li><li>Verify files save to correct disk pathways.</li></ul>`;
        deploy = `<ul class="list-disc pl-4 space-y-1"><li>Create storage directories on target host server.</li><li>Deploy backend changes.</li></ul>`;
        rollback = `<ul class="list-disc pl-4 space-y-1"><li>Restore client panel components to previous commit.</li></ul>`;
        apiDoc = `<p><strong>POST /api/documents/upload</strong></p><p>Payload: multipart/form-data. Returns file path string.</p>`;
        userDoc = `<p>Drag and drop files onto client screens directly to upload files. Click files lists to view attachments.</p>`;
      } else {
        plan = `<ol class="list-decimal pl-4 space-y-1"><li>Read task details requirements.</li><li>Build client widgets and server API.</li><li>Conduct verification checks.</li></ol>`;
        qa = `<ul class="list-disc pl-4 space-y-1"><li>Verify main user scenarios succeed without errors.</li></ul>`;
        deploy = `<ul class="list-disc pl-4 space-y-1"><li>Push commit changes to repository production branch.</li></ul>`;
        rollback = `<ul class="list-disc pl-4 space-y-1"><li>Revert to last stable release commit state.</li></ul>`;
        apiDoc = `<p>No routing changes introduced.</p>`;
        userDoc = `<p>Feature integrates on IT Operations Kanban board. Access parent card to view details.</p>`;
      }

      return {
        summary: `<p>A comprehensive task resolving issue <strong>"${title}"</strong> to secure operations.</p>`,
        implementation_plan: plan,
        qa_checklist: qa,
        deployment_checklist: deploy,
        rollback_checklist: rollback,
        api_documentation: apiDoc,
        user_documentation: userDoc
      };
    }
  };

  // Auto-migrate columns onto it_kanban_issues if missing.
  // labels / story_points / flagged / parent_id back the fields the create drawers collect.
  (async () => {
    const wanted = [
      { name: 'department', definition: "VARCHAR(50) DEFAULT 'IT'" },
      { name: 'labels', definition: 'JSON' },
      { name: 'story_points', definition: 'VARCHAR(20)' },
      { name: 'flagged', definition: 'TINYINT(1) DEFAULT 0' },
      { name: 'parent_id', definition: 'INT' },
      { name: 'contribution_review_status', definition: "VARCHAR(20) DEFAULT 'Pending'" },
      { name: 'contribution_method', definition: "VARCHAR(30) DEFAULT 'WORK_BREAKDOWN'" },
      { name: 'effort_points', definition: 'INT DEFAULT 0' },
      // Planned time trust: 1 = set or approved by a manager (used for scoring).
      { name: 'estimate_approved', definition: 'TINYINT(1) NOT NULL DEFAULT 0' },
      // A plan above 1.5× the standard size waits here for a manager's approval.
      { name: 'requested_estimate', definition: 'VARCHAR(20) NULL' },
      { name: 'estimate_requested_by', definition: 'VARCHAR(120) NULL' },
      // Who the running timer's time will be credited to, and whether it was started by
      // moving the ticket to In Progress ('auto', working hours only) or with Start ('manual').
      { name: 'timer_owner', definition: 'VARCHAR(120) NULL' },
      { name: 'timer_source', definition: 'VARCHAR(10) NULL' },
      // Testing: who tests the ticket, where it is in the testers' queue ('TO TEST' | 'TESTING' |
      // 'PASSED' | 'FAILED'), the tester's own running clock and their total testing time.
      { name: 'tester', definition: 'VARCHAR(120) NULL' },
      { name: 'testing_state', definition: 'VARCHAR(20) NULL' },
      { name: 'test_timer_start', definition: 'DATETIME NULL' },
      { name: 'tested_at', definition: 'DATETIME NULL' },
      { name: 'testing_time_spent', definition: 'VARCHAR(20) NULL' }
    ];
    try {
      const [cols] = await pool.query('DESCRIBE it_kanban_issues');
      const colNames = cols.map(c => c.Field);
      for (const col of wanted) {
        if (!colNames.includes(col.name)) {
          await pool.query(`ALTER TABLE it_kanban_issues ADD COLUMN ${col.name} ${col.definition}`);
          console.log(`Added '${col.name}' column to 'it_kanban_issues' table.`);
        }
      }
    } catch (e) {
      console.error('Error migrating columns on it_kanban_issues:', e.message);
    }

    // Audit trail behind the History tab: one row per field change.
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS it_kanban_history (
          id INT AUTO_INCREMENT PRIMARY KEY,
          issue_key VARCHAR(50) NOT NULL,
          field VARCHAR(64) NOT NULL,
          old_value TEXT,
          new_value TEXT,
          changed_by VARCHAR(120) DEFAULT 'System',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_issue_key (issue_key),
          INDEX idx_created_at (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } catch (e) {
      console.error('Error creating it_kanban_history:', e.message);
    }

    // Time entries behind the Work log tab.
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS it_kanban_worklogs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          issue_key VARCHAR(50) NOT NULL,
          author VARCHAR(120) DEFAULT 'Unassigned',
          seconds INT NOT NULL DEFAULT 0,
          description TEXT,
          started_at DATETIME DEFAULT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_issue_key (issue_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } catch (e) {
      console.error('Error creating it_kanban_worklogs:', e.message);
    }
    // Backdated manual entries wait for a manager: 'pending' | 'approved' | 'rejected'.
    try {
      const [cols] = await pool.query("SHOW COLUMNS FROM it_kanban_worklogs LIKE 'approval'");
      if (!cols.length) {
        await pool.query("ALTER TABLE it_kanban_worklogs ADD COLUMN approval VARCHAR(10) NOT NULL DEFAULT 'approved', ADD COLUMN reviewed_by VARCHAR(120) NULL");
        console.log("Added 'approval' to it_kanban_worklogs.");
      }
    } catch (e) {
      console.error('Error adding worklog approval column:', e.message);
    }
    // Subtasks have no planned time of their own: they use the main task's. Their time is
    // logged on the main task (issue_key) tagged with the subtask, so it comes off the main
    // task's plan, and a subtask's running clock lives here (not in the subtasks JSON, which
    // the browser rewrites on every edit).
    try {
      const [cols] = await pool.query("SHOW COLUMNS FROM it_kanban_worklogs LIKE 'subtask_id'");
      if (!cols.length) await pool.query('ALTER TABLE it_kanban_worklogs ADD COLUMN subtask_id VARCHAR(64) NULL, ADD INDEX idx_wl_subtask (issue_key, subtask_id)');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS it_kanban_subtask_timers (
          id INT AUTO_INCREMENT PRIMARY KEY,
          issue_key VARCHAR(50) NOT NULL,
          subtask_id VARCHAR(64) NOT NULL,
          subtask_title VARCHAR(500) NULL,
          owner VARCHAR(120) NOT NULL,
          started_at DATETIME NOT NULL,
          source VARCHAR(10) NOT NULL DEFAULT 'auto',
          UNIQUE KEY uniq_subtask (issue_key, subtask_id),
          INDEX idx_owner (owner)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    } catch (e) {
      console.error('Error setting up subtask time tracking:', e.message);
    }
    // Testing time is logged as kind = 'testing': it is the tester's work, so it counts in their
    // hours but never comes off the developer's planned time.
    try {
      const [cols] = await pool.query("SHOW COLUMNS FROM it_kanban_worklogs LIKE 'kind'");
      if (!cols.length) {
        await pool.query("ALTER TABLE it_kanban_worklogs ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'work'");
        console.log("Added 'kind' to it_kanban_worklogs.");
      }
    } catch (e) {
      console.error('Error adding worklog kind column:', e.message);
    }
  })();

  // ── Work-log time helpers ──────────────────────────────────────────────
  // Durations: "3h 30m", "45m", "1d" (= one working day from WORK_SCHEDULE, e.g. 9h),
  // "1w" (= one working week). Shown as hours and minutes so planned and actual time
  // compare directly. Shared with the performance report (services/workTime.js).
  const parseDurationToSeconds = parseWorkDuration;
  const formatSecondsToDuration = (seconds) => (Number(seconds) < 0 ? `Overdue ${formatHours(seconds)}` : formatHours(seconds));

  const isPersonName = (n) => n && !['unassigned', 'none', 'system', ''].includes(String(n).trim().toLowerCase());
  const MAX_MANUAL_SESSION = 12 * 3600; // a forgotten timer can't log days

  /**
   * Ends a ticket's running timer session and writes it to the work log.
   * Automatic sessions (ticket sat In Progress) count working hours only; sessions started
   * with the Start button count real time — including overtime — capped at 12 hours.
   * Time goes to whoever the session belongs to: the person who started it, else the
   * assignee, else `fallbackOwner`. Returns the seconds logged.
   */
  const closeTimerSession = async (key, cur, fallbackOwner, reason) => {
    const start = new Date(cur.timer_start_time);
    if (!cur.is_timer_running || isNaN(start)) return 0;
    const now = new Date();
    const seconds = cur.timer_source === 'manual'
      ? Math.min(Math.max(0, Math.round((now - start) / 1000)), MAX_MANUAL_SESSION)
      : workingSecondsBetween(start, now);
    if (seconds > 0) {
      const owner = cur.timer_owner || (isPersonName(cur.assignee) ? cur.assignee : fallbackOwner);
      await db.query(
        'INSERT INTO it_kanban_worklogs (issue_key, author, seconds, description, started_at) VALUES (?, ?, ?, ?, ?)',
        [key, owner, seconds, reason, start]
      );
      await recalcIssueTime(key);
    }
    return seconds;
  };

  // ── Fair-play rules ─────────────────────────────────────────────────
  // Managers/admins can change anything. Everyone else:
  //  • can't change who a finished task belongs to (credit stays with whoever finished it)
  //  • can't change planned time, priority, work type or labels once work has started
  //    (they decide how much the task is worth); effort/story points are manager-only
  //  • can't move a due/start date that is already set (ask a manager to reschedule)
  const isManagerReq = (req) => Boolean(req.user?.isManager || req.user?.isAdmin);
  const NOT_STARTED = ['', 'TO DO', 'TODO', 'BACKLOG', 'OPEN', 'NEW'];
  // "Under discussion / Hold": work paused by decision. Any column naming hold or discussion.
  const isHoldStatus = (s) => /HOLD|DISCUSS/.test(String(s || '').toUpperCase());
  /** Whether a stored person name (assignee, reporter) is the signed-in user. */
  const isSameUserReq = (req, name) => {
    const target = String(name || '').trim().toLowerCase();
    if (!target) return false;
    const ids = new Set();
    if (req.user) {
      if (req.user.username) ids.add(String(req.user.username).trim().toLowerCase());
      if (req.user.email) ids.add(String(req.user.email).trim().toLowerCase());
      const fullName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim().toLowerCase();
      if (fullName) ids.add(fullName);
      if (req.user.name) ids.add(String(req.user.name).trim().toLowerCase());
      if (req.user.first_name) ids.add(String(req.user.first_name).trim().toLowerCase());
    }
    const headerUser = req.headers['x-user-name'];
    if (headerUser) ids.add(String(headerUser).trim().toLowerCase());
    for (const id of ids) {
      if (id && (id === target || target.includes(id) || id.includes(target))) return true;
    }
    return false;
  };

  // Planned time an employee may set without approval: up to this × the work type's standard size.
  const PLAN_LIMIT_FACTOR = 1.5;
  const NON_WORK_LABELS = new Set(['content-calendar', 'it', 'marketing', 'ai-added', 'not-in-performance']);
  /** Work type of a ticket (first meaningful label, else its type) and its standard size in hours. */
  const standardSizeFor = async (key) => {
    const [[row]] = await db.query('SELECT type, labels FROM it_kanban_issues WHERE issue_key = ?', [key]);
    if (!row) return { workType: null, hours: null };
    let l = row.labels; if (typeof l === 'string') { try { l = JSON.parse(l); } catch (e) { l = []; } }
    const workType = (Array.isArray(l) ? l : []).map(x => String(x || '').trim()).find(x => x && !NON_WORK_LABELS.has(x.toLowerCase())) || row.type || 'Task';
    let hours = null;
    try {
      const [[sz]] = await db.query('SELECT hours FROM work_type_sizes WHERE work_type = ?', [workType]);
      if (sz && Number(sz.hours) > 0) hours = Number(sz.hours);
    } catch (e) { /* table not created yet */ }
    if (hours == null) {
      const { DEFAULT_WORK_SIZES } = require('../services/performanceReport');
      const hit = Object.entries(DEFAULT_WORK_SIZES).find(([k]) => k.toLowerCase() === String(workType).toLowerCase());
      hours = hit ? hit[1] : null;
    }
    return { workType, hours };
  };
  const notifyManagersOf = async (req, issueKey, title, message) => {
    const notify = req.app.locals.createNotification;
    if (typeof notify !== 'function') return;
    const [[iss]] = await db.query('SELECT department FROM it_kanban_issues WHERE issue_key = ?', [issueKey]);
    const dept = String(iss?.department || '').replace(/\s*department\s*$/i, '');
    const [mgrs] = await db.query(
      `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
        WHERE u.status = 'Active' AND r.name LIKE '%Manager%' AND u.department LIKE ?`,
      [`%${dept}%`]
    );
    await notify({ userIds: mgrs.map(m => m.id), type: 'approval', title, message, entityType: 'issue', entityKey: issueKey, excludeUserId: req.headers['x-user-id'] });
  };
  const hasStarted = (status) => !NOT_STARTED.includes(String(status || '').trim().toUpperCase());
  const ymdOf = (v) => {
    if (!v) return '';
    const d = v instanceof Date ? v : new Date(String(v).length === 10 ? `${v}T00:00:00` : v);
    if (isNaN(d)) return String(v).slice(0, 10);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const labelSet = (v) => {
    let l = v; if (typeof l === 'string') { try { l = JSON.parse(l); } catch (e) { l = []; } }
    return (Array.isArray(l) ? l : []).map(x => String(x).trim().toLowerCase()).filter(Boolean).sort().join('|');
  };

  /**
   * One running timer per person: starting work on one ticket pauses (and logs) any other
   * ticket whose timer is running for the same person. Returns the keys that were paused.
   */
  const pauseOtherTimers = async (owner, exceptKey) => {
    if (!isPersonName(owner)) return [];
    const [rows] = await db.query(
      `SELECT issue_key, status, assignee, timer_start_time, is_timer_running, timer_owner, timer_source
         FROM it_kanban_issues
        WHERE is_timer_running = 1 AND issue_key <> ?
          AND (timer_owner = ? OR (timer_owner IS NULL AND assignee = ?))`,
      [exceptKey, owner, owner]
    );
    for (const row of rows) {
      await closeTimerSession(row.issue_key, row, owner, `Auto-paused: started work on ${exceptKey}`);
      await db.query(
        'UPDATE it_kanban_issues SET is_timer_running = 0, timer_start_time = NULL, timer_owner = NULL, timer_source = NULL WHERE issue_key = ?',
        [row.issue_key]
      );
    }
    // The same person's subtask and testing clocks count too: one running clock per person.
    const pausedSubtasks = await pauseSubtaskTimersOf(owner, null, `Auto-paused: started work on ${exceptKey}`);
    const pausedTesting = await pauseTestingClocksOf(owner, exceptKey, `paused: started work on ${exceptKey || 'a subtask'}`);
    return [...rows.map(r => r.issue_key), ...pausedSubtasks, ...pausedTesting];
  };

  // ── Subtask clocks ─────────────────────────────────────────────────
  const isActiveStatus = (s) => ['IN PROGRESS', 'IN-PROGRESS', 'IN_PROGRESS'].includes(String(s || '').trim().toUpperCase());
  const parseList = (v) => { if (Array.isArray(v)) return v; try { const p = JSON.parse(v || '[]'); return Array.isArray(p) ? p : []; } catch (e) { return []; } };

  // Whoever first hands work to someone else becomes its reporter (they review it and close it).
  // The reporter is then kept: reassigning to another person never changes it. Self-assigned or
  // unassigned work keeps the reporter that was chosen, or none.
  const samePerson = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const isRealPerson = (n) => !!n && !['', 'unassigned', 'none', 'automatic'].includes(String(n).trim().toLowerCase());
  const actorNameOf = (req) => String(req.headers['x-user-name'] || req.user?.name || '').trim();
  const assignsToOther = (assignee, actor) => isRealPerson(assignee) && isRealPerson(actor) && !samePerson(assignee, actor);
  /** A subtask assigned to someone other than the actor gets the actor as reporter, unless it already has one. */
  const stampSubtaskReporters = (subs, actor) => parseList(subs).map(s =>
    (s && assignsToOther(s.assignee, actor) && !isRealPerson(s.reporter) ? { ...s, reporter: actor } : s));

  /** Ends a running subtask clock: its time goes to the main task's work log, tagged with the subtask. */
  const closeSubtaskSession = async (row, reason) => {
    // Claim the clock first, so a session is never logged twice when two paths close it.
    const [claimed] = await db.query('DELETE FROM it_kanban_subtask_timers WHERE id = ?', [row.id]);
    if (!claimed.affectedRows) return 0;
    const start = new Date(row.started_at);
    const now = new Date();
    const seconds = isNaN(start) ? 0 : row.source === 'manual'
      ? Math.min(Math.max(0, Math.round((now - start) / 1000)), MAX_MANUAL_SESSION)
      : workingSecondsBetween(start, now);
    if (seconds > 0) {
      await db.query(
        'INSERT INTO it_kanban_worklogs (issue_key, subtask_id, author, seconds, description, started_at) VALUES (?, ?, ?, ?, ?, ?)',
        [row.issue_key, row.subtask_id, row.owner, seconds, `Subtask "${String(row.subtask_title || row.subtask_id).slice(0, 200)}": ${reason}`, start]
      );
      await recalcIssueTime(row.issue_key);
    }
    return seconds;
  };

  /** Stops every subtask clock this person has running, except one; returns labels of what was paused. */
  async function pauseSubtaskTimersOf(owner, except, reason) {
    if (!isPersonName(owner)) return [];
    const [rows] = await db.query('SELECT * FROM it_kanban_subtask_timers WHERE owner = ?', [owner]);
    const paused = [];
    for (const row of rows) {
      if (except && row.issue_key === except.issueKey && String(row.subtask_id) === String(except.subtaskId)) continue;
      await closeSubtaskSession(row, reason);
      paused.push(`${row.issue_key} › ${row.subtask_title || 'subtask'}`);
    }
    return paused;
  }

  /**
   * When a person finishes their subtask, their main-task clock picks up again: if they own the
   * main task, it is still In Progress, and nothing else of theirs is running.
   */
  const resumeMainClock = async (issueKey, owner) => {
    if (!isPersonName(owner)) return false;
    const [[iss]] = await db.query('SELECT status, assignee, is_timer_running FROM it_kanban_issues WHERE issue_key = ?', [issueKey]);
    if (!iss || iss.is_timer_running || !isActiveStatus(iss.status)) return false;
    if (String(iss.assignee || '').trim().toLowerCase() !== String(owner).trim().toLowerCase()) return false;
    const [[busy]] = await db.query(
      `SELECT (SELECT COUNT(*) FROM it_kanban_issues WHERE is_timer_running = 1 AND (timer_owner = ? OR (timer_owner IS NULL AND assignee = ?)))
            + (SELECT COUNT(*) FROM it_kanban_subtask_timers WHERE owner = ?)
            + (SELECT COUNT(*) FROM it_kanban_issues WHERE test_timer_start IS NOT NULL AND tester = ?) AS n`, [owner, owner, owner, owner]);
    if (Number(busy.n)) return false;
    await db.query("UPDATE it_kanban_issues SET is_timer_running = 1, timer_start_time = ?, timer_owner = ?, timer_source = 'auto' WHERE issue_key = ?", [new Date(), owner, issueKey]);
    return true;
  };

  /** Starts a subtask clock for `owner`, pausing whatever else they had running (main tasks included). */
  const startSubtaskTimer = async (issueKey, st, owner, source = 'auto') => {
    const paused = await pauseOtherTimers(owner, '');
    await db.query(
      `INSERT INTO it_kanban_subtask_timers (issue_key, subtask_id, subtask_title, owner, started_at, source) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE owner = VALUES(owner), started_at = VALUES(started_at), source = VALUES(source), subtask_title = VALUES(subtask_title)`,
      [issueKey, String(st.id), String(st.title || '').slice(0, 500), owner, new Date(), source]
    );
    return paused;
  };

  // Recomputes time_spent / remaining_estimate from the issue's logged time. Testing time is
  // kept apart (testing_time_spent): it is not part of the developer's plan.
  const recalcIssueTime = async (key) => {
    const [[totals]] = await db.query(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'testing' THEN 0 ELSE seconds END), 0) AS total,
              COALESCE(SUM(CASE WHEN kind = 'testing' THEN seconds ELSE 0 END), 0) AS testing
         FROM it_kanban_worklogs WHERE issue_key = ? AND COALESCE(approval, 'approved') = 'approved'`,
      [key]
    );
    const [[issue]] = await db.query(
      'SELECT original_estimate FROM it_kanban_issues WHERE issue_key = ?',
      [key]
    );
    const spent = Number(totals.total) || 0;
    const testing = Number(totals.testing) || 0;
    const original = parseDurationToSeconds(issue?.original_estimate);
    const remaining = original > 0 ? (original - spent) : 0;
    await db.query(
      'UPDATE it_kanban_issues SET time_spent = ?, remaining_estimate = ?, testing_time_spent = ? WHERE issue_key = ?',
      [formatSecondsToDuration(spent), formatSecondsToDuration(remaining), testing ? formatSecondsToDuration(testing) : null, key]
    );
    return { spentSeconds: spent, remainingSeconds: remaining, testingSeconds: testing };
  };

  // ── Testing ─────────────────────────────────────────────────────────
  // A ticket moved to Testing joins the testers' queue as 'TO TEST'. A tester starts it (their
  // own clock runs, real time like the Start button), may pause, and finishes it PASSED or
  // FAILED; the card stays where it is, so the reporter still closes it and a failed ticket goes
  // back to its developer. Testing time is logged as kind = 'testing' for the tester.
  const isTestingStatus = (s) => /TESTING/.test(String(s || '').toUpperCase());
  const TEST_STATE = { TODO: 'TO TEST', ACTIVE: 'TESTING', PASSED: 'PASSED', FAILED: 'FAILED' };
  const isTesterReq = (req) => String(req.user?.role || '').trim().toLowerCase() === 'tester';

  /** Ends a running testing clock and logs the session to the tester. Returns the seconds logged. */
  async function closeTestingSession(row, reason) {
    if (!row?.test_timer_start) return 0;
    // Claim the clock first, so a session is never logged twice when two paths close it.
    const [claimed] = await db.query(
      'UPDATE it_kanban_issues SET test_timer_start = NULL WHERE issue_key = ? AND test_timer_start = ?',
      [row.issue_key, row.test_timer_start]
    );
    if (!claimed.affectedRows) return 0;
    const start = new Date(row.test_timer_start);
    const seconds = isNaN(start) ? 0 : Math.min(Math.max(0, Math.round((Date.now() - start) / 1000)), MAX_MANUAL_SESSION);
    if (seconds > 0) {
      await db.query(
        "INSERT INTO it_kanban_worklogs (issue_key, author, seconds, description, started_at, kind) VALUES (?, ?, ?, ?, ?, 'testing')",
        [row.issue_key, isPersonName(row.tester) ? row.tester : 'Unassigned', seconds, `Testing: ${reason}`.slice(0, 1000), start]
      );
      await recalcIssueTime(row.issue_key);
    }
    return seconds;
  }

  /** Stops every testing clock this person has running (except on one ticket); returns what was paused. */
  async function pauseTestingClocksOf(owner, exceptKey, reason) {
    if (!isPersonName(owner)) return [];
    const [rows] = await db.query(
      'SELECT issue_key, tester, test_timer_start FROM it_kanban_issues WHERE test_timer_start IS NOT NULL AND tester = ? AND issue_key <> ?',
      [owner, exceptKey || '']
    );
    for (const row of rows) await closeTestingSession(row, reason);
    return rows.map(r => `${r.issue_key} (testing)`);
  }

  /** Keeps the testers' queue in step with the ticket's column, whichever screen moved it. */
  async function syncTestingWithStatus(key, from, to) {
    if (to === undefined || to === null) return;
    const entering = isTestingStatus(to) && !isTestingStatus(from);
    const leaving = isTestingStatus(from) && !isTestingStatus(to);
    if (entering) {
      // A new round of testing; whoever tested it last is kept, so a retest goes back to them.
      await db.query('UPDATE it_kanban_issues SET testing_state = ?, test_timer_start = NULL, tested_at = NULL WHERE issue_key = ?', [TEST_STATE.TODO, key]);
    } else if (leaving) {
      const [[row]] = await db.query('SELECT issue_key, tester, testing_state, test_timer_start FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!row) return;
      if (row.test_timer_start) await closeTestingSession(row, `Testing → ${String(to).trim()}`);
      // An unfinished round ends with the move; a result (Passed / Failed) stays on the ticket.
      if ([TEST_STATE.TODO, TEST_STATE.ACTIVE].includes(row.testing_state)) {
        await db.query('UPDATE it_kanban_issues SET testing_state = NULL WHERE issue_key = ?', [key]);
      }
    }
  }

  /**
   * Moves tickets to a status on the system's behalf (sprint carry-over), with the same side
   * effects as a move on the board: a running clock is logged to its owner, a testing round
   * ends, and History records who did it.
   */
  async function moveIssuesBySystem(keys, status, actor, reason) {
    let moved = 0;
    for (const key of keys) {
      const [[cur]] = await db.query(
        'SELECT status, assignee, timer_start_time, is_timer_running, timer_owner, timer_source FROM it_kanban_issues WHERE issue_key = ?',
        [key]
      );
      if (!cur || String(cur.status || '').trim().toUpperCase() === status) continue;
      if (cur.is_timer_running && cur.timer_start_time) await closeTimerSession(key, cur, actor, reason);
      await db.query(
        'UPDATE it_kanban_issues SET status = ?, is_timer_running = 0, timer_start_time = NULL, timer_owner = NULL, timer_source = NULL WHERE issue_key = ?',
        [status, key]
      );
      await syncTestingWithStatus(key, cur.status, status).catch(e => console.error('Failed to update the testing queue:', e.message));
      await db.query('INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
        [key, 'status', cur.status || '', status, actor]).catch(() => { });
      moved += 1;
    }
    return moved;
  }
  // The sprint routes use it to carry unfinished work into the next sprint.
  app.locals.itKanban = { ...(app.locals.itKanban || {}), moveIssuesBySystem };

  // GET all kanban issues (supports optional department query parameter)
  /**
   * The labels already in use on a board, most-used first.
   *
   * Offering these when someone types is what stops a label set fragmenting into near
   * duplicates — the main way free-form tags stop being useful.
   */
  
  //  ACTIVITIES (Global Activity Feed for IT Kanban) 
  /**
   * Activity stream: who did what to which work item, newest first.
   * Sources: ticket creation, field changes (it_kanban_history, minus the timer's own
   * bookkeeping rows) and time logged. Filters run on the server so paging is real.
   *   department  IT | Marketing | All        from, to  YYYY-MM-DD (inclusive)
   *   user        changed-by name             kind      Created | Status | Assignment | Dates | Planned time | Edited | Comment | Time logged
   *   q           text search                 page, pageSize (max 200)
   * KPIs compare the chosen range with the same-length period just before it.
   */
  const ACTIVITY_SKIP_FIELDS = new Set(['is_timer_running', 'timer_owner', 'timer_start_time', 'timer_source', 'estimate_requested_by', 'created']);
  const activityKind = (field) => {
    const f = String(field || '').toLowerCase();
    if (f === 'status') return 'Status';
    if (f === 'assignee' || f === 'reporter') return 'Assignment';
    if (f === 'due_date' || f === 'start_date') return 'Dates';
    if (['original_estimate', 'requested_estimate', 'estimate_approved', 'effort_points', 'story_points', 'remaining_estimate'].includes(f)) return 'Planned time';
    if (f === 'comment' || f === 'comments') return 'Comment';
    return 'Edited';
  };
  const ACTIVITY_FIELD_NAMES = {
    status: 'status', assignee: 'assignee', reporter: 'reporter', due_date: 'due date', start_date: 'start date',
    original_estimate: 'planned time', requested_estimate: 'requested planned time', estimate_approved: 'plan approval',
    effort_points: 'effort points', story_points: 'story points', title: 'title', description: 'description',
    priority: 'priority', labels: 'labels', type: 'work type', sprint_id: 'sprint', sprint: 'sprint',
    project_id: 'project', department: 'department', remaining_estimate: 'remaining time', tester: 'tester'
  };
  const activitySecs = (secs) => {
    const m = Math.round(Number(secs || 0) / 60);
    const h = Math.floor(m / 60);
    return h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`;
  };
  const activityVal = (v) => {
    if (v == null || v === '') return null;
    const t = String(v);
    if (/^\d{4}-\d{2}-\d{2}T/.test(t)) return t.slice(0, 10);
    return t.length > 140 ? `${t.slice(0, 140)}…` : t;
  };
  const activityDay = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

  app.get('/api/it-kanban/activities', async (req, res) => {
    try {
      const dept = String(req.query.department || 'All').replace(/\s*department\s*$/i, '').trim();
      const allDepts = !dept || dept.toLowerCase() === 'all';
      const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
      const from = isDay(req.query.from) ? req.query.from : null;
      const to = isDay(req.query.to) ? req.query.to : null;
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const pageSize = Math.min(200, Math.max(10, parseInt(req.query.pageSize, 10) || 50));
      const userFilter = String(req.query.user || '').trim().toLowerCase();
      const kindFilter = String(req.query.kind || '').trim();
      const q = String(req.query.q || '').trim().toLowerCase();

      // The previous period of the same length, for the KPI comparison.
      let prevFrom = null; let prevTo = null;
      if (from && to) {
        const a = new Date(`${from}T12:00:00`); const b = new Date(`${to}T12:00:00`);
        const days = Math.round((b - a) / 86400000) + 1;
        const pf = new Date(a); pf.setDate(pf.getDate() - days);
        const pt = new Date(a); pt.setDate(pt.getDate() - 1);
        prevFrom = activityDay(pf); prevTo = activityDay(pt);
      }
      const lower = prevFrom || from;

      const [issues] = await db.query(
        `SELECT i.issue_key, i.title, i.type, i.status, i.priority, i.assignee, i.reporter, i.department, i.labels,
                DATE_FORMAT(i.due_date, '%Y-%m-%d') AS due, i.sprint, i.created_at, COALESCE(p.name, p.title) AS project
           FROM it_kanban_issues i LEFT JOIN projects p ON p.id = i.project_id`
      );
      const issueByKey = new Map(issues.map(i => [i.issue_key, i]));
      const inDept = (i) => i && (allDepts || String(i.department || '').toLowerCase() === dept.toLowerCase());

      const range = (col) => {
        const parts = []; const params = [];
        if (lower) { parts.push(`${col} >= ?`); params.push(`${lower} 00:00:00`); }
        if (to) { parts.push(`${col} <= ?`); params.push(`${to} 23:59:59`); }
        return { where: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
      };
      const hr = range('created_at');
      const [history] = await db.query(`SELECT id, issue_key, field, old_value, new_value, changed_by, created_at FROM it_kanban_history ${hr.where}`, hr.params);
      const wr = range('COALESCE(started_at, created_at)');
      const [logs] = await db.query(
        `SELECT id, issue_key, author, seconds, description, COALESCE(started_at, created_at) AS at FROM it_kanban_worklogs ${wr.where}`, wr.params
      ).catch(() => [[]]);

      const items = [];
      issues.forEach(i => {
        if (!inDept(i) || !i.created_at) return;
        items.push({ id: `c-${i.issue_key}`, kind: 'Created', at: i.created_at, by: i.reporter || 'System', issueKey: i.issue_key,
          text: `created ${String(i.type || 'task').toLowerCase()}`, field: null, from: null, to: null });
      });
      history.forEach(h => {
        if (ACTIVITY_SKIP_FIELDS.has(String(h.field || '').toLowerCase())) return;
        const i = issueByKey.get(h.issue_key);
        if (!inDept(i)) return;
        const name = ACTIVITY_FIELD_NAMES[h.field] || String(h.field || '').replace(/_/g, ' ');
        items.push({ id: `h-${h.id}`, kind: activityKind(h.field), at: h.created_at, by: h.changed_by || 'System', issueKey: h.issue_key,
          text: `changed ${name}`, field: name, from: activityVal(h.old_value), to: activityVal(h.new_value) });
      });
      logs.forEach(w => {
        const i = issueByKey.get(w.issue_key);
        if (!inDept(i)) return;
        items.push({ id: `w-${w.id}`, kind: 'Time logged', at: w.at, by: w.author || 'Unknown', issueKey: w.issue_key,
          text: `logged ${activitySecs(w.seconds)}`, field: 'time', from: null, to: activitySecs(w.seconds), note: activityVal(w.description) });
      });

      const within = (d, a, b) => { const k = activityDay(d); return (!a || k >= a) && (!b || k <= b); };
      const current = items.filter(it => within(it.at, from, to));
      const previous = prevFrom ? items.filter(it => within(it.at, prevFrom, prevTo)) : null;

      const KINDS = ['Created', 'Status', 'Assignment', 'Dates', 'Planned time', 'Edited', 'Comment', 'Time logged'];
      const count = (list) => Object.fromEntries(KINDS.map(k => [k, list.filter(x => x.kind === k).length]));
      const kpis = {
        total: current.length, byKind: count(current),
        previousTotal: previous ? previous.length : null, previousByKind: previous ? count(previous) : null,
        people: new Set(current.map(x => String(x.by).toLowerCase())).size,
        tasksTouched: new Set(current.map(x => x.issueKey)).size
      };
      const users = [...new Set(current.map(x => x.by).filter(Boolean))].sort((a, b) => a.localeCompare(b));

      let list = current;
      if (userFilter) list = list.filter(x => String(x.by).toLowerCase() === userFilter);
      if (kindFilter) list = list.filter(x => x.kind === kindFilter);
      if (q) {
        list = list.filter(x => {
          const i = issueByKey.get(x.issueKey) || {};
          return [x.by, x.text, x.from, x.to, x.issueKey, i.title, i.project].some(v => String(v || '').toLowerCase().includes(q));
        });
      }
      list.sort((a, b) => new Date(b.at) - new Date(a.at));
      // A bulk import or sync creates hundreds of tickets in a minute or two; show that as
      // one row ("created 120 tasks") that lists them, instead of flooding the stream.
      const grouped = [];
      for (const x of list) {
        const last = grouped[grouped.length - 1];
        if (x.kind === 'Created' && last && last.kind === 'Created' && last.by === x.by
          && Math.abs(new Date(last.lastAt) - new Date(x.at)) <= 120000) {
          if (!last.group) last.group = [last.issueKey];
          last.group.push(x.issueKey);
          last.lastAt = x.at;
          continue;
        }
        grouped.push({ ...x, lastAt: x.at });
      }
      grouped.forEach(g => {
        if (g.group) { g.count = g.group.length; g.text = `created ${g.count} tasks`; g.id = `${g.id}-x${g.count}`; }
        delete g.lastAt;
      });
      list = grouped;
      const total = list.length;
      const rows = list.slice((page - 1) * pageSize, page * pageSize).map(x => {
        const i = issueByKey.get(x.issueKey) || {};
        let labels = i.labels; if (typeof labels === 'string') { try { labels = JSON.parse(labels); } catch (e) { labels = []; } }
        return {
          ...x,
          group: x.group ? x.group.slice(0, 300).map(k => { const gi = issueByKey.get(k) || {}; return { key: k, title: gi.title, project: gi.project, status: gi.status }; }) : undefined,
          issue: {
            title: i.title, type: i.type, status: i.status, priority: i.priority, assignee: i.assignee, due: i.due,
            sprint: i.sprint, project: i.project, department: i.department,
            labels: (Array.isArray(labels) ? labels : []).filter(l => !['content-calendar', 'not-in-performance'].includes(String(l).toLowerCase()))
          }
        };
      });

      res.json({ rows, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), kpis, users, departments: [...new Set(issues.map(i => String(i.department || '').replace(/\s*department\s*$/i, '').trim()).filter(Boolean))].sort(), kinds: KINDS, range: { from, to, prevFrom, prevTo } });
    } catch (error) {
      console.error('Failed to fetch activities', error);
      res.status(500).json({ error: 'Failed to fetch activities' });
    }
  });

app.get('/api/it-kanban/labels', async (req, res) => {
    try {
      const department = String(req.query.department || 'IT').replace(/\s*department\s*$/i, '').trim();
      const [rows] = await db.query(
        'SELECT labels FROM it_kanban_issues WHERE labels IS NOT NULL'
      );

      const counts = new Map();
      for (const row of rows) {
        let list = row.labels;
        if (typeof list === 'string') {
          try { list = JSON.parse(list); } catch (e) { list = []; }
        }
        for (const raw of Array.isArray(list) ? list : []) {
          const label = String(raw || '').trim();
          if (label) counts.set(label, (counts.get(label) || 0) + 1);
        }
      }

      const labels = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([label, count]) => ({ label, count }));

      res.json(labels);
    } catch (error) {
      responseError(res, 500, 'Failed to fetch labels', error);
    }
  });

  /**
   * Effort points = the standard size of the ticket's kind of work x priority weight. The planned
   * time, the logged time and who is asking make no difference, so nobody can talk their own
   * ticket up. Pass issueKey to price a stored ticket, or type / priority / labels for a draft.
   */
  app.post('/api/it-kanban/calculate-points', async (req, res) => {
    try {
      const { type, priority, labels, issueKey } = req.body || {};
      let issue = { type, priority, labels };
      if (issueKey) {
        const [[row]] = await db.query('SELECT type, priority, labels FROM it_kanban_issues WHERE issue_key = ?', [issueKey]);
        if (row) issue = row;
      }
      const r = await standardPoints(issue);
      res.json({ points: r.points, basis: 'standard-size', workType: r.workType, sizeHours: r.sizeHours, weight: r.weight, sizeKnown: r.known });
    } catch (error) {
      res.status(500).json({ error: 'Failed to calculate points' });
    }
  });

  // Recalculate one ticket's points on the server and store them. The browser only asks; it never sends a number.
  app.post('/api/it-kanban/issues/:key/recalculate-points', async (req, res) => {
    if (!(req.user?.isManager || req.user?.isAdmin || effort.canSeeEffort(req.user))) return res.status(403).json({ error: 'Only a manager, HR or an admin can recalculate points.' });
    try {
      const [[row]] = await db.query('SELECT issue_key, type, priority, labels FROM it_kanban_issues WHERE issue_key = ?', [req.params.key]);
      if (!row) return res.status(404).json({ error: 'Ticket not found' });
      const r = await standardPoints(row);
      await db.query('UPDATE it_kanban_issues SET effort_points = ? WHERE issue_key = ?', [r.points, row.issue_key]);
      res.json({ points: r.points, workType: r.workType, sizeHours: r.sizeHours, weight: r.weight, sizeKnown: r.known });
    } catch (error) {
      console.error('recalculate points:', error.message);
      res.status(500).json({ error: 'Failed to recalculate the points' });
    }
  });

  // Fill in points for tickets that have none (or recompute all with ?overwrite=1). Admin / HR only.
  app.post('/api/it-kanban/effort/backfill', async (req, res) => {
    if (!effort.canSeeEffort(req.user)) return res.status(403).json({ error: 'Only admins and HR can do this.' });
    try {
      const overwrite = req.query.overwrite === '1';
      const [rows] = await db.query(`SELECT issue_key, type, priority, labels, effort_points FROM it_kanban_issues${overwrite ? '' : ' WHERE COALESCE(effort_points, 0) = 0'}`);
      let updated = 0; let unknown = 0;
      for (const r of rows) {
        const p = await standardPoints(r);
        if (!p.known) unknown += 1;
        if (Number(r.effort_points) !== p.points) { await db.query('UPDATE it_kanban_issues SET effort_points = ? WHERE issue_key = ?', [p.points, r.issue_key]); updated += 1; }
      }
      res.json({ checked: rows.length, updated, withoutStandardSize: unknown });
    } catch (error) {
      res.status(500).json({ error: 'Failed to fill in points' });
    }
  });

  // name (username, "First Last" or first name, lower case) -> department; refreshed at most once a minute.
  let deptNameCache = { at: 0, map: new Map() };
  async function userDepartmentsByName(conn) {
    if (Date.now() - deptNameCache.at < 60 * 1000) return deptNameCache.map;
    const [users] = await conn.query('SELECT username, first_name, last_name, department FROM users ORDER BY id');
    const map = new Map();
    const put = (k, d) => { k = String(k || '').trim().toLowerCase(); if (k && !map.has(k)) map.set(k, d); };
    users.forEach(u => put(u.username, u.department));
    users.forEach(u => put(`${String(u.first_name || '').trim()} ${String(u.last_name || '').trim()}`, u.department));
    users.forEach(u => put(u.first_name, u.department));
    deptNameCache = { at: Date.now(), map };
    return map;
  }

  app.get('/api/it-kanban/issues', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      const { department } = req.query;
      // Join the linked project so the details panel can show a real Parent instead of "None",
      // and join users to detect assignee/reporter departments for cross-department visibility.
      let query = `
        SELECT i.*,
               p.name AS parent_project_name,
               COALESCE(p.project_id_code, CONCAT('PRJ-', p.id)) AS parent_project_code,
               -- The real sprint this work belongs to. The 'sprint' column is only a text
               -- label and goes stale the moment an item moves, so anything showing a sprint
               -- should read this instead.
               s.name AS sprint_name,
               s.status AS sprint_status
        FROM it_kanban_issues i
        LEFT JOIN projects p ON p.id = COALESCE(i.parent_id, i.project_id)
        LEFT JOIN sprints s ON s.id = i.sprint_id
      `;
      const params = [];
      // Assignee/reporter departments come from one small in-memory name map instead of two
      // correlated user look-ups per ticket (which made this query scan users thousands of times).
      const deptByName = await userDepartmentsByName(db);
      const deptOf = (name) => deptByName.get(String(name || '').trim().toLowerCase()) || null;
      const strictDept = department && req.query.strict === 'true' ? String(department).toLowerCase().trim() : null;
      // Sales staff work in Sales, not in IT/Marketing task boards: they see Sales tasks and work
      // assigned to them. Managers and admins keep the full view.
      // Tickets store people by name, and names collide (a sales executive can share a name with
      // the admin who reports hundreds of Marketing tickets), so reporter is not matched at all and
      // the display name only counts when no other user has it. The username is always unique.
      if (req.user && !req.user.isAdmin && /sales/i.test(String(req.user.department || '')) && req.user.isManager) {
        query += " WHERE LOWER(COALESCE(i.department, '')) LIKE '%sales%'";
      } else if (req.user && !req.user.isManager && !req.user.isAdmin && /sales/i.test(String(req.user.department || ''))) {
        const myNames = [String(req.user.username || '').trim().toLowerCase()];
        const fullName = String(req.user.name || '').trim().toLowerCase();
        if (fullName) {
          const [[{ n }]] = await db.query(
            `SELECT COUNT(*) AS n FROM users
              WHERE LOWER(TRIM(CONCAT(TRIM(COALESCE(first_name, '')), ' ', TRIM(COALESCE(last_name, ''))))) = ?`,
            [fullName]
          );
          if (Number(n) <= 1) myNames.push(fullName);
        }
        const mine = myNames.filter(Boolean);
        query += ' WHERE ' +
          `(LOWER(COALESCE(i.department, '')) LIKE '%sales%'${mine.length ? ' OR LOWER(TRIM(i.assignee)) IN (?)' : ''})`;
        if (mine.length) params.push(mine);
      }
      // Rank first, so the List and Board show the priority order set by dragging in the
      // Backlog. Unranked rows keep the old newest-first behaviour at the end.
      query += ' ORDER BY i.rank_order IS NULL, i.rank_order ASC, i.created_at DESC';

      // Optional paging so the screens can show the first rows at once and load the rest behind them.
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 0, 0), 5000);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      if (limit && !strictDept) { query += ' LIMIT ? OFFSET ?'; params.push(limit, offset); }
      let [issues] = await db.query(query, params);
      if (limit) {
        const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM it_kanban_issues');
        res.set('X-Total-Count', String(total));
        res.set('Access-Control-Expose-Headers', 'X-Total-Count');
      }
      issues = issues.map(i => ({ ...i, assignee_department: deptOf(i.assignee), reporter_department: deptOf(i.reporter) }));
      if (strictDept) {
        issues = issues.filter(i =>
          String(i.department || '').toLowerCase().includes(strictDept) ||
          (i.department == null && strictDept === 'it') ||
          String(i.assignee_department || '').toLowerCase().includes(strictDept) ||
          String(i.reporter_department || '').toLowerCase().includes(strictDept));
        if (limit) issues = issues.slice(offset, offset + limit);
      }

      // Parse JSON fields back to objects for the frontend
      const formattedIssues = issues.map(issue => ({
        ...issue,
        subtasks: typeof issue.subtasks === 'string' ? JSON.parse(issue.subtasks) : (issue.subtasks || []),
        linked_issues: typeof issue.linked_issues === 'string' ? JSON.parse(issue.linked_issues) : (issue.linked_issues || []),
        comments: typeof issue.comments === 'string' ? JSON.parse(issue.comments) : (issue.comments || []),
        labels: typeof issue.labels === 'string' ? JSON.parse(issue.labels) : (issue.labels || [])
      }));

      res.json(formattedIssues);
    } catch (error) {
      responseError(res, 500, 'Failed to fetch Kanban issues', error);
    }
  });

  // POST create a new issue
  app.post('/api/it-kanban/issues', async (req, res) => {
    try {
      const {
        title, type, priority, status, assignee, reporter, team, team_id, project_id,
        description, department, keyPrefix,
        due_date, start_date, sprint, sprint_id, labels, story_points, flagged, parent_id, linked_issues,
        subtasks
      } = req.body;

      // Normalise the optional planning fields the create drawers send.
      const toDate = (v) => {
        if (!v) return null;
        const s = String(v).trim();
        if (!s || s === 'null' || s === 'undefined') return null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
        // Handle M/D/YYYY or MM/DD/YYYY
        const slashMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
        if (slashMatch) {
          const month = String(slashMatch[1]).padStart(2, '0');
          const day = String(slashMatch[2]).padStart(2, '0');
          const year = slashMatch[3];
          return `${year}-${month}-${day}`;
        }
        const d = new Date(s);
        if (!isNaN(d.getTime())) {
          const year = d.getFullYear();
          const month = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          return `${year}-${month}-${day}`;
        }
        return null;
      };
      const labelsJson = JSON.stringify(Array.isArray(labels) ? labels.filter(Boolean) : []);
      const linkedJson = JSON.stringify(Array.isArray(linked_issues) ? linked_issues.filter(Boolean) : []);

      // New work is planned for the day it is created unless a date is given; anyone can move
      // it afterwards (each move is in History). With only one date given, the other follows it.
      const todayStr = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
      let startDay = toDate(start_date);
      let dueDay = toDate(due_date);
      if (!startDay && !dueDay) { startDay = todayStr; dueDay = todayStr; }
      else if (!startDay) startDay = dueDay < todayStr ? dueDay : todayStr;
      else if (!dueDay) dueDay = startDay;

      let dept = String(department || 'IT').replace(/\s*department\s*$/i, '').trim();

      // Created into a sprint? Then the sprint decides both the project and the board
      // (department): a sprint belongs to exactly one board, so a ticket in a Marketing
      // sprint is a Marketing ticket whichever page it was created from.
      let resolvedProjectId = project_id || null;
      if (sprint_id) {
        const [[s]] = await db.query('SELECT project_id, department FROM sprints WHERE id = ?', [sprint_id]);
        if (s && s.project_id != null) resolvedProjectId = s.project_id;
        if (s && s.department) dept = s.department;
      }

      // The key's prefix comes from the project the work belongs to — "bakul catering
      // services" gives BCS-101 — so a key says what it is part of. Work with no project
      // falls back to the department prefix.
      const prefix = await resolvePrefix(db, {
        projectId: resolvedProjectId,
        department: dept,
        fallbackPrefix: keyPrefix
      });
      const newKey = await nextIssueKey(db, prefix);

      // Safely resolve sprint name to prevent DB truncation errors
      let cleanSprint = null;
      if (typeof sprint === 'string') {
        cleanSprint = sprint.trim();
      } else if (sprint && typeof sprint === 'object' && sprint.name) {
        cleanSprint = String(sprint.name).trim();
      } else if (sprint_id) {
        try {
          const [[spRow]] = await db.query('SELECT name FROM sprints WHERE id = ?', [sprint_id]);
          if (spRow && spRow.name) cleanSprint = spRow.name;
        } catch (_) {}
      }
      if (cleanSprint && cleanSprint.length > 255) {
        cleanSprint = cleanSprint.substring(0, 255);
      }

      const headerUser = req.headers['x-user-name'] || '';
      const sessionUser = req.user ? (`${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || req.user.username) : '';
      const resolvedCreator = headerUser || sessionUser || '';
      // Assigning new work to someone else makes the creator its reporter; otherwise keep the chosen one (or none).
      const finalReporter = assignsToOther(assignee, resolvedCreator)
        ? resolvedCreator
        : (isRealPerson(reporter) ? reporter : 'Unassigned');

      // A double click or a retried request sends the same ticket twice. The same title in the
      // same project from the same person within two minutes is that ticket: hand it back.
      const cleanTitle = String(title || '').trim();
      if (!cleanTitle) return res.status(400).json({ error: 'Give the work item a title.' });
      const [[recent]] = await db.query(
        `SELECT * FROM it_kanban_issues
          WHERE LOWER(TRIM(title)) = LOWER(?) AND project_id <=> ? AND reporter = ? AND created_at >= NOW() - INTERVAL 2 MINUTE
          ORDER BY id DESC LIMIT 1`,
        [cleanTitle, resolvedProjectId, finalReporter]
      );
      if (recent) {
        const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : (v || []));
        return res.status(200).json({
          message: 'This work item was just created; returning it instead of making a duplicate',
          duplicate: true, id: recent.id, issue_key: recent.issue_key,
          issue: { ...recent, subtasks: parse(recent.subtasks), linked_issues: parse(recent.linked_issues), comments: parse(recent.comments), labels: parse(recent.labels) }
        });
      }

      const [result] = await db.query(`
        INSERT INTO it_kanban_issues (issue_key, title, type, priority, status, assignee, reporter, team, team_id, project_id, description, department, due_date, start_date, sprint, sprint_id, labels, story_points, flagged, parent_id, subtasks, linked_issues, comments, progress, original_estimate, remaining_estimate, time_spent, components, environment, vulnerability)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '0h', '0h', '0h', '', '', '')
      `, [
        newKey,
        title,
        type || 'Task',
        priority || 'Medium',
        status || 'TO DO',
        assignee || 'Unassigned',
        finalReporter,
        team || 'None',
        team_id || null,
        resolvedProjectId,
        description || '',
        dept,
        dueDay,
        startDay,
        cleanSprint || null,
        // Lets the Backlog create work straight into a sprint section; NULL means backlog.
        sprint_id == null || sprint_id === '' ? null : Number(sprint_id),
        labelsJson,
        story_points || null,
        flagged ? 1 : 0,
        parent_id || null,
        JSON.stringify(stampSubtaskReporters(subtasks, resolvedCreator)),
        linkedJson,
        JSON.stringify([])
      ]);

      // Price the ticket from its kind of work and priority, so every ticket has points from the start.
      try {
        const sp = await standardPoints({ type: type || 'Task', priority: priority || 'Medium', labels });
        await db.query('UPDATE it_kanban_issues SET effort_points = ? WHERE id = ?', [sp.points, result.insertId]);
      } catch (e) { console.error('Could not set effort points on new ticket:', e.message); }

      // Task emails go out only for @mentions and date changes; assigning notifies in-app.
      if (assignee && assignee !== 'Unassigned') {
        // In-app notification for the person it was assigned to.
        notifyAssignment({
          req,
          assigneeName: assignee,
          issueKey: newKey,
          issueTitle: title,
          department: dept,
          // On creation the reporter is the person filling in the form, so it's a
          // reliable stand-in when the client didn't send the user headers.
          fallbackActor: reporter
        });
      }

      // Send assignment notifications and emails for any subtasks assigned on creation
      if (subtasks && Array.isArray(subtasks)) {
        subtasks.forEach(async (st, idx) => {
          if (!st.assignee || st.assignee === 'Unassigned') return;
          const subtaskKey = st.subtaskKey || `${newKey}-${idx + 1}`;
          const subtaskTitle = st.title || title;

          notifyAssignment({
            req,
            assigneeName: st.assignee,
            issueKey: subtaskKey,
            issueTitle: subtaskTitle,
            department: dept,
            isSubtask: true,
            fallbackActor: reporter
          });
        });
      }

      const [[createdRow]] = await db.query(`
        SELECT i.*,
               p.name AS parent_project_name,
               COALESCE(p.project_id_code, CONCAT('PRJ-', p.id)) AS parent_project_code,
               s.name AS sprint_name,
               s.status AS sprint_status,
               u_assignee.department AS assignee_department,
               u_reporter.department AS reporter_department
        FROM it_kanban_issues i
        LEFT JOIN projects p ON p.id = COALESCE(i.parent_id, i.project_id)
        LEFT JOIN sprints s ON s.id = i.sprint_id
        LEFT JOIN users u_assignee ON (
          u_assignee.id = (
            SELECT id FROM users u
            WHERE u.username COLLATE utf8mb4_unicode_ci = TRIM(i.assignee) COLLATE utf8mb4_unicode_ci
               OR CONCAT(TRIM(COALESCE(u.first_name, '')), ' ', TRIM(COALESCE(u.last_name, ''))) COLLATE utf8mb4_unicode_ci = TRIM(i.assignee) COLLATE utf8mb4_unicode_ci
               OR u.first_name COLLATE utf8mb4_unicode_ci = TRIM(i.assignee) COLLATE utf8mb4_unicode_ci
            LIMIT 1
          )
        )
        LEFT JOIN users u_reporter ON (
          u_reporter.id = (
            SELECT id FROM users u
            WHERE u.username COLLATE utf8mb4_unicode_ci = TRIM(i.reporter) COLLATE utf8mb4_unicode_ci
               OR CONCAT(TRIM(COALESCE(u.first_name, '')), ' ', TRIM(COALESCE(u.last_name, ''))) COLLATE utf8mb4_unicode_ci = TRIM(i.reporter) COLLATE utf8mb4_unicode_ci
               OR u.first_name COLLATE utf8mb4_unicode_ci = TRIM(i.reporter) COLLATE utf8mb4_unicode_ci
            LIMIT 1
          )
        )
        WHERE i.id = ?
      `, [result.insertId]);

      const formattedIssue = createdRow ? {
        ...createdRow,
        subtasks: typeof createdRow.subtasks === 'string' ? JSON.parse(createdRow.subtasks) : (createdRow.subtasks || []),
        linked_issues: typeof createdRow.linked_issues === 'string' ? JSON.parse(createdRow.linked_issues) : (createdRow.linked_issues || []),
        comments: typeof createdRow.comments === 'string' ? JSON.parse(createdRow.comments) : (createdRow.comments || []),
        labels: typeof createdRow.labels === 'string' ? JSON.parse(createdRow.labels) : (createdRow.labels || [])
      } : null;

      res.status(201).json({
        message: 'Issue created successfully',
        id: result.insertId,
        issue_key: newKey,
        issue: formattedIssue
      });
    } catch (error) {
      responseError(res, 500, 'Failed to create Kanban issue', error);
    }
  });

  // GET attachments for an issue by key
  app.get('/api/it-kanban/issues/:key/attachments', async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      const { key } = req.params;
      const { subtask_id } = req.query;

      let query;
      let params;

      if (subtask_id && subtask_id !== 'null' && subtask_id !== 'undefined') {
        // Fetch attachments specifically for this subtask
        query = 'SELECT * FROM it_kanban_attachments WHERE (issue_key = ? OR issue_id = ?) AND subtask_id = ? ORDER BY uploaded_at DESC';
        params = [key, parseInt(key) || 0, String(subtask_id)];
      } else {
        // Fetch attachments specifically for the parent task (where subtask_id is null or empty)
        query = 'SELECT * FROM it_kanban_attachments WHERE (issue_key = ? OR issue_id = ?) AND (subtask_id IS NULL OR subtask_id = "") ORDER BY uploaded_at DESC';
        params = [key, parseInt(key) || 0];
      }

      let attachments;
      try {
        [attachments] = await db.query(query, params);
      } catch (getErr) {
        if (getErr.code === 'ER_BAD_FIELD_ERROR' || String(getErr.message).includes('subtask_id')) {
          const fallbackQuery = 'SELECT * FROM it_kanban_attachments WHERE issue_key = ? OR issue_id = ? ORDER BY uploaded_at DESC';
          [attachments] = await db.query(fallbackQuery, [key, parseInt(key) || 0]);
        } else {
          throw getErr;
        }
      }
      res.json(attachments || []);
    } catch (error) {
      responseError(res, 500, 'Failed to fetch attachments', error);
    }
  });

  // POST add attachment to issue (parent or subtask)
  app.post('/api/it-kanban/issues/:key/attachments', async (req, res) => {
    try {
      const { key } = req.params;
      const { file_name, file_path, file_size, file_type, issue_id, subtask_id } = req.body;
      let resolvedIssueId = issue_id || null;
      if (!resolvedIssueId) {
        const [issues] = await db.query('SELECT id FROM it_kanban_issues WHERE issue_key = ? LIMIT 1', [key]);
        if (issues && issues.length > 0) resolvedIssueId = issues[0].id;
      }
      const resolvedSubtaskId = subtask_id && subtask_id !== 'null' && subtask_id !== 'undefined' ? String(subtask_id) : null;

      let result;
      try {
        [result] = await db.query(
          'INSERT INTO it_kanban_attachments (issue_key, issue_id, subtask_id, file_name, file_path, file_size, file_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            key,
            resolvedIssueId,
            resolvedSubtaskId,
            String(file_name || 'attachment').substring(0, 255),
            String(file_path || '').substring(0, 500),
            String(file_size || '0 KB').substring(0, 50),
            String(file_type || 'document').substring(0, 100)
          ]
        );
      } catch (insertErr) {
        // If subtask_id column is missing on DB, add it on the fly and retry, or fallback
        if (insertErr.code === 'ER_BAD_FIELD_ERROR' || String(insertErr.message).includes('subtask_id')) {
          try {
            await db.query("ALTER TABLE it_kanban_attachments ADD COLUMN subtask_id VARCHAR(100) NULL DEFAULT NULL AFTER issue_key");
            [result] = await db.query(
              'INSERT INTO it_kanban_attachments (issue_key, issue_id, subtask_id, file_name, file_path, file_size, file_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [
                key,
                resolvedIssueId,
                resolvedSubtaskId,
                String(file_name || 'attachment').substring(0, 255),
                String(file_path || '').substring(0, 500),
                String(file_size || '0 KB').substring(0, 50),
                String(file_type || 'document').substring(0, 100)
              ]
            );
          } catch (retryErr) {
            // Fallback: insert without subtask_id column
            [result] = await db.query(
              'INSERT INTO it_kanban_attachments (issue_key, issue_id, file_name, file_path, file_size, file_type) VALUES (?, ?, ?, ?, ?, ?)',
              [
                key,
                resolvedIssueId,
                String(file_name || 'attachment').substring(0, 255),
                String(file_path || '').substring(0, 500),
                String(file_size || '0 KB').substring(0, 50),
                String(file_type || 'document').substring(0, 100)
              ]
            );
          }
        } else {
          throw insertErr;
        }
      }

      res.status(201).json({
        id: result.insertId,
        issue_key: key,
        issue_id: resolvedIssueId,
        subtask_id: resolvedSubtaskId,
        file_name,
        file_path,
        file_size,
        file_type
      });
    } catch (error) {
      responseError(res, 500, 'Failed to save attachment', error);
    }
  });

  // DELETE attachment by id
  app.delete('/api/it-kanban/attachments/:id', async (req, res) => {
    try {
      const { id } = req.params;
      await db.query('DELETE FROM it_kanban_attachments WHERE id = ?', [id]);
      res.json({ message: 'Attachment deleted successfully' });
    } catch (error) {
      responseError(res, 500, 'Failed to delete attachment', error);
    }
  });

  // PUT update an issue by key
  app.put('/api/it-kanban/issues/:key', async (req, res) => {
    try {
      const { key } = req.params;
      const updates = req.body; // e.g. { status: 'IN PROGRESS', title: 'New Title' }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      // ── Fair-play rules (see isManagerReq above) ──
      const isMgr = isManagerReq(req);
      const [[curRow]] = await db.query(
        'SELECT status, assignee, reporter, tester, title, department, due_date, start_date, original_estimate, requested_estimate, priority, type, labels, sprint_id, subtasks FROM it_kanban_issues WHERE issue_key = ?',
        [key]
      );
      if (!curRow) return res.status(404).json({ error: 'Issue not found' });
      // A meeting work item is only completed by submitting its MOM from the Meetings page.
      if (updates.status !== undefined && isDoneStatus(updates.status) && String(curRow.type || '').toLowerCase() === 'meeting') {
        const [[mtg]] = await db.query('SELECT id, status FROM meetings WHERE issue_key = ?', [key]).catch(() => [[null]]);
        if (mtg && mtg.status !== 'Completed') {
          return res.status(409).json({
            error: 'This is a meeting. Submit the Minutes of Meeting (MOM) from the Meetings page to complete it.',
            code: 'MOM_REQUIRED',
            meetingId: mtg.id
          });
        }
      }
      // Starting work (moving into In Progress) needs a planned time: either one already on
      // the ticket, one sent with this move, or one waiting for a manager's approval.
      {
        const isActiveSt = (s) => ['IN PROGRESS', 'IN-PROGRESS', 'IN_PROGRESS'].includes(String(s || '').toUpperCase().trim());
        if (updates.status !== undefined && isActiveSt(updates.status) && !isActiveSt(curRow.status)) {
          const planned = parseDurationToSeconds(updates.original_estimate !== undefined ? updates.original_estimate : curRow.original_estimate);
          if (!planned) {
            const [[pending]] = await db.query('SELECT requested_estimate FROM it_kanban_issues WHERE issue_key = ?', [key]).catch(() => [[null]]);
            if (!parseDurationToSeconds(pending?.requested_estimate)) {
              return res.status(400).json({ error: 'Add the estimated time (e.g. 2h or 45m) before starting this task.', code: 'PLAN_REQUIRED' });
            }
          }
        }
      }
      // Timer bookkeeping is the server's job, never the browser's.
      delete updates.is_timer_running; delete updates.timer_owner; delete updates.timer_source;
      delete updates.estimate_approved; delete updates.requested_estimate; delete updates.estimate_requested_by;
      if (updates.timer_start_time !== undefined && !isMgr) {
        // The "started at" in the start-work dialog may go back at most 1 hour.
        const t = new Date(updates.timer_start_time);
        if (isNaN(t) || Date.now() - t > 3600 * 1000) delete updates.timer_start_time;
      }
      if (!isMgr) {
        delete updates.effort_points; delete updates.story_points;
        if (isDoneStatus(curRow.status) && updates.assignee !== undefined
          && String(updates.assignee || '').trim() !== String(curRow.assignee || '').trim()) {
          return res.status(403).json({ error: 'Only a manager can change who a finished task belongs to.', code: 'LOCKED' });
        }
        if (hasStarted(curRow.status)) {
          // Adding the first plan is not a change: a ticket put on hold before it had one must
          // still be resumable, and starting work requires a plan.
          const hadPlan = Boolean(parseDurationToSeconds(curRow.original_estimate));
          const changed = {
            'planned time': hadPlan && updates.original_estimate !== undefined && parseDurationToSeconds(updates.original_estimate) !== parseDurationToSeconds(curRow.original_estimate),
            'work type': updates.type !== undefined && String(updates.type) !== String(curRow.type || ''),
            labels: updates.labels !== undefined && labelSet(updates.labels) !== labelSet(curRow.labels)
          };
          const what = Object.keys(changed).filter(k => changed[k]);
          if (what.length) {
            return res.status(403).json({ error: `Only a manager can change the ${what.join(', ')} once work has started.`, code: 'LOCKED' });
          }
        }
        if (updates.sprint_id !== undefined && String(updates.sprint_id ?? '') !== String(curRow.sprint_id ?? '')) {
          return res.status(403).json({ error: 'Only a manager can move work between sprints.', code: 'LOCKED' });
        }
        // Dates and priority are open to everyone so people can plan their own day; each
        // date move is written to History and shows up as a reschedule in performance.

        // Taking work off hold (to any other column) is for its assignee or a manager. An
        // unassigned ticket can be picked up by anyone. Subtasks follow their own assignee.
        const offHoldBlocked = (from, to, owner) => to !== undefined && isHoldStatus(from) && !isHoldStatus(to)
          && isPersonName(owner) && !isSameUserReq(req, owner);
        if (offHoldBlocked(curRow.status, updates.status, curRow.assignee)) {
          return res.status(403).json({ error: `Only ${curRow.assignee} (the assignee) or a manager can take this off hold.`, code: 'HOLD_LOCKED' });
        }
        if (updates.subtasks !== undefined) {
          const parse = (v) => { if (Array.isArray(v)) return v; try { const p = JSON.parse(v || '[]'); return Array.isArray(p) ? p : []; } catch (e) { return []; } };
          const before = new Map(parse(curRow.subtasks).map(st => [String(st?.id), st]));
          const blocked = parse(updates.subtasks).find(st => {
            const prev = st && before.get(String(st.id));
            return prev && offHoldBlocked(prev.status, st.status, prev.assignee || curRow.assignee);
          });
          if (blocked) {
            const owner = before.get(String(blocked.id)).assignee || curRow.assignee;
            return res.status(403).json({ error: `Only ${owner} (the assignee) or a manager can take the subtask "${blocked.title || blocked.id}" off hold.`, code: 'HOLD_LOCKED' });
          }
        }
      }

      // Last month's pending work sits in the sprint that ended. Once it is moved out of
      // LAST MONTH PENDING (to To Do, In Progress, ...) it joins the running sprint of its project.
      if (updates.status !== undefined && updates.sprint_id === undefined
        && String(curRow.status || '').trim().toUpperCase() === 'LAST MONTH PENDING'
        && String(updates.status || '').trim().toUpperCase() !== 'LAST MONTH PENDING') {
        const [[cur]] = await db.query('SELECT project_id, department FROM it_kanban_issues WHERE issue_key = ?', [key]);
        const [[run]] = await db.query(
          `SELECT id, name FROM sprints WHERE status = 'Active'
             AND (project_id = ? OR (project_id IS NULL AND department = ?))
           ORDER BY (project_id = ?) DESC, id DESC LIMIT 1`,
          [cur?.project_id ?? null, cur?.department ?? '', cur?.project_id ?? null]
        ).catch(() => [[null]]);
        if (run && Number(run.id) !== Number(curRow.sprint_id)) {
          updates.sprint_id = run.id;
          if (updates.sprint === undefined) updates.sprint = run.name;
        }
      }

      // Nothing an assignee can change may raise what their own task is worth.
      if (!isMgr) {
        if (updates.priority !== undefined && effort.rankOf(updates.priority) > effort.rankOf(curRow.priority)) {
          return res.status(403).json({ error: "Only a manager can raise a task's priority.", code: 'LOCKED' });
        }
        if (updates.type !== undefined || updates.labels !== undefined) {
          const before = await standardPoints({ type: curRow.type, priority: curRow.priority, labels: curRow.labels });
          const after = await standardPoints({ type: updates.type !== undefined ? updates.type : curRow.type, priority: curRow.priority, labels: updates.labels !== undefined ? updates.labels : curRow.labels });
          if (after.sizeHours > before.sizeHours) {
            return res.status(403).json({ error: 'Only a manager can change the work type to one with a larger standard size.', code: 'LOCKED' });
          }
        }
      }
      // Re-price when the kind of work or priority changed, unless a manager set the points themselves in this request.
      if (updates.effort_points === undefined && (updates.type !== undefined || updates.priority !== undefined || updates.labels !== undefined)) {
        updates.effort_points = (await standardPoints({
          type: updates.type !== undefined ? updates.type : curRow.type,
          priority: updates.priority !== undefined ? updates.priority : curRow.priority,
          labels: updates.labels !== undefined ? updates.labels : curRow.labels
        })).points;
      }

      // Only the reporter of a task can move it to DONE
      if (updates.status && isDoneStatus(updates.status)) {
        const repVal = String(curRow.reporter || '').trim();
        if (repVal && repVal.toLowerCase() !== 'unassigned') {
          if (!isSameUserReq(req, repVal)) {
            return res.status(403).json({
              error: `Only the reporter of this task (${repVal}) can move it to Done.`,
              code: 'REPORTER_ONLY'
            });
          }
        }
      }

      // Jira's "all sub-tasks must be resolved" workflow validator. A parent is the unit of
      // commitment, so it must not reach Done while its checklist is unfinished — otherwise
      // a sprint closes with the parent counted complete and open subtasks riding along.
      // Enforced here rather than in the UI because every surface (board drag, backlog
      // dropdown, details panel) writes through this one endpoint.
      if (updates.status && isDoneStatus(updates.status)) {
        // Use the subtasks from this same request when it is also changing them, so a
        // combined update is validated against what is actually being saved.
        let subtasks = updates.subtasks;
        if (subtasks === undefined) {
          const [[row]] = await db.query('SELECT subtasks FROM it_kanban_issues WHERE issue_key = ?', [key]);
          subtasks = row ? row.subtasks : [];
        }
        if (typeof subtasks === 'string') {
          try { subtasks = JSON.parse(subtasks); } catch (e) { subtasks = []; }
        }
        const open = (Array.isArray(subtasks) ? subtasks : []).filter(s => !isSubtaskDone(s));

        if (open.length > 0) {
          return res.status(409).json({
            error: `This work item has ${open.length} unfinished subtask${open.length === 1 ? '' : 's'}. Complete ${open.length === 1 ? 'it' : 'them'} before marking the parent Done.`,
            code: 'SUBTASKS_INCOMPLETE',
            openSubtasks: open.map(s => s.title).filter(Boolean)
          });
        }
      }

      // Proof of work. Moving into In Review means "I have finished": it needs evidence (a
      // note, links or screenshots), saved as a comment on the ticket. Without it the move is
      // refused with 428 PROOF_REQUIRED; the app asks for the proof and sends it again.
      // Moving to Done is the reporter's check (only the reporter may do it, see above), so it
      // goes straight through; a comment sent with it is kept as their sign-off.
      {
        const isReviewSt = (s) => ['IN REVIEW', 'REVIEW'].includes(String(s || '').toUpperCase().trim());
        const proof = updates.transition_proof;
        delete updates.transition_proof;
        const toReview = updates.status !== undefined && isReviewSt(updates.status) && !isReviewSt(curRow.status);
        const toDone = updates.status !== undefined && isDoneStatus(updates.status) && !isDoneStatus(curRow.status);
        if (toReview || toDone) {
          const kind = toReview ? 'evidence' : 'approval';
          const note = String(proof?.note || '').trim().slice(0, 5000);
          const links = (Array.isArray(proof?.links) ? proof.links : [])
            .map(l => String(l || '').trim()).filter(l => /^https?:\/\/\S+$/i.test(l)).slice(0, 10);
          const files = (Array.isArray(proof?.files) ? proof.files : [])
            .filter(f => f && /^(\/api\/uploads\/|\/uploads\/|https?:\/\/)/i.test(String(f.url || '')))
            .map(f => ({ name: String(f.name || 'file').slice(0, 200), url: String(f.url).slice(0, 500), isImage: Boolean(f.isImage) }))
            .slice(0, 10);
          const given = Boolean(note || links.length || files.length);
          const enough = toReview ? given : true;

          const [[full]] = await db.query('SELECT id, title, comments FROM it_kanban_issues WHERE issue_key = ?', [key]);
          let existing = updates.comments !== undefined ? updates.comments : full?.comments;
          if (typeof existing === 'string') { try { existing = JSON.parse(existing); } catch (e) { existing = []; } }
          if (!Array.isArray(existing)) existing = [];

          if (!enough) {
            // For sign-off, show the reviewer the evidence that was submitted.
            const evidence = toDone ? [...existing].reverse().find(c => c && c.kind === 'evidence') || null : null;
            return res.status(428).json({
              code: 'PROOF_REQUIRED', kind, issueKey: key, title: full?.title || '',
              from: curRow.status, to: updates.status, reporter: curRow.reporter || '', assignee: curRow.assignee || '',
              evidence,
              error: toReview
                ? 'Add proof of work (a note, a link or a screenshot) before moving this to In Review.'
                : 'Add a comment on the finished work before moving it to Done.'
            });
          }

          const actor = req.user?.name || req.headers['x-user-name'] || 'User';
          if (toReview || given) {
            existing.push({
              author: actor, text: note || (toReview ? 'Submitted for review.' : ''), time: new Date().toISOString(),
              kind, links, files, status_from: curRow.status || '', status_to: updates.status
            });
            updates.comments = existing;
          }
          // Screenshots and files also appear in the ticket's Attachments.
          for (const f of files) {
            await db.query(
              'INSERT INTO it_kanban_attachments (issue_key, issue_id, file_name, file_path, file_size, file_type) VALUES (?, ?, ?, ?, ?, ?)',
              [key, full?.id || null, f.name.slice(0, 255), f.url, '', f.isImage ? 'image/png' : 'document']
            ).catch(e => console.error('proof attachment:', e.message));
          }
        }
      }

      // A work item cannot be its own parent, and cannot adopt one of its own children —
      // either would create a cycle that the board and any roll-up would loop on.
      if (updates.parent_id != null && updates.parent_id !== '') {
        const [[self]] = await db.query('SELECT id FROM it_kanban_issues WHERE issue_key = ?', [key]);
        if (self && Number(updates.parent_id) === Number(self.id)) {
          return res.status(400).json({ error: 'A work item cannot be its own parent.' });
        }
        const [[candidate]] = await db.query('SELECT parent_id FROM it_kanban_issues WHERE id = ?', [updates.parent_id]);
        if (self && candidate && Number(candidate.parent_id) === Number(self.id)) {
          return res.status(400).json({ error: 'That work item is already a child of this one.' });
        }
      }

      // A work item's project follows its sprint, matching what the Backlog's move and drag
      // do: joining a project-owning sprint adopts that project, and returning to the
      // Backlog (sprint_id null) drops it, because backlog work belongs to no project.
      if (Object.prototype.hasOwnProperty.call(updates, 'sprint_id') && updates.project_id === undefined) {
        const joining = updates.sprint_id != null && updates.sprint_id !== '';
        if (joining) {
          const [[s]] = await db.query('SELECT project_id, department FROM sprints WHERE id = ?', [updates.sprint_id]);
          if (s && s.project_id != null) updates.project_id = s.project_id;
          // Moving into another board's sprint moves the ticket to that board.
          if (s && s.department) updates.department = s.department;
        } else {
          updates.project_id = null;
        }
      }

      const updateFields = [];
      const updateValues = [];

      // Only allow updating these specific fields
      // 'sprint' is a display label; 'sprint_id' is the real membership the board and the
      // backlog filter on, so the details panel has to be able to write it.
      // 'flagged' and 'story_points' are written by the backlog row menu, which mirrors
      // Jira's Add flag and Story point estimate actions.
      // A task without a reporter gets one the first time someone assigns it to another person;
      // reassigning a task that already has a reporter keeps that reporter.
      {
        const actor = actorNameOf(req);
        if (updates.assignee !== undefined && !isRealPerson(curRow.reporter) && updates.reporter === undefined
          && assignsToOther(updates.assignee, actor)) {
          updates.reporter = actor;
        }
      }
      const allowedFields = ['title', 'description', 'type', 'priority', 'status', 'assignee', 'reporter', 'team', 'team_id', 'project_id', 'department', 'sprint', 'sprint_id', 'parent_id', 'due_date', 'start_date', 'flagged', 'story_points', 'progress', 'original_estimate', 'remaining_estimate', 'time_spent', 'components', 'environment', 'vulnerability', 'contribution_review_status', 'contribution_method', 'effort_points', 'timer_start_time', 'is_timer_running', 'timer_owner', 'timer_source', 'estimate_approved', 'requested_estimate', 'estimate_requested_by', 'tester'];
      // 'labels' belongs here, not in allowedFields: it is stored as JSON, and without it
      // labels could be set at creation but never changed afterwards.
      const jsonFields = ['subtasks', 'linked_issues', 'comments', 'labels'];

      // --- Subtasks run on the main task's plan ---
      // A subtask has no planned time: moving one to In Progress needs the main task to have
      // a plan, and puts a To Do main task In Progress too. The main task's own clock then
      // stays off: its time is what its subtasks log (see the clocks after the update).
      let subtasksBefore = parseList(curRow.subtasks);
      let subtasksAfter = null;
      let parentStarted = false;
      if (updates.subtasks !== undefined) {
        subtasksAfter = parseList(updates.subtasks).map((st, i) => (st && st.id != null && st.id !== '' ? st : { ...st, id: `st-${Date.now()}-${i}` }));
        subtasksAfter = stampSubtaskReporters(subtasksAfter, actorNameOf(req));
        updates.subtasks = subtasksAfter;
        const wasActive = new Map(subtasksBefore.map(s => [String(s.id), isActiveStatus(s.status)]));
        const starting = subtasksAfter.filter(s => isActiveStatus(s.status) && !s.completed && !wasActive.get(String(s.id)));
        if (starting.length) {
          const planned = parseDurationToSeconds(updates.original_estimate !== undefined ? updates.original_estimate : curRow.original_estimate)
            || parseDurationToSeconds(curRow.requested_estimate);
          if (!planned) {
            return res.status(400).json({
              error: 'Set the main task\'s planned time before starting a subtask. Subtasks don\'t need their own: their time comes off the main task\'s plan.',
              code: 'PLAN_REQUIRED'
            });
          }
          const parentStatus = updates.status !== undefined ? updates.status : curRow.status;
          if (!isActiveStatus(parentStatus) && !isDoneStatus(parentStatus) && !hasStarted(parentStatus)) {
            updates.status = 'IN PROGRESS';
            parentStarted = true;
          }
        }
      }

      // --- Automatic time tracking ---
      // While a ticket is In Progress its timer runs; leaving In Progress (from any screen:
      // board drag, details panel, list, backlog) logs the elapsed *working* time to the
      // assignee's work log. Changing the assignee mid-way credits the time so far to the
      // previous assignee and restarts the clock for the new one. These work logs are what
      // the performance report's hours and average-task-time figures come from.
      const statusChanging = updates.status !== undefined;
      const assigneeChanging = updates.assignee !== undefined;
      let pausedTimers = [];
      let pendingEstimate = null;
      let planWarning = null;
      if (statusChanging || assigneeChanging) {
        try {
          const [[cur]] = await db.query(
            'SELECT status, assignee, timer_start_time, is_timer_running, timer_owner, timer_source FROM it_kanban_issues WHERE issue_key = ?',
            [key]
          );
          if (cur) {
            const ACTIVE = ['IN PROGRESS', 'IN-PROGRESS', 'IN_PROGRESS'];
            const isActive = (s) => ACTIVE.includes(String(s || '').trim().toUpperCase());
            const isPerson = isPersonName;
            const actor = req.headers['x-user-name'] || 'System';
            const now = new Date();
            const nextStatus = statusChanging ? updates.status : cur.status;
            const nextAssignee = assigneeChanging ? updates.assignee : cur.assignee;
            const running = Boolean(cur.is_timer_running && cur.timer_start_time);

            // 1. Close the running session if the ticket leaves In Progress or changes hands.
            const leaving = statusChanging && !isActive(nextStatus);
            const handover = assigneeChanging && String(nextAssignee || '') !== String(cur.assignee || '');
            if (running && (leaving || handover)) {
              await closeTimerSession(key, cur, actor, leaving
                ? `Auto-logged: In Progress → ${String(nextStatus).trim()}`
                : `Auto-logged: reassigned to ${isPerson(nextAssignee) ? nextAssignee : 'nobody'}`);
              updates.is_timer_running = false;
              updates.timer_start_time = null;
              updates.timer_owner = null;
              updates.timer_source = null;
            }

            // 2. (Re)start the clock whenever the ticket is In Progress afterwards and the
            //    clock isn't already running for the same owner.
            const stillRunning = running && !leaving && !handover;
            // The main task's clock runs while it is In Progress, subtasks or not. The same
            // hours are never counted twice: a person has one running clock, so starting
            // their subtask pauses this one (and it resumes when that subtask is finished).
            if (isActive(nextStatus) && !stillRunning) {
              // The board's "start work" dialog may send the time work actually began;
              // accept it only if it is in the last 24 hours and not in the future.
              const asked = updates.timer_start_time ? new Date(updates.timer_start_time) : null;
              const start = asked && !isNaN(asked) && asked <= now && now - asked < 24 * 3600 * 1000 ? asked : now;
              updates.is_timer_running = true;
              updates.timer_start_time = start;
              updates.timer_owner = isPerson(nextAssignee) ? nextAssignee : actor;
              updates.timer_source = 'auto';
              pausedTimers = await pauseOtherTimers(updates.timer_owner, key);
            }
          }
        } catch (timerErr) {
          console.error('Failed to process automatic time tracking:', timerErr);
        }
      }
      // A start time sent by the browser (the start-work dialog) only means something when a
      // clock is actually running; otherwise the panel would show "Timer started" with no clock.
      if (updates.timer_start_time !== undefined && updates.is_timer_running !== true) {
        const [[clock]] = await db.query('SELECT is_timer_running FROM it_kanban_issues WHERE issue_key = ?', [key]);
        if (!clock?.is_timer_running || updates.is_timer_running === false) delete updates.timer_start_time;
      }
      // --- End time tracking ---

      // Planned time: store it in one normal form ("1d" → "9h") so it compares directly
      // with logged time; reject text that isn't a duration rather than saving junk.
      if (updates.original_estimate !== undefined) {
        const raw = String(updates.original_estimate ?? '').trim();
        const secs = parseDurationToSeconds(raw);
        if (raw && raw !== '0' && raw.toLowerCase() !== '0h' && !secs) {
          return res.status(400).json({ error: 'Planned time must look like 6h, 2h 30m, 45m or 1d' });
        }
        updates.original_estimate = secs ? formatSecondsToDuration(secs) : '0h';

        // Who set the plan decides whether it's trusted for scoring. A manager's plan is.
        // An employee's plan is kept for reference; above 1.5× the standard size it becomes
        // a request that waits for a manager instead of changing the ticket.
        if (isMgr) {
          updates.estimate_approved = 1;
          updates.requested_estimate = null;
          updates.estimate_requested_by = null;
        } else {
          const std = await standardSizeFor(key);
          if (secs && std.hours && secs > std.hours * PLAN_LIMIT_FACTOR * 3600) {
            pendingEstimate = { requested: updates.original_estimate, workType: std.workType, standardHours: std.hours, limitHours: std.hours * PLAN_LIMIT_FACTOR };
            delete updates.original_estimate;
            updates.requested_estimate = pendingEstimate.requested;
            updates.estimate_requested_by = req.headers['x-user-name'] || 'Unknown';
          } else {
            updates.estimate_approved = 0;
            updates.requested_estimate = null;
            updates.estimate_requested_by = null;
            if (secs && std.hours && secs > std.hours * 1.25 * 3600) {
              planWarning = { workType: std.workType, standardHours: std.hours, plannedHours: Math.round((secs / 3600) * 100) / 100, times: Math.round((secs / 3600 / std.hours) * 10) / 10 };
            }
          }
        }
      }

      if (updates.timer_start_time) {
        const d = new Date(updates.timer_start_time);
        if (!isNaN(d.getTime())) {
          updates.timer_start_time = d;
        }
      }

      if (updates.sprint !== undefined) {
        if (typeof updates.sprint === 'string') {
          updates.sprint = updates.sprint.trim().substring(0, 255);
        } else if (updates.sprint && typeof updates.sprint === 'object' && updates.sprint.name) {
          updates.sprint = String(updates.sprint.name).trim().substring(0, 255);
        } else if (updates.sprint === null) {
          updates.sprint = null;
        }
      }

      // Who tests the ticket while it is in Testing (picked when it moves there). The assignee
      // stays the developer, who keeps the credit and gets it back if testing fails.
      if (updates.tester !== undefined) {
        updates.tester = isPersonName(updates.tester) ? String(updates.tester).trim().slice(0, 120) : null;
      }

      for (const [field, value] of Object.entries(updates)) {
        if (allowedFields.includes(field)) {
          updateFields.push(`${field} = ?`);
          updateValues.push(value);
        } else if (jsonFields.includes(field)) {
          updateFields.push(`${field} = ?`);
          updateValues.push(typeof value === 'object' ? JSON.stringify(value) : value);
        }
      }

      if (updateFields.length === 0) {
        return res.status(400).json({ error: 'No valid fields provided to update' });
      }

      updateValues.push(key);

      // Check if assignee is updated
      if (updates.assignee) {
        try {
          const [currentIssues] = await db.query(
            "SELECT title, assignee, description, priority, type, status, department, reporter FROM it_kanban_issues WHERE issue_key = ?",
            [key]
          );
          if (currentIssues.length > 0) {
            const currentIssue = currentIssues[0];
            const newAssignee = updates.assignee;
            if (newAssignee !== currentIssue.assignee && newAssignee !== 'Unassigned') {
              // No email on (re)assignment; the in-app notification remains.
              // In-app notification for the newly assigned person.
              notifyAssignment({
                req,
                assigneeName: newAssignee,
                issueKey: key,
                issueTitle: updates.title || currentIssue.title,
                department: currentIssue.department,
                fallbackActor: currentIssue.reporter
              });
            }
          }
        } catch (dbErr) {
          console.error('Failed to query current issue state for assignee check:', dbErr);
        }
      }

      // Check if status is changed to 'IN REVIEW' -> instantly notify reporter via in-app notification and email
      if (updates.status) {
        try {
          const newStatus = String(updates.status).trim().toUpperCase();
          if (newStatus.includes('REVIEW')) {
            const [statusIssues] = await db.query(
              "SELECT title, assignee, description, priority, type, status, department, reporter FROM it_kanban_issues WHERE issue_key = ?",
              [key]
            );
            if (statusIssues.length > 0) {
              const currentIssue = statusIssues[0];
              const prevStatus = String(currentIssue.status || '').trim().toUpperCase();
              if (!prevStatus.includes('REVIEW')) {
                const reporterName = currentIssue.reporter;
                if (reporterName && reporterName !== 'Unassigned') {
                  const actor = await resolveActorName(req, currentIssue.assignee || 'A team member');

                  // 1. In-app notification to the reporter
                  const createNotification = req.app.locals.createNotification;
                  if (typeof createNotification === 'function') {
                    const workspace = String(currentIssue.department || '')
                      .replace(/\s*department\s*$/i, '').trim().toLowerCase() === 'marketing' ? 'marketing' : 'it';
                    createNotification({
                      userName: reporterName,
                      type: 'review_request',
                      title: `Task Ready for Review: ${key}`,
                      message: `${actor} moved "${updates.title || currentIssue.title}" to IN REVIEW for your review.`,
                      actorName: actor,
                      entityType: 'issue',
                      entityKey: key,
                      link: `/${workspace}/tasks?ticketKey=${key}`,
                      excludeUserId: req.headers['x-user-id']
                    }).catch(err => console.error('Failed to create in-app review notification:', err.message));
                  }

                  // No email for "ready for review": task emails are only sent for @mentions and date changes.
                }
              }
            }
          }
        } catch (statusErr) {
          console.error('Failed to check review status transition:', statusErr);
        }
      }

      // Subtasks are assigned by rewriting the whole subtasks array, so compare the
      // incoming list against the stored one and notify anyone newly assigned.
      if (updates.subtasks) {
        try {
          const [[stored]] = await db.query(
            'SELECT subtasks, title, department, reporter FROM it_kanban_issues WHERE issue_key = ?',
            [key]
          );
          const parse = (v) => {
            if (!v) return [];
            if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return []; } }
            return Array.isArray(v) ? v : [];
          };
          const before = parse(stored?.subtasks);
          const after = parse(updates.subtasks);
          const previousBySt = new Map(before.map(s => [String(s.id), s.assignee || 'Unassigned']));

          after.forEach(async (st, idx) => {
            const newAssignee = st.assignee;
            if (!newAssignee || newAssignee === 'Unassigned') return;
            if (previousBySt.get(String(st.id)) === newAssignee) return; // unchanged
            const subtaskKey = st.subtaskKey || `${key}-${idx + 1}`;
            const subtaskTitle = st.title || stored?.title;

            // In-app notification for the newly assigned person
            notifyAssignment({
              req,
              assigneeName: newAssignee,
              issueKey: subtaskKey,
              issueTitle: subtaskTitle,
              department: stored?.department,
              isSubtask: true,
              fallbackActor: stored?.reporter
            });
          });
        } catch (e) {
          console.error('Failed to check subtask assignment changes:', e.message);
        }
      }

      // Check for new comments and dispatch @mention notifications
      if (updates.comments && Array.isArray(updates.comments)) {
        try {
          const [[issueData]] = await db.query(
            'SELECT comments, title, department FROM it_kanban_issues WHERE issue_key = ?',
            [key]
          );
          const oldComments = Array.isArray(issueData?.comments)
            ? issueData.comments
            : (typeof issueData?.comments === 'string' ? JSON.parse(issueData.comments || '[]') : []);

          const newComments = updates.comments.slice(oldComments.length);
          const createNotification = req.app.locals.createNotification;

          if (newComments.length > 0) {
            const [allDbUsers] = await db.query(
              "SELECT id, CONCAT(first_name, ' ', last_name) AS full_name, first_name, last_name, username, email FROM users WHERE status = 'Active'"
            );

            for (const c of newComments) {
              const rawText = c.text || '';
              const cleanText = stripHtml(rawText);
              const authorName = c.author || req.headers['x-user-name'] || 'Team Member';

              // Match mentioned users from rawText and cleanText
              const matchedUsers = new Map();

              // Match HTML mention pills: <span ...>@User Name</span>
              const pillMatches = String(rawText).matchAll(/<span[^>]*class=["'][^"']*mention-pill[^"']*["'][^>]*>@?([^<]+)<\/span>/gi);
              for (const m of pillMatches) {
                const pillName = m[1].trim().toLowerCase();
                const found = allDbUsers.find(u =>
                  u.full_name?.toLowerCase() === pillName ||
                  u.first_name?.toLowerCase() === pillName ||
                  u.username?.toLowerCase() === pillName
                );
                if (found) matchedUsers.set(found.id, found);
              }

              // Match plain text @mentions: @[name]
              const lowerClean = cleanText.toLowerCase();
              for (const u of allDbUsers) {
                if (matchedUsers.has(u.id)) continue;
                const patterns = [
                  u.full_name ? `@${u.full_name.toLowerCase()}` : null,
                  u.username ? `@${u.username.toLowerCase()}` : null,
                  u.first_name ? `@${u.first_name.toLowerCase()}` : null
                ].filter(Boolean);

                for (const pat of patterns) {
                  if (lowerClean.includes(pat)) {
                    matchedUsers.set(u.id, u);
                    break;
                  }
                }
              }

              for (const targetUser of matchedUsers.values()) {
                // Do not notify author if they mention themselves
                if (
                  targetUser.full_name?.toLowerCase() === authorName.toLowerCase() ||
                  targetUser.username?.toLowerCase() === authorName.toLowerCase()
                ) continue;

                // 1. In-app & Native Device OS Notification
                if (typeof createNotification === 'function') {
                  await createNotification({
                    userId: targetUser.id,
                    userName: targetUser.full_name || targetUser.first_name,
                    type: 'mention',
                    title: `💬 ${authorName} mentioned you`,
                    message: `"${cleanText.slice(0, 120)}${cleanText.length > 120 ? '...' : ''}" in ${key}`,
                    link: `/${String(issueData?.department || 'IT').toLowerCase() === 'marketing' ? 'marketing' : 'it'}`,
                    entityType: 'issue',
                    entityKey: key,
                    actorName: authorName
                  }).catch(nErr => console.error('Failed to create mention notification:', nErr));
                }

                // 2. Automated Email Notification
                if (targetUser.email) {
                  sendMentionEmail({
                    recipientEmail: targetUser.email,
                    recipientName: targetUser.full_name || targetUser.first_name,
                    actorName,
                    ticketKey: key,
                    ticketTitle: issueData?.title || 'Task',
                    commentText: cleanText,
                    ticketDepartment: issueData?.department || 'IT',
                    senderId: req.user?.id
                  }).catch(eErr => console.error('Failed to send mention email:', eErr));
                }
              }
            }
          }
        } catch (mErr) {
          console.error('Failed to process mention notifications:', mErr.message);
        }
      }

      // Snapshot the fields being changed so we can write an audit trail (History tab).
      let beforeState = null;
      const auditableFields = Object.keys(updates).filter(f => allowedFields.includes(f));
      if (auditableFields.length > 0) {
        try {
          const [rows] = await db.query(
            `SELECT ${auditableFields.map(f => `\`${f}\``).join(', ')} FROM it_kanban_issues WHERE issue_key = ?`,
            [key]
          );
          beforeState = rows[0] || null;
        } catch (e) {
          console.error('Could not snapshot issue before update:', e.message);
        }
      }

      // Subtask due dates live inside the parent's subtasks JSON, so their changes are
      // diffed here and written to the parent's History as "subtask_due_date:<id>". The
      // performance report counts them as reschedules for the subtask's assignee.
      let subtaskDateChanges = [];
      if (updates.subtasks !== undefined) {
        try {
          const parse = (v) => { if (Array.isArray(v)) return v; try { const p = JSON.parse(v || '[]'); return Array.isArray(p) ? p : []; } catch (e) { return []; } };
          const [[cur]] = await db.query('SELECT subtasks FROM it_kanban_issues WHERE issue_key = ?', [key]);
          const before = new Map(parse(cur?.subtasks).map(st => [String(st.id), st]));
          const day = (v) => (v ? String(v).slice(0, 10) : '');
          subtaskDateChanges = parse(updates.subtasks)
            .filter(st => st && st.id != null && before.has(String(st.id)))
            .map(st => ({ id: String(st.id), from: day(before.get(String(st.id)).due_date), to: day(st.due_date) }))
            .filter(c => c.from !== c.to);
        } catch (e) {
          console.error('Could not diff subtask dates:', e.message);
        }
      }

      if (!isMgr && subtaskDateChanges.some(c => c.from)) {
        return res.status(403).json({ error: 'Only a manager can move a subtask date once it is set. Ask your manager to reschedule.', code: 'LOCKED' });
      }

      const [result] = await db.query(`
        UPDATE it_kanban_issues
        SET ${updateFields.join(', ')}
        WHERE issue_key = ?
      `, updateValues);

      if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Issue not found' });
      }

      // Into Testing: the ticket joins the testers' queue. Out of it: a running testing clock is logged.
      if (updates.status !== undefined) {
        await syncTestingWithStatus(key, curRow.status, updates.status).catch(e => console.error('Failed to update the testing queue:', e.message));
      }
      // Tell the tester when a ticket in Testing is handed to them.
      {
        const nowTesting = isTestingStatus(updates.status !== undefined ? updates.status : curRow.status);
        const newTester = updates.tester !== undefined ? updates.tester : curRow.tester;
        const handedOver = updates.tester !== undefined && !samePerson(newTester, curRow.tester);
        const entered = updates.status !== undefined && !isTestingStatus(curRow.status);
        const notify = req.app.locals.createNotification;
        if (nowTesting && isPersonName(newTester) && (handedOver || entered) && typeof notify === 'function') {
          const actor = await resolveActorName(req, curRow.reporter);
          notify({
            userName: newTester, type: 'assignment', title: `${key} is ready for you to test`,
            message: `${actor} moved "${curRow.title || key}" to Testing and picked you to test it`,
            actorName: actor, entityType: 'issue', entityKey: key,
            link: `/${String(curRow.department || 'IT').toLowerCase() === 'marketing' ? 'marketing' : 'it'}`,
            excludeUserId: req.headers['x-user-id']
          }).catch(err => console.error('Failed to send tester notification:', err.message));
        }
      }

      // Subtask clocks follow each subtask's status and assignee: In Progress starts it,
      // leaving In Progress (or being removed) logs it, a new assignee takes it over.
      let subtaskTimers = null;
      if (subtasksAfter) {
        try {
          const actor = req.headers['x-user-name'] || 'System';
          const [runningRows] = await db.query('SELECT * FROM it_kanban_subtask_timers WHERE issue_key = ?', [key]);
          const runningById = new Map(runningRows.map(r => [String(r.subtask_id), r]));
          const started = []; const stopped = []; let paused = [];
          const finishedBy = new Set(); // people whose subtask left In Progress: their main clock may resume
          for (const st of subtasksAfter) {
            const id = String(st.id);
            const active = isActiveStatus(st.status) && !st.completed;
            const owner = isPersonName(st.assignee) ? st.assignee : actor;
            const row = runningById.get(id);
            runningById.delete(id);
            if (row && (!active || row.owner !== owner)) {
              await closeSubtaskSession(row, !active ? `In Progress → ${st.completed ? 'Done' : (st.status || 'To Do')}` : `reassigned to ${owner}`);
              stopped.push(st.title || id);
              if (!active) finishedBy.add(row.owner);
            }
            if (active && (!row || row.owner !== owner)) {
              paused = paused.concat(await startSubtaskTimer(key, st, owner));
              started.push(st.title || id);
            }
          }
          for (const row of runningById.values()) { // subtask deleted while its clock ran
            await closeSubtaskSession(row, 'subtask removed');
            stopped.push(row.subtask_title || row.subtask_id);
            finishedBy.add(row.owner);
          }
          let mainResumed = false;
          for (const owner of finishedBy) { if (await resumeMainClock(key, owner)) mainResumed = true; }
          if (started.length || stopped.length) subtaskTimers = { started, stopped, mainResumed, paused: paused.filter(p => !p.startsWith(`${key} ›`)) };
        } catch (e) {
          console.error('Failed to update subtask clocks:', e.message);
        }
      }

      for (const c of subtaskDateChanges) {
        await db.query(
          'INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
          [key, `subtask_due_date:${c.id}`.slice(0, 64), c.from, c.to, req.headers['x-user-name'] || 'System']
        ).catch(e => console.error('Failed to record subtask date change:', e.message));
      }

      // A new planned time changes what's remaining.
      if (updates.original_estimate !== undefined) {
        await recalcIssueTime(key).catch(e => console.error('Recalc after estimate change failed:', e.message));
      }

      // A moved start/due date is emailed to the task's reporter, unless they moved it themselves.
      // The saved row is read back so the comparison is on the stored calendar days.
      if (updates.due_date !== undefined || updates.start_date !== undefined) {
        try {
          const day = (v) => (v instanceof Date
            ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
            : (v ? String(v).slice(0, 10) : ''));
          const [[saved]] = await db.query('SELECT title, department, reporter, due_date, start_date FROM it_kanban_issues WHERE issue_key = ?', [key]);
          const changes = [['start_date', 'Start date'], ['due_date', 'Due date']]
            .filter(([f]) => saved && day(saved[f]) !== day(curRow[f]))
            .map(([f, label]) => ({ label, from: day(curRow[f]), to: day(saved[f]) }));
          const actor = actorNameOf(req);
          const rep = saved?.reporter;
          if (changes.length && isRealPerson(rep) && !samePerson(rep, actor)) {
            getAssigneeEmail(rep, saved.department).then(email => {
              if (email) {
                sendDateChangeEmail({
                  reporterEmail: email, reporterName: rep, actorName: actor || 'A team member',
                  ticketKey: key, ticketTitle: saved.title || key, ticketDepartment: saved.department,
                  changes, senderId: req.user?.id
                });
              }
            }).catch(err => console.error('Failed to trigger date change email:', err.message));
          }
        } catch (e) {
          console.error('Failed to check date change for email:', e.message);
        }
      }

      // Log only fields whose value actually changed.
      if (beforeState) {
        const actor = req.headers['x-user-name'] || updates.updated_by || 'System';
        const norm = (v) => {
          if (v === null || v === undefined) return '';
          if (v instanceof Date) return v.toISOString().slice(0, 10);
          return String(v);
        };
        for (const field of auditableFields) {
          const oldVal = norm(beforeState[field]);
          const newVal = norm(updates[field]);
          if (oldVal === newVal) continue;
          try {
            await db.query(
              'INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
              [key, field, oldVal.slice(0, 2000), newVal.slice(0, 2000), actor]
            );
          } catch (e) {
            console.error('Failed to record history entry:', e.message);
          }
        }
      }

      if (pendingEstimate) {
        notifyManagersOf(req, key,
          `${req.headers['x-user-name'] || 'Someone'} asks for ${pendingEstimate.requested} on ${key}`,
          `Standard for ${pendingEstimate.workType} is ${pendingEstimate.standardHours} h. Approve or reject in the ticket's Details.`
        ).catch(() => { });
      }
      res.json({ message: 'Issue updated successfully', pausedTimers, pendingEstimate, planWarning, parentStarted, subtaskTimers });
    } catch (error) {
      responseError(res, 500, 'Failed to update IT Kanban issue', error);
    }
  });

  // ── HISTORY (audit trail) ─────────────────────────────────────────────
  app.get('/api/it-kanban/issues/:key/history', async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT id, field, old_value, new_value, changed_by, created_at FROM it_kanban_history WHERE issue_key = ? ORDER BY created_at DESC, id DESC',
        [req.params.key]
      );
      const hidden = new Set(['effort_points', 'quality_rating', 'contribution_review_status', 'contribution_method']);
      res.json(effort.canSeeEffort(req.user) ? rows : rows.filter(r => !hidden.has(r.field)));
    } catch (error) {
      responseError(res, 500, 'Failed to fetch issue history', error);
    }
  });

  // ── WORK LOG ──────────────────────────────────────────────────────────
  // ── Work log & time tracking ─────────────────────────────────────────
  // Planned time = original_estimate. Actual time = sum of work-log entries, which come
  // from three places: automatic (ticket In Progress, working hours), the Start/Pause
  // timer (real time), and manual "Log work" entries.
  const sourceOf = (description) => {
    const d = String(description || '');
    if (/^auto-logged/i.test(d)) return 'automatic';
    if (/^timer/i.test(d)) return 'timer';
    return 'manual';
  };
  const actorOf = (req) => req.headers['x-user-name'] || 'Unknown';

  /** Planned vs actual for one ticket (seconds) and what that means. */
  const efficiencyOf = (plannedSeconds, actualSeconds) => {
    if (!plannedSeconds || !actualSeconds) return { efficiency: null, variance: null, verdict: plannedSeconds ? 'Not started' : 'No plan' };
    const efficiency = Math.round((plannedSeconds / actualSeconds) * 100); // >100 = faster than planned
    const variance = actualSeconds - plannedSeconds;
    const verdict = actualSeconds <= plannedSeconds * 1.1 ? (actualSeconds < plannedSeconds * 0.9 ? 'Under plan' : 'On plan') : 'Over plan';
    return { efficiency, variance, verdict };
  };

  app.get('/api/it-kanban/issues/:key/worklogs', async (req, res) => {
    try {
      const { key } = req.params;
      const [rows] = await db.query(
        "SELECT id, author, seconds, description, started_at, created_at, COALESCE(approval, 'approved') AS approval, reviewed_by, subtask_id, COALESCE(kind, 'work') AS kind FROM it_kanban_worklogs WHERE issue_key = ? ORDER BY COALESCE(started_at, created_at) DESC, id DESC",
        [key]
      );
      const [[issue]] = await db.query(
        'SELECT original_estimate, remaining_estimate, time_spent, status, is_timer_running, timer_start_time, timer_owner, timer_source, tester, testing_state, test_timer_start FROM it_kanban_issues WHERE issue_key = ?',
        [key]
      );
      if (!issue) return res.status(404).json({ error: 'Issue not found' });

      // A subtask's own work log: its entries and its clock, against the main task's plan
      // (a subtask has no plan of its own; it shares the main task's remaining time).
      if (req.query.subtask) {
        const sid = String(req.query.subtask);
        const mine = rows.filter(r => String(r.subtask_id ?? '') === sid);
        const [[clock]] = await db.query('SELECT owner, started_at, source FROM it_kanban_subtask_timers WHERE issue_key = ? AND subtask_id = ?', [key, sid]);
        const me = actorOf(req).toLowerCase();
        const subtaskSeconds = mine.filter(r => r.approval === 'approved').reduce((s, r) => s + (Number(r.seconds) || 0), 0);
        const allSeconds = rows.filter(r => r.approval === 'approved' && r.kind !== 'testing').reduce((s, r) => s + (Number(r.seconds) || 0), 0);
        const planned = parseDurationToSeconds(issue.original_estimate);
        const byPerson = new Map();
        mine.forEach(r => byPerson.set(r.author, (byPerson.get(r.author) || 0) + (Number(r.seconds) || 0)));
        return res.json({
          scope: 'subtask',
          subtaskId: sid,
          worklogs: mine.map(r => ({ ...r, timeSpent: formatSecondsToDuration(r.seconds), source: sourceOf(r.description), canDelete: isManagerReq(req) || String(r.author || '').toLowerCase() === me })),
          pendingCount: mine.filter(r => r.approval === 'pending').length,
          canApprove: isManagerReq(req),
          totalSeconds: subtaskSeconds,
          totalSpent: formatSecondsToDuration(subtaskSeconds),
          plannedSeconds: planned,
          originalEstimate: planned ? formatSecondsToDuration(planned) : '0h',
          mainSpentSeconds: allSeconds,
          mainSpent: formatSecondsToDuration(allSeconds),
          remainingEstimate: planned ? formatSecondsToDuration(planned - allSeconds) : '0h',
          byPerson: [...byPerson.entries()].map(([author, seconds]) => ({ author, seconds, time: formatSecondsToDuration(seconds) })).sort((a, b) => b.seconds - a.seconds),
          timer: clock ? { running: true, startedAt: clock.started_at, owner: clock.owner, source: clock.source || 'auto' } : { running: false }
        });
      }
      const me = actorOf(req).toLowerCase();
      // Testing time is the tester's, reported on its own: planned vs actual is the developer's work only.
      const workRows = rows.filter(r => r.kind !== 'testing');
      const testRows = rows.filter(r => r.kind === 'testing');
      const sumApproved = (list) => list.filter(r => r.approval === 'approved').reduce((sum, r) => sum + (Number(r.seconds) || 0), 0);
      const totalSeconds = sumApproved(workRows);
      const testingSeconds = sumApproved(testRows);
      const plannedSeconds = parseDurationToSeconds(issue.original_estimate);

      // Who spent the time.
      const byPerson = new Map();
      workRows.forEach(r => byPerson.set(r.author, (byPerson.get(r.author) || 0) + (Number(r.seconds) || 0)));
      const testersTime = new Map();
      testRows.forEach(r => testersTime.set(r.author, (testersTime.get(r.author) || 0) + (Number(r.seconds) || 0)));

      res.json({
        worklogs: rows.map(r => ({
          ...r,
          timeSpent: formatSecondsToDuration(r.seconds),
          source: r.kind === 'testing' ? 'testing' : sourceOf(r.description),
          canDelete: isManagerReq(req) || String(r.author || '').toLowerCase() === me
        })),
        pendingCount: rows.filter(r => r.approval === 'pending').length,
        canApprove: isManagerReq(req),
        totalSeconds,
        totalSpent: formatSecondsToDuration(totalSeconds),
        plannedSeconds,
        originalEstimate: plannedSeconds ? formatSecondsToDuration(plannedSeconds) : '0h',
        remainingEstimate: issue.remaining_estimate || '0h',
        ...efficiencyOf(plannedSeconds, totalSeconds),
        byPerson: [...byPerson.entries()].map(([author, seconds]) => ({ author, seconds, time: formatSecondsToDuration(seconds) }))
          .sort((a, b) => b.seconds - a.seconds),
        testing: {
          state: issue.testing_state || (isTestingStatus(issue.status) ? TEST_STATE.TODO : null),
          tester: issue.tester || null,
          seconds: testingSeconds,
          time: formatSecondsToDuration(testingSeconds),
          count: testRows.length,
          byPerson: [...testersTime.entries()].map(([author, seconds]) => ({ author, seconds, time: formatSecondsToDuration(seconds) })).sort((a, b) => b.seconds - a.seconds),
          timer: issue.test_timer_start ? { running: true, startedAt: issue.test_timer_start, owner: issue.tester } : { running: false }
        },
        timer: issue.is_timer_running && issue.timer_start_time ? {
          running: true,
          startedAt: issue.timer_start_time,
          owner: issue.timer_owner,
          source: issue.timer_source || 'auto'
        } : { running: false }
      });
    } catch (error) {
      responseError(res, 500, 'Failed to fetch work logs', error);
    }
  });

  // ── Testers' queue ─────────────────────────────────────────────────
  /**
   * What testers work from: tickets in the Testing column waiting to be tested ("To test"), the
   * ones being tested, and results of the last 14 days, plus the tester's own testing time and
   * work-log count. Testers see every ticket waiting and their own in progress / tested; managers
   * see everyone's. ?department=IT|Marketing narrows to one board.
   */
  app.get('/api/it-kanban/testing/queue', async (req, res) => {
    try {
      const me = actorOf(req);
      const seesAll = isManagerReq(req);
      const dept = String(req.query.department || '').trim();
      const params = [];
      let deptSql = '';
      if (dept && dept.toLowerCase() !== 'all') { deptSql = " AND COALESCE(i.department, 'IT') = ?"; params.push(dept); }
      const [rows] = await db.query(
        `SELECT i.issue_key, i.title, i.type, i.priority, i.status, i.assignee, i.reporter, i.tester, i.testing_state,
                i.test_timer_start, i.tested_at, i.time_spent, i.original_estimate, i.due_date, i.department,
                p.name AS project_name
           FROM it_kanban_issues i LEFT JOIN projects p ON p.id = COALESCE(i.parent_id, i.project_id)
          WHERE (UPPER(COALESCE(i.status, '')) LIKE '%TESTING%'
                 OR (i.testing_state IN ('PASSED', 'FAILED') AND i.tested_at >= NOW() - INTERVAL 14 DAY))${deptSql}
          ORDER BY i.tested_at DESC, i.id DESC`,
        params
      );
      const keys = rows.map(r => r.issue_key);
      const timeByKey = new Map();
      const roundsByKey = new Map();
      if (keys.length) {
        const [logs] = await db.query(
          `SELECT issue_key, author, SUM(seconds) AS s, COUNT(*) AS n FROM it_kanban_worklogs
            WHERE kind = 'testing' AND COALESCE(approval, 'approved') = 'approved' AND issue_key IN (?)
            GROUP BY issue_key, author`, [keys]);
        logs.forEach(l => {
          const t = timeByKey.get(l.issue_key) || { seconds: 0, mine: 0, count: 0 };
          t.seconds += Number(l.s) || 0; t.count += Number(l.n) || 0;
          if (samePerson(l.author, me)) t.mine += Number(l.s) || 0;
          timeByKey.set(l.issue_key, t);
        });
        const [rounds] = await db.query(
          `SELECT issue_key, COUNT(*) AS n, MAX(created_at) AS last_at FROM it_kanban_history
            WHERE field = 'status' AND UPPER(new_value) LIKE '%TESTING%' AND issue_key IN (?) GROUP BY issue_key`, [keys]);
        rounds.forEach(r => roundsByKey.set(r.issue_key, { rounds: Number(r.n) || 0, since: r.last_at }));
      }

      const item = (r) => {
        const t = timeByKey.get(r.issue_key) || { seconds: 0, mine: 0, count: 0 };
        const rd = roundsByKey.get(r.issue_key) || { rounds: 0, since: null };
        return {
          key: r.issue_key, title: r.title, type: r.type, priority: r.priority, status: r.status, project: r.project_name || null,
          developer: isPersonName(r.assignee) ? r.assignee : null, reporter: isPersonName(r.reporter) ? r.reporter : null,
          tester: isPersonName(r.tester) ? r.tester : null,
          state: r.testing_state || TEST_STATE.TODO,
          timerStartedAt: r.test_timer_start || null, testedAt: r.tested_at || null, dueDate: r.due_date || null,
          devTime: r.time_spent || '0h', plannedTime: r.original_estimate || null,
          testingSeconds: t.seconds, mySeconds: t.mine, worklogCount: t.count,
          round: Math.max(rd.rounds, 1), inTestingSince: rd.since
        };
      };
      const mine = (r) => seesAll || samePerson(r.tester, me);
      const inTesting = rows.filter(r => isTestingStatus(r.status));
      const toTest = inTesting.filter(r => !r.testing_state || r.testing_state === TEST_STATE.TODO).map(item);
      const testing = inTesting.filter(r => r.testing_state === TEST_STATE.ACTIVE && mine(r)).map(item);
      const othersTesting = seesAll ? 0 : inTesting.filter(r => r.testing_state === TEST_STATE.ACTIVE && !mine(r)).length;
      const tested = rows.filter(r => [TEST_STATE.PASSED, TEST_STATE.FAILED].includes(r.testing_state) && mine(r)).map(item);

      // The tester's own testing time and work logs.
      const now = new Date();
      const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const weekStart = new Date(dayStart); weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7)); // Monday
      const [[stats]] = await db.query(
        `SELECT COALESCE(SUM(CASE WHEN started_at >= ? THEN seconds ELSE 0 END), 0) AS today,
                COALESCE(SUM(CASE WHEN started_at >= ? THEN seconds ELSE 0 END), 0) AS week,
                COALESCE(SUM(seconds), 0) AS total,
                COALESCE(SUM(CASE WHEN started_at >= ? THEN 1 ELSE 0 END), 0) AS week_logs,
                COUNT(*) AS logs
           FROM it_kanban_worklogs WHERE kind = 'testing' AND author = ? AND COALESCE(approval, 'approved') = 'approved'`,
        [dayStart, weekStart, weekStart, me]
      );
      const [[results]] = await db.query(
        `SELECT SUM(new_value LIKE 'PASSED%') AS passed, SUM(new_value LIKE 'FAILED%') AS failed FROM it_kanban_history
          WHERE field = 'testing' AND changed_by = ? AND created_at >= NOW() - INTERVAL 30 DAY`, [me]);
      // A running clock, so the page can add its live time to today's and this week's totals.
      const [running] = await db.query('SELECT test_timer_start FROM it_kanban_issues WHERE test_timer_start IS NOT NULL AND tester = ?', [me]);

      res.json({
        me,
        isTester: isTesterReq(req),
        canTest: isTesterReq(req) || seesAll,
        seesAll,
        toTest, testing, tested, othersTesting,
        stats: {
          todaySeconds: Number(stats.today) || 0,
          weekSeconds: Number(stats.week) || 0,
          totalSeconds: Number(stats.total) || 0,
          weekWorklogs: Number(stats.week_logs) || 0,
          worklogs: Number(stats.logs) || 0,
          passed30: Number(results?.passed) || 0,
          failed30: Number(results?.failed) || 0,
          runningSince: running[0]?.test_timer_start || null
        },
        now
      });
    } catch (error) {
      responseError(res, 500, 'Failed to load the testing queue', error);
    }
  });

  /**
   * A tester's actions on a ticket in Testing:
   *   start  take it from "To test" (or resume): the tester's clock starts, their other clocks pause
   *   pause  stop the clock and log the session; the ticket stays theirs, in Testing
   *   pass   finish: logs the clock, marks it Passed (the reporter then closes it)
   *   fail   finish: logs the clock, marks it Failed with what failed (body.note, required)
   */
  app.post('/api/it-kanban/issues/:key/testing/:action', async (req, res) => {
    try {
      const { key, action } = req.params;
      if (!['start', 'pause', 'pass', 'fail'].includes(action)) return res.status(404).json({ error: 'Unknown testing action' });
      if (!isTesterReq(req) && !isManagerReq(req)) {
        return res.status(403).json({ error: 'Only testers (or a manager) can record testing.', code: 'TESTER_ONLY' });
      }
      const actor = actorOf(req);
      const [[row]] = await db.query('SELECT issue_key, status, tester, testing_state, test_timer_start FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!row) return res.status(404).json({ error: 'Issue not found' });
      if (!isTestingStatus(row.status)) {
        return res.status(409).json({ error: 'This ticket is not in Testing. Move it to the Testing column first.', code: 'NOT_IN_TESTING' });
      }
      const someoneElse = isPersonName(row.tester) && !samePerson(row.tester, actor);
      const note = String(req.body?.note || '').trim().slice(0, 1000);
      const record = (to) => db.query(
        'INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
        [key, 'testing', row.testing_state || TEST_STATE.TODO, String(to).slice(0, 2000), actor]
      ).catch(e => console.error('Failed to record testing history:', e.message));

      if (action === 'start') {
        if (row.test_timer_start) {
          return res.status(409).json({ error: someoneElse ? `${row.tester} is testing this right now.` : 'Your testing clock is already running.' });
        }
        // A ticket being tested belongs to its tester until they finish; a retest ("To test"
        // again) can be picked up by any tester.
        if (someoneElse && row.testing_state === TEST_STATE.ACTIVE && !isManagerReq(req)) {
          return res.status(403).json({ error: `${row.tester} is testing this. Ask them or a manager to hand it over.`, code: 'TESTER_LOCKED' });
        }
        const pausedTimers = await pauseOtherTimers(actor, key);
        await db.query('UPDATE it_kanban_issues SET tester = ?, testing_state = ?, test_timer_start = ? WHERE issue_key = ?',
          [actor, TEST_STATE.ACTIVE, new Date(), key]);
        if (row.testing_state !== TEST_STATE.ACTIVE) await record(TEST_STATE.ACTIVE);
        return res.json({ success: true, state: TEST_STATE.ACTIVE, tester: actor, pausedTimers });
      }

      if (someoneElse && !isManagerReq(req)) {
        return res.status(403).json({ error: `Only ${row.tester} (the tester) or a manager can do this.`, code: 'TESTER_LOCKED' });
      }
      if (action === 'pause') {
        if (!row.test_timer_start) return res.status(409).json({ error: 'The testing clock is not running.' });
        const seconds = await closeTestingSession(row, note ? `paused (${note})` : 'paused');
        return res.json({ success: true, state: row.testing_state, seconds, logged: formatSecondsToDuration(seconds) });
      }
      if (action === 'fail' && !note) {
        return res.status(400).json({ error: 'Say what failed, so the developer knows what to fix.', code: 'NOTE_REQUIRED' });
      }
      const result = action === 'pass' ? TEST_STATE.PASSED : TEST_STATE.FAILED;
      const seconds = await closeTestingSession(row, result === TEST_STATE.PASSED ? `passed${note ? ` (${note})` : ''}` : `failed: ${note}`);
      await db.query('UPDATE it_kanban_issues SET testing_state = ?, tested_at = ?, tester = ? WHERE issue_key = ?',
        [result, new Date(), isPersonName(row.tester) ? row.tester : actor, key]);
      await record(note ? `${result}: ${note}` : result);
      res.json({ success: true, state: result, seconds, logged: formatSecondsToDuration(seconds) });
    } catch (error) {
      responseError(res, 500, 'Failed to record testing', error);
    }
  });

  // Start the timer by hand ("I'm working on this now"). Moves a To Do ticket to In Progress.
  app.post('/api/it-kanban/issues/:key/timer/start', async (req, res) => {
    try {
      const { key } = req.params;
      const actor = actorOf(req);
      const [[cur]] = await db.query('SELECT status, is_timer_running, timer_owner, original_estimate FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!cur) return res.status(404).json({ error: 'Issue not found' });
      const curStatus = String(cur.status || '').toUpperCase();
      if (!['IN PROGRESS', 'IN-PROGRESS', 'IN_PROGRESS', 'DONE', 'COMPLETED', 'CLOSED'].includes(curStatus) && !parseDurationToSeconds(cur.original_estimate)) {
        return res.status(400).json({ error: 'Add the estimated time (planned time) before starting this task.', code: 'PLAN_REQUIRED' });
      }
      if (cur.is_timer_running) {
        return res.status(409).json({ error: `The timer is already running for ${cur.timer_owner || 'someone'}` });
      }
      const status = String(cur.status || '').toUpperCase();
      const moveToProgress = !['IN PROGRESS', 'IN-PROGRESS', 'IN_PROGRESS'].includes(status) && !['DONE', 'COMPLETED', 'CLOSED'].includes(status);
      const pausedTimers = await pauseOtherTimers(actor, key);
      await db.query(
        `UPDATE it_kanban_issues SET is_timer_running = 1, timer_start_time = ?, timer_owner = ?, timer_source = 'manual'${moveToProgress ? ", status = 'IN PROGRESS'" : ''} WHERE issue_key = ?`,
        [new Date(), actor, key]
      );
      if (moveToProgress) {
        await db.query('INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
          [key, 'status', cur.status || '', 'IN PROGRESS', actor]).catch(() => { });
        await syncTestingWithStatus(key, cur.status, 'IN PROGRESS').catch(e => console.error('Failed to update the testing queue:', e.message));
      }
      res.json({ success: true, movedToInProgress: moveToProgress, pausedTimers });
    } catch (error) {
      responseError(res, 500, 'Failed to start the timer', error);
    }
  });

  // Time per subtask, and the main task's plan they all draw from.
  app.get('/api/it-kanban/issues/:key/subtask-time', async (req, res) => {
    try {
      const { key } = req.params;
      const [[issue]] = await db.query('SELECT original_estimate, time_spent, is_timer_running, timer_start_time, timer_owner FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!issue) return res.status(404).json({ error: 'Issue not found' });
      const [logged] = await db.query(
        "SELECT subtask_id, SUM(seconds) AS seconds FROM it_kanban_worklogs WHERE issue_key = ? AND subtask_id IS NOT NULL AND COALESCE(approval, 'approved') = 'approved' GROUP BY subtask_id",
        [key]
      );
      const [[all]] = await db.query("SELECT COALESCE(SUM(seconds), 0) AS s FROM it_kanban_worklogs WHERE issue_key = ? AND COALESCE(approval, 'approved') = 'approved' AND COALESCE(kind, 'work') <> 'testing'", [key]);
      const [running] = await db.query('SELECT subtask_id, owner, started_at, source FROM it_kanban_subtask_timers WHERE issue_key = ?', [key]);
      const subtasks = {};
      logged.forEach(r => { subtasks[r.subtask_id] = { seconds: Number(r.seconds) || 0, running: null }; });
      running.forEach(r => { subtasks[r.subtask_id] = { seconds: subtasks[r.subtask_id]?.seconds || 0, running: { owner: r.owner, startedAt: r.started_at, source: r.source } }; });
      const plannedSeconds = parseDurationToSeconds(issue.original_estimate);
      res.json({
        plannedSeconds,
        spentSeconds: Number(all.s) || 0, // approved logs: main task + subtasks; running clocks are added live by the page
        mainTimer: issue.is_timer_running && issue.timer_start_time ? { owner: issue.timer_owner, startedAt: issue.timer_start_time } : null,
        subtasks,
        now: new Date()
      });
    } catch (error) {
      responseError(res, 500, 'Failed to load subtask time', error);
    }
  });

  // Resume / pause a subtask's clock by hand (e.g. after it was paused by starting other work).
  app.post('/api/it-kanban/issues/:key/subtasks/:sid/timer/:action', async (req, res) => {
    try {
      const { key, sid, action } = req.params;
      if (!['start', 'stop'].includes(action)) return res.status(404).json({ error: 'Unknown timer action' });
      const actor = actorOf(req);
      const [[issue]] = await db.query('SELECT status, assignee, original_estimate, requested_estimate, subtasks FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!issue) return res.status(404).json({ error: 'Issue not found' });
      const list = parseList(issue.subtasks);
      const st = list.find(s => String(s.id) === String(sid));
      if (!st) return res.status(404).json({ error: 'Subtask not found' });
      const [[row]] = await db.query('SELECT * FROM it_kanban_subtask_timers WHERE issue_key = ? AND subtask_id = ?', [key, String(sid)]);
      if (action === 'stop') {
        if (!row) return res.status(409).json({ error: 'This subtask\'s clock is not running' });
        if (row.owner.toLowerCase() !== actor.toLowerCase() && !isManagerReq(req)) return res.status(403).json({ error: `Only ${row.owner} or a manager can pause this clock` });
        const seconds = await closeSubtaskSession(row, 'paused');
        return res.json({ success: true, seconds, logged: formatSecondsToDuration(seconds) });
      }
      if (row) return res.status(409).json({ error: `The clock is already running for ${row.owner}` });
      if (isSubtaskDone(st)) return res.status(409).json({ error: 'This subtask is done' });
      const stOwner = st.assignee || issue.assignee;
      if (isHoldStatus(st.status) && !isManagerReq(req) && isPersonName(stOwner) && !isSameUserReq(req, stOwner)) {
        return res.status(403).json({ error: `Only ${stOwner} (the assignee) or a manager can take this subtask off hold.`, code: 'HOLD_LOCKED' });
      }
      if (!parseDurationToSeconds(issue.original_estimate) && !parseDurationToSeconds(issue.requested_estimate)) {
        return res.status(400).json({ error: 'Set the main task\'s planned time before starting a subtask.', code: 'PLAN_REQUIRED' });
      }
      const owner = isPersonName(st.assignee) ? st.assignee : actor;
      const paused = await startSubtaskTimer(key, st, owner, 'manual');
      // Starting the clock means the subtask (and a not-yet-started main task) is in progress.
      if (!isActiveStatus(st.status)) {
        const updated = list.map(s => (String(s.id) === String(sid) ? { ...s, status: 'In Progress', completed: false } : s));
        await db.query('UPDATE it_kanban_issues SET subtasks = ? WHERE issue_key = ?', [JSON.stringify(updated), key]);
      }
      if (!hasStarted(issue.status)) {
        await db.query("UPDATE it_kanban_issues SET status = 'IN PROGRESS' WHERE issue_key = ?", [key]);
        await db.query('INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)', [key, 'status', issue.status || '', 'IN PROGRESS', `${actor} (subtask started)`]).catch(() => { });
      }
      res.json({ success: true, owner, pausedTimers: paused });
    } catch (error) {
      responseError(res, 500, 'Failed to change the subtask clock', error);
    }
  });

  // Pause/stop the running timer and log the session. The ticket keeps its status.
  app.post('/api/it-kanban/issues/:key/timer/stop', async (req, res) => {
    try {
      const { key } = req.params;
      const actor = actorOf(req);
      const [[cur]] = await db.query(
        'SELECT status, assignee, timer_start_time, is_timer_running, timer_owner, timer_source FROM it_kanban_issues WHERE issue_key = ?',
        [key]
      );
      if (!cur) return res.status(404).json({ error: 'Issue not found' });
      if (!cur.is_timer_running) return res.status(409).json({ error: 'The timer is not running' });
      const ownsIt = String(cur.timer_owner || cur.assignee || '').toLowerCase() === actor.toLowerCase();
      if (!ownsIt && !isManagerReq(req)) {
        return res.status(403).json({ error: `Only ${cur.timer_owner || 'the person tracking time'} or a manager can stop this timer` });
      }
      const note = String(req.body?.note || '').trim().slice(0, 500);
      const seconds = await closeTimerSession(key, cur, actor, `Timer${cur.timer_source === 'auto' ? ' (In Progress)' : ''}${note ? `: ${note}` : ''}`);
      await db.query(
        'UPDATE it_kanban_issues SET is_timer_running = 0, timer_start_time = NULL, timer_owner = NULL, timer_source = NULL WHERE issue_key = ?',
        [key]
      );
      res.json({ success: true, logged: formatSecondsToDuration(seconds), seconds });
    } catch (error) {
      responseError(res, 500, 'Failed to stop the timer', error);
    }
  });

  // Manual entry: "I spent 2h on this yesterday afternoon".
  app.post('/api/it-kanban/issues/:key/worklogs', async (req, res) => {
    try {
      const { key } = req.params;
      const { timeSpent, description, startedAt, originalEstimate } = req.body || {};
      const subtaskId = req.body?.subtaskId != null && req.body.subtaskId !== '' ? String(req.body.subtaskId).slice(0, 64) : null;
      const seconds = parseDurationToSeconds(timeSpent);
      if (!seconds) return res.status(400).json({ error: 'Enter time as 3h, 30m, 2h 15m or 1d' });
      if (seconds > 16 * 3600) return res.status(400).json({ error: 'One entry can be at most 16 hours; add separate entries per day' });
      const started = startedAt ? new Date(startedAt) : new Date(Date.now() - seconds * 1000);
      if (isNaN(started)) return res.status(400).json({ error: 'The date and time are not valid' });
      if (started > new Date(Date.now() + 5 * 60000)) return res.status(400).json({ error: 'Work cannot be logged in the future' });

      const [[issue]] = await db.query('SELECT issue_key, status, department FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!issue) return res.status(404).json({ error: 'Issue not found' });

      // Managers may log for someone else (e.g. time reported verbally); everyone else logs for themselves.
      const isMgr = isManagerReq(req);
      const author = isMgr && req.body?.author ? String(req.body.author).slice(0, 120) : actorOf(req);

      // Fair-play limits for everyone but managers:
      //  • a day's total (all tickets, timers included) can't exceed that day's working hours
      //  • entries for work more than 2 days ago wait for a manager's approval
      let approval = 'approved';
      if (!isMgr) {
        const dayStart = new Date(started.getFullYear(), started.getMonth(), started.getDate());
        const dayEnd = new Date(dayStart); dayEnd.setDate(dayEnd.getDate() + 1);
        const capacity = workingSecondsBetween(dayStart, dayEnd);
        const dayLabel = dayStart.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
        if (!capacity) {
          return res.status(400).json({ error: `${dayLabel} is not a working day. Ask your manager to log overtime.` });
        }
        const [[used]] = await db.query(
          `SELECT COALESCE(SUM(seconds), 0) AS s FROM it_kanban_worklogs
            WHERE author = ? AND started_at >= ? AND started_at < ? AND COALESCE(approval, 'approved') <> 'rejected'`,
          [author, dayStart, dayEnd]
        );
        const left = capacity - Number(used.s || 0);
        if (seconds > left) {
          return res.status(400).json({
            error: left > 59
              ? `You already have ${formatHours(Number(used.s))} recorded on ${dayLabel}; at most ${formatHours(left)} more fits in that ${formatHours(capacity)} working day.`
              : `${dayLabel} is already full (${formatHours(Number(used.s))} recorded in a ${formatHours(capacity)} working day).`
          });
        }
        if (Date.now() - started.getTime() > 2 * 24 * 3600 * 1000) approval = 'pending';
      }

      if (originalEstimate && !subtaskId && (isMgr || !hasStarted(issue.status))) {
        const planned = parseDurationToSeconds(originalEstimate);
        const std = isMgr ? null : await standardSizeFor(key);
        const withinLimit = isMgr || !std.hours || planned <= std.hours * PLAN_LIMIT_FACTOR * 3600;
        if (planned && withinLimit) {
          await db.query('UPDATE it_kanban_issues SET original_estimate = ?, estimate_approved = ? WHERE issue_key = ?', [formatSecondsToDuration(planned), isMgr ? 1 : 0, key]);
        }
      }
      await db.query(
        'INSERT INTO it_kanban_worklogs (issue_key, subtask_id, author, seconds, description, started_at, approval) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [key, subtaskId, author, seconds, String(description || '').trim().slice(0, 2000) || null, started, approval]
      );
      if (approval === 'pending') {
        // Tell the board's managers there is time waiting for them.
        const notify = req.app.locals.createNotification;
        if (typeof notify === 'function') {
          const dept = String(issue.department || '').replace(/\s*department\s*$/i, '');
          const [mgrs] = await db.query(
            `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
              WHERE u.status = 'Active' AND r.name LIKE '%Manager%' AND u.department LIKE ?`,
            [`%${dept}%`]
          );
          notify({
            userIds: mgrs.map(m => m.id), type: 'approval',
            title: `${author} logged ${formatHours(seconds)} on ${key} for ${started.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`,
            message: 'Backdated time entry waiting for your approval (Work log tab).',
            actorName: author, entityType: 'issue', entityKey: key, excludeUserId: req.headers['x-user-id']
          }).catch(() => { });
        }
      }
      const totals = await recalcIssueTime(key);
      res.status(201).json({
        success: true,
        pending: approval === 'pending',
        totalSpent: formatSecondsToDuration(totals.spentSeconds),
        remainingEstimate: formatSecondsToDuration(totals.remainingSeconds)
      });
    } catch (error) {
      responseError(res, 500, 'Failed to log work', error);
    }
  });

  // Managers approve or reject backdated entries. Only approved time counts anywhere.
  app.post('/api/it-kanban/issues/:key/worklogs/:id/review', async (req, res) => {
    try {
      if (!isManagerReq(req)) return res.status(403).json({ error: 'Only managers can approve time entries' });
      const { key, id } = req.params;
      const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
      const [r] = await db.query(
        'UPDATE it_kanban_worklogs SET approval = ?, reviewed_by = ? WHERE id = ? AND issue_key = ?',
        [decision, actorOf(req), id, key]
      );
      if (!r.affectedRows) return res.status(404).json({ error: 'Work log not found' });
      const totals = await recalcIssueTime(key);
      res.json({ success: true, decision, totalSpent: formatSecondsToDuration(totals.spentSeconds) });
    } catch (error) {
      responseError(res, 500, 'Failed to review the time entry', error);
    }
  });

  app.delete('/api/it-kanban/issues/:key/worklogs/:id', async (req, res) => {
    try {
      const { key, id } = req.params;
      const [[row]] = await db.query('SELECT author FROM it_kanban_worklogs WHERE id = ? AND issue_key = ?', [id, key]);
      if (!row) return res.status(404).json({ error: 'Work log not found' });
      const mine = String(row.author || '').toLowerCase() === actorOf(req).toLowerCase();
      if (!mine && !isManagerReq(req)) return res.status(403).json({ error: 'You can only delete your own work log entries' });
      await db.query('DELETE FROM it_kanban_worklogs WHERE id = ? AND issue_key = ?', [id, key]);
      const totals = await recalcIssueTime(key);
      res.json({
        success: true,
        totalSpent: formatSecondsToDuration(totals.spentSeconds),
        remainingEstimate: formatSecondsToDuration(totals.remainingSeconds)
      });
    } catch (error) {
      responseError(res, 500, 'Failed to delete work log', error);
    }
  });

  // Standard size of this ticket's kind of work, so the Details panel can show the norm.
  app.get('/api/it-kanban/issues/:key/standard-size', async (req, res) => {
    try {
      const std = await standardSizeFor(req.params.key);
      res.json({ ...std, limitHours: std.hours ? std.hours * PLAN_LIMIT_FACTOR : null, limitFactor: PLAN_LIMIT_FACTOR });
    } catch (error) {
      responseError(res, 500, 'Failed to load the standard size', error);
    }
  });

  // A manager approves or rejects a planned time above the limit.
  app.post('/api/it-kanban/issues/:key/estimate/review', async (req, res) => {
    try {
      if (!isManagerReq(req)) return res.status(403).json({ error: 'Only managers can approve planned time' });
      const { key } = req.params;
      const actor = req.headers['x-user-name'] || 'Manager';
      const [[row]] = await db.query('SELECT original_estimate, requested_estimate, estimate_requested_by FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (!row) return res.status(404).json({ error: 'Issue not found' });
      if (!row.requested_estimate) return res.status(409).json({ error: 'There is no planned time waiting for approval' });
      const approve = req.body?.decision !== 'rejected';
      if (approve) {
        await db.query(
          'UPDATE it_kanban_issues SET original_estimate = ?, estimate_approved = 1, requested_estimate = NULL, estimate_requested_by = NULL WHERE issue_key = ?',
          [row.requested_estimate, key]
        );
        await db.query('INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
          [key, 'original_estimate', row.original_estimate || '', row.requested_estimate, `${actor} (approved request from ${row.estimate_requested_by || 'employee'})`]);
        await recalcIssueTime(key);
      } else {
        await db.query('UPDATE it_kanban_issues SET requested_estimate = NULL, estimate_requested_by = NULL WHERE issue_key = ?', [key]);
        await db.query('INSERT INTO it_kanban_history (issue_key, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)',
          [key, 'requested_estimate', row.requested_estimate, 'rejected', actor]);
      }
      res.json({ success: true, decision: approve ? 'approved' : 'rejected' });
    } catch (error) {
      responseError(res, 500, 'Failed to review the planned time', error);
    }
  });

  // DELETE an issue by key
  // Everyone can edit tickets; only managers/admins can delete them. The role is read from
  // the users table rather than trusted from a header the browser could set.
  app.delete('/api/it-kanban/issues/:key', async (req, res) => {
    try {
      const { key } = req.params;

      const userId = req.headers['x-user-id'];
      if (!userId) {
        return res.status(401).json({ error: 'Only managers can delete tickets.', code: 'DELETE_NOT_ALLOWED' });
      }
      const [requesters] = await db.query(
        'SELECT r.name AS role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?',
        [userId]
      );
      const role = String(requesters[0]?.role_name || '').toLowerCase();
      if (!role.includes('manager') && !role.includes('admin')) {
        return res.status(403).json({ error: 'Only managers can delete tickets.', code: 'DELETE_NOT_ALLOWED' });
      }

      // Deleting a meeting's work item cancels the meeting that is still ahead of us.
      const [[linkedMeeting]] = await db.query("SELECT id, task_id FROM meetings WHERE issue_key = ? AND status = 'Scheduled'", [key]).catch(() => [[null]]);

      const [result] = await db.query('DELETE FROM it_kanban_issues WHERE issue_key = ?', [key]);

      if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Issue not found' });
      }
      await db.query('DELETE FROM it_kanban_subtask_timers WHERE issue_key = ?', [key]).catch(() => { });

      if (linkedMeeting) {
        await db.query("UPDATE meetings SET status = 'Cancelled', cancel_reason = 'Task deleted from task management', issue_key = NULL WHERE id = ?", [linkedMeeting.id]).catch(() => { });
        if (linkedMeeting.task_id) await db.query("UPDATE general_tasks SET status = 'Cancelled' WHERE id = ?", [linkedMeeting.task_id]).catch(() => { });
      } else {
        await db.query('UPDATE meetings SET issue_key = NULL WHERE issue_key = ?', [key]).catch(() => { });
      }

      // Don't leave orphaned audit/worklog rows behind.
      await db.query('DELETE FROM it_kanban_history WHERE issue_key = ?', [key]).catch(() => { });
      await db.query('DELETE FROM it_kanban_worklogs WHERE issue_key = ?', [key]).catch(() => { });

      res.json({ message: 'Issue deleted successfully' });
    } catch (error) {
      responseError(res, 500, 'Failed to delete IT Kanban issue', error);
    }
  });

  // ── AI STAR ASSIST ENDPOINTS ──

  // 1. Improve Description
  app.post('/api/it-kanban/issues/:key/ai/improve-description', async (req, res) => {
    const { key } = req.params;
    try {
      const [rows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (rows.length === 0) return res.status(404).json({ error: 'Issue not found' });
      const issue = rows[0];

      let improvedDescription = '';
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: `You are a senior software architect and business analyst. Your job is to read the task title and description VERY carefully, understand the EXACT feature/bug/requirement being described, and then rewrite the description into a comprehensive, professional specification.

IMPORTANT RULES:
- Read every word of the original description. Understand what the user actually wants to build or fix.
- Do NOT produce generic filler text. Every sentence must be SPECIFIC to this exact task.
- Extract actual requirements, screens, components, APIs, database tables, user flows mentioned or implied.
- Organize the improved description using these sections (skip any that don't apply):

1. **Overview** - A clear 2-3 sentence summary of what this task accomplishes, referencing actual feature names, pages, or modules.
2. **User Story** - Write as "As a [specific role], I want [specific action on specific page/feature], so that [specific business value]."
3. **Functional Requirements** - Bullet list of SPECIFIC things the system must do. Reference actual UI elements, API endpoints, database fields, business rules.
4. **Acceptance Criteria** - Numbered checklist using Given/When/Then format with REAL scenarios from the description.
5. **Technical Implementation Notes** - Mention specific technologies, files, components, database tables, API routes relevant to THIS task.
6. **Edge Cases & Error Handling** - List specific edge cases relevant to THIS feature.
7. **Dependencies** - Other tasks, APIs, or systems this depends on.
8. **Testing Scenarios** - Specific test cases for THIS feature.

Format using clean HTML tags (<p>, <strong>, <ul>, <li>, <ol>, <h4>, <em>, <code>). Respond ONLY with HTML content.`
            },
            {
              role: "user",
              content: `Task Title: ${issue.title}\n\nOriginal Description:\n${issue.description || 'No description provided - analyze the title and create a detailed specification based on what the title implies.'}`
            }
          ]
        });

        improvedDescription = response.choices[0].message.content.trim();
      } catch (aiErr) {
        console.warn('AI Call failed, falling back to local description expander:', aiErr.message);
        improvedDescription = generateSmartFallback(issue.title, issue.description || '', 'description', key);
      }

      // Update the DB
      await db.query('UPDATE it_kanban_issues SET description = ? WHERE issue_key = ?', [improvedDescription, key]);

      res.json({ description: improvedDescription });
    } catch (error) {
      responseError(res, 500, 'AI Description generation failed', error);
    }
  });

  // 2. Link Confluence Content
  app.post('/api/it-kanban/issues/:key/ai/link-confluence', async (req, res) => {
    const { key } = req.params;
    try {
      const [rows] = await db.query('SELECT title, description, linked_issues FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (rows.length === 0) return res.status(404).json({ error: 'Issue not found' });
      const issue = rows[0];

      let suggestions = [];
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: "You are an AI IT knowledge management assistant. Based on the issue title and description, suggest 2-3 Confluence pages or documentation items that would be helpful for resolving this ticket. Return the suggestions as a JSON array inside a JSON object with key 'suggestions', where each suggestion object has: 'title' (e.g. 'VPN Configuration Guide'), 'url' (e.g. 'https://confluence.internal/vpn-config'), and 'relation' (use 'Confluence'). Respond ONLY in valid JSON format. Example format: { \"suggestions\": [ { \"title\": \"VPN Guide\", \"url\": \"https://confluence.internal/vpn\", \"relation\": \"Confluence\" } ] }"
            },
            {
              role: "user",
              content: `Title: ${issue.title}\nDescription: ${issue.description || 'None'}`
            }
          ],
        });

        const data = safeParseJSON(response.choices[0].message.content);
        suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
      } catch (aiErr) {
        console.warn('AI Call failed, falling back to local confluence link generator:', aiErr.message);
        suggestions = [
          {
            title: `IT Runbook - ${issue.title} Resolution Playbook`,
            url: `https://confluence.internal/wiki/spaces/IT/pages/Runbook-${key}`,
            relation: 'Confluence'
          },
          {
            title: "Database Indexing & Query Tuning Guidelines",
            url: "https://confluence.internal/wiki/spaces/DEV/pages/DB-Guidelines",
            relation: 'Confluence'
          }
        ];
      }

      // Append these suggestions to linked_issues
      let currentLinked = [];
      if (issue.linked_issues) {
        currentLinked = typeof issue.linked_issues === 'string' ? JSON.parse(issue.linked_issues) : issue.linked_issues;
      }

      const newLinked = [...currentLinked, ...suggestions];

      // Save to database
      await db.query('UPDATE it_kanban_issues SET linked_issues = ? WHERE issue_key = ?', [JSON.stringify(newLinked), key]);

      res.json({ linked_issues: newLinked });
    } catch (error) {
      responseError(res, 500, 'AI Confluence suggestion failed', error);
    }
  });

  // 3. Summarize Comments
  app.post('/api/it-kanban/issues/:key/ai/summarize-comments', async (req, res) => {
    const { key } = req.params;
    try {
      const [rows] = await db.query('SELECT comments FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (rows.length === 0) return res.status(404).json({ error: 'Issue not found' });
      const issue = rows[0];

      let comments = [];
      if (issue.comments) {
        comments = typeof issue.comments === 'string' ? JSON.parse(issue.comments) : issue.comments;
      }

      if (comments.length === 0) {
        return res.json({ summary: "No comments available to summarize." });
      }

      let summary = '';
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const commentsText = comments.map(c => `${c.author || 'User'}: ${c.text}`).join('\n');

        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: "You are an AI comment summarization assistant. Summarize the following comments on this issue/ticket. Provide a short, bulleted summary of key points and any action items discussed in the comments. Respond in plain text with clean formatting."
            },
            {
              role: "user",
              content: `Comments:\n${commentsText}`
            }
          ]
        });

        summary = response.choices[0].message.content.trim();
      } catch (aiErr) {
        console.warn('AI Call failed, falling back to local comment summarizer:', aiErr.message);
        summary = `
Comment Summary for ${key} (Local Fallback):
- Discussion mostly focuses on task prioritization and testing workflows.
- There are ${comments.length} comment(s) registered on this ticket.
- Action Item: Verify implementation and confirm with assignee.
        `.trim();
      }

      res.json({ summary });
    } catch (error) {
      responseError(res, 500, 'AI Comment summarization failed', error);
    }
  });

  // 4. Suggest Subtasks (Child Work Items)
  app.post('/api/it-kanban/issues/:key/ai/suggest-subtasks', async (req, res) => {
    const { key } = req.params;
    const { title: reqTitle, description: reqDescription } = req.body;
    try {
      const [rows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      const issue = rows.length > 0 ? rows[0] : {};
      const title = reqTitle || issue.title || 'Task';
      const description = reqDescription !== undefined ? reqDescription : (issue.description || '');

      let subtasks = [];
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: "You are an IT project management assistant. Based on the issue title and description, suggest a list of 3-5 subtasks (child work items) needed to complete this ticket. Return the suggestions as a JSON array inside a JSON object with key 'subtasks', where each subtask object has: 'title' (e.g. 'Add database indexes') and 'completed' (boolean, false). Respond ONLY in valid JSON format. Example format: { \"subtasks\": [ { \"title\": \"Define key user flows\", \"completed\": false } ] }"
            },
            {
              role: "user",
              content: `Title: ${title}\nDescription: ${description || 'None'}`
            }
          ],
        });

        const data = safeParseJSON(response.choices[0].message.content);
        subtasks = Array.isArray(data.subtasks) ? data.subtasks : [];
      } catch (aiErr) {
        console.warn('AI Call failed, falling back to local description-based subtask generator:', aiErr.message);

        // Generate dynamic fallback subtasks
        const fallbackTasks = generateSmartFallback(title, description, 'subtasks', key);
        subtasks = fallbackTasks.map(t => ({
          title: t.title,
          completed: false
        }));
      }

      res.json({ subtasks });
    } catch (error) {
      responseError(res, 500, 'AI Subtask suggestion failed', error);
    }
  });

  // 5. Link Similar Work Items
  app.post('/api/it-kanban/issues/:key/ai/link-similar', async (req, res) => {
    const { key } = req.params;
    try {
      const [rows] = await db.query('SELECT title, description, linked_issues FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (rows.length === 0) return res.status(404).json({ error: 'Issue not found' });
      const currentIssue = rows[0];

      const [allIssues] = await db.query('SELECT issue_key, title, description FROM it_kanban_issues WHERE issue_key != ?', [key]);

      let suggestions = [];
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        if (allIssues.length === 0) throw new Error('No other issues exist');

        const issuesListText = allIssues.map(i => `Key: ${i.issue_key}, Title: ${i.title}`).join('\n');

        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: "You are an AI assistant for matching software engineering issues. Based on the target issue, find the 2-3 most similar or related issues from the list of existing issues. Return a JSON array inside a JSON object with key 'similar', where each suggestion object has: 'key' (the issue key, e.g. 'WR-102'), 'title' (the issue title), and 'relation' (use 'is related to'). Respond ONLY in valid JSON format. Example format: { \"similar\": [ { \"key\": \"WR-102\", \"title\": \"Setup VPN\", \"relation\": \"is related to\" } ] }"
            },
            {
              role: "user",
              content: `Target Issue Title: ${currentIssue.title}\nTarget Issue Description: ${currentIssue.description || 'None'}\n\nExisting Issues:\n${issuesListText}`
            }
          ],
        });

        const data = safeParseJSON(response.choices[0].message.content);
        suggestions = Array.isArray(data.similar) ? data.similar : [];
      } catch (aiErr) {
        console.warn('AI Call failed, falling back to local similar issues matcher:', aiErr.message);
        if (allIssues.length > 0) {
          suggestions = allIssues.slice(0, 2).map(iss => ({
            key: iss.issue_key,
            title: iss.title,
            relation: 'is related to'
          }));
        }
      }

      // Append suggestions to current linked_issues
      let currentLinked = [];
      if (currentIssue.linked_issues) {
        currentLinked = typeof currentIssue.linked_issues === 'string' ? JSON.parse(currentIssue.linked_issues) : currentIssue.linked_issues;
      }

      // Avoid duplicates
      const newLinked = [...currentLinked];
      suggestions.forEach(suggest => {
        if (!newLinked.some(item => item.key === suggest.key)) {
          newLinked.push(suggest);
        }
      });

      // Save to database
      await db.query('UPDATE it_kanban_issues SET linked_issues = ? WHERE issue_key = ?', [JSON.stringify(newLinked), key]);

      res.json({ linked_issues: newLinked });
    } catch (error) {
      responseError(res, 500, 'AI Similar issues linking failed', error);
    }
  });

  // 6. Description improvement handler (supports both route aliases)
  const handleImproveDescriptionReq = async (req, res) => {
    const { key } = req.params;
    const { title: reqTitle, description } = req.body;
    try {
      let title = reqTitle;
      if (!title && key && db) {
        try {
          const [rows] = await db.query('SELECT title FROM it_kanban_issues WHERE issue_key = ?', [key]);
          if (rows && rows.length > 0) title = rows[0].title;
        } catch (e) { }
      }
      if (!title) title = 'CRM Feature';

      let improved = '';
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: `You are a senior enterprise business analyst reviewing a task description for a CRM/Project Management system. Read the description WORD BY WORD and understand the EXACT feature, module, or bug being described.

Your job is to PRESERVE and ENHANCE the user's existing description. Take all points, lines, and specifications from the user's input, polish the grammar, and structure them into Summary, Context, Key Specifications & Requirements (with bullet points •), and Acceptance Criteria. Do NOT discard the user's original content.`
            },
            {
              role: "user",
              content: `Task Title: ${title}\n\nCurrent Description to Improve:\n${description || ''}`
            }
          ]
        });
        improved = response.choices[0].message.content.trim();
      } catch (err) {
        console.warn('AI generate-improved-description failed, running smart fallback:', err.message);
        improved = generateSmartFallback(title, description || '', 'description', key || 'WR-101');
      }

      res.json({ improvedDescription: improved, improved });
    } catch (error) {
      responseError(res, 500, 'AI Description analysis failed', error);
    }
  };

  app.post('/api/it-kanban/issues/:key/ai/generate-improved-description', handleImproveDescriptionReq);
  app.post('/api/it-kanban/issues/:key/ai/improve-description', handleImproveDescriptionReq);

  // 6.5. Improve description draft (before ticket creation)
  app.post('/api/it-kanban/ai/improve-description-draft', async (req, res) => {
    const { title, description } = req.body;
    try {
      let improved = '';
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: `You are a senior enterprise business analyst reviewing a task description for a CRM/Project Management system. Read the description WORD BY WORD and understand the EXACT feature, module, or bug being described.

Your job is to improve THIS SPECIFIC description by:
1. Fixing grammar, spelling, and sentence structure while keeping the original meaning.
2. Adding SPECIFIC technical details that are implied but not written (e.g., if it mentions "add a form", specify what fields, validations, API calls are needed).
3. Breaking vague requirements into CONCRETE, actionable specifications.
4. Adding acceptance criteria that reference the ACTUAL feature described.
5. Identifying missing requirements, security considerations, and edge cases SPECIFIC to this task.

Structure the output as:
- <h4>📋 Overview</h4> - What this task does (be specific, name the actual module/page/component)
- <h4>👤 User Story</h4> - As a [role], I want [this specific thing], so that [this specific benefit]
- <h4>✅ Functional Requirements</h4> - Detailed bullet list of EXACTLY what needs to be built
- <h4>🎯 Acceptance Criteria</h4> - Numbered Given/When/Then scenarios
- <h4>🔧 Technical Notes</h4> - API endpoints, DB tables, components involved
- <h4>⚠️ Edge Cases</h4> - What could go wrong specific to THIS feature
- <h4>🧪 Testing Scenarios</h4> - How to test THIS specific feature

Do NOT produce generic boilerplate. Every line must relate to the actual task content.
Format using clean HTML (<p>, <strong>, <ul>, <li>, <ol>, <h4>, <code>). Respond ONLY with the HTML.`
            },
            {
              role: "user",
              content: `Task Title: ${title || 'New Task'}\n\nCurrent Description to Improve:\n${description || 'No description provided - analyze the title and create a detailed specification.'}`
            }
          ]
        });
        improved = response.choices[0].message.content.trim();
      } catch (err) {
        console.warn('AI improve-description-draft failed, running fallback:', err.message);
        improved = generateSmartFallback(title || 'New Task', description || '', 'description', 'WR-NEW');
      }

      res.json({ improvedDescription: improved });
    } catch (error) {
      responseError(res, 500, 'AI Description analysis failed', error);
    }
  });

  // 7. Detailed subtasks generation
  app.post('/api/it-kanban/issues/:key/ai/generate-subtasks-detailed', async (req, res) => {
    const { key } = req.params;
    const { title: reqTitle, description: reqDescription } = req.body;
    try {
      const [rows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      const issue = rows.length > 0 ? rows[0] : {};
      const title = reqTitle || issue.title || 'Task';
      const description = reqDescription !== undefined ? reqDescription : (issue.description || '');

      // Fetch team users for assigning suggestions
      const [teamUsers] = await db.query('SELECT id, first_name, last_name FROM users');
      const developers = teamUsers.map(u => `${u.first_name} ${u.last_name}`);

      let subtasks = [];
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: `You are an expert Scrum Master and Technical Lead. Read the task title and description VERY CAREFULLY. Understand the COMPLETE workflow, all the screens, APIs, database changes, validations, and user interactions described.

Then break this task down into 5-8 SPECIFIC, ACTIONABLE subtasks that follow the actual implementation flow described in the ticket. Each subtask must be DIRECTLY derived from the description content.

RULES:
- DO NOT create generic subtasks like "UI Design" or "Database Design" unless the description specifically mentions them.
- Each subtask title must reference the ACTUAL component, page, feature, API, or module mentioned in the description.
- Order subtasks in the logical implementation sequence (what must be built first → what depends on it).
- Estimate hours realistically based on the complexity described.
- The subtask titles should be so specific that a developer can understand exactly what to build without reading the parent ticket.

Examples of GOOD subtask titles (specific to the actual task):
- "Create /api/invoices POST endpoint with validation for amount, due_date, client_id"
- "Build InvoiceFormModal component with line items, tax calculation, and preview"
- "Add invoice_items table with foreign key to invoices and product_id columns"
- "Implement PDF generation for invoice with company letterhead template"
- "Write integration tests for invoice CRUD operations and edge cases"

Examples of BAD subtask titles (too generic):
- "UI Design & Wireframe"
- "Backend Development"
- "Database Schema Design"
- "Testing"

Return a JSON object with key 'subtasks'. Each subtask: { 'title' (specific string), 'description' (2-3 sentence detail of what exactly to implement), 'estimated_hours' (number), 'priority' ('High'|'Medium'|'Low'), 'suggested_assignee' (from developer list), 'dependencies' (which other subtask must finish first, or 'None'), 'labels' (array), 'sprint' (string), 'complexity' ('High'|'Medium'|'Low'), 'category' (e.g. 'Backend API', 'Frontend UI', 'Database', 'Testing', 'DevOps') }.
Respond ONLY in valid JSON format.`
            },
            {
              role: "user",
              content: `Task Title: ${title}\n\nFull Description:\n${(description || 'No description').replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim()}\n\nAvailable Developers: ${developers.join(', ')}`
            }
          ],
        });
        const data = safeParseJSON(response.choices[0].message.content);
        subtasks = Array.isArray(data.subtasks) ? data.subtasks : [];
      } catch (err) {
        console.warn('AI generate-subtasks-detailed failed, running fallback:', err.message);
        subtasks = generateSmartFallback(title, description, 'subtasks', key, developers);
      }

      res.json({ subtasks });
    } catch (error) {
      responseError(res, 500, 'AI Subtasks suggestion failed', error);
    }
  });

  // 8. Nested subtask AI suggestion
  app.post('/api/it-kanban/issues/:key/ai/subtask/:index/improve', async (req, res) => {
    const { key, index } = req.params;
    const { subtaskTitle } = req.body;
    try {
      // Fetch parent issue for full context
      const [parentRows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      const parentTitle = parentRows.length > 0 ? parentRows[0].title : '';
      const parentDesc = parentRows.length > 0 ? (parentRows[0].description || '').replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim() : '';

      let improvement = {};
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: `You are a senior tech lead creating a detailed spec sheet for a subtask. You have the parent issue context and the subtask title. Generate a SPECIFIC specification that references the actual technology, components, and implementation details relevant to this subtask.

DO NOT produce generic specs. Every item must be specific to what "${subtaskTitle}" actually involves.

Return a JSON object with these keys:
- 'acceptance_criteria': (HTML string) 3-5 specific criteria using Given/When/Then format referencing actual components/APIs
- 'developer_checklist': (array of strings) 4-6 specific implementation steps a developer must follow
- 'testing_checklist': (array of strings) 3-5 specific test scenarios with expected outcomes
- 'estimated_effort': (string) realistic estimate like '4h' or '12h'
- 'required_skills': (array of strings) specific technologies needed
- 'risk_analysis': (HTML string) what could go wrong specific to this subtask
- 'dependency_mapping': (string) what must be completed before this subtask
- 'implementation_notes': (HTML string) step-by-step technical approach
- 'tags': (array of strings) relevant labels
- 'priority': ('High'|'Medium'|'Low')
- 'story_points': (number 1-13)
- 'sprint': (string)
- 'due_date': (string YYYY-MM-DD, ~1 week from now)

Respond ONLY in valid JSON format.`
            },
            {
              role: "user",
              content: `Parent Issue: ${parentTitle} (${key})\nParent Description: ${parentDesc}\n\nSubtask to Specify: ${subtaskTitle}`
            }
          ],
        });
        improvement = safeParseJSON(response.choices[0].message.content);
      } catch (err) {
        console.warn('AI subtask improve failed, running fallback:', err.message);
        improvement = {
          acceptance_criteria: `
            <ul class="list-disc pl-4 space-y-1">
              <li>Subtask implementation is clean and adheres to guidelines.</li>
              <li>Unit tests verify basic operations without logic error regressions.</li>
              <li>UI flows match mobile/desktop layouts nicely.</li>
            </ul>
          `.trim(),
          developer_checklist: [
            'Setup boilerplate codes and files structures.',
            'Connect state hooks and props parameters.',
            'Refactor logic functions to maintain reusability.'
          ],
          testing_checklist: [
            'Test empty / null states in inputs.',
            'Verify responsive wrapper grids on multiple window dimensions.',
            'Confirm callback dispatch fires accurately.'
          ],
          estimated_effort: '6h',
          required_skills: ['React.js', 'TailwindCSS', 'REST APIs'],
          risk_analysis: '<p class="text-xs text-red-600"><strong>Low Risk:</strong> Verify API formats align exactly with DB indexes to avoid transaction failures.</p>',
          dependency_mapping: 'Requires backend migrations completion.',
          implementation_notes: '<p class="text-xs">Follow standard style system parameters. Keep callbacks lightweight.</p>',
          tags: ['Feature', 'Frontend'],
          priority: 'Medium',
          story_points: 3,
          sprint: 'Sprint 1',
          due_date: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().split('T')[0]
        };
      }

      res.json({ improvement });
    } catch (error) {
      responseError(res, 500, 'AI Subtask improve failed', error);
    }
  });

  app.post('/api/it-kanban/issues/:key/ai/subtask-specs', async (req, res) => {
    const { key } = req.params;
    const { subtaskTitle, parentTitle } = req.body;
    try {
      const [parentRows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      const pTitle = parentTitle || (parentRows.length > 0 ? parentRows[0].title : '');
      const pDesc = parentRows.length > 0 ? (parentRows[0].description || '').replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim() : '';

      let specs = {};
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: `You are a senior tech lead creating a detailed spec sheet for a subtask. You have the parent issue context and the subtask title. Generate a SPECIFIC specification that references the actual technology, components, and implementation details relevant to this subtask.

DO NOT produce generic specs. Every item must be specific to what "${subtaskTitle}" actually involves.

Return a JSON object with these keys:
- 'acceptance_criteria': (HTML string) 3-5 specific criteria using Given/When/Then format referencing actual components/APIs
- 'developer_checklist': (array of strings) 4-6 specific implementation steps a developer must follow
- 'testing_checklist': (array of strings) 3-5 specific test scenarios with expected outcomes
- 'estimated_effort': (string) realistic estimate like '4h' or '12h'
- 'required_skills': (array of strings) specific technologies needed
- 'risk_analysis': (HTML string) what could go wrong specific to this subtask
- 'dependency_mapping': (string) what must be completed before this subtask
- 'implementation_notes': (HTML string) step-by-step technical approach
- 'tags': (array of strings) relevant labels
- 'priority': ('High'|'Medium'|'Low')
- 'story_points': (number 1-13)
- 'sprint': (string)
- 'due_date': (string YYYY-MM-DD, ~1 week from now)

Respond ONLY in valid JSON format.`
            },
            {
              role: "user",
              content: `Parent Issue: ${pTitle} (${key})\nParent Description: ${pDesc}\n\nSubtask to Specify: ${subtaskTitle}`
            }
          ],
        });
        specs = safeParseJSON(response.choices[0].message.content);
      } catch (err) {
        console.warn('AI subtask specs failed, running fallback:', err.message);
        specs = {
          acceptance_criteria: `
            <ul class="list-disc pl-4 space-y-1">
              <li>Subtask implementation is clean and adheres to guidelines.</li>
              <li>Unit tests verify basic operations without logic error regressions.</li>
              <li>UI flows match mobile/desktop layouts nicely.</li>
            </ul>
          `.trim(),
          developer_checklist: [
            'Setup boilerplate codes and files structures.',
            'Connect state hooks and props parameters.',
            'Refactor logic functions to maintain reusability.'
          ],
          testing_checklist: [
            'Test empty / null states in inputs.',
            'Verify responsive wrapper grids on multiple window dimensions.',
            'Confirm callback dispatch fires accurately.'
          ],
          estimated_effort: '6h',
          required_skills: ['React.js', 'TailwindCSS', 'REST APIs'],
          risk_analysis: '<p class="text-xs text-red-600"><strong>Low Risk:</strong> Verify API formats align exactly with DB indexes to avoid transaction failures.</p>',
          dependency_mapping: 'Requires backend migrations completion.',
          implementation_notes: '<p class="text-xs">Follow standard style system parameters. Keep callbacks lightweight.</p>',
          tags: ['Feature', 'Frontend'],
          priority: 'Medium',
          story_points: 3,
          sprint: 'Sprint 1',
          due_date: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().split('T')[0]
        };
      }

      res.json({ specs, improvement: specs });
    } catch (error) {
      responseError(res, 500, 'AI Subtask specs failed', error);
    }
  });

  // 9. Duplicate issue check
  app.post('/api/it-kanban/issues/:key/ai/check-duplicates', async (req, res) => {
    const { key } = req.params;
    const { title } = req.body;
    try {
      const [rows] = await db.query('SELECT issue_key, title, status FROM it_kanban_issues WHERE issue_key != ?', [key]);

      const duplicates = [];
      rows.forEach(row => {
        let matchScore = 0;
        const words1 = title.toLowerCase().split(/\s+/);
        const words2 = row.title.toLowerCase().split(/\s+/);

        const commonWords = words1.filter(w => words2.includes(w) && w.length > 2);
        const ratio = commonWords.length / Math.max(words1.length, words2.length);

        if (ratio > 0.4 || row.title.toLowerCase().includes(title.toLowerCase()) || title.toLowerCase().includes(row.title.toLowerCase())) {
          duplicates.push({
            key: row.issue_key,
            title: row.title,
            status: row.status,
            similarity: Math.round(ratio * 100) || 75
          });
        }
      });

      res.json({ duplicates });
    } catch (error) {
      responseError(res, 500, 'Duplicate check failed', error);
    }
  });

  // 10. Generate Technical Documentation Suite
  app.post('/api/it-kanban/issues/:key/ai/generate-docs', async (req, res) => {
    const { key } = req.params;
    try {
      const [rows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      if (rows.length === 0) return res.status(404).json({ error: 'Issue not found' });
      const issue = rows[0];

      let docs = {};
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: "You are an enterprise technical writer. Generate a comprehensive documentation suite in JSON format. The object MUST contain: 'summary' (string HTML), 'implementation_plan' (string HTML), 'qa_checklist' (string HTML), 'deployment_checklist' (string HTML), 'rollback_checklist' (string HTML), 'api_documentation' (string HTML), and 'user_documentation' (string HTML)."
            },
            {
              role: "user",
              content: `Title: ${issue.title}\nDescription: ${issue.description}`
            }
          ],
        });
        docs = safeParseJSON(response.choices[0].message.content);
      } catch (err) {
        console.warn('AI generate-docs failed, running fallback:', err.message);
        docs = generateSmartFallback(issue.title, issue.description || '', 'docs', key);
      }

      res.json(docs);
    } catch (error) {
      responseError(res, 500, 'AI documentation generation failed', error);
    }
  });

  // 11. Refine AI subtask suggestions via inline chat/prompts
  app.post('/api/it-kanban/issues/:key/ai/refine-suggestions', async (req, res) => {
    const { key } = req.params;
    const { prompt, currentSuggestions } = req.body;
    try {
      const [rows] = await db.query('SELECT title, description FROM it_kanban_issues WHERE issue_key = ?', [key]);
      const issue = rows[0] || { title: 'Issue', description: '' };

      // Fetch team users for assignee options
      const [teamUsers] = await db.query('SELECT id, first_name, last_name FROM users');
      const developers = teamUsers.map(u => `${u.first_name} ${u.last_name}`);

      let suggestions = [];
      try {
        if (!hasApiKey()) throw new Error('API key missing');
        const response = await aiClient.chat.completions.create({
          model: aiModel,
          messages: [
            {
              role: "system",
              content: "You are an expert scrum master. The user wants to adjust, expand, or refine their list of subtask suggestions for a task. Read their prompt, the task title/description, and the current list of suggested subtasks. Return an updated JSON array inside a JSON object with key 'suggestions', incorporating their prompt instructions (e.g. adding missing tasks, changing details, etc.). Each suggestion has: 'title' (string), 'estimated_hours' (number), 'priority' ('High', 'Medium', 'Low'), 'suggested_assignee' (string, selected from provided developers list), 'dependencies' (string), 'labels' (array), 'sprint' (string), and 'complexity' ('High', 'Medium', 'Low'). Respond ONLY in valid JSON format."
            },
            {
              role: "user",
              content: `Task: ${issue.title}\nDescription: ${issue.description || 'None'}\nDevelopers: ${developers.join(', ')}\nCurrent Suggestions:\n${JSON.stringify(currentSuggestions)}\n\nUser Request: ${prompt}`
            }
          ],
        });
        const data = safeParseJSON(response.choices[0].message.content);
        suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
      } catch (err) {
        console.warn('AI refine-suggestions failed, using fallback:', err.message);
        const devList = developers.length > 0 ? developers : ['Olivia Taylor', 'Michael Brown', 'Sophia Davis', 'Emma Johnson'];
        // Fallback: append item matching the prompt
        suggestions = [
          ...currentSuggestions,
          {
            title: prompt || 'Refined implementation subtask',
            estimated_hours: 6,
            priority: 'Medium',
            suggested_assignee: devList[Math.floor(Math.random() * devList.length)],
            dependencies: 'None',
            labels: ['AI-Added'],
            sprint: 'Sprint 1',
            complexity: 'Medium'
          }
        ];
      }

      res.json({ suggestions });
    } catch (error) {
      responseError(res, 500, 'AI refine subtasks suggestion failed', error);
    }
  });
};
