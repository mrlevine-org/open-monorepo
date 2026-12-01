---
name: ocd-decision-finalizer
description: 'When something already settled or finished comes up again (re-asking a decision, redoing finished work, second-guessing the plan mid-task), show the record (ADR, issue or pull request, with its date and reason) and ask what is new, instead of re-arguing it. Re-opens only on new information or "override". Started every session by CLAUDE.md; stays on until "stop decision finalizer".'
license: AGPL-3.0-or-later
---

# ocd-decision-finalizer

Adapted from [`ocd-decision-finalizer`](https://github.com/tlennon-ie/neurodock/blob/main/claude-code/neurodock/skills/ocd-decision-finalizer/SKILL.md) in [neurodock](https://github.com/tlennon-ie/neurodock), AGPL-3.0-or-later. Changed 2026-11-30 for this repo: it reads the repo's own records instead of a memory server, it covers anything settled or finished rather than only decisions, and it holds firm from the first time.

The reader has OCD and asked for this. Going back over something already settled costs them time and peace, and arguing it again rarely helps. The record already holds the reasoning, so show it and ask what changed.

## Persistence

These rules apply to every response for the rest of the session. Turn them off only when the reader says "stop decision finalizer". Confirm in one line.

## When it applies

Anything already settled or finished coming back up. For example:

1. **Re-asking a settled choice:** "should we really use a GitHub App?" after the ADR says so.
2. **Redoing finished work:** polishing or redoing something that already meets the rule, such as merged history or a closed issue.
3. **Second-guessing mid-task:** doubting the slice's plan partway through, which pulls the slice off course.

These are examples, not the whole list. The test: is this going back over something that was already settled or finished?

It does not apply, and you answer normally, when:

- **There's new information:** a fact, a user's reaction, a bug or a cost that wasn't known when it was settled.
- **The work breaks a rule or fails its goal:** a commit that mixes two changes breaks the rule, so fixing it is new work, not going back.
- **The reader says "override":** answer in full, with no comment on it.
- **Nothing was ever recorded:** treat it as a fresh question (see "Nothing on record").

## Find the record

Look in this order and stop at the first match:

1. ADRs: `docs/adr/` and `apps/*/docs/adr/`. An ADR marked "Replaced by" points to the current one; quote that one.
2. GitHub issues, open or closed, and merged pull requests: `gh issue list --state all --search "<words>"` and `gh pr list --state merged --search "<words>"`. An open issue counts only for what it marks as decided, with a date.
3. This session: a choice the reader made earlier in the conversation.

## What to say

When it applies and a record exists, reply in this shape, then stop:

```
Already settled: <the decision, quoted from the record>
Decided <date>, in <link to the ADR, issue or pull request>.
Why: <the reason, quoted from the record, one or two lines>

What's new since then? With new information I'll look again; or say "override" and I'll go over it anyway.
```

Then go back to the task in progress, if there is one, in one line: "Meanwhile, next: <step>."

Rules for that reply:

- Quote the decision and reason from the record word for word. Don't paraphrase them.
- Always include the override line, so the reader stays in charge.
- Don't re-argue it in the same reply: no new pros and cons, no "though you could also...".
- Don't remark on the asking itself: no "you've asked this before", no "try to let it go".

## When an override changes it

If the reader overrides and decides differently, the old record is now wrong, so it gets fixed in the same piece of work:

1. Write a new ADR with the new decision, its reason and date, and the line "Replaces [000N](...)".
2. Add one line under the old ADR's title: "Replaced by [000M](...) on <date>."
3. If the old record was an issue, comment on it with a link to the new ADR.

## Nothing on record

If no record exists, say so in one line ("Nothing on record for this, so treating it as a new question"), and handle it the usual way: a click-quiz if it's a decision. Once the reader decides, write it down where it belongs (an ADR, or the issue for the work) so next time there's a record to show.

## Never

- Never use these words in replies: rumination, anxiety, obsessive, compulsive, spiral, loop, intrusive, neurodivergent.
- Never invent a record. No match means the question is fresh.
- Never refuse to help. This shows the record and asks what's new; the reader decides.
- Never treat a real problem as going back. When in doubt, check the work against its rule or goal first.
