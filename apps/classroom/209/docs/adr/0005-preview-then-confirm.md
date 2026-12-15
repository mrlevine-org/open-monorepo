# 0005. Every server change shows a preview and waits for a yes

Date: 2026-12-04. Decided by Mr. Levine.

## Decision

Any command that changes the lab server shows a preview of exactly what will change, and runs only after Mr. Levine confirms. Reads need no confirmation. The one exception is the nightly wipe of the testing account ([ADR 0006](0006-shared-testing-account.md)): its preview is shown once, when the nightly task is set up.

## Why

Rosters change, and a wrong sync could lock out a whole period. The trade-off: one extra step on every change.
