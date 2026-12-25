-- Proposal (deck) revisions: a sales_proposals row keeps a base number and a version, and a
-- revision points back to its parent with a note of what changed. Revising makes a new Draft
-- version (copied from the one sent) while the old one is kept as "Revised" in history.
-- These columns must exist for that; on an existing DB they already do, so every statement is a
-- no-op there. (routes/sales-proposal-routes.js: POST /:id/revise, shape(), GET /:id versions.
--  Also added at runtime if missing.) Safe to run more than once.

-- sales_proposals.quote_base — the shared number across all versions (e.g. QT-2026-0004).
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `sales_proposals` ADD COLUMN `quote_base` varchar(40) DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_proposals' AND COLUMN_NAME = 'quote_base');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- sales_proposals.version — 1 for the original, 2+ for each revision.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `sales_proposals` ADD COLUMN `version` int NOT NULL DEFAULT 1', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_proposals' AND COLUMN_NAME = 'version');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- sales_proposals.parent_id — the version this revision was copied from.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `sales_proposals` ADD COLUMN `parent_id` int DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_proposals' AND COLUMN_NAME = 'parent_id');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- sales_proposals.revision_note — what changed in this revision.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `sales_proposals` ADD COLUMN `revision_note` varchar(500) DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_proposals' AND COLUMN_NAME = 'revision_note');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
