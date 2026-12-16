CREATE TABLE participant_accounts (
  email text PRIMARY KEY,
  profile text NOT NULL,
  password_salt text,
  password_hash text,
  consent_version text,
  consent_at bigint,
  CHECK ((password_salt IS NULL) = (password_hash IS NULL))
);

CREATE INDEX participant_sessions_email ON participant_sessions (lower(profile::jsonb->>'email'));

INSERT INTO participant_accounts(email,profile)
SELECT DISTINCT ON (lower(profile::jsonb->>'email')) lower(profile::jsonb->>'email'),profile
FROM participant_sessions
WHERE profile::jsonb->>'verified'='true' AND profile::jsonb->>'email' LIKE '%@%'
ORDER BY lower(profile::jsonb->>'email'),expires DESC,hash;

CREATE TABLE participant_auth_actions (
  hash text PRIMARY KEY,
  email text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('register', 'quick', 'reset')),
  data text,
  expires bigint NOT NULL,
  UNIQUE (email,purpose),
  CHECK ((purpose='register') = (data IS NOT NULL))
);
CREATE INDEX participant_auth_expiry ON participant_auth_actions (expires);

ALTER TABLE mail_jobs ADD COLUMN template text NOT NULL DEFAULT 'legacy'
  CHECK (template IN ('legacy', 'register', 'recovery', 'changed'));
CREATE INDEX mail_pending_action ON mail_jobs (code_hash)
  WHERE state='queued' AND template IN ('register','recovery');

ALTER TABLE site_documents ADD COLUMN revision text NOT NULL DEFAULT '';
UPDATE site_documents SET revision=encode(sha256(file),'hex');
