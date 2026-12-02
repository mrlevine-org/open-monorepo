# 0009. Apps deploy from GitHub Actions when a pull request merges

Date: 2026-12-01, built 2026-12-02. Decided by Mr. Levine.

## Decision

Each app deploys to Cloudflare from GitHub Actions when a pull request that changes it merges into `main` (`.github/workflows/deploy.yml`). A deploy can also be started by hand from the Actions tab. Nobody deploys from a laptop. Database migrations stay a separate, asked-for step.

## Why

- Every deploy matches `main`, and there's nothing to set up on each computer.
- heyyy's Sandbox image needs Docker to build, and GitHub's runners have it (2026-12-02: Mr. Levine chose Actions over installing Docker locally).
- Merging already means live for these apps ([0006](0006-merge-live-apps-when-checks-pass.md)), so deploying on merge just makes that true.

The trade-offs: when GitHub Actions is down, nothing deploys (it was down on 2026-12-02). The Cloudflare token lives in GitHub's secrets, so GitHub access now reaches Cloudflare deploys.
