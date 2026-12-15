# 209

Mr. Levine's computer-lab logins, named for his classroom. Canvas rosters decide who gets an account; 209 creates, tags, resets and turns off the lab accounts to match, and reports on them. Part of classroom (root ADR 0019): the monorepo's root `CLAUDE.md` and [classroom's](../CLAUDE.md) rules apply; this file only adds 209's.

## How it works

- **A PowerShell module on Mr. Levine's PC, not a Worker** ([ADR 0001](docs/adr/0001-powershell-on-the-pc.md)). It reads Canvas and runs commands on the lab server over PowerShell remoting.
- **Settings and secrets live outside the repo**, in the `Secrets` folder of his user profile: the Canvas token, the lab server's name, the OU, the output folder, the testing page's code. Load them at runtime. Never print, log or commit them.
- **Every change to the server shows a preview first and runs only after Mr. Levine confirms** ([ADR 0005](docs/adr/0005-preview-then-confirm.md)). Read-only actions need no confirmation.
- **Accounts are turned off, never deleted** ([ADR 0004](docs/adr/0004-turn-off-never-delete.md)).
- Usernames are the Canvas login_id ([ADR 0002](docs/adr/0002-canvas-login-id.md)). Starting passwords are unique, on slips ([ADR 0003](docs/adr/0003-unique-passwords-on-slips.md)).
- The shared testing account is wiped every night ([ADR 0006](docs/adr/0006-shared-testing-account.md)).
- Use the words in [GLOSSARY.md](GLOSSARY.md), the same way in code and chat.
- **The code is the `Room209` module** in `Room209/`. Settings go in `Secrets\209.config.psd1` in his user profile (a template is in `config/`). Try it: `Import-Module .\Room209\Room209.psd1; Show-LabStatus`.
- **Creating accounts:** `Sync-LabAccounts -Period '4-6(A)'` shows a preview and a plan ID; `Sync-LabAccounts -Period '4-6(A)' -Apply <plan ID>` runs that exact plan, or nothing if the roster or accounts changed since. It creates accounts (username = login_id, cut to 20 characters when longer), records the Canvas ID in `employeeID`, the periods in the description, and adds each student to a `209 <period>` group in the Students OU. Slips (with passwords) and a log (without) go to the report folder.
- **Resetting passwords:** `Reset-LabPasswords -Student <login_id, Canvas ID or full name>` or `-Period '4-6(A)'` shows a preview and a plan ID; add `-Apply <plan ID>` to run exactly that plan. It needs a student or a period (never the whole roster), skips turned-off accounts, unlocks locked ones, and sets a new unique starting password that must be changed at first sign-in. Slips and the log go to the report folder, like the sync.
- **Older accounts (made before 209):** `Update-LabUsernames` previews renaming any student's account whose username isn't their login_id; `-Apply <plan ID>` renames it (same account: files, groups and Canvas ID stay) and gives it a new starting password on a slip.
- **One PDF of slips:** `Export-SlipsPdf` merges every slip file in the report folder's `slips` folder into one PDF (sorted by period in number order, then last name A to Z; last names come from Canvas; the newest slip wins if a student has two), using Edge. Changes nothing on the server. The PDF holds passwords: print it, hand out, then delete it and the slip files.
- Tests are in `test/run.ps1` (plain PowerShell, made-up students). Run `npm test --workspace apps/classroom`.

## Rules

- **Student names, IDs and passwords are private records.** Rosters, reports and slips stay out of git (`.gitignore` covers `*.csv`, `reports/`, `out/`). Tests use made-up names only, never a real student.
- **No hidden monitoring:** no screen capture, no keystroke logging. Screen monitoring is a classroom-management tool the school approves.
- Never put a hostname, IP, domain name, account name or code in the repo; it will be public.
- Claude never sends the coaches' note or any email. It drafts; Mr. Levine sends.
