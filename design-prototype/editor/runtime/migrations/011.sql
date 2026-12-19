ALTER TABLE card_generation_jobs
  ADD COLUMN retry_at bigint,
  ADD COLUMN codex_profile uuid,
  ADD COLUMN codex_tokens bigint CHECK (codex_tokens BETWEEN 0 AND 1000000000);

CREATE INDEX card_generation_codex_usage ON card_generation_jobs (codex_profile, finished_at)
  WHERE codex_profile IS NOT NULL;
