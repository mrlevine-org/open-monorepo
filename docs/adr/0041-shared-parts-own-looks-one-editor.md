# 0041. Websites share parts, keep their own looks, and are edited where they live

Date: 2026-12-29. Decided by Mr. Levine, in a grill ([#1315](https://github.com/mrlevine-org/open-monorepo/issues/1315)).

Will replace heyyy as a product in [0013](0013-heyyy-sites-in-the-monorepo.md), and heyyy ADRs [0020](../../apps/heyyy/docs/adr/0020-requests-become-github-issues.md), [0022](../../apps/heyyy/docs/adr/0022-workers-ai-agent-with-previews.md) and [0023](../../apps/heyyy/docs/adr/0023-photos-in-requests.md), once the request box is removed ([#1314](https://github.com/mrlevine-org/open-monorepo/issues/1314)). Until then they describe what's live.

## Decision

- **A website has three layers.** **Parts** (a header, search, a form, a gallery) are built once in `packages/theme` for every site. The **look** (colors, fonts, logo, spacing) is each site's own. The **content** is the words, the pictures, and which parts go where.
- **Every site stays exactly as it looks today.** A shared part arrives switched off, and a site changes only when Mr. Levine or its owner turns the part on.
- **Owners change content and parts in an editor on their site's own address.** Not the look, and not free layout.
- **What the editor can't do is a feature request.** Mr. Levine decides, and it's built once, as a part or in the editor, for every site.
- **Owners sign in on every site.** Visitors sign in only where it helps them, like saving game scores.
- **Every public website lives in `sites/`,** MyTextMate's included, rebuilt to look the same.
- **heyyy ends as a product.** Each site's own domain sends its email, and there are no previews. heyyy.website stays on until that email works.
- **The park stays private,** as in [0005](0005-park-is-the-admin-portal.md) and [0016](0016-private-admin-data-in-the-park-database.md). A public town was considered and set aside.

## Why

- A fix or an idea from one site can help all of them, and each still looks like its owner's.
- What owners ask for is what gets built next, so the sites improve from real use.
- An editor shows the change as it's made, so there's no request to wait on and less to run than an AI, a build container and previews.

The trade-offs: an owner can't change colors or layout alone. MyTextMate's site is a Webflow export, so rebuilding it to look the same takes care. Each domain needs its own email setup.

## Still to decide

- How one sign-in works across sites on different domains. Student records stay in classroom ([0018](0018-one-mr-levine-brand.md)).
- How the editor publishes a change, and how an owner undoes one. Settled in [0042](0042-how-a-page-is-edited-online.md) on 2026-12-30.
- Whether the request box goes before the editor is online, or after.
