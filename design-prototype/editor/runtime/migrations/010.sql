ALTER TABLE card_generation_jobs
  ADD COLUMN admin_test boolean NOT NULL DEFAULT false,
  ADD COLUMN started_at bigint,
  ADD COLUMN finished_at bigint,
  ADD COLUMN layout jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN card_entry integer REFERENCES entries (id) ON DELETE SET NULL;
