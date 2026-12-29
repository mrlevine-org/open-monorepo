// Weekly lesson plans for a date range, one page per course and week, from mrlevine.com's calendar. Build the site first
// (npm run build, or hugo, in sites/mrlevine). Write them outside the repo:
//   node plans/plans.mjs --from 2027-01-04 --to 2027-03-12 --out ~/Desktop/plans
// Optional: --courses "AP Computer Science Principles,Computer Fundamentals"
//   --school "..." --department "..." --teacher "..." --calendar <path>
//   --content <dir> --pdf <path to Edge or Chrome>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CALENDAR = path.resolve(HERE, "../../../sites/mrlevine/public/calendar/index.html");
export const DEFAULT_CONTENT = path.resolve(HERE, "../../../sites/mrlevine/content");

const METHODS = [
  "Lecture/ Explanation",
  "Interactive Discussion",
  "Demonstration/ Questioning",
  "Reports/ Presentation",
  "Projects- Rubric",
  "Labs/Cooperative Groups",
  "Silent Reading/Board Work",
  "Video/Questions/iPad",
  "Apple TV/Interactive Board",
  "Other:",
];
const MATERIALS = [
  "Textbook",
  "Video / Board",
  "Posters, Models, Charts",
  "Computer Lab",
  "Power Point Presentation",
  "Handouts/ Study Guides",
  "Internet Access/E-Books, iPads, iTunes, e-Books, Canvas",
  "Promethean Active Votes",
  "Other:",
  "Video:",
];
const EVALUATION = [
  "Pre/Post Lab Questions",
  "Guided Instruction",
  "Independent Work/Homework",
  "Lab Report/ Class Work",
  "Project/Presentation/Essay",
  "Quiz",
  "Test (Copy included)",
  "Cooperative Group Work",
  "Video/ Power Point",
  "Mid Term/Final Exam",
  "Class Participation/ Performance",
];
const OPTIONS = {
  lesson: {
    m: ["Lecture/ Explanation", "Interactive Discussion", "Labs/Cooperative Groups"],
    t: ["Video / Board", "Computer Lab", "Internet Access/E-Books, iPads, iTunes, e-Books, Canvas"],
    e: ["Guided Instruction", "Independent Work/Homework", "Class Participation/ Performance"],
  },
  project: {
    m: ["Projects- Rubric", "Labs/Cooperative Groups"],
    t: ["Computer Lab", "Internet Access/E-Books, iPads, iTunes, e-Books, Canvas"],
    e: ["Project/Presentation/Essay", "Class Participation/ Performance"],
  },
  review: {
    m: ["Interactive Discussion", "Demonstration/ Questioning"],
    t: ["Video / Board", "Computer Lab"],
    e: ["Guided Instruction", "Class Participation/ Performance"],
  },
  quiz: {
    m: ["Other:"],
    t: ["Computer Lab", "Internet Access/E-Books, iPads, iTunes, e-Books, Canvas"],
    e: ["Quiz"],
  },
  test: {
    m: ["Other:"],
    t: ["Computer Lab", "Internet Access/E-Books, iPads, iTunes, e-Books, Canvas"],
    e: ["Test (Copy included)"],
  },
  other: {
    m: ["Interactive Discussion"],
    t: ["Computer Lab"],
    e: ["Class Participation/ Performance"],
  },
};
const DAY_NAMES = [
  "M<br>O<br>N<br>D<br>A<br>Y",
  "T<br>U<br>E<br>S<br>D<br>A<br>Y",
  "W<br>E<br>D<br>N<br>E<br>S<br>D<br>A<br>Y",
  "T<br>H<br>U<br>R<br>S<br>D<br>A<br>Y",
  "F<br>R<br>I<br>D<br>A<br>Y",
];

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeHtml(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] === "#") {
      const hex = entity[1].toLowerCase() === "x";
      const code = parseInt(hex ? entity.slice(2) : entity.slice(1), hex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function attr(tag, name) {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? decodeHtml(match[1] ?? match[2] ?? match[3] ?? "") : undefined;
}

function hasClass(tag, className) {
  return (attr(tag, "class") || "").split(/\s+/).includes(className);
}

function stripTags(html) {
  const withAlt = String(html).replace(/<img\b[^>]*>/gi, (tag) => attr(tag, "alt") || "");
  return decodeHtml(withAlt.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

function elementText(html, className) {
  const tagPattern = /<([a-z0-9]+)\b[^>]*>/gi;
  let match;
  while ((match = tagPattern.exec(html))) {
    if (!hasClass(match[0], className)) continue;
    const tag = match[1];
    const rest = html.slice(tagPattern.lastIndex);
    const close = new RegExp(`</${tag}\\s*>`, "i").exec(rest);
    return stripTags(close ? rest.slice(0, close.index) : rest);
  }
  return "";
}

function findHref(html) {
  const tagPattern = /<a\b[^>]*>/gi;
  let match;
  while ((match = tagPattern.exec(html))) {
    const href = attr(match[0], "href");
    if (href) return href;
  }
  return undefined;
}

export function parseCalendar(html) {
  const days = [];
  const tagPattern = /<div\b[^>]*>/gi;
  let match;
  while ((match = tagPattern.exec(html))) {
    if (hasClass(match[0], "archive-month")) days.push({ index: match.index, tag: match[0] });
  }
  const entries = [];
  for (let i = 0; i < days.length; i++) {
    const end = i + 1 < days.length ? days[i + 1].index : html.length;
    const chunk = html.slice(days[i].index, end);
    const date = (attr(days[i].tag, "id") || "").replace(/^mon-/, "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!/archive-month-header/.test(chunk)) continue;
    const entryTags = [];
    const entryPattern = /<div\b[^>]*>/gi;
    let entryMatch;
    while ((entryMatch = entryPattern.exec(chunk))) {
      if (hasClass(entryMatch[0], "archive-entry")) entryTags.push({ index: entryMatch.index });
    }
    for (let j = 0; j < entryTags.length; j++) {
      const entryEnd = j + 1 < entryTags.length ? entryTags[j + 1].index : chunk.length;
      const entryHtml = chunk.slice(entryTags[j].index, entryEnd);
      entries.push({
        date,
        title: elementText(entryHtml, "archive-entry-title"),
        course: elementText(entryHtml, "entry-content"),
        href: findHref(entryHtml),
      });
    }
  }
  return entries;
}

function frontMatterValue(frontMatter, key) {
  const match = frontMatter.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
  if (!match) return undefined;
  let value = match[1].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  return value || undefined;
}

export function readLesson(file) {
  if (!file || !fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, "utf8");
  const fmMatch = text.match(/^---\s*\n([\s\S]*?)\n---(?:\s*\n|$)/);
  const frontMatter = fmMatch ? fmMatch[1] : "";
  const title = frontMatterValue(frontMatter, "title");
  // A lesson in the new style lists its standards, and its summary is its goal (root ADRs 0028 and 0029).
  const goal = frontMatterValue(frontMatter, "goal") ?? (frontMatterValue(frontMatter, "standards") && frontMatterValue(frontMatter, "summary"));
  let objectives = [];
  if (goal) {
    objectives = [goal];
  } else {
    const section = text.match(/## Today's Objectives\s*\n([\s\S]*?)(?:\n## |\n---|$)/);
    if (section) {
      objectives = section[1]
        .split("\n")
        .filter((line) => /^\s*[-*]/.test(line))
        .map((line) => line.replace(/^\s*[-*]\s*/, "").replace(/\{\{[^}]*\}\}/g, "").trim())
        .filter(Boolean);
    }
  }
  return { title, goal, objectives };
}

function lessonFile(href, contentDir) {
  if (!href) return null;
  let pathname;
  try {
    pathname = new URL(href, "https://www.mrlevine.com/").pathname;
  } catch {
    pathname = href;
  }
  pathname = decodeURIComponent(pathname).replace(/^\/+|\/+$/g, "");
  return path.join(contentDir, `${pathname}.md`);
}

function addDays(date, amount) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}

function mondayOf(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return d.toISOString().slice(0, 10);
}

function isValidDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  return addDays(date, 0) === date;
}

export function slugify(value) {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function optionList(all, highlighted) {
  return all
    .map((option) => `<div class="${highlighted.includes(option) ? "y" : ""}">${escapeHtml(option)}</div>`)
    .join("");
}

function shortDate(date) {
  const [year, month, day] = date.split("-");
  return `${+month}/${+day}/${year}`;
}

function lessonKind(title) {
  return /^(test|project|review|quiz)/i.test(title || "") ? title.split(":")[0].toLowerCase() : "lesson";
}

function renderWeek({ course, monday, lessons, events, school, department, teacher }) {
  let rows = "";
  for (let i = 0; i < 5; i++) {
    const date = addDays(monday, i);
    const dayLessons = lessons.filter((lesson) => lesson.date === date && lesson.course === course);
    const dayEvents = events.filter((event) => event.date === date);
    if (!dayLessons.length) {
      const text = dayEvents.length
        ? dayEvents.map((event) => `<b>${escapeHtml(event.course)}: ${escapeHtml(event.title)}</b>`).join("<br>")
        : "<b>No class</b>";
      rows += `<tr class="row"><td class="day">${DAY_NAMES[i]}</td><td class="obj">${text}</td><td></td><td></td><td></td></tr>`;
      continue;
    }
    const kinds = [...new Set(dayLessons.map((lesson) => lesson.kind))];
    const kind = kinds.includes("test")
      ? "test"
      : kinds.includes("quiz")
        ? "quiz"
        : kinds.includes("project")
          ? "project"
          : kinds.includes("review")
            ? "review"
            : /chill|catch/i.test(dayLessons[0].title)
              ? "other"
              : "lesson";
    const multi = dayLessons.map((lesson) => (lesson.day ? { n: lesson.day, total: lesson.total } : null)).find(Boolean);
    const options = OPTIONS[multi && multi.n > 1 ? "project" : kind] || {};
    const objectives = dayLessons.flatMap((lesson) => {
      const info = lesson.day ? { n: lesson.day, total: lesson.total } : null;
      const name = lesson.title.replace(/^"|"$/g, "").replace(/^Project:\s*/, "");
      const list = lesson.objectives || [];
      if (info && info.n > 1 && list.length) {
        if (info.n === info.total) {
          return [
            `Finish, test and submit ${name} (Day ${info.n} of ${info.total}).`,
            `Use feedback and debugging to meet the goal: ${list[0].replace(/\.$/, "")}.`,
          ];
        }
        return [
          `Continue ${name} (Day ${info.n} of ${info.total}), making progress toward: ${list[0].replace(/\.$/, "")}.`,
          "Debug, ask peers for feedback, and check in with the teacher on progress.",
        ];
      }
      if (list.length) return info ? [`${name} (Day 1 of ${info.total}):`, ...list] : list;
      return [`Complete ${lesson.title}.`];
    });
    const eventNote = dayEvents
      .map((event) => `<i>${escapeHtml(event.course)}: ${escapeHtml(event.title)}</i><br>`)
      .join("");
    rows += `<tr class="row"><td class="day">${DAY_NAMES[i]}</td><td class="obj">${eventNote}<b>The student will be able to:</b><br>${objectives
      .map((objective) => `<div class="y b">${escapeHtml(objective)}</div>`)
      .join("")}</td><td>${optionList(METHODS, options.m || [])}</td><td>${optionList(
      MATERIALS,
      options.t || [],
    )}</td><td>${optionList(EVALUATION, options.e || [])}</td></tr>`;
  }
  return `<!doctype html><meta charset=utf-8><style>@page{size:11in 8.5in;margin:.5in}body{font:8.5px Helvetica,Arial,sans-serif;margin:0}h1,h2{text-align:center;font-size:13px;margin:3px 0}.y{background:#ff0;font-weight:700}.b{font-weight:700;margin:2px 0}table{border-collapse:collapse;width:100%;margin-top:10px}td,th{border:1px solid #999;vertical-align:top;padding:2px 5px;text-align:left}.day{width:20px;font-weight:700}.obj{width:30%}tr.row{break-inside:avoid}</style>
<h1>${escapeHtml(school)}</h1><h2>${escapeHtml(department)} WEEKLY LESSON PLAN</h2>
<p style="margin:6px 0"><b>TEACHER</b> <span class=y>${escapeHtml(teacher)}</span> &nbsp;&nbsp;&nbsp;&nbsp; <b>COURSE</b> <span class=y>${escapeHtml(
    course,
  )}</span> &nbsp;&nbsp;&nbsp;&nbsp; <b>WEEK OF:</b> <span class=y>${shortDate(monday)}</span></p>
<table><tr><th>DAY</th><th>Objective</th><th>Methods and Procedures</th><th>Materials</th><th>Evaluation/ Assessment</th></tr>${rows}</table>`;
}

export function generate({
  from,
  to,
  out,
  courses,
  school = "YOUR SCHOOL",
  department = "DEPARTMENT",
  teacher = "YOUR NAME",
  calendar = DEFAULT_CALENDAR,
  content = DEFAULT_CONTENT,
  pdf,
} = {}) {
  if (!from || !to || !out) throw new Error("--from, --to and --out are required.");
  if (!isValidDate(from) || !isValidDate(to)) throw new Error("--from and --to must be YYYY-MM-DD dates.");
  if (from > to) throw new Error(`--from ${from} is after --to ${to}.`);

  const entries = parseCalendar(fs.readFileSync(calendar, "utf8"));
  if (!entries.some((entry) => entry.date >= from && entry.date <= to)) {
    throw new Error(`The calendar has no days between ${from} and ${to}.`);
  }

  // An event can have a link too, so only a link to a course's page makes a lesson. A course with no class days in the
  // range gets no pages.
  const isLesson = (entry) => /^(https?:\/\/[^/]+)?\/courses\//.test(entry.href ?? "");
  const lessonEntries = entries.filter(isLesson);
  const inRange = lessonEntries.filter((entry) => entry.date >= from && entry.date <= to);
  const availableCourses = [...new Set(inRange.map((entry) => entry.course).filter(Boolean))];
  let selectedCourses = availableCourses;
  if (courses && courses.length) {
    selectedCourses = availableCourses.filter((course) => courses.includes(course));
    if (!selectedCourses.length) throw new Error(`No courses on the calendar match: ${courses.join(", ")}`);
  }

  const cache = new Map();
  const lessons = lessonEntries.map((entry) => {
    const file = lessonFile(entry.href, content);
    if (!cache.has(file)) cache.set(file, readLesson(file));
    const data = cache.get(file);
    const title = data.title || entry.title;
    return {
      ...entry,
      calTitle: entry.title,
      key: file,
      title,
      objectives: data.objectives || [],
      kind: lessonKind(title),
    };
  });
  const totals = new Map();
  for (const lesson of lessons) {
    const match = (lesson.calTitle || "").match(/\(Day (\d+)\)/);
    if (!match) continue;
    const key = `${lesson.course}\u0000${lesson.key}`;
    totals.set(key, Math.max(totals.get(key) || 0, +match[1]));
  }
  for (const lesson of lessons) {
    const match = (lesson.calTitle || "").match(/\(Day (\d+)\)/);
    if (!match) continue;
    lesson.day = +match[1];
    lesson.total = totals.get(`${lesson.course}\u0000${lesson.key}`);
  }
  const events = entries.filter((entry) => !isLesson(entry));

  const weeks = [];
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) {
    if (addDays(monday, 4) >= from) weeks.push(monday);
  }

  const outDir = path.resolve(out);
  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const monday of weeks) {
    for (const course of selectedCourses) {
      const name = `${monday}-${slugify(course)}.html`;
      const htmlPath = path.join(outDir, name);
      fs.writeFileSync(
        htmlPath,
        renderWeek({ course, monday, lessons, events, school, department, teacher }),
      );
      if (pdf) {
        const pdfPath = path.join(outDir, name.replace(/\.html$/, ".pdf"));
        execFileSync(pdf, ["--headless", "--no-pdf-header-footer", `--print-to-pdf=${pdfPath}`, pathToFileURL(htmlPath).href], {
          stdio: "ignore",
        });
      }
      written.push(htmlPath);
    }
  }
  return written;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    let key = arg.slice(2);
    let value;
    if (key.includes("=")) {
      [key, value] = key.split(/=(.*)/s);
    } else {
      value = argv[++i];
    }
    if (value === undefined) throw new Error(`Missing value for --${key}`);
    args[key] = value;
  }
  return args;
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.from || !args.to || !args.out) {
      throw new Error(
        "Usage: node plans/plans.mjs --from YYYY-MM-DD --to YYYY-MM-DD --out <folder> [--courses names] [--school name] [--department name] [--teacher name] [--calendar path] [--content dir] [--pdf browser]",
      );
    }
    const written = generate({
      from: args.from,
      to: args.to,
      out: args.out,
      courses: args.courses ? args.courses.split(",").map((course) => course.trim()).filter(Boolean) : undefined,
      school: args.school,
      department: args.department,
      teacher: args.teacher,
      calendar: args.calendar,
      content: args.content,
      pdf: args.pdf,
    });
    for (const file of written) console.log(`wrote ${file}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
