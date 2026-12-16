# 0021. What a remix keeps: the license, the credit and the source link

Date: 2026-12-15. Decided by Mr. Levine, in a grill (#677).

Adds to [0020](0020-share-the-site-as-a-public-mirror.md): it fixes what the public mirror's copies must keep.

## Decision

- **Copyleft is the default, in the template.** Every page's footer says `© <title> · CC BY-NC-SA 4.0 · Source on GitHub`, set in `hugo.toml`. A remix gets it by copying.
- **The credit is "mrlevine.com", with a link.** Mr. Levine names how he's credited (CC 4.0 lets the licensor choose, even a pseudonym). A site whose title isn't the original's adds a line under its footer, "Remix of mrlevine.com", and its lessons say "adapted from mrlevine.com's lessons, which adapt Code.org's free curriculum resources". The credit is written in the site's templates, like PaperMod's own credit, so a remix keeps it without touching it (changed 2026-12-16 in #693; it was `[params.original]` in `hugo.toml`, the file remixers edit).
- **The remixer owns the copyright in what they add,** and their name is in the footer's ©. The original's credit stays beside it.
- **"Source on GitHub" points to the site's own repo.** A remix changes it to theirs, as AGPL asks of a modified site. The remix's CLAUDE.md says so.
- **The remix's CLAUDE.md states the rules** (credit as mrlevine.com, say what changed, keep CC BY-NC-SA and AGPL), so the remixer's Claude keeps them and warns before breaking one. The README only gets a teacher started (changed 2026-12-16; it was a "Remixing it" section in the README).

## Why

- Mr. Levine wants copyleft kept strictly. Putting the license and credit in the template makes keeping them the default; a remix would have to edit the template to drop them.
- The license can't force a remix to keep a notice, but the template and the remix's CLAUDE.md give him clear grounds to ask.
- A short credit, in the footer and the lessons, is the least attention that still meets BY and SA.

The trade-offs: a determined remixer can still strip the notices. A remix that forgets to change the GitHub link points at the original's source, not its own.
