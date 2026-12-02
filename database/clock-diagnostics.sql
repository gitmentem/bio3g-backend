-- Apply independently to each configured tenant DB. No destructive changes.
-- REQUIRED: attendance must use InnoDB for atomic receipts + punches.
-- Check first: SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='attendance';
CREATE TABLE IF NOT EXISTS mobile_clock_receipts (
  site_id INT NOT NULL, reader_id INT NOT NULL,
  client_punch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payload_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  attendance_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(site_id,reader_id,client_punch_id),
  UNIQUE KEY clock_receipt_attendance(site_id,reader_id,attendance_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS mobile_diagnostic_events (
  site_id INT NOT NULL, reader_id INT NOT NULL,
  event_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  occurred_at DATETIME(3) NOT NULL, received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  action VARCHAR(40) NOT NULL, outcome VARCHAR(16) NOT NULL,
  attempt_id CHAR(36) NULL, client_punch_id CHAR(36) NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY(site_id,reader_id,event_id),
  KEY diagnostic_reader_time(site_id,reader_id,received_at),
  KEY diagnostic_attempt(site_id,attempt_id),
  KEY diagnostic_punch(site_id,client_punch_id)
) ENGINE=InnoDB;

-- Maintenance (schedule daily for inactive readers too):
-- DELETE FROM mobile_diagnostic_events WHERE received_at < UTC_TIMESTAMP() - INTERVAL 14 DAY;
