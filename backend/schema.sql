-- ==========================================================================
-- schema.sql — Event Verse ✦ MySQL 8.0+ Relational Database Schema
-- Zero demo/seed rows. Run via MySQL CLI or automatically via backend/db.py.
-- ==========================================================================

CREATE DATABASE IF NOT EXISTS event_verse
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE event_verse;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  role ENUM('student', 'organizer', 'coordinator', 'admin') NOT NULL DEFAULT 'student',
  status ENUM('active', 'suspended', 'pending') NOT NULL DEFAULT 'active',
  roll_no VARCHAR(64) DEFAULT '',
  department VARCHAR(64) DEFAULT 'CSE',
  year VARCHAR(32) DEFAULT '1st Year',
  phone VARCHAR(32) DEFAULT '',
  dob DATE NULL,
  designation VARCHAR(120) DEFAULT '',
  bio TEXT NULL,
  profile_picture MEDIUMTEXT NULL,
  assigned_event_id VARCHAR(96) DEFAULT 'all',
  auth_method VARCHAR(32) NOT NULL DEFAULT 'password',
  password_hash VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_active_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_users_role (role),
  INDEX idx_users_status (status),
  INDEX idx_users_created_at (created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sessions (
  token VARCHAR(128) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  INDEX idx_sessions_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS events (
  id VARCHAR(96) PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'Technical',
  description TEXT NOT NULL,
  event_date DATE NOT NULL,
  event_time VARCHAR(16) NOT NULL DEFAULT '10:00',
  deadline DATE NOT NULL,
  venue VARCHAR(200) NOT NULL,
  organizer VARCHAR(160) NOT NULL,
  participation_type ENUM('solo', 'group') NOT NULL DEFAULT 'solo',
  min_team_size INT NOT NULL DEFAULT 1,
  max_team_size INT NOT NULL DEFAULT 1,
  is_paid TINYINT(1) NOT NULL DEFAULT 0,
  fee INT NOT NULL DEFAULT 0,
  fee_type ENUM('per_team', 'per_person') NOT NULL DEFAULT 'per_person',
  capacity INT NOT NULL DEFAULT 50,
  registered_count INT NOT NULL DEFAULT 0,
  status ENUM('open', 'closed') NOT NULL DEFAULT 'open',
  eligible_departments JSON NULL,
  rules JSON NULL,
  poster_url MEDIUMTEXT NULL,
  upi_id VARCHAR(160) DEFAULT '',
  payment_qr_url MEDIUMTEXT NULL,
  payment_qr_hash VARCHAR(64) DEFAULT '',
  payment_qr_dhash VARCHAR(16) DEFAULT '',
  coordinator_ids JSON NULL,
  assigned_coordinators JSON NULL,
  created_by VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NULL,
  INDEX idx_events_status (status),
  INDEX idx_events_date (event_date),
  INDEX idx_events_created_by (created_by),
  CONSTRAINT fk_events_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS registrations (
  reg_id VARCHAR(40) PRIMARY KEY,
  event_id VARCHAR(96) NOT NULL,
  event_title VARCHAR(200) NOT NULL,
  participation_type ENUM('solo', 'group') NOT NULL DEFAULT 'solo',
  team_name VARCHAR(120) DEFAULT '',
  leader_name VARCHAR(160) NOT NULL,
  leader_email VARCHAR(255) NOT NULL,
  leader_roll_no VARCHAR(64) NOT NULL,
  leader_phone VARCHAR(32) NOT NULL,
  department VARCHAR(64) DEFAULT 'CSE',
  year VARCHAR(32) DEFAULT '1st Year',
  amount_paid INT NOT NULL DEFAULT 0,
  payment_status ENUM('free', 'paid', 'pending') NOT NULL DEFAULT 'free',
  payment_method VARCHAR(64) NOT NULL DEFAULT 'Free Entry',
  transaction_ref VARCHAR(64) NOT NULL DEFAULT 'FREE-PASS',
  payment_proof_url MEDIUMTEXT NULL,
  payment_proof_hash VARCHAR(64) DEFAULT '',
  raw_proof_hash VARCHAR(64) DEFAULT '',
  perceptual_hash VARCHAR(16) DEFAULT '',
  notes TEXT NULL,
  checked_in TINYINT(1) NOT NULL DEFAULT 0,
  registered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_reg_event (event_id),
  INDEX idx_reg_leader_email (leader_email),
  INDEX idx_reg_proof_hash (payment_proof_hash),
  INDEX idx_reg_raw_proof_hash (raw_proof_hash),
  INDEX idx_reg_tx_ref (transaction_ref),
  CONSTRAINT fk_reg_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS registration_members (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reg_id VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  roll_no VARCHAR(64) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(32) NOT NULL,
  department VARCHAR(64) DEFAULT 'CSE',
  INDEX idx_members_reg (reg_id),
  CONSTRAINT fk_member_reg FOREIGN KEY (reg_id) REFERENCES registrations(reg_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  actor_id VARCHAR(64) NOT NULL,
  actor_name VARCHAR(160) NOT NULL,
  actor_email VARCHAR(255) NOT NULL,
  target_user_id VARCHAR(64) NOT NULL,
  target_email VARCHAR(255) NOT NULL,
  action VARCHAR(64) NOT NULL,
  details TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_target (target_user_id),
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB;
