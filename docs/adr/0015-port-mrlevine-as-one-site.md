# 0015. www.mrlevine.com is ported as one site, close to what it was

Its line that there is no library for other teachers is replaced by [0020](0020-share-the-site-as-a-public-mirror.md) on 2026-12-15.

Its "No standards for now" is replaced by [0028](0028-one-goal-and-its-standards.md) on 2026-12-22.

Date: 2026-12-10. Decided by Mr. Levine, in a grill.

Replaces [0012](0012-library-and-courses.md) (the library and courses split, units with gradables, no dates, and old URLs ending) and the library and courses parts of [0013](0013-heyyy-sites-in-the-monorepo.md). 0013's rule that every heyyy site lives in `sites/<name>` still stands.

## Decision

- **One site, `sites/mrlevine`, at www.mrlevine.com, for Mr. Levine's students.** Lessons and concepts link both ways: a lesson defines a concept, and the concept lists every lesson that mentions it. No library site for other teachers: library.mrlevine.com is removed, and its one entry (Binary, with its video) folds into the glossary.
- **Ported close to how it was.** Lessons keep their dates: each is a class day, worked out from the events list (No School, No Lesson and the rest), and View Today goes to it. Lessons are tagged with their unit, with unit progress. The menu is Calendar, Courses, Glossary and Search.
- **The same addresses:** `/courses/<course>/<lesson>/` and `/glossary/<term>/`. Old `/videos/...` links redirect to media.mrlevine.com.
- **Writing moves, code is rebuilt.** The lessons, glossary, events and images come over as they are. Layouts and shortcodes are rebuilt, only as far as the pages need, on the shared theme. Tests (private), the Canvas scripts and grading (ungraded's job) stay out. All 38 videos move to the media bucket ([0014](0014-big-media-in-one-r2-bucket.md)).
- **No standards for now.** The CSTA file and the AP ID checks go. Concepts are as the old glossary had them.
- **Courses in Q3:** AP CSP continues; AI in the World starts over on 2027-01-04 for both of Mr. Levine's periods, so a course can have more than one start date; Computer Fundamentals comes over with no Q3 dates.
- **The rules for writing lessons** move into `sites/mrlevine/CLAUDE.md`, tightened. Improvement ideas found during the port become issues, not part of it.
- **The repo stays as simple and short as it can** (root `CLAUDE.md`, Shared Values).

## Why

- The site already worked, and students and Mr. Levine know it. Mr. Levine worked hard on it.
- Dated lessons show what each class does day to day, which is what the school's lesson plans are for.
- A library for any school was worth having only if other teachers used it; for now they don't need to. One site lets the concepts point back at the lessons, which is the useful part.
- Links in Canvas and bookmarks keep working.
- A smaller repo costs fewer tokens to work in, and is easier to understand and change.

The trade-offs: the events list needs a line for every day off or schedule change. The site names Mr. Levine's school, so no other school can reuse it as it is. Some of 0012's ideas (gradables per unit, standards on every concept) are set aside, and can come back as issues.
