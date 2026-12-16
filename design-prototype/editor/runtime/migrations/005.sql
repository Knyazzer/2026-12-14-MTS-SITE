CREATE TABLE participant_admins (
  email text PRIMARY KEY REFERENCES participant_accounts(email) ON DELETE CASCADE,
  granted_by text NOT NULL REFERENCES participant_accounts(email),
  CHECK (email <> granted_by)
);
