# Standards sources: CSTA 2026 and AP CSP

Research for the library: where each set of standards lives, how its IDs work, and which IDs cover binary. All sources were read on **2026-12-09**. Primary sources only (csteachers.org, and files CSTA links from it; apcentral.collegeboard.org).

- CSTA text is quoted below. It is licensed CC BY-NC-SA 4.0 (see 1.2).
- AP text is **not** copied. AP items are given by ID only, with a label of 3 words or fewer that I wrote.
- **UNCONFIRMED** marks anything a primary source did not settle, with what I tried.

---

## 1. CSTA PK–12 Computer Science Standards (2026)

### 1.1 Edition and official page

- The newest edition is the **2026 CSTA PK–12 Computer Science Standards** (note: "PK–12", no longer "K-12"). It replaces the 2017 CSTA K-12 Standards, revised. Source: https://csteachers.org/pk12standards/ (read 2026-12-09).
- Official page: https://csteachers.org/pk12standards/ (read 2026-12-09). It gives the suggested citation "Computer Science Teachers Association. (2026). *2026 CSTA PK–12 computer science standards.*", DOI https://doi.org/10.1145/3820482, ISBN 979-8-4007-2780-1.
- Release: CSTA's revision page says the 2026 standards would launch at the CSTA Annual Conference in July, with release expected summer 2026. Source: https://csteachers.org/2017standards/revision/ (read 2026-12-09). The PDF sits in the `/uploads/2026/07/` folder and its file metadata says created 2026-07-06, modified 2026-07-17. **UNCONFIRMED: the exact release day.** No csteachers.org page I read states it; a July 14 date appears only on secondary sites.
- Download page: https://csteachers.org/2026-csta-pk-12-computer-science-standards/ (read 2026-12-09). It serves the PDF directly: "2026 CSTA PK–12 Computer Science Standards", 218 pages. Direct file: https://csteachers.org/wp-content/uploads/2026/07/2026-CSTA-PK%E2%80%9312-Computer-Science-Standards.pdf (read 2026-12-09).
- Interactive viewer: https://csteachers.org/pk12standards/view/ (read 2026-12-09). It has filters (Level, Foundational Concept, High School Specialty, Practices, Dispositions, and more) and "Download CSV" / "Download PDF" buttons for the selected standards.

### 1.2 License

- **CC BY-NC-SA 4.0.** The standards FAQ answers "Yes, under the Creative Commons Attribution–NonCommercial–ShareAlike 4.0 license." Source: https://csteachers.org/pk12standards/about/standards-faq/ (read 2026-12-09). Every page footer of the PDF reads "© 2026 Computer Science Teachers Association (CSTA). | CC BY-NC-SA 4.0 | https://csteachers.org/pk12standards/" (PDF above, read 2026-12-09). Licensing questions go to the address on the official page.
- Note: the site-wide footer of https://csteachers.org/pk12standards/resources/ says "All Rights Reserved" for the website itself. The standards document carries the CC license.
- The 2017 standards are also CC BY-NC-SA 4.0 (2017 PDF, p. 1: https://csteachers.org/wp-content/uploads/2025/03/2017-csta-k12-computer-science-standards-al.pdf, read 2026-12-09).

### 1.3 Machine-readable files

**Best machine-readable source found: CSTA's crosswalk Google Sheet.**

- CSTA's Resources page (https://csteachers.org/pk12standards/resources/, read 2026-12-09) links "2026 to 2017 CSTA Standards Crosswalk": https://docs.google.com/spreadsheets/d/10xRxx__q0EdIqx6NfDec8GR5D2BcRozy1M5mtlPJegM/edit (read 2026-12-09). Its suggested citation is "Computer Science Teachers Association. (2026). A crosswalk between the 2026 CSTA PK–12 standards and the 2017 CSTA K–12 standards."
- Tabs, with CSV export URLs (all downloaded 2026-12-09; base URL `https://docs.google.com/spreadsheets/d/10xRxx__q0EdIqx6NfDec8GR5D2BcRozy1M5mtlPJegM/export?format=csv&gid=`):

| Tab | gid | What it is |
|---|---|---|
| Overview | 1713820526 | Prose intro |
| 2026 to 2017 | 864260437 | Each 2026 standard, its change level, nearest 2017 standard |
| 2017 to 2026 | 1711198380 | Each 2017 standard and its 2026 successor, or "None" |
| 2017 | 1207914435 | Full 2017 standards |
| **2026** | **1860082586** | **Full 2026 foundational standards (196 rows)** |
| Comparing Changes | 828210823 | Chart |

- **Column names of the "2026" tab** (exact header row):
  `Identifier, #, Concept, Subconcept, Level, Standard, Boundary Statement Paragraph 1, Boundary Statement Paragraph 2, Practice Category 1, Practice 1, Practice Category 2, Practice 2, Practices, Dispositions, AI-Related`
- Column names of "2026 to 2017": `#, Concept, Subconcept, Level, Identifier, 2026 Standard, Changes needed to curriculum, 2017 Identifier, 2017 Standard, 2017 Concept, 2017 Subconcept`. Change levels used: "Minimal Modification", "Significant Modification", "New".
- Column names of "2017 to 2026": `Level, Grade(s), 2017 Concept, 2017 Subconcept, 2017 Identifier, 2017 Standard, 2026 Standard Identifier, 2026 Standard, 2026 Concept, 2026 Subconcept`.
- Limit: the "2026" tab holds **only the 196 foundational standards**, none of the 135 High School Specialty standards (no `S1-`/`S2-` rows).

**UNCONFIRMED: an official standalone CSV file, and the viewer's CSV columns.** What I tried:
- The official page and the Resources page link no CSV/XLSX/JSON file. The Resources page says only that the standards come "in a variety of formats", and a walkthrough video there mentions downloading selected standards "in CSV or PDF formats".
- On the viewer page, the "Download CSV" link points to `#` (built in the browser). Fetching the page's HTML directly was blocked by the site's bot protection, so I could not see its data source or the CSV's column headers.

### 1.4 ID format

The repo's example `HS-ALG-PS-05` **is a real ID in the right format**: "HS-ALG-PS-05: Evaluate AI-generated output to assess bias, accuracy, and potential harms." (PDF p. 40, Algorithms & Design section; read 2026-12-09).

**Foundational Standards**, PDF p. 34 ("Naming Conventions for Foundational Standards", read 2026-12-09): `XX-YYY-ZZ-##` = grade band, concept, subconcept, number. Quote:

> "All identifiers for elementary standards begin with "E," followed by a letter (K to indicate PK/Kindergarten standards) or number (1-5) to indicate the grade level. Standards for grades 6-8 (ages 11-14) are banded together as middle school standards. Identifiers for middle school standards begin with "MS." Standards for grades 9-12 (ages 14-18) are banded together as high school standards. Identifiers for high school standards begin with "HS.""

> "The Foundational Standards begin with 01 for each grade or grade band. The standards are numbered continuously across all concepts within each grade or grade band."

So the number is **not** stable across bands: Variables & Data Storage is `E3-PRO-VD-06` but `MS-PRO-VD-16`.

| Grade band prefix | Meaning | "Level" value in the sheet |
|---|---|---|
| `EK` | PK/Kindergarten (ages 4–6) | `PK/K` |
| `E1` … `E5` | Grade 1 … Grade 5 | `1` … `5` |
| `MS` | Grades 6–8, banded | `MS` |
| `HS` | Grades 9–12, banded | `HS` |

Concepts and subconcepts (PDF p. 34):

| Concept | Subconcepts |
|---|---|
| `ALG` Algorithms & Design | `PS` Algorithmic Problem Solving, `ML` Machine Learning, `IM` Impacts of Algorithms & Design |
| `PRO` Programming | `PD` Program Development, `VD` Variables & Data Storage, `RD` Reading & Documenting, `TR` Testing & Refining |
| `DAT` Data & Analysis | `DC` Data Collection & Preparation, `DI` Data Investigation, `IM` Impacts of Data Science |
| `SYS` Systems & Security | `HW` Hardware & Software, `SE` Security, `NT` Networks, `IM` Impacts of Computing Systems |
| `SOC` Computing & Society | `HI` History of Computing, `ET` Emerging Technologies, `HU` Humans & Computing, `CE` Career Exploration |

**High School Specialty Standards**, PDF p. 103–104 ("Naming Conventions for Specialty Standards", read 2026-12-09): same shape, `XX-YYY-ZZ-##` = level, specialty area, subconcept, number. Quote: "The first two characters indicate the level of the standard: Specialty I (S1) or Specialty II (S2)." Numbering restarts at 01 "in each specialty area and level". Specialty areas: `AIN` Artificial Intelligence, `CYB` Cybersecurity, `DSC` Data Science, `GMD` Game Development, `PHY` Physical Computing, `SWD` Software Development, plus `XCS` X+CS (interdisciplinary; e.g. `S1-XCS-XC-03`). Specialty subconcept codes are listed in the PDF table on p. 104 (e.g. `AIN`: `DD` Design & Development, `DS` Data Science for AI, `HR` Human Responsibility; `CYB`: `PP`, `ND`, `NO`, `TS`).

Each standard also carries a Boundary Statement, Practice(s) (codes like `CT7`, `IC3`, `HCD12`) and Disposition(s) (PDF p. 20, "In addition to each standard and its identifier, a set of clarifying components...").

### 1.5 How many standards

- **Stated by CSTA:** only approximately. Appendix A (research summary, PDF p. 175) lists as the outcome "There are about 15 foundational standards per grade level and about 200 foundational standards total." No exact total is stated on the official page or FAQ (read 2026-12-09).
- **Counted by me** from the PDF text and the crosswalk "2026" tab (both read 2026-12-09):

| Group | Count |
|---|---|
| EK (PK/K) | 16 |
| E1 | 16 |
| E2 | 16 |
| E3 | 19 |
| E4 | 19 |
| E5 | 19 |
| MS | 45 |
| HS | 46 |
| **Foundational total** | **196** |
| Specialty I (S1, incl. 5 X+CS) | 73 |
| Specialty II (S2) | 62 |
| **Specialty total** | **135** |
| **All standards** | **331** |

The 331 total is my count; a secondary site gives the same number, but no CSTA page I read states it.

### 1.6 Binary / number representation / bits: what the 2026 standards say

**Headline: no 2026 CSTA standard is about binary, bits, or number representation.** That content was dropped. Sources: full-text search of the 218-page PDF for "binary", "bit(s)", "byte", "encod", "hexadecimal", "ASCII", "Unicode", "number base" (read 2026-12-09), and CSTA's own crosswalk.

**Evidence 1, CSTA's crosswalk, "2017 to 2026" tab** (https://docs.google.com/spreadsheets/d/10xRxx__q0EdIqx6NfDec8GR5D2BcRozy1M5mtlPJegM/edit, gid 1711198380, read 2026-12-09). The 2017 data-representation standards map to **"None"**:

| 2017 ID | Level | 2017 standard (quoted) | 2026 successor |
|---|---|---|---|
| `2-DA-07` | 2 (grades 6–8) | "Represent data using multiple encoding schemes." | None |
| `3A-DA-09` | 3A (grades 9–10) | "Translate between different bit representations of real-world phenomena, such as characters, numbers, and images." | None |
| `1A-DA-05` | 1A (K–2) | "Store, copy, search, retrieve, modify, and delete information using a computing device and define the information stored as data." | None |
| `3B-CS-02` | 3B (11–12) | "Illustrate ways computing systems implement logic, input, and output through hardware components." | None |

The 2017 clarification for `2-DA-07` (from the "2017" tab, quoted): "Data representations occur at multiple levels of abstraction, from the physical storage of bits to the arrangement of information into organized formats (e.g., tables). Students should represent the same data in multiple ways. For example, students could represent the same color using binary, RGB values, hex codes (low-level representations), as well as forms understandable by people, including words, symbols, and digital displays of the color (high-level representations)."

The 2017 clarification for `3A-DA-09` (quoted): "For example, convert hexadecimal color codes to decimal percentages, ASCII/Unicode representation, and logic gates."

**Evidence 2, the only places "binary" appears in 2026 foundational standards**, both inside Boundary Statements, not in a standard itself (PDF, read 2026-12-09):

- **Middle school, `MS-SYS-NT-34`** (PDF p. 83): "Model how information in a network is broken down into packets, transmitted between devices, and reassembled."
  Boundary Statement: "Students should be able to model how data is split into packets, encoded into binary, transmitted independently across a network, and reassembled at the destination. Students should also identify common issues such as packet loss, explain possible causes (e.g., congestion, interference, faulty hardware), and describe basic strategies to reduce or prevent packet loss. Students are not expected to explore networking protocols in detail (e.g., TCP/IP) or to configure real-world networking hardware (routers, switches, servers)."
  This is a networking standard; binary is one step in its boundary, not its subject.

- **Grade 5, `E5-SYS-HW-12`** (PDF p. 76): "Explain how hardware and software components of a computing system work together to perform input and output operations, processing, and storage."
  Its Boundary Statement **excludes** binary: "Students are not expected to design or analyze actual logic gate diagrams, understand machine-level binary representations, or study complex computer architecture. Students do not need to develop knowledge of circuitry or number base systems."

**High school band:** no HS foundational standard mentions binary, bits, or encoding. The closest HS standards are about data *types* and data *structures*, not bits:

- `HS-DAT-DC-22` (PDF p. 66): "Create a data dictionary that describes the name, type, and allowable values for each attribute and the logical relationships between variables in a dataset." (The boundary statement's examples are "integer, text string".)
- `HS-PRO-VD-16` (PDF p. 56): "Create a program that uses appropriate data structures to store, access, and manipulate data."

**6–8 band, data types:** `MS-PRO-VD-16` (PDF p. 55): "Use variables of multiple data types to store, access, and manipulate data within a program." (Boundary examples: "integers, strings, Booleans".)

**HS Specialty:** the word "binary" appears only as "binary search" (Software Development). The nearest specialty standard is about *choosing* representations in AI, not bits: `S1-AIN-DD-04` (PDF p. 106): "Compare data representations and how representation choice constrains applicable algorithms." Its boundary statement says "Students are not expected to develop custom data representations, convert data into multiple representations, ..."

---

## 2. AP CSP preview course framework (effective fall 2027)

### 2.1 Where and what status

- Redesign page: https://apcentral.collegeboard.org/courses/ap-computer-science-principles/redesign (read 2026-12-09). Its timeline: preview of the redesigned framework available **Nov 2026**; finalized Course and Exam Description **spring 2027**; Course Audit opens June 1, 2027; course takes effect **fall 2027** (2027–28). The page says the changes do not affect 2026–27.
- Preview PDF: https://apcentral.collegeboard.org/media/pdf/ap-computer-science-principles-course-framework-effective-fall-2027.pdf (read 2026-12-09). 80 pages, © 2026 College Board.
- **Status: preview**, not final. The cover and every page footer label it a preview of the revised course framework for the 2027–28 school year. File metadata: created 2026-10-21, modified 2026-11-02, keywords include "v2". The final CED (spring 2027) may change IDs.

### 2.2 ID scheme (structure only)

Confirmed from the preview PDF (pp. 8–9 and each topic page, read 2026-12-09):

| Level | Format | Example |
|---|---|---|
| Unit | `1`–`5` (Units 1–4 required and assessed; Unit 5 optional, not assessed) | Unit 1 |
| Topic | `unit.topic` | `1.4` |
| Learning objective | `unit.topic.LETTER` | `1.4.A` |
| Essential knowledge | `unit.topic.LETTER.n` | `1.4.A.1` |
| Exclusion statement | unnumbered box under an LO | (none) |
| Practice / skill | 5 practices; skills `1.A`…`5.E` (separate from content IDs) | `3.C` |

- 28 topics in all: 1.1–1.7, 2.1–2.6, 3.1–3.3, 4.1–4.7, 5.1–5.5.
- **No Big Ideas and no Enduring Understandings.** The `DAT-1.A`-style codes do not appear anywhere in the preview (text search, read 2026-12-09).

### 2.3 IDs covering binary / bits / data representation

From the preview PDF, pp. 17–18 (read 2026-12-09). Labels are mine.

| ID | My label |
|---|---|
| Topic `1.4` | bits and representation |
| `1.4.A` (LO) | bits as data |
| `1.4.A.1` | what bits are |
| `1.4.A.2` | abstraction layers |
| `1.4.A.3` | input/output encoding |
| `1.4.A.4` | encodings, file formats |
| `1.4.B` (LO) | limited-bit errors |
| `1.4.B.1` | fixed-size numbers |
| `1.4.B.2` | round-off error |
| `1.4.B.3` | overflow error |
| `1.4.B.4` | unbounded integers |

There is also an unnumbered exclusion statement under `1.4.B` (about real-number range limits).

**Not in the preview: counting in binary.** A full-text search of the preview for "decimal", "base 2", "base 10", "place value", "compress", "analog", and "sampl(ing)" found no learning objective or essential knowledge on converting between binary and decimal, place value, compression, or analog sampling (read 2026-12-09). The current CED's binary-conversion objective (`DAT-1.C`, below) has no counterpart in the preview. Related but not about bits: `1.6` (data types and variables), `5.1` (hardware, memory and storage; optional unit), `4.3` (includes encryption).

---

## 3. Current AP CSP Course and Exam Description (for the May 2027 exam)

### 3.1 Where, date, version

- Course page: https://apcentral.collegeboard.org/courses/ap-computer-science-principles (read 2026-12-09). It links the CED and a Clarifications and Corrections file, and notes the redesign is for 2027–28.
- CED PDF: https://apcentral.collegeboard.org/media/pdf/ap-computer-science-principles-course-and-exam-description.pdf (read 2026-12-09). PDF title: "AP® Computer Science Principles Course and Exam Description, Effective Fall 2023". Footers read "Course Framework V.1" and "© 2023 College Board". File metadata: created 2023-11-27, modified 2025-12-05.
- Clarifications and Corrections: https://apcentral.collegeboard.org/media/pdf/ap-computer-science-principles-course-and-exam-description-clarification.pdf (read 2026-12-09). One change, "Implemented as of August 2025", to the front-matter "About AP" section only. It lists no forthcoming changes, and nothing touches `DAT-1`.
- That this is the CED for the **May 2027** exam is inferred, not stated: the redesign page says the changes do not affect 2026–27, and this is the CED the course page links. No page I read names "May 2027" next to this CED. **Mostly confirmed (inference).**

### 3.2 ID scheme (structure only)

From the CED (pp. ~19–21 and topic pages, read 2026-12-09):

| Level | Format | Example |
|---|---|---|
| Big Idea | 1–5, each with a 3-letter code: `CRD`, `DAT`, `AAP`, `CSN`, `IOC` | Big Idea 2 = `DAT` |
| Enduring understanding | `CODE-n` | `DAT-1` |
| Learning objective | `CODE-n.LETTER` | `DAT-1.C` |
| LO sub-part (some LOs) | `CODE-n.LETTER.a/b` (used in the exam answer key) | `DAT-1.C.b` |
| Essential knowledge | `CODE-n.LETTER.n` | `DAT-1.C.4` |
| Topic | `bigidea.topic` (e.g. Topic 2.1); topics group LOs | Topic 2.1 |
| Skill | `1.A`… (practices 1–6) | `2.B` |

### 3.3 IDs covering binary numbers and bits

From the CED, Topic 2.1, pp. 46–48 (read 2026-12-09). **Confirmed: DAT-1.A to DAT-1.C, as expected.** Labels are mine.

| ID | My label |
|---|---|
| Topic `2.1` | binary and bits |
| `DAT-1` (EU) | internal vs displayed |
| `DAT-1.A` (LO) | bits represent data |
| `DAT-1.A.1` | where values live |
| `DAT-1.A.2` | digital means bits |
| `DAT-1.A.3` | bit defined |
| `DAT-1.A.4` | byte size |
| `DAT-1.A.5` | abstraction defined |
| `DAT-1.A.6` | grouped bits |
| `DAT-1.A.7` | context gives meaning |
| `DAT-1.A.8` | analog data |
| `DAT-1.A.9` | digital approximation |
| `DAT-1.A.10` | sampling |
| `DAT-1.B` (LO) | limits of bits |
| `DAT-1.B.1` | fixed-size integers |
| `DAT-1.B.2` | unbounded integers |
| `DAT-1.B.3` | real-number round-off |
| `DAT-1.C` (LO; parts `.a`, `.b`) | binary-decimal conversion |
| `DAT-1.C.1` | number bases |
| `DAT-1.C.2` | binary digits |
| `DAT-1.C.3` | decimal digits |
| `DAT-1.C.4` | positional value |
| `DAT-1.C.5` | place-value powers |

There is also an exclusion statement attached to `DAT-1.B.3`. Next door, but about compression rather than binary: Topic 2.2, `DAT-1.D` (EKs `DAT-1.D.1`–`DAT-1.D.8`).

---

## 4. Use in the library

For the entry **Binary** (how computers store numbers and everything else as 0s and 1s; counting in binary):

**CSTA 2026**
- No 2026 standard covers binary. **Confirmed:** CSTA's own crosswalk maps the 2017 binary standards to "None", and the PDF has no such standard.
- Optional, weak link: `MS-SYS-NT-34`. Binary appears only in its boundary statement, as one step of sending packets. **Confirmed that the text is there.** Whether a weak link like this is worth citing is for Mr. Levine to decide.
- Do **not** cite `E5-SYS-HW-12`. Its boundary statement explicitly excludes binary and number bases. **Confirmed.**
- If the library ever cites superseded standards, the 2017 ones are `2-DA-07` and `3A-DA-09`. **Confirmed.**

**AP CSP preview framework (fall 2027)**
- `1.4.A` and `1.4.A.1`–`1.4.A.4`. **Confirmed (preview).**
- `1.4.B` and `1.4.B.1`–`1.4.B.4`, if the entry covers overflow and round-off. **Confirmed (preview).**
- Nothing for "counting in binary". The preview has no conversion objective. **Confirmed (preview).** The final CED (spring 2027) could add one. **UNCONFIRMED until then.**
- All preview IDs may change in the final CED. **UNCONFIRMED** until spring 2027.

**AP CSP current CED (May 2027 exam)**
- `DAT-1.A` (EKs `DAT-1.A.2`–`DAT-1.A.4`, `DAT-1.A.6`, `DAT-1.A.7` are the bit-specific ones). **Confirmed.**
- `DAT-1.B` (`DAT-1.B.1`–`DAT-1.B.3`), if the entry covers overflow and round-off. **Confirmed.**
- `DAT-1.C` (`DAT-1.C.1`–`DAT-1.C.5`). This is the counting-in-binary objective. **Confirmed.**
- That this CED governs the May 2027 exam: **confirmed by inference** (redesign page says 2026–27 is unchanged).

**A gap to note in the library's model:** binary is fully covered by the current AP CED, partly by the AP preview, and not at all by CSTA 2026. A rule that every entry must carry a CSTA ID would not fit "Binary".
