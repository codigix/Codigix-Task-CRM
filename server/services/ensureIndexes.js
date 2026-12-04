/**
 * Adds missing lookup indexes in the background after start-up. Each entry is skipped when the table or a
 * column does not exist, or when an index already starts with the same columns, so it is safe to run on every boot.
 * Indexes are created ONLINE (no table lock) and one at a time so start-up and live traffic are not blocked.
 */
const WANTED = [
  ['it_kanban_issues', ['status']],
  ['it_kanban_issues', ['assignee']],
  ['it_kanban_issues', ['reporter']],
  ['it_kanban_issues', ['project_id']],
  ['it_kanban_issues', ['sprint_id', 'status']],
  ['it_kanban_issues', ['due_date']],
  ['it_kanban_issues', ['created_at']],
  ['it_kanban_issues', ['updated_at']],
  ['it_kanban_history', ['issue_key']],
  ['it_kanban_worklogs', ['issue_key']],
  ['it_kanban_attachments', ['issue_key']],
  ['sheet_sync_items', ['issue_key']],
  ['sprints', ['project_id', 'status']],
  ['notifications', ['user_id', 'is_read']],
  ['notifications', ['created_at']],
  ['tasks', ['assigned_to']],
  ['tasks', ['status']],
  ['tasks', ['due_date']],
  ['leads', ['assigned_to']],
  ['leads', ['status']],
  ['deals', ['stage']],
  ['activities', ['created_at']],
  ['chat_messages', ['conversation_id', 'created_at']],
  ['attendance', ['user_id', 'date']],
  ['meetings', ['start_time']]
];

module.exports = async function ensureIndexes(pool) {
  let added = 0;
  for (const [table, cols] of WANTED) {
    try {
      const [have] = await pool.query(
        'SELECT index_name i, GROUP_CONCAT(column_name ORDER BY seq_in_index) c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? GROUP BY index_name',
        [table]
      );
      if (!have.length) { // no indexes at all: either no such table, or a table with none (still try if columns exist)
        const [ex] = await pool.query('SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [table]);
        if (!ex.length) continue;
      }
      const [present] = await pool.query(
        'SELECT column_name c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name IN (?)',
        [table, cols]
      );
      if (present.length !== cols.length) continue;
      const want = cols.join(',');
      if (have.some(h => h.c === want || h.c.startsWith(want + ','))) continue;
      await pool.query(`ALTER TABLE \`${table}\` ADD INDEX \`ix_${cols.join('_')}\` (${cols.map(c => `\`${c}\``).join(',')}), ALGORITHM=INPLACE, LOCK=NONE`);
      added++;
    } catch (e) {
      // A TEXT column or an engine that cannot build online: skip, never break start-up.
    }
  }
  if (added) console.log(`✓ Added ${added} database indexes`);
};
