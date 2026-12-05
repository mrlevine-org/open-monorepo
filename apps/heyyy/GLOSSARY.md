# Glossary

heyyy's nouns. Use them the same way in code, the database and chat.

| Noun | Means |
|---|---|
| **Owner** | A person who signed in with their email and has sites. |
| **Student** | An owner whose school email is on Mr. Levine's Canvas roster. Their sites are unlisted, and their AI requests have a daily cap. |
| **Site** | A website heyyy built for an owner. Its source is a git repo heyyy keeps in Cloudflare Artifacts, which the owner can take with them. |
| **Request** | What an owner asks for, in plain English. |
| **Cap** | The most requests an owner can make in a day. Every owner has one; a student's is smaller. Every request counts, except one that failed because heyyy itself broke. |
| **AI budget** | The most heyyy spends on AI in a month. When it is used up, heyyy pauses AI for everyone until the 1st. |
| **Brief** | What a site is for, who visits, what they should do, how it sounds, and the owner's rules (what they said always, never or from now on). It lives in the site's `AGENTS.md`; the AI keeps it, and owners never see it in heyyy. Not "profile" or "plan". |
| **Start quiz** | The four questions a new site starts with: what it's for, who visits, what they should do there, and its name. Each is a click quiz, so nobody has to type. The first three answers become the brief's About section. Answering isn't a request, so it never counts toward the cap. |
| **Change** | One commit heyyy makes to a site, doing one thing. A request becomes one to three changes. Undo is a revert. |
| **Part** | One thing a request asks for. Before changing anything, the AI splits a request into parts; each of the first three becomes one change, and the waiting page says "Part 1 of 3". A tapped idea and the first draft are one part. |
| **Up next** | The parts of a request beyond the first three, kept in the site's brief and offered first as options on the site page. |
| **Miss** | A request heyyy couldn't answer at all. The owner is told plainly that heyyy can't do that yet, and the miss is saved for the roadmap. Not "failure", "limitation" or "error". |
| **Boilerplate** | The shared, versioned starting point a site is made from: settings that import the theme, plus starter content. Each site pins one version. |
| **Theme** | heyyy's one accessible base design, its own fork of PaperMod, which every site imports. Its settings vary the look, and a site can override any part of it. Not "template" or "skin". |
| **Module** | A piece of someone else's Hugo code a site imports besides the theme. Only modules heyyy has approved. |
| **Embed** | An outside script on a site's pages, such as a video or map player. Only embeds heyyy has approved. |
| **Form** | A form on a site's page that visitors fill in. It posts to heyyy, which emails every field to the owner (ADR 0019). Students' sites have none for the MVP. |
| **Submission** | One filled-in form, emailed to the owner and never stored. A site gets at most 50 a day. Not "lead" or "entry". |
