# 0031. How to use a place is a popup, not a page

Date: 2026-12-25. Decided by Mr. Levine, after comparing versions in pictures (#1104).

Replaces part of [0023](0023-a-lessons-assignment-is-a-path.md): "Each place has one how-to page".

## Decision

- **Tapping a step's badge opens a popup** on how to use that place: Code.org, Unit Journal or Game. There are no how-to pages.
- **It says only what a student needs to get there.** Anything longer doesn't belong in it.
- **It names what to open for that lesson.** Code.org's gives the course, unit and lesson, with Code.org's own numbers. The Unit Journal's gives the folder, note and heading.
- **Code.org's says to go through Canvas,** or the work can't be graded.

## Why

- A page took students away from the lesson, showed up in search, and had room to grow long.
- Students forget to go through Canvas and make a second Code.org account, whose progress Mr. Levine can't see.
- Students ask which unit and lesson to open. Code.org's numbers differ from ours when a course skips or reorders units, and several of its AI courses have similar names.

The trade-off: Code.org's numbers are kept in a data file, so they need checking when it changes a course.
