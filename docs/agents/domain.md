# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

This repo is **multi-context**: one context per app in `apps/`, each with its own glossary and decisions.

## Before exploring, read these

- **`GLOSSARY-MAP.md`** at the repo root: it points at one `GLOSSARY.md` per app. Read the one for the app you're working in.
- **`docs/adr/`**: decisions for the whole repo. Also check `apps/<app>/docs/adr/` for that app's decisions. Read the ones that touch the area you're about to work in.

If an app has no `GLOSSARY.md` or `docs/adr/` yet, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved, and adds the new glossary to `GLOSSARY-MAP.md`.

## File structure

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                 ← whole-repo decisions
└── apps/
    ├── heyyy/
    │   ├── GLOSSARY.md
    │   └── docs/adr/         ← heyyy's decisions
    └── mytextmate/
        ├── GLOSSARY.md
        └── docs/adr/
```

Never create a `GLOSSARY.md` at the repo root.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in the app's `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (products live in mrlevine-org), but worth reopening because…_
