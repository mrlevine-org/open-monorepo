# 0018. The theme fork holds only changes PaperMod could take; heyyy's parts and look are a separate module

Replaced by [0021](0021-one-theme-in-the-monorepo.md) on 2026-12-09.

Date: 2026-12-04. Decided by Mr. Levine.

Adds to [0006](0006-theme-fork-vendored-modules.md).

## Decision

- **heyyy-theme, the fork of PaperMod, holds only what PaperMod itself could take:** accessibility fixes, bug fixes and small generic changes, such as a missing text alternative or a color pair that fails contrast. Its module path (`heyyy.website/theme`) is the one exception.
- **Anything heyyy-specific goes in a separate Hugo module:** ready-made parts (gallery, menu, packages, order form) and heyyy's own look. It imports the theme and is vendored like any other module. Its shape is grilled in #233, after the MVP.
- **A site's own changes stay in that site's `layouts/` and `assets/`,** as 0006 says.
- **A fix sent upstream is branched from PaperMod's own `master`,** so its pull request holds only that fix.

## Why

- Mr. Levine wants accessibility fixes heyyy finds to reach everyone who uses PaperMod. That works only if each change in the fork could stand on its own as an upstream pull request.
- A fork that stays a few small commits ahead of PaperMod keeps the AI merges (#94) easy. Parts in the fork would conflict with PaperMod's own changes and pile up.

The trade-off: one more module to version and keep vendored, and a part can break when the theme changes under it, which only the build and check catch.
