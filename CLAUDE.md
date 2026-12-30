# Monorepo

**Mr. Levine uses computer science to solve real people's problems, and teaches his students to do the same.**

- **The problem:** Computers can help people with what gets in their way, but most people never learn how to make them do it.
- **The mission:** Solve real problems with computer science, out in the open, and teach others how.
- **How:** Define, Plan, Try, Reflect: the problem-solving process runs the whole repo. Define is the docs. Plan happens in chats. Try means real people use what was built. Reflect compares what they did with Define, and changes Define.

Each app's own rules are in its folder's `CLAUDE.md`.

## Apps

| Folder | Product | What it is |
|---|---|---|
| `apps/heyyy` | heyyy.website | Mr. Levine builds people's sites. Owners sign in with a code from their email and send requests; each becomes a public issue that Claude Code handles. Sites live in `sites/<name>`. |
| `apps/mytextmate` | MyTextMate | One text a day with what's coming up, for people who would otherwise forget. |
| `apps/classroom` | (no pages) | Mr. Levine the teacher's records and chores (root ADR 0019): Google sign-in and game scores, grading to Canvas, and his lab logins in `209/` (a PowerShell module on his PC). Every student record lives here. |
| `sites/mrlevine` | www.mrlevine.com | Mr. Levine's classes: each course's dated lessons, a glossary of concepts, and the games at `/games/`. Public content only; heyyy serves it. |
| `apps/admin` | The park | Mr. Levine's admin portal for every app, with the park, a cozy pixel town that grows from real production data. Behind Cloudflare Access, so the code is public and the numbers stay private. Not started yet. |
| `apps/agent` | The agent | Runs the monorepo a job at a time, so Mr. Levine only makes the big decisions, in the park (root ADR 0033). Until it can, Claude Code plays its part. |

Shared code goes in `packages/`, only once two apps need it. Every site heyyy serves, Mr. Levine's included, lives in `sites/<name>` (root ADR 0013).

## Start of Every Session

1. Invoke the `i-have-adhd` and `ocd-decision-finalizer` skills, say "ADHD mode and the decision finalizer are on for the rest of the session", and follow their rules in every message.
2. Read this file, the `CLAUDE.md` of the app you're working in, the roadmap's Now and Next in rank order, with their blockers (`gh project item-list 1 --owner mrlevine-org`), and the open pull requests (`gh pr list`).
3. Say what you understand, where things stand, and any questions.
4. Suggest a model and effort for the first slice (see Model and Effort), in a click-quiz.

## How We Work

- **Grill before building.** When a slice's Define isn't settled (a new feature, unclear terms or scope), Claude starts the `grilling` and `domain-modeling` skills (what `/grill-with-docs` does) before planning, and records the outcome in the app's `GLOSSARY.md` and an ADR.
- **Mr. Levine never has to type.** Every message that needs anything from him, a decision, a yes or no, a go or what's next, ends in a click-quiz in the pop-up, never a question or a "say go" in text: 2 to 4 options, a recommendation marked, and a one-line trade-off for each. The pop-up hides the message above it, so whatever he needs to decide goes in the question or a preview. Mr. Levine makes every decision.
- **Claude handles priority, as project manager.** The roadmap is the GitHub Project [Mr. Levine's roadmap](https://github.com/orgs/mrlevine-org/projects/1), Mr. Levine's view of everything. Every open issue is on it, with its App, and a Status of Now (1 to 3 projects), Waiting, Next or Later, in rank order: users affected now, then a close deadline, then what makes Mr. Levine a better teacher, then his current goal, then the rest. A project's parts are its sub-issues; a deadline is a milestone; an issue that can't start until another closes is marked Blocked by it, an issue that can't finish until a person acts is Waiting, with who it waits on, and doesn't count toward Now, and Claude checks for blockers before starting one. A new issue goes on the board when it's filed. Claude posts a status update on the board whenever Now or the outlook changes, and says what moved after each merge. Changing what's in Now is a click-quiz for Mr. Levine.
- **Small slices.** Each slice takes 30 minutes or less and ends with something Mr. Levine can try.
- **Claude does what it can alone first,** so his steps stay small: under 10 minutes each, saying up front what he needs ready (a login, a password).
- **Mr. Levine sees visual changes first.** Before committing anything that changes how a page looks, in any app or site, Claude shows it on a local dev site, with a link that works on his phone, and waits for his go.
- **Ask before changing anything live:** production data, DNS, Cloudflare, GitHub settings, payments. Reads need no approval.
- **Claude never sends email.** It writes drafts, and Mr. Levine sends them.
- **Long tests run in the background,** especially `npm run test:ai`, so Mr. Levine can keep asking questions while they run, including from his phone, where he can't move a task to the background himself.

## Commits and Merges

- **One change per commit: one issue, one branch, one pull request.** Working on several things at once means several branches. `main` changes only through a pull request, squash-merged, so each issue is one commit on `main`.
- **Each pull request closes exactly one issue** (`Closes #12` in its description). Claude makes the issue when there isn't one.
- **Claude merges its own pull requests** once the checks pass, then says what Mr. Levine can try.
- **Conventional Commits:** `type(scope): summary`. Checked on every commit and every pull request.
  - **type:** `feat`, `fix`, `docs`, `refactor`, `test`, `chore`.
  - **scope:** the app, package or site folder it changes (`heyyy`, `mytextmate`, `classroom`, `admin`, `canvas`, or a site's name in `sites/`), or none for files outside `apps/`, `packages/` and `sites/`. Only `package-lock.json` is shared. A package change and the app change that uses it are two pull requests, package first.
  - **summary:** starts lowercase, says what changed, no period, no "and" (that's two commits). The whole line is 72 characters at most. Example: `feat(mytextmate): add MORE reply to capped lists`.
- The pull request title is the commit message on `main`, so it follows the same rule.
- No AI attribution lines ("Co-Authored-By", "Generated with") anywhere.

## Docs

- **This repo is public, and what's pushed or posted stays public for good,** even on a branch that never merges ([ADR 0039](docs/adr/0039-open-once-in-a-new-repo.md)). Never push or post a secret, a student's data, anyone's phone number or email, or a private deal. **Private things live only in Cloudflare,** never only on one computer, because Mr. Levine works from several ([classroom ADR 0014](apps/classroom/docs/adr/0014-private-words-in-cloudflare.md)). Never skip the checks, and run `npm install` in a new copy to turn them on.
- **Each app has a `GLOSSARY.md`:** its few nouns, used the same way in code, the database and chat. The root `GLOSSARY-MAP.md` lists them; there's no root glossary.
- **Decisions go in `docs/adr/`**, one short page each: what was decided, why, and the date. The whole repo's live in the root `docs/adr/`, and an app's in its own. A choice with a real trade-off gets an ADR; a small rule lives in the closed issue that made it.
- **The mirror's `CLAUDE.md` follows this one.** A pull request that changes this file also updates `.github/mirror/CLAUDE-remix.md` wherever the change applies to a teacher remixing the site, or its description says `Remix: no change` and why. The `commits` check enforces it.
- **`CLAUDE.md` stays short:** how things work and the rules. History lives in git and ADRs, never as a diary here.

## Shared Values

- **ADHD-first.** Lead with the action, one step at a time, visible wins.
- **Motivating from the inside.** The activity is the reward; grades and other outside rewards are a quiet floor. Name the Octalysis drives a feature uses ([ADR 0026](docs/adr/0026-motivation-from-the-inside.md)).
- **Accessible.** Every page meets WCAG 2.1 AA and is checked before it ships.
- **Simple and short.** Keep the repo as small as it can be: fewer files, fewer parts, shorter docs ([ADR 0015](docs/adr/0015-port-mrlevine-as-one-site.md)).
- **Built on Cloudflare** (Workers, D1, Workers AI) and written in TypeScript, except where an app says otherwise.

## Model and Effort

At the start of each slice, Claude suggests a model and effort in one line, picking the cheapest that will do the job well, to save tokens, cost and carbon: for example a smaller model or lower effort for routine edits, Opus at high effort for a hard bug, a security review or a design decision. It's a click-quiz: go on the model he's on, or switch first. He can switch with `/model` while the pop-up is open, so the quiz never ends the turn: Claude goes on with his answer, on whichever model he picked. Mr. Levine switches; Claude never assumes which one he's on.

## Agent skills

### Issue tracker

GitHub Issues on `mrlevine-org/open-monorepo`, through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: one glossary per app, listed in `GLOSSARY-MAP.md`. See `docs/agents/domain.md`.
