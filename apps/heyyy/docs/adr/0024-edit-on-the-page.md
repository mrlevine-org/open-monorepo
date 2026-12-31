# 0024. Edit on the page

2026-12-26. Mr. Levine wants to change a lesson where he reads it, like Medium, instead of in Markdown.

**Decided:** tap anything on a page to change it (`editor/`, `npm run edit -- <site folder>`). It runs on this computer, over the site's own files, and nothing it does publishes.

- **The Markdown stays the source.** The editor marks each block with a comment as Hugo builds the page, opens one block at a time, and replaces only that block's text. A block that wouldn't come back exactly as it was doesn't open. Storing pages another way would mean converting every lesson and losing Claude's and git's plain files.
- **Words are typed in place; parts have forms.** A step, a picture or a video has a few fields, so what's added is always written the way the site needs it.
- **The + only offers what fits there:** a question under Lesson, a step in the assignment.
- **Every change can be undone,** and is refused, never forced, when the words changed somewhere else first or the page wouldn't build.
- **ProseMirror** does the typing (Tiptap is built on it). It's the one new part that ships to the browser.
- **Notes to Claude** stay in `~/.tap-to-edit/`, outside the repo, because it will be public.

This page came with the code from the old repo on 2026-12-30. Since then: it will replace the request box (root ADR [0041](../../../../docs/adr/0041-shared-parts-own-looks-one-editor.md)), and it's going online, with Publish (root ADR [0042](../../../../docs/adr/0042-how-a-page-is-edited-online.md)).
