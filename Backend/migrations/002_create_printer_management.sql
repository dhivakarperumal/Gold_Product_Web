CREATE TABLE IF NOT EXISTS printer_configurations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  printer_name VARCHAR(120) NOT NULL,
  connection_type VARCHAR(16) NOT NULL,
  brand VARCHAR(100) NULL,
  model VARCHAR(100) NULL,
  ip_address VARCHAR(45) NULL,
  port SMALLINT UNSIGNED NULL,
  bluetooth_device_id VARCHAR(512) NULL,
  bluetooth_device_name VARCHAR(120) NULL,
  windows_printer_name VARCHAR(255) NULL,
  paper_size ENUM('58mm', '80mm', 'A4') NOT NULL DEFAULT '80mm',
  print_width SMALLINT UNSIGNED NOT NULL DEFAULT 48,
  character_encoding VARCHAR(40) NOT NULL DEFAULT 'CP437',
  copies TINYINT UNSIGNED NOT NULL DEFAULT 1,
  print_context VARCHAR(20) NOT NULL DEFAULT 'all',
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  default_user_context VARCHAR(290) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (
      CASE WHEN is_default = 1 THEN CONCAT(user_id, ':', print_context) ELSE NULL END
    ) STORED,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_printer_default_user_context (default_user_context),
  KEY idx_printer_config_user (user_id, connection_type, is_active),
  CONSTRAINT fk_printer_config_user FOREIGN KEY (user_id)
    REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS printer_print_jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  printer_id BIGINT UNSIGNED NULL,
  job_type ENUM('test', 'receipt', 'loan', 'invoice', 'reprint') NOT NULL DEFAULT 'test',
  status ENUM('queued', 'printing', 'completed', 'failed') NOT NULL DEFAULT 'queued',
  paper_size ENUM('58mm', '80mm', 'A4') NOT NULL DEFAULT '80mm',
  copies TINYINT UNSIGNED NOT NULL DEFAULT 1,
  message VARCHAR(500) NULL,
  metadata_json LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL,
  KEY idx_printer_jobs_user_created (user_id, created_at),
  KEY idx_printer_jobs_printer (printer_id),
  CONSTRAINT fk_printer_job_user FOREIGN KEY (user_id)
    REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_printer_job_printer FOREIGN KEY (printer_id)
    REFERENCES printer_configurations(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS printer_connection_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  printer_id BIGINT UNSIGNED NULL,
  status ENUM('pending', 'connected', 'failed') NOT NULL DEFAULT 'pending',
  message VARCHAR(500) NULL,
  metadata_json LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_printer_logs_user_created (user_id, created_at),
  KEY idx_printer_logs_printer (printer_id),
  CONSTRAINT fk_printer_log_user FOREIGN KEY (user_id)
    REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_printer_log_printer FOREIGN KEY (printer_id)
    REFERENCES printer_configurations(id) ON DELETE SET NULL
);
