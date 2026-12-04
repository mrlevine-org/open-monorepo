# 0001. A PowerShell module on Mr. Levine's PC

Date: 2026-12-04. Decided by Mr. Levine.

## Decision

209 is a PowerShell module that runs on Mr. Levine's school PC. It reads Canvas and runs commands on the lab server through PowerShell remoting. It is not a Cloudflare Worker.

## Why

The lab server is on the school network, which a Worker can't reach, and the Active Directory tools exist only there. This is an exception to the repo's Cloudflare and TypeScript default. The trade-off: it runs only from his PC, and it has tests but no deploy job.
