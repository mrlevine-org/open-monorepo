# The agent

Runs the monorepo a job at a time ([root ADR 0033](../../docs/adr/0033-an-agent-runs-the-monorepo.md)). The monorepo's root `CLAUDE.md` rules apply; this file only adds the agent's. So far it has one part: the trial.

## How it works

- **The box** (`Dockerfile`, `opencode.json`): OpenCode at a pinned version, with no internet and no keys. It can change files in its checkout and run commands there, nothing else.
- **The proxy** (`trial/proxy.mjs`) is the box's only way out. It holds the Workers AI key, passes questions to one model, counts tokens, and stops at a spending cap. On a home computer, a local model takes its place.
- **The trial** (`trial/run.mjs`): each model answers finished issues from the code as it was before their fix. The fix's own tests, which the model never sees, score it. Issues, models and prices are in `trial/trial.json`.
- **To run it:** `gh workflow run trial.yml`, for a few issues or models with `-f issues='[753]' -f models='["gpt-oss-120b"]'`. The table is on the run's page.

`npm test` runs the tests. Use the words in [GLOSSARY.md](GLOSSARY.md).
