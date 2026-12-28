-- What the owner said should be different when they tapped Try again (#1166). It stays here, for the agent, and never goes
-- on the public issue.
ALTER TABLE retries ADD COLUMN note TEXT;
