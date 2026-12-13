# 0016. Private admin data lives in the park's own database

Date: 2026-12-12. Decided by Mr. Levine, in the MyTextMate move (#19).

## Decision

- **Contracts, the sales plan and costs go in a new D1 database owned by the park,** not in the repo and not in one app's database. The park shows it, behind Cloudflare Access, and Claude reads it through the Cloudflare MCP.
- **The park grows into its own app (`apps/park`, #21) for the whole monorepo,** not only MyTextMate. Its current code moves out of MyTextMate's Worker then. The park comes after the MyTextMate move, and is grilled first.
- **Sales automation is a park project.** Claude still only drafts emails; Mr. Levine sends them (root `CLAUDE.md`).
- **Staying as files in `~/secrets` or outside the repo:** keys and logins.
- **None of it goes in a public file.** The MyTextMate move leaves these details out of `apps/mytextmate/` and its docs.

## Why

- The repo is public, so private details need a home that is not git.
- The park already holds these tables, and needs to be monorepo-wide. One private database it owns is simpler than data spread across apps' databases.
- Claude and the park both need to read it, and a database does that without copying files between computers.

## Until then

The existing rows stay in MyTextMate's D1. A new D1 is a Cloudflare change, so it needs Mr. Levine's OK when it's made.
