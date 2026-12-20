# mrlevine-org

mrlevine.org: the privacy policy and terms of use for everything under the Mr. Levine brand, so Google, carriers and schools have one address to point to ([root ADR 0018](../../docs/adr/0018-one-mr-levine-brand.md), #604). The monorepo's root `CLAUDE.md` rules apply; this file only adds this site's.

## How it works

- **A heyyy site** ([root ADR 0013](../../docs/adr/0013-heyyy-sites-in-the-monorepo.md)) on heyyy's shared theme. When a pull request that changes `sites/mrlevine-org/` merges, `deploy.yml` tests and builds it, and heyyy serves it. Commits use the scope `mrlevine-org`.
- **It holds no wording.** The policy and terms are written once in [packages/legal](../../packages/legal), and the `legal` shortcode shows them here (this site's intro, then every section but another product's intro). To change the wording, change `packages/legal` in its own pull request, with its `Last updated` date, and every page built from it follows.
- **`npm test`** builds the site and checks that every section of each source is on its page. It needs Hugo installed.

## Rules

- **The pages must stay true.** A pull request that changes what an app collects or keeps changes `packages/legal` too.
- **No student's data, no one's phone number or email** (root rule), apart from the contact addresses already in the policy.
