# 0006. A clearly named shared testing account, wiped nightly

Date: 2026-12-04. Decided by Mr. Levine.

## Decision

Athletes' concussion testing uses one clearly named shared account. Every night its saved data on the lab PCs is wiped, and signing in opens the test page. Mr. Levine tells the coaches the name. The page's code never goes in the repo.

## Why

Athletes forget to sign out, and the next student could open the last one's session. Test results are health information. The trade-off: the nightly wipe runs without a preview each night.
