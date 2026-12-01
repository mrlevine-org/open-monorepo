# 0001. heyyy is a GitHub App, not an OAuth App

Replaced by [0002](0002-sites-in-cloudflare-artifacts.md) on 2026-12-01.

Date: 2026-11-30. Decided by Mr. Levine.

## Decision

heyyy signs people in and acts on their repos as a GitHub App, with write access (Administration: write) so it can create each site's repo.

## Why

- People pick which repos heyyy can touch, instead of handing over everything their account can do.
- Its tokens expire quickly, so a leaked one stops working on its own.
- It needs write access to create each site's repo, and an App can ask for exactly that and nothing more.
