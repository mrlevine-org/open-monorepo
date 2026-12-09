# 0011. Each site keeps its brief in AGENTS.md, written by a 3-question quiz and kept current with every change

The quiz replaced by [0020](0020-requests-become-github-issues.md) on 2026-12-09.

Settled replaced in part by [0013](0013-undo-over-confirms-rules-over-settled.md) on 2026-12-03.

Same-commit brief updates replaced by [0015](0015-history-like-the-monorepo.md) on 2026-12-03.

Options from the site's name replaced by [0016](0016-quiz-before-name.md) on 2026-12-03.

Date: 2026-12-03. Decided by Mr. Levine.

## Decision

- **The brief lives in `AGENTS.md`** at the top of the site's repo, with a one-line `CLAUDE.md` (`@AGENTS.md`). Hugo never publishes them, and owners never see them in heyyy. The AI reads the brief on every request.
- **Four sections:** About (what the site is for, who visits, what they should do, how it sounds), Settled (lasting choices the owner made), How to work here (from the boilerplate, kept by heyyy), and Ideas (the next 3 useful changes). The AI keeps About, Settled and Ideas.
- **Planning happens once, at the start:** three fixed questions, one per screen: what's it for, who visits, what should they do there. The AI writes 2 to 4 options for each, one recommended, from the site's name, the owner's other sites and earlier answers; an "Other" box lets the owner type. The request box stays hidden until it's done. Answering doesn't count toward the cap.
- **The answers build the first draft,** so a new owner watches the steps tick and lands on a site that already says what it's for.
- **After that, no new questions:** when a request changes what the site is, or settles a lasting choice, the AI updates `AGENTS.md` in the same commit. Chips come from Ideas.

## Why

- heyyy answered every request with no idea what the site was; potato's chips were generic (raised by Mr. Levine).
- It is the monorepo's way of working, given to owners: `CLAUDE.md` is About and How to work here, ADRs are Settled, the roadmap is Ideas, grilling is the quiz, and "Reflect changes Define" is updating the brief in the same commit.
- `AGENTS.md` is the standard file coding agents read. An owner who leaves with their repo (ADR 0002) opens it in any AI tool and it already knows the site.
- Fixed questions with AI-written options: every small site needs the same three answers, so the AI's value is in the options. A small model choosing its own questions tends to ask filler. Fixed questions are predictable and testable.
- A quiz that builds nothing feels like a gate before the site exists; one that builds the first draft is a visible win.
- MyTextMate's tips already ask only "when the user needs them"; a small model judging when to interrupt is unreliable, so heyyy doesn't ask again on its own.

The trade-offs: a name like "potato" gives the AI nothing, so its first options are weak and the owner types more. Without later questions, an unclear request is still guessed at until #172. Three more AI calls per new site count toward the monthly AI budget.
