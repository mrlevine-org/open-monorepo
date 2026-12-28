# The box the agent works in: OpenCode at a pinned version, git and ripgrep, and no keys. It's started with no internet.
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ripgrep ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g opencode-ai@1.19.6
