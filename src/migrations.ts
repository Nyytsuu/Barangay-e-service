export const migrations = [{ version: 1, sql: `
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
 full_name TEXT NOT NULL, phone TEXT, address TEXT NOT NULL DEFAULT '',
 role TEXT NOT NULL CHECK(role IN ('resident','staff','admin')),
 is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)), verified_at TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE TABLE document_types (
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL,
 requirements_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(requirements_json)),
 fee_centavos INTEGER NOT NULL DEFAULT 0 CHECK(fee_centavos >= 0),
 processing_days INTEGER NOT NULL DEFAULT 3 CHECK(processing_days >= 0),
 is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE requests (
 id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
 resident_id TEXT NOT NULL REFERENCES users(id), document_type_id TEXT NOT NULL REFERENCES document_types(id),
 processed_by_staff_id TEXT REFERENCES users(id), purpose TEXT NOT NULL,
 details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
 resident_snapshot_json TEXT NOT NULL CHECK(json_valid(resident_snapshot_json)),
 service_snapshot_json TEXT NOT NULL CHECK(json_valid(service_snapshot_json)),
 fee_centavos INTEGER NOT NULL DEFAULT 0 CHECK(fee_centavos >= 0),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','approved','ready_for_pickup','released','rejected','cancelled')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX requests_owner_idx ON requests(resident_id,created_at DESC);
CREATE INDEX requests_status_idx ON requests(status,created_at DESC);
CREATE INDEX requests_staff_idx ON requests(processed_by_staff_id,created_at DESC);
CREATE TABLE request_history (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), actor_id TEXT NOT NULL REFERENCES users(id),
 from_status TEXT, to_status TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX history_request_idx ON request_history(request_id,created_at);
CREATE TABLE request_comments (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), author_id TEXT NOT NULL REFERENCES users(id),
 body TEXT NOT NULL, is_internal INTEGER NOT NULL DEFAULT 0 CHECK(is_internal IN (0,1)), created_at TEXT NOT NULL
);
CREATE INDEX comments_request_idx ON request_comments(request_id,created_at);
CREATE TABLE request_attachments (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), uploaded_by TEXT NOT NULL REFERENCES users(id),
 file_name TEXT NOT NULL, content_type TEXT NOT NULL CHECK(content_type IN ('application/pdf','image/png','image/jpeg')),
 byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 1 AND 5242880), content BLOB NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX attachments_request_idx ON request_attachments(request_id);
CREATE TABLE notifications (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), request_id TEXT REFERENCES requests(id),
 message TEXT NOT NULL, delivery_status TEXT NOT NULL DEFAULT 'unread' CHECK(delivery_status IN ('unread','read')),
 read_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX notifications_owner_idx ON notifications(user_id,created_at DESC);
CREATE TABLE audit_logs (
 id TEXT PRIMARY KEY, actor_id TEXT REFERENCES users(id), action TEXT NOT NULL, entity_type TEXT NOT NULL,
 entity_id TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)), created_at TEXT NOT NULL
);
CREATE INDEX audit_created_idx ON audit_logs(created_at DESC);
CREATE TRIGGER audit_immutable_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'Audit records are immutable'); END;
CREATE TRIGGER audit_immutable_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'Audit records are immutable'); END;
INSERT INTO document_types (id,name,description,requirements_json,fee_centavos,processing_days,is_active,created_at,updated_at) VALUES
 ('barangay-clearance','Barangay Clearance','Request a barangay clearance for your stated purpose.','["Valid identification","Proof of residence"]',0,3,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('certificate-of-residency','Certificate of Residency','Request certification of residency.','["Valid identification","Proof of residence"]',0,3,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('certificate-of-indigency','Certificate of Indigency','Request a certificate of indigency for staff assessment.','["Valid identification","Proof of residence"]',0,3,1,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
` }, { version: 2, sql: `
CREATE TABLE notification_contacts (
 user_id TEXT NOT NULL REFERENCES users(id), channel TEXT NOT NULL CHECK(channel IN ('email','sms')),
 destination TEXT NOT NULL, verified_at TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 PRIMARY KEY(user_id,channel)
);
CREATE TABLE contact_challenges (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), channel TEXT NOT NULL CHECK(channel IN ('email','sms')),
 destination TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 expires_at TEXT NOT NULL, consumed_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX challenges_user_idx ON contact_challenges(user_id,channel,created_at);
CREATE INDEX challenges_destination_idx ON contact_challenges(channel,destination,created_at);
CREATE TABLE notification_deliveries (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), notification_id TEXT REFERENCES notifications(id),
 challenge_id TEXT REFERENCES contact_challenges(id), channel TEXT NOT NULL CHECK(channel IN ('email','sms')),
 destination TEXT NOT NULL, subject TEXT NOT NULL, body_encrypted TEXT,
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','accepted','failed','unknown','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0), next_attempt_at TEXT NOT NULL, locked_at TEXT,
 provider_id TEXT, error_code TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 CHECK ((notification_id IS NOT NULL AND challenge_id IS NULL) OR (notification_id IS NULL AND challenge_id IS NOT NULL)),
 UNIQUE(notification_id,channel), UNIQUE(challenge_id)
);
CREATE INDEX deliveries_queue_idx ON notification_deliveries(status,next_attempt_at);
CREATE INDEX deliveries_user_idx ON notification_deliveries(user_id,created_at DESC);
CREATE TRIGGER invalidate_notification_email AFTER UPDATE OF email ON users
 WHEN lower(trim(OLD.email)) != lower(trim(NEW.email)) BEGIN
 DELETE FROM notification_contacts WHERE user_id = NEW.id AND channel = 'email';
 UPDATE contact_challenges SET consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = NEW.id AND channel = 'email' AND consumed_at IS NULL;
 UPDATE notification_deliveries SET status='cancelled', body_encrypted=NULL, error_code='contact_changed', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE user_id=NEW.id AND channel='email' AND status='queued';
 END;
CREATE TRIGGER invalidate_notification_phone AFTER UPDATE OF phone ON users
 WHEN COALESCE(OLD.phone,'') != COALESCE(NEW.phone,'') BEGIN
 DELETE FROM notification_contacts WHERE user_id = NEW.id AND channel = 'sms';
 UPDATE contact_challenges SET consumed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = NEW.id AND channel = 'sms' AND consumed_at IS NULL;
 UPDATE notification_deliveries SET status='cancelled', body_encrypted=NULL, error_code='contact_changed', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE user_id=NEW.id AND channel='sms' AND status='queued';
 END;
CREATE TRIGGER disable_notification_account AFTER UPDATE OF is_active ON users
 WHEN NEW.is_active=0 BEGIN
 UPDATE notification_contacts SET enabled=0 WHERE user_id=NEW.id;
 UPDATE contact_challenges SET consumed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id=NEW.id AND consumed_at IS NULL;
 UPDATE notification_deliveries SET status='cancelled',body_encrypted=NULL,error_code='account_disabled',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE user_id=NEW.id AND status='queued';
 END;
` }];
