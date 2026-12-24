# 0030. Item banks are open, one per unit

Date: 2026-12-24. Decided by Mr. Levine, in a grill (#989).

Replaces classroom [0001](../../apps/classroom/docs/adr/0001-completion-grading.md)'s "Answer keys live only in Canvas, never in this repo."

## Decision

- **Each unit has one item bank, in this repo, with its answers.** The repo will be public, so anyone can read them.
- **The unit's prep game and its questions in Canvas use the same bank.** Playing is studying. Canvas draws a random few, such as 10 of 30 or more.
- **Two kinds of questions:** a word's definition, taken from the glossary, and a short situation where students name the word. Claude writes the situations, and Mr. Levine reviews them.
- **Only questions we wrote.** Never College Board's, Code.org's or anyone else's test questions.
- **No student work, names or grades,** as before.

## Why

- The goal is a site that can fill an empty Canvas course by itself, quizzes and tests included (#990). It can't do that if the questions live only in Canvas.
- Any teacher who remixes the site gets the questions too.
- Each question is written and reviewed once.
- Quizzes are already open-note with unlimited retries, so an open bank changes little for them.

The trade-off: a student can find every answer. The bank has to be big enough that studying is easier than hunting.

Not picked: a private place for the questions, or keeping them only in Canvas.
