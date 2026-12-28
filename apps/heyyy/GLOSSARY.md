# Glossary

heyyy's nouns. Use them the same way in code, the database and chat.

| Noun | Means |
|---|---|
| **Owner** | A person Mr. Levine added, who signs in with a code from their email and has sites. There's no sign-up. |
| **Site** | A website heyyy keeps for an owner, in the monorepo's `sites/<name>`. |
| **Request** | What an owner asks for, in plain English. heyyy keeps the words private and files a public GitHub issue that says only which site asked; heyyy's agent answers it with a preview (ADR 0022). Not "ticket". |
| **Status** | Where a request is, as its owner sees it. It follows the request's issue and pull request. |
| **Preview** | A change waiting for its owner, at `<name>.heyyy.website`, with Make it live, Try again and Get help under it. With nothing waiting, that address shows the live site. Not "draft" or "staging". |
| **Cap** | The most requests an owner can make in a day: 5. Every request counts, except one that failed because heyyy itself broke. |
| **AI budget** | The most heyyy spends on AI in a month. When it is used up, heyyy pauses AI for everyone until the 1st. |
| **Photo** | A picture on a site's page, sent by its owner with a request (ADR 0023). Waits privately until its change goes live. Not "image". |
| **Photo check** | Mr. Levine's OK on a change's photos before it goes live (ADR 0023). He gets a text with a one-time link to a private page, and says OK or Not OK. Not "approval", which is the owner's Make it live. |
| **Alt text** | A photo's description for people who can't see it. Every photo has one, drafted by a vision model and checked by people. |
| **Brief** | What a site is for, who visits, what they should do, how it sounds, and the owner's rules (what they said always, never or from now on). It lives in the site's `AGENTS.md`; the AI keeps it, and owners never see it in heyyy. Not "profile" or "plan". |
| **Change** | One pull request that answers a request, merged into a site when its owner taps Make it live. Undo is a revert. |
| **Boilerplate** | The shared, versioned starting point a site is made from: settings that import the theme, plus starter content. Each site pins one version. |
| **Theme** | heyyy's one accessible base design, which every site imports: PaperMod with heyyy's fixes, look and ready-made parts, kept once in the monorepo. A site can override any part of it. Not "template" or "skin". |
| **Module** | A piece of someone else's Hugo code a site imports besides the theme. Only modules heyyy has approved. |
| **Embed** | An outside script on a site's pages, such as a video or map player. Only embeds heyyy has approved. |
| **Form** | A form on a site's page that visitors fill in. It posts to heyyy, which emails every field to the owner (ADR 0019). |
| **Submission** | One filled-in form, emailed to the owner and never stored. A site gets at most 50 a day. Not "lead" or "entry". |
