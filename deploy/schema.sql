CREATE TABLE IF NOT EXISTS registrations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source ENUM('email', 'google') NOT NULL,
  google_subject VARCHAR(255) COLLATE utf8mb4_bin NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY registrations_email (email),
  UNIQUE KEY registrations_google_subject (google_subject),
  KEY registrations_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  expires_at BIGINT UNSIGNED NOT NULL,
  KEY admin_sessions_expires_at (expires_at)
) ENGINE=InnoDB;
