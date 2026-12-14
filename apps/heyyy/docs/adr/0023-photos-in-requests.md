# 0023. Owners send photos with a request, and every photo has alt text

Date: 2026-12-12. Decided by Mr. Levine, in a grill ([#484](https://github.com/mrlevine-org/monorepo/issues/484)).

## Decision

- **Photos come with the request,** picked on the request form next to the owner's words: up to 10 a request. heyyy shrinks each one and strips its location and camera data before keeping it.
- **A photo waits in heyyy's private storage** while its request waits. The preview shows it from there. It's committed to the public repo only when the owner taps Make it live; a photo from a change that's never approved is deleted, and never enters git history.
- **Every photo on a site has alt text.** A Workers AI vision model drafts it when the photo arrives, and the owner sees it with the preview. Photos already on a site get theirs drafted once, in one pull request Mr. Levine checks.
- **The agent finds a photo by its alt text,** like any other words on the page ("swap the tangerine photo"). It doesn't look at photos on each request.
- **A photo that shows a face or a name is held** (added 2026-12-14, Mr. Levine, [#633](https://github.com/mrlevine-org/monorepo/issues/633)). When it arrives, a vision model (Mistral Small 3.1, `src/photo-guard.ts`) is asked whether anyone could be recognized or a name can be read. Anything but a clear no, an error included, holds it: heyyy never lists or sends it to the request Action, so it can't be placed, previewed or made live, and the owner is told why. On Mrs. Levine's photos it held every recognizable face (4 of 4, masked children seen from above included, which Llama 4 Scout missed) and 2 of 27 photos without one. Rejected: Mr. Levine approving every photo (he becomes the bottleneck), and blurring faces automatically (a missed face goes public silently).
- **heyyy doesn't crop.** The owner crops on their phone and swaps the photo, or taps Get help and Mr. Levine crops it with Claude.

## Why

- Photos are about 1 in 6 of Mrs. Levine's past changes (adding, removing, swapping them), and the most common thing owners send.
- The monorepo is public and keeps everything forever: classroom photos the owner rejects must never land there.
- Alt text makes sites meet WCAG 2.1 AA, which heyyy promises, and turns finding a photo into cheap text the agent already reads. The 99 photos on mrslevine had none.

The trade-offs: a vision model's drafts can be wrong, so owners and Mr. Levine check them. Waiting photos need storage, cleanup and a preview build that fetches them.
