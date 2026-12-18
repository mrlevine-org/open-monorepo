# 3sweetcrumbs

Three Sweet Crumbs, at www.3sweetcrumbs.com: a friend's home bakery with a charcuterie cake cart for events and made-to-order sourdough. The monorepo's root `CLAUDE.md` rules apply; this file only adds this site's. Its nouns are in [GLOSSARY.md](GLOSSARY.md).

## How it works

- **A heyyy site** ([root ADR 0013](../../docs/adr/0013-heyyy-sites-in-the-monorepo.md)) on heyyy's shared theme ([packages/theme](../../packages/theme/CLAUDE.md)). When a pull request that changes `sites/3sweetcrumbs/` merges, `deploy.yml` tests and builds it, and heyyy serves it. Commits use the scope `3sweetcrumbs`. Moved from the old `3sweetcrumbs` repo (#107), which had its own Cloudflare Worker.
- **Menus and prices live in a page's front matter,** and a shortcode renders them: `breads` on `content/sourdough/index.md` (a loaf is a `name`, a `flavor` and its `ingredients`, in a price tier; a tier can have a `unit`, like "pack of 6"), `packages` and `cakes` on `content/cake-cart/index.md`, `cards` and `hero` on `content/_index.md`. The booking and order forms read the same lists, so a new loaf or package shows in both.
- **Her own look stays here:** the mint, gold and blush colors, script headings and card layouts (`assets/css/extended/style.css`, `layouts/_partials/`, the shortcodes in `layouts/_shortcodes/`). The photo gallery is the theme's.
- **Forms post to heyyy** ([heyyy ADR 0019](../../apps/heyyy/docs/adr/0019-forms-email-the-owner.md)), which emails every field to the owner's sign-in email and then shows `/booking-received/` or `/order-received/`. The order form leaves out loaves at 0 and sends its own `Total`. The old Worker's date and time formatting is gone, so the email shows a date as `2026-12-31` and a time as `19:30`.
- **Her event videos live in the shared media bucket,** not git ([root ADR 0014](../../docs/adr/0014-big-media-in-one-r2-bucket.md)): `videos/3sweetcrumbs-<name>.mp4`, `.vtt` (captions, required) and `.jpg` (poster) at media.mrlevine.com, listed as `eventVideos` on the cake cart page and shown by the `videos` shortcode. They have music and no speech, so the captions are music cues. Strip a new video's metadata (`-map_metadata -1`) before uploading.
- **Her phone number is never in git** (root rule). Pages use the `text-us` shortcode and `site.Params.phone`, which the build fills from the `SITE_PARAMS` secret (`.github/actions/site-params`, #771). Pages must read fine with it empty: the agent's own checks build without it.
- **`npm test`** builds the site and checks the pages (`test/`), including that no email or phone is in the source and no photo has metadata or is over 1,400 px. It needs Hugo installed.

## Rules

- **She decides her menu.** When she asks to rename a loaf or change what's in it, do it. A loaf's `flavor` line holds its flavor and options ("Pumpkin Spice, with or without cranberries"), so an option goes there; its `ingredients` line changes only when she says what's in it. Use the fields that are already there: don't add a field, a layout or CSS for a menu edit. If the loaf isn't on the menu, or she hasn't said the new name, price tier or flavor, change nothing and say what you need.
- **Her ordering and booking rules are hers.** The pickup days and the order windows (order by Sunday for Tuesday pickup, by Tuesday for Thursday, from her flyer), the week's notice and the deposit change only as she says. If a request would change how ordering works and she hasn't said how, say what you need to know and change nothing.
- **WCAG 2.1 AA.** One `h1` per page, a skip link, a label on every field, and alt text on every photo that says what it shows.
- **No faces, no metadata, 1,400 px at most.** Every photo is resized and stripped (`ffmpeg -map_metadata -1`) before it is committed: it stays in git history for good.
- **Test the forms only with your own details and "TEST" in the notes.** Every live copy emails her real inbox.

## Decided (by the owner, in the old repo)

- Signature cakes stay unnamed.
- Bread is picked up in Tamarac and paid for at pickup. The site gives only the city; she texts the address when she confirms.
- Cart bookings need a week's notice. Every guest gets two cakes.

## Open

- Her answers: whether TikTok is @three.sweet.crumbs and the Facebook link is right, which toppings guests can pick for build-your-own cakes, and whether red velvet is one.
- Whether the Sweet 16 and farmers market videos (faces) are okay with the people in them. Mr. Levine assumed the owner is, since she approves the live site (2026-12-18).
