-- Lead-scoped quotations & proposals: a quotation (estimations) or a presentation proposal
-- (sales_proposals) can be made against a LEAD before it ever becomes a deal, and carries over
-- to the deal on conversion. These columns must exist for that; on an existing DB they already do,
-- so every statement is a no-op there.
-- (routes/sales-flow-routes.js: POST /leads/:id/quotations, loadLeadQuotations, convert carry-over;
--  routes/sales-proposal-routes.js: leadId proposals. Also added at runtime if missing.)
-- Safe to run more than once.

-- estimations.lead_id — the lead a quotation belongs to when there is no deal yet.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `estimations` ADD COLUMN `lead_id` int DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'estimations' AND COLUMN_NAME = 'lead_id');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- estimations.deal_id — set when the quotation is on (or carried over to) a deal.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `estimations` ADD COLUMN `deal_id` int DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'estimations' AND COLUMN_NAME = 'deal_id');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- estimations.client_id — the customer/company the quotation bills to, once known.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `estimations` ADD COLUMN `client_id` int DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'estimations' AND COLUMN_NAME = 'client_id');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- sales_proposals.lead_id — a presentation proposal made against a lead (no deal).
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `sales_proposals` ADD COLUMN `lead_id` int DEFAULT NULL', 'SELECT 1')
  FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_proposals' AND COLUMN_NAME = 'lead_id');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Index: a lead's own quotations are read by `WHERE lead_id = ? AND deal_id IS NULL`.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `estimations` ADD INDEX `idx_est_lead` (`lead_id`)', 'SELECT 1')
  FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'estimations' AND INDEX_NAME = 'idx_est_lead');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Index: a lead's own proposals.
SET @sql := (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `sales_proposals` ADD INDEX `idx_sprop_lead` (`lead_id`)', 'SELECT 1')
  FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_proposals' AND INDEX_NAME = 'idx_sprop_lead');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
