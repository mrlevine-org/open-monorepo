# 0039. Open once, in a new repo, and never rewrite it again

Date: 2026-12-28. Decided by Mr. Levine. Finishes [0002](0002-private-now-public-once-clean.md).

## Decision

- **A new repo, `mrlevine-org/open-monorepo`, is the one that opens.** It starts with the old repo's whole history, one commit per change, with the private parts cut out.
- **Issue numbers stay the same.** Open issues came along. Each older issue or pull request is a closed one with its title, its date and its commit, without its discussion.
- **This was the only rewrite.** From now on, whatever is pushed or posted here is public that second, and stays public: a branch that never merges, a pull request that's closed, the first version of an edited comment.
- **So the checks come before the push.** Files, commit messages and what Claude posts are checked on the computer first, then once more on every push, commit by commit. GitHub's check on a pull request is only a second look, because by then it's out.
- **If something private gets out anyway:** change it first if it's a key, then ask GitHub to remove it. Someone may already have a copy.

## Why

- The old repo couldn't be cleaned. Its pull requests keep every old version, and GitHub doesn't let anyone delete a pull request.
- The history is worth keeping. It shows how a teacher built all this, one small step at a time, and it tells Claude why a line is there.
- A new name keeps old copies out. Any computer with the old repo still pushes to `monorepo`, which would have published the uncleaned history if the new repo had taken that name.

The trade-offs: the discussions behind older decisions aren't public, so an older record's link to its issue shows only a title. Text typed on github.com isn't checked first, except for keys.
