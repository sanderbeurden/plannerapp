CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  email_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_by_user ON sessions(user_id);
CREATE INDEX sessions_by_expiry ON sessions(expires_at);

CREATE TABLE auth_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
  expires_at INTEGER NOT NULL,
  UNIQUE (user_id, purpose)
);
CREATE INDEX tokens_by_expiry ON auth_tokens(expires_at);

-- Consuming a token and changing the account are one atomic operation.
CREATE TRIGGER consume_verification AFTER UPDATE OF email_verified_at ON users
BEGIN
  DELETE FROM auth_tokens WHERE user_id = NEW.id AND purpose = 'verify';
END;

CREATE TRIGGER invalidate_credentials AFTER UPDATE OF password_hash ON users
BEGIN
  DELETE FROM auth_tokens WHERE user_id = NEW.id;
  DELETE FROM sessions WHERE user_id = NEW.id;
END;

CREATE TABLE auth_limits (
  key TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX limits_by_expiry ON auth_limits(expires_at);

CREATE TABLE auth_audit (
  id INTEGER PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX audit_by_time ON auth_audit(created_at);
CREATE INDEX audit_by_user ON auth_audit(user_id);

CREATE TABLE clients (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (id, user_id),
  UNIQUE (user_id, first_name, last_name)
);

CREATE TABLE services (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  price_cents INTEGER CHECK (price_cents >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (id, user_id)
);
CREATE INDEX services_by_name ON services(user_id, name);

CREATE TABLE appointments (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL CHECK (end_time > start_time),
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'hold', 'cancelled')),
  notes TEXT,
  recurrence_group_id TEXT,
  recurrence_rule TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (client_id, user_id) REFERENCES clients(id, user_id),
  FOREIGN KEY (service_id, user_id) REFERENCES services(id, user_id)
);
CREATE INDEX appointments_by_time ON appointments(user_id, start_time, end_time);
CREATE INDEX appointments_by_group ON appointments(user_id, recurrence_group_id, start_time);
CREATE INDEX appointments_by_client ON appointments(user_id, client_id);
CREATE INDEX appointments_by_service ON appointments(user_id, service_id);

-- Half-open UTC intervals allow back-to-back bookings. Check at write time,
-- including every row of a series, even if an earlier preview was conflict-free.
CREATE TRIGGER prevent_insert_overlap BEFORE INSERT ON appointments
WHEN NEW.status <> 'cancelled' AND EXISTS (
  SELECT 1 FROM appointments
  WHERE user_id = NEW.user_id AND status <> 'cancelled'
    AND start_time < NEW.end_time AND end_time > NEW.start_time
)
BEGIN
  SELECT RAISE(ABORT, 'APPOINTMENT_OVERLAP');
END;

CREATE TRIGGER prevent_update_overlap BEFORE UPDATE ON appointments
WHEN NEW.status <> 'cancelled' AND EXISTS (
  SELECT 1 FROM appointments
  WHERE user_id = NEW.user_id AND id <> OLD.id AND status <> 'cancelled'
    AND start_time < NEW.end_time AND end_time > NEW.start_time
)
BEGIN
  SELECT RAISE(ABORT, 'APPOINTMENT_OVERLAP');
END;

CREATE TABLE IF NOT EXISTS channel_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'whatsapp')),
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected')),
  account_name TEXT,
  external_account_id TEXT,
  connected_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, platform),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
