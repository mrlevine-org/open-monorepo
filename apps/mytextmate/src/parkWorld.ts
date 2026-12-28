// The admin park's world (2026-11-12): one full-screen pixel world. The town outside is a peaceful visual with no
// words (Mr. Levine): the sky follows the real sun, every bird is a real text within about 3 seconds (out from the coop
// at its send time, in to it as it arrives; failures fly no bird, 2026-11-13), and every walker is one active
// user (Mr. Levine, 2026-11-20) who texted in within the last 6 hours, walking in at the gate when their text came and leaving 6 hours after
// their last one (Mr. Levine, 2026-11-17: the town shows live activity, the time of day and texts in and out, and the
// people who text in are the ones he wants to see; meaning lives in the rooms).
// One structure per astrological house (Mr. Levine, 2026-11-18), placed as on a chart wheel with east on the left: the
// 5th's gazebo and the 11th's garden gate behind the gate, the 10th's Lighthouse at the top, the 7th's office in the west
// with the 1st's war room on its top floor, the 8th's Mushroom Shed beside the 2nd's Greenhouse, and along the bottom
// the 4th's Map Room and the 6th's Clinic beside the 12th's Bedroom. Each carries its sign's glyph.
// One focus per house (Mr. Levine, 2026-11-18): each room is one picture answering one question, with levers (who, and
// how many days) where what it shows follows them; what it means is Mr. Levine's to work out. A room that can't show
// anything yet is locked, with what unlocks it. On Fridays a guide with a lantern offers a 5-minute walk through
// the rooms; a sundial replays the last 24 hours in 30 seconds. On a phone held upright the town shows as two stacked
// halves, and rooms turn sideways. Sound is off until turned on. Escape steps back; P pauses, F full screen, S sound.
// Plain JavaScript in a string, sent with the page; no backticks or template braces inside.

export const WORLD_SCRIPT = String.raw`
"use strict";
const view = document.getElementById("park");
const vg = view.getContext("2d");
const world = document.createElement("canvas");
const W = 320, H = 180, HORIZON = 84, SHORE = 104;
world.width = W; world.height = H;
const g = world.getContext("2d");
let L = DATA.live, F = DATA.full;
let paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
let scene = "town", who = "all", range = 30, fadeIn = 0, hover = null, focused = null, failures = 0;
let clock = 0, lastFrame = performance.now(), walk = null, replay = null, sound = null;

// ---------- Drawing helpers ----------
const px = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (n) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };
function rgb(c) { return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }
function mix(a, b, t) { const A = rgb(a), B = rgb(b); return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * clamp(t, 0, 1)).toString(16).padStart(2, "0")).join(""); }

// A 3 x 5 pixel font, uppercase, for the rooms. Each glyph is 5 rows of 3 bits.
const GLYPHS = {
  "0": [7,5,5,5,7], "1": [2,6,2,2,7], "2": [7,1,7,4,7], "3": [7,1,3,1,7], "4": [5,5,7,1,1], "5": [7,4,7,1,7], "6": [7,4,7,5,7],
  "7": [7,1,1,2,2], "8": [7,5,7,5,7], "9": [7,5,7,1,7], A: [2,5,7,5,5], B: [6,5,6,5,6], C: [3,4,4,4,3], D: [6,5,5,5,6],
  E: [7,4,6,4,7], F: [7,4,6,4,4], G: [3,4,5,5,3], H: [5,5,7,5,5], I: [7,2,2,2,7], J: [1,1,1,5,2], K: [5,5,6,5,5],
  L: [4,4,4,4,7], M: [5,7,7,5,5], N: [6,5,5,5,5], O: [2,5,5,5,2], P: [6,5,6,4,4], Q: [2,5,5,6,3], R: [6,5,6,5,5],
  S: [3,4,2,1,6], T: [7,2,2,2,2], U: [5,5,5,5,7], V: [5,5,5,5,2], W: [5,5,7,7,5], X: [5,5,2,5,5], Y: [5,5,2,2,2],
  Z: [7,1,2,4,7], " ": [0,0,0,0,0], ".": [0,0,0,0,2], ",": [0,0,0,2,4], ":": [0,2,0,2,0], "%": [5,1,2,4,5],
  "+": [0,2,7,2,0], "-": [0,0,7,0,0], "/": [1,1,2,4,4], "!": [2,2,2,0,2], "?": [6,1,2,0,2], "$": [3,6,2,3,6],
  "'": [2,2,0,0,0], "(": [1,2,2,2,1], ")": [4,2,2,2,4], "#": [5,7,5,7,5], "=": [0,7,0,7,0], "|": [2,2,2,2,2],
  "*": [0,5,2,5,0], ";": [0,2,0,2,4], "<": [1,2,4,2,1], ">": [4,2,1,2,4], "&": [2,5,2,5,3],
  '"': [5,5,0,0,0], "[": [3,2,2,2,3], "]": [6,2,2,2,6], "{": [3,2,6,2,3], "}": [6,2,3,2,6], "_": [0,0,0,0,7],
  "@": [7,5,7,4,3], "~": [0,3,6,0,0],
};
// Curly quotes, long dashes and the like, as the font's own (2026-11-20: people's texts showed "?" for them).
const plainChars = (s) => String(s).replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/[   ]/g, " ").normalize("NFD").replace(/[̀-ͯ]/g, "");
function textWidth(s, scale) { return String(s).length * 4 * (scale || 1) - (scale || 1); }
function text(s, x, y, color, align, scale) {
  s = plainChars(s).toUpperCase(); scale = scale || 1;
  const w = textWidth(s, scale);
  if (align === "center") x -= Math.floor(w / 2); else if (align === "right") x -= w;
  g.fillStyle = color;
  for (let i = 0; i < s.length; i++) {
    const rows = GLYPHS[s[i]] || GLYPHS["?"];
    for (let r = 0; r < 5; r++) for (let b = 0; b < 3; b++) if (rows[r] & (4 >> b)) g.fillRect(Math.round(x) + (i * 4 + b) * scale, Math.round(y) + r * scale, scale, scale);
  }
  return w;
}
// Words wrapped to a width; returns the lines.
function wrap(s, width) {
  const lines = []; let line = "";
  // A word wider than the line (a link, a long code) is cut into pieces that fit (2026-11-20: it ran off the screen).
  const fits = Math.max(1, Math.floor((width + 1) / 4)), words = [];
  for (const word of plainChars(s).split(" ")) for (let i = 0; i < Math.max(1, word.length); i += fits) words.push(word.slice(i, i + fits));
  for (const word of words) { if (line && textWidth(line + " " + word) > width) { lines.push(line); line = word; } else line = line ? line + " " + word : word; }
  if (line) lines.push(line);
  return lines;
}
function plate(s, x, y, align, ink) {
  const w = textWidth(s) + 6;
  const left = align === "center" ? x - Math.floor(w / 2) : align === "right" ? x - w : x;
  px(left, y, w, 9, "#5b4636"); px(left, y, w, 1, "#8a6a4a"); px(left, y + 8, w, 1, "#3a2c22");
  text(s, left + 3, y + 2, ink || "#f8dda5");
  return { x: left, w };
}
function fmt(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "-";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e4) return Math.round(n / 1e3) + "K";
  if (n < 10 && n % 1) return n.toFixed(1);
  return Math.round(n).toLocaleString("en-US");
}
function seconds(ms) { return ms === null || ms === undefined ? "-" : (ms / 1000).toFixed(1) + "S"; }
function ago(iso) {
  if (!iso) return "never";
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? "NOW" : m < 60 ? m + "M AGO" : m < 2880 ? Math.round(m / 60) + "H AGO" : Math.round(m / 1440) + "D AGO";
}
const ETF = (opts, ms) => new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: "America/New_York" }, opts)).format(new Date(ms || Date.now()));
const etHour = (ms) => Number(ETF({ hour: "numeric", hourCycle: "h23" }, ms)) % 24;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const shortDate = (date) => MONTHS[Number(date.slice(5, 7)) - 1] + " " + Number(date.slice(8, 10));
function shortName(name) {
  const words = name.split(/\s+/).filter((w) => !/^(of|the|and|at)$/i.test(w));
  return words.length > 2 ? words.map((w) => w[0]).join("").toUpperCase() : name;
}
const sum = (list, f) => list.reduce((t, x) => t + (f ? f(x) : x), 0);
const avg = (list) => (list.length ? sum(list) / list.length : 0);
const joinedOn = (d) => Object.values(d.joined).reduce((a, b) => a + b, 0); // starters that day, every source
// The who lever picks the days: everyone, partner-school students, or everyone else.
const daysFor = () => (who === "all" ? F.days : F.daysBy[who]);
// The Harbor's states and countries, by both levers.
const placesFor = () => F.places[who][range];
function weekSums(f, list) { list = list || F.days; const n = list.length; return [sum(list.slice(n - 7), f), sum(list.slice(n - 14, n - 7), f)]; }
const PARTNER = DATA.partner; // our partner school's name, from the Worker secret (src/partner.ts)
const WHO_NAME = { all: "everyone", partner: PARTNER + " students", others: "everyone else" };
const WHO_SHORT = { all: "everyone", partner: PARTNER, others: "else" }; // on the lever, where the long names ran over (Mr. Levine, 2026-11-22)
// The ways people start (2026-11-17), in New or back.
const SOURCE_ORDER = ["all", "friend", "partner", "winback", "app", "website", "other"];
// One color per source, the same wherever a source shows (Mr. Levine, 2026-11-17).
const SOURCE_COLOR = { all: "#d8ceb8", friend: "#c58bb0", partner: "#6fb3c9", winback: "#8fa9d4", app: "#e0915a", website: "#c9a0dc", other: "#b3c77a" };
const SOURCE_SHORT = { all: "everyone", friend: "referral", partner: PARTNER, winback: "win-back", app: "legacy", website: "website", other: "discovery" }; // renamed 2026-11-18 and 2026-11-22 (Mr. Levine); discovery: none of the tracked ways in, so how they heard is unknown; legacy: anyone with a legacy account who started on their own, moved partner-school students and old-app sign-ups alike
// Daily on 7 days, weekly on 30, since daily counts this small are noise (2026-11-17). Weeks start on Monday, so their
// labels never move: 4 whole weeks, then this week so far, striped (Mr. Levine, 2026-11-17).
const weekdayToday = () => { const d = F.days[F.days.length - 1].date; return (new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7; };
const span = () => (range === 7 ? 7 : 29 + weekdayToday());
// The days in each bar: a day each on 7 days, Monday weeks on 30 (this week so far marked partial). list: whose days.
function groups(list) {
  const d = list || daysFor();
  if (range === 7) return d.slice(-7).map((day, i, a) => (i === a.length - 1 ? { label: "so far", days: [day], partial: true } : { label: String(Number(day.date.slice(8, 10))), days: [day] })); // today is striped and says so (Mr. Levine, 2026-11-18)
  const shown = d.slice(-span()), out = [];
  for (let i = 0; i < 4; i++) { const wk = shown.slice(i * 7, i * 7 + 7); out.push({ label: shortDate(wk[0].date), days: wk }); }
  out.push({ label: "so far", days: shown.slice(28), partial: true });
  return out;
}
function buckets(f) { return groups().map((g) => ({ label: g.label, v: sum(g.days, f), partial: g.partial })); }
// One-color bars on one baseline, each with its value above and its day or week under it; the latest brightest.
function labeledBars(list, x, y, w, h, color, plain) {
  const max = Math.max(1, ...list.map((b) => b.v)), n = list.length, gap = 3, bw = Math.floor((w - gap * (n - 1)) / n);
  list.forEach((b, i) => {
    const bx = x + i * (bw + gap), bh = Math.round((b.v / max) * (h - 16));
    if (b.partial) for (let yy = y + h - 8 - bh; yy < y + h - 8; yy += 2) px(bx, yy, bw, 1, "#fbeac3"); // unfinished: striped
    else px(bx, y + h - 8 - bh, bw, bh, i === n - 1 && !plain ? "#fbeac3" : color);
    text(fmt(b.v), bx + bw / 2, y + h - 15 - bh, "#d8ceb8", "center");
    text(b.label, bx + bw / 2, y + h - 6, "#a6abbd", "center");
  });
}


// ---------- Time: the real now, or the replay's ----------
const nowMs = () => (replay ? replay.from + clamp((clock - replay.t0) / replay.length, 0, 1) * 86400000 : Date.now());

// ---------- The sky, by the real sun over southwest Florida ----------
const LAT = 26.5, LON = -81.8, RAD = Math.PI / 180;
function sun(ms) {
  const d = ms / 86400000 - 10957.5;
  const m = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(m) + 0.02 * Math.sin(2 * m)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = ((((gmst * 15 + LON) * RAD - ra) / RAD) % 360 + 540) % 360 - 180;
  const alt = Math.asin(Math.sin(LAT * RAD) * Math.sin(dec) + Math.cos(LAT * RAD) * Math.cos(dec) * Math.cos(ha * RAD)) / RAD;
  return { alt, ha };
}
const SUNSET = ["#43608c", "#5a749f", "#7a8bb3", "#8f9abc", "#a6abbd", "#c2bdbc", "#d8ceb8", "#ded1b6", "#f8dda5"];
const DAYSKY = ["#3f6fae", "#4a7bb8", "#5687c1", "#6393c9", "#709fd0", "#7eaad6", "#8db5dc", "#9cc0e1", "#acc9e5"];
const NIGHT = ["#0b1020", "#0e1426", "#11182c", "#141d33", "#18223a", "#1c2742", "#212d4a", "#273453", "#2e3b5c"];
let SUN = sun(Date.now()), night = 0, day = 0;
function updateSky() { SUN = sun(nowMs()); night = clamp((-SUN.alt - 2) / 8, 0, 1); day = clamp((SUN.alt - 3) / 9, 0, 1); }
const skyColor = (i) => night > 0 ? mix(SUNSET[i], NIGHT[i], night) : mix(SUNSET[i], DAYSKY[i], day);
function sky(t) {
  const band = HORIZON / 9;
  for (let i = 0; i < 9; i++) {
    const c = skyColor(i);
    px(0, Math.floor(i * band), W, Math.ceil(band) + 1, c);
    if (i > 0) for (let x = 0; x < W; x += 2) px(x + (i % 2), Math.floor(i * band) - 1, 1, 1, c);
  }
  if (night > 0.2) {
    for (let i = 0; i < 70; i++) {
      const tw = paused ? 1 : 0.6 + 0.4 * Math.sin(t / 700 + i * 3);
      g.globalAlpha = clamp((night - 0.2) * 1.4, 0, 1) * tw;
      px(hash(i * 1.7) * W, hash(i * 2.3) * (HORIZON - 26), 1, 1, "#fff6dc");
    }
    g.globalAlpha = 1;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (dx * dx + dy * dy <= 16 && (dx - 2) * (dx - 2) + dy * dy > 10) px(48 + dx, 18 + dy, 1, 1, mix("#5a749f", "#fbeac3", night));
  }
}
function sunDisc() {
  if (SUN.alt < -3) return null;
  const x = 160 + (SUN.ha / 100) * 150, y = HORIZON - 3 - Math.max(0, SUN.alt) * 1.3;
  for (let dy = -9; dy <= 9; dy++) for (let dx = -9; dx <= 9; dx++) {
    const d = Math.hypot(dx, dy);
    if (y + dy > HORIZON) continue;
    if (d <= 6) px(x + dx, y + dy, 1, 1, day > 0.5 ? "#fff8e6" : "#fbeac3");
    else if (d <= 9 && (dx + dy) % 2 === 0) px(x + dx, y + dy, 1, 1, "#f8dda5");
  }
  return { x, y };
}

// ---------- The town ----------
const RIDGES = [[], []];
(function () {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [r, base, rough] of [[0, 66, 9], [1, 74, 6]]) {
    let h = base;
    for (let x = 0; x <= W; x++) { h += (rand() - 0.5) * rough * 0.5; h = Math.max(base - rough * 1.6, Math.min(HORIZON - 2, h)); RIDGES[r].push(Math.round(h)); }
  }
})();
function mountains() {
  ["#6c7ba3", "#4d5f86"].forEach((c, r) => { const tone = night > 0 ? mix(c, "#141b2c", night * 0.8) : mix(c, "#5d7393", day * 0.4); RIDGES[r].forEach((top, x) => px(x, top, 1, HORIZON - top, tone)); });
}
function water(t, disc) {
  const base = night > 0 ? mix("#5a749f", "#141d33", night) : mix("#5a749f", "#4f7fb8", day);
  px(0, HORIZON, W, SHORE - HORIZON, base);
  for (let y = HORIZON; y < SHORE; y += 2) px(0, y, W, 1, mix(base, "#000000", 0.08));
  if (disc && SUN.alt < 20) {
    for (let y = HORIZON + 1; y < SHORE; y += 2) {
      const spread = 3 + (y - HORIZON) * 0.8, shift = paused ? 0 : Math.round(Math.sin(t / 700 + y) * 2);
      for (let x = -spread; x <= spread; x += 3) if (hash(x * 7 + y) < 0.75) px(disc.x + x + shift, y, 2, 1, (y + x) % 3 ? "#f8dda5" : "#ded1b6");
    }
  }
}

const lights = [];
const light = (x, y, w, h, c) => lights.push([x, y, w, h, c]);

function ground() {
  const grass = night > 0 ? mix("#2e4a42", "#0f1a1c", night * 0.6) : "#2e4a42";
  px(0, SHORE, W, H - SHORE, grass);
  for (let y = SHORE; y < H; y += 2) for (let x = (y / 2) % 2; x < W; x += 4) px(x, y, 1, 1, mix(grass, "#000000", 0.13));
  px(0, SHORE, W, 2, mix(grass, "#ffffff", 0.08));
  for (const y of [138, 158]) { px(0, y, W, 9, "#8f8a86"); px(0, y, W, 1, "#a6a19c"); px(0, y + 8, W, 1, "#6e6a67"); }
}
function tree(x, y) {
  px(x, y, 2, 10, "#2a2522");
  for (let dy = -9; dy <= 0; dy++) for (let dx = -6; dx <= 7; dx++) if (Math.hypot(dx - 0.5, dy + 4) < 6.2) px(x + dx, y - 4 + dy, 1, 1, (dx + dy) % 3 ? "#1f3a33" : "#264a3f");
}
function lamp(x, t) {
  px(x, 124, 1, 14, "#1c2229"); px(x - 1, 122, 3, 2, "#1c2229");
  lights.push(["glow", x, paused ? 1 : 0.85 + Math.sin(t / 900 + x) * 0.15]);
}
function bench(x) { px(x, 132, 9, 2, "#5b4636"); px(x, 134, 1, 3, "#3a2c22"); px(x + 8, 134, 1, 3, "#3a2c22"); }
function person(x, y, shirt, skin) { px(x - 1, y - 7, 3, 2, skin); px(x - 1, y - 5, 3, 3, shirt); px(x - 1, y - 2, 1, 2, "#2b2f3a"); px(x + 1, y - 2, 1, 2, "#2b2f3a"); }
const SHIRTS = ["#f8dda5", "#a6abbd", "#d97b5f", "#7fb0a2", "#e3c06b", "#c58bb0", "#8fa9d4", "#ffffff"];
const SKIN = ["#f1c9a5", "#d9a074", "#a8704a", "#7a4e33", "#e8b896"];

function gate() {
  for (const x of [2, 12]) { px(x, 126, 2, 12, "#c2bdbc"); px(x, 125, 2, 1, "#ded1b6"); }
  px(1, 123, 15, 2, "#43608c");
}

// The sundial: its shadow follows the real sun; click it to replay the last 24 hours.
function sundial() {
  const x = 44, y = 156;
  px(x - 2, y - 4, 5, 4, "#a6a19c"); px(x - 3, y - 6, 7, 2, "#c2bdbc");
  const a = (SUN.ha / 180) * Math.PI;
  for (let r = 1; r <= 3; r++) px(x + Math.round(Math.sin(a) * r), y - 5, 1, 1, SUN.alt > 0 ? "#6e6a67" : "#8f8a86");
  px(x, y - 8, 1, 2, "#8a6d3f");
  if (replay) { g.globalAlpha = 0.5; px(x - 4, y - 9, 9, 9, "#fbeac3"); g.globalAlpha = 1; }
}

// The guide: Friday noon to Saturday night, a guide with a lantern waits at the gate for the weekly walk.
function walkDay() { const d = ETF({ weekday: "short" }), h = etHour(); return (d === "Fri" && h >= 12) || d === "Sat"; }
function guide(t) {
  if (!walkDay()) return;
  const x = 10, y = 138;
  person(x, y, "#43608c", "#d9a074");
  px(x + 2, y - 5, 1, 2, "#1c2229");
  const flick = paused ? 1 : 0.8 + 0.2 * Math.sin(t / 200);
  lights.push(["lantern", x + 3, y - 3, flick]);
  px(x + 2, y - 3, 2, 2, "#e3c06b");
}

// The Lighthouse (10th house): its 5 floors and the town's tiers are gone (Mr. Levine, 2026-11-18); the beacon stays,
// lit every night, turning all the way round. Its room is the climb to the goal (Mr. Levine, 2026-11-20): the War Room's
// number, people active at once today, at the peak so far, over a cutaway of the lighthouse where a black cat and a
// smaller tuxedo cat climb a spiral staircase, as high as that number is toward the goal at the top: 1,000, then a taller
// climb to 10,000 once reached, and on by tens. It replaced the all-time high the same day.
const LX = 160;
const lampsOn = () => night > 0.15 || SUN.alt < 2;
const FIRST_GOAL = 1000;
const activeNow = (side) => F.war[side][F.war[side].length - 1].n;
const goalFor = (n) => Math.max(FIRST_GOAL, 10 ** Math.ceil(Math.log10(n + 1)));
function lighthouse(t) {
  for (let x = 149; x <= 172; x++) { const top = 98 + Math.round(Math.abs(x - 160.5) / 4); px(x, top, 1, SHORE - top, x % 3 ? "#4d5f86" : "#5a6b8f"); }
  for (let i = 0; i < 5; i++) { const w = 14 - i, x = LX - Math.floor(w / 2), top = 91 - i * 8; px(x, top, w, 8, i % 2 ? "#d97b5f" : "#fbeac3"); px(x, top, w, 1, "#2b2f3a"); }
  glyph(10, LX - 2, 84, "#43608c");
  px(LX - 7, 57, 14, 2, "#2b2f3a");
  const lit = lampsOn();
  px(LX - 4, 51, 8, 6, lit ? "#fff3c4" : "#2b2f3a");
  if (lit) { light(LX - 4, 51, 8, 6, "#fff3c4"); lights.push(["beam", t]); }
  for (let i = 0; i < 4; i++) px(LX - 4 + i, 50 - i, 8 - 2 * i, 1, "#d97b5f");
}
// Each house's sign as a 5 by 5 glyph (general symbolism only; Mr. Levine, 2026-11-18): Aries for the 1st, through Pisces for the 12th.
const GLYPH = [null, [10,21,4,4,4], [17,14,17,17,14], [31,10,10,10,31], [12,18,0,9,6], [12,18,18,10,3], [20,30,21,22,20],
  [4,10,27,0,31], [20,28,20,21,23], [7,3,5,8,16], [20,10,11,10,2], [10,21,0,10,21], [17,10,31,10,17]];
function glyph(house, x, y, color) { const rows = GLYPH[house]; for (let r = 0; r < 5; r++) for (let b = 0; b < 5; b++) if (rows[r] & (16 >> b)) px(x + b, y + r, 1, 1, color || "#e3c06b"); }

// The Harbor: a ferry crossing to the pier. No flags anywhere: MyTextMate is international in spirit (Mr. Levine, 2026-11-18).
function harbor(t) {
  const p = paused ? 0.8 : (Math.sin(t / 9000) + 1) / 2;
  const fx = 12 + p * 88, fy = 94;
  px(fx, fy + 3, 16, 2, "#2b2f3a"); px(fx + 1, fy + 5, 14, 1, "#1c2229");
  px(fx + 3, fy, 9, 3, "#ffffff"); light(fx + 5, fy + 1, 1, 1, "#fbeac3"); light(fx + 8, fy + 1, 1, 1, "#fbeac3");
  // A funnel where the flag's mast was, and steam (Mr. Levine, 2026-11-18): puffs rise from it, grow and fade, trailing
  // behind the way the ferry is going. Scenery, nothing counted.
  px(fx + 7, fy - 4, 3, 4, "#d97b5f"); px(fx + 7, fy - 4, 3, 1, "#1c2229");
  const dir = paused ? 1 : Math.sign(Math.cos(t / 9000)) || 1, steam = night > 0 ? "#a6abbd" : "#f2efe9";
  for (let i = 0; i < 4; i++) {
    const s = paused ? i / 4 + 0.1 : (t / 1600 + i / 4) % 1, size = 1 + Math.round(s * 2);
    g.globalAlpha = 0.75 * (1 - s);
    px(fx + 8 - dir * s * 8 - size / 2, fy - 6 - s * 14, size, size, steam);
  }
  g.globalAlpha = 1;
  px(118, 99, 32, 2, "#8a6a4a"); px(118, 101, 32, 1, "#5b4636");
  for (let x = 120; x < 150; x += 5) px(x, 102, 1, 2, "#3a2c22");
}

function postOffice() {
  px(97, 120, 18, 15, "#d8ceb8"); px(113, 120, 2, 15, "#c2bdbc");
  for (let i = 0; i < 5; i++) px(96 + i, 119 - i, 20 - 2 * i, 1, "#43608c");
  px(104, 128, 4, 7, "#43608c");
  px(99, 124, 3, 2, "#5a749f"); px(110, 124, 3, 2, "#5a749f"); light(99, 124, 3, 2, "#fbeac3"); light(110, 124, 3, 2, "#fbeac3");
  px(103, 112, 6, 3, "#5b4636"); px(104, 113, 1, 1, "#1c2229"); px(107, 113, 1, 1, "#1c2229");
  glyph(3, 98, 128, "#43608c");
}
// Bandwidth's monthly minimum as a water tower by the Post Office (2026-11-12): it fills with this month's Bandwidth
// charges so far, empties on the 1st, and spills over once the month passes the minimum. No words.
function waterTower(t) {
  if (!F.costs.minimum.floor) return;
  const m = F.costs.minimum, fill = clamp(m.soFar / m.floor, 0, 1), level = Math.round(fill * 9);
  for (const x of [148, 157]) px(x, 121, 1, 16, "#5b4636");
  px(149, 127, 8, 1, "#5b4636"); px(149, 132, 8, 1, "#5b4636");
  for (let i = 0; i < 3; i++) px(148 + i * 2, 109 - i, 11 - i * 4, 1, "#6e6a67");
  px(147, 110, 12, 11, "#c2bdbc"); px(148, 111, 10, 9, "#3a4866");
  if (level) px(148, 120 - level, 10, level, "#8fa9d4");
  if (level) px(148, 120 - level, 10, 1, "#d6e4f5");
  if (m.soFar >= m.floor) for (let i = 0; i < 4; i++) { const s = paused ? i / 4 : (t / 600 + i / 4) % 1; px(i % 2 ? 159 : 146, 111 + s * 25, 1, 2, "#d6e4f5"); }
}
function greenhouse() {
  px(178, 118, 30, 18, "#9fc9b3"); px(178, 118, 30, 1, "#d6ece0");
  for (let x = 178; x <= 208; x += 6) px(x, 118, 1, 18, "#e6f2ea");
  for (let i = 0; i < 6; i++) px(177 + i, 117 - i, 32 - 2 * i, 1, "#d6ece0");
  const [thisWeek] = weekSums(joinedOn);
  for (let i = 0; i < Math.min(24, thisWeek); i++) { const x = 180 + (i % 12) * 2.3, y = 133 - Math.floor(i / 12) * 6; px(x, y - 2, 1, 3, "#2f7a4f"); px(x, y - 3, 1, 1, i % 3 ? "#c58bb0" : "#e3c06b"); }
  px(178, 135, 30, 1, "#5b4636");
  light(184, 122, 2, 2, "#fbeac3"); light(198, 122, 2, 2, "#fbeac3");
  glyph(2, 191, 111, "#2f7a4f");
}
// The 8th house's Mushroom Shed, beside the Greenhouse (2026-11-18): decay that feeds growth. A mushroom comes up for
// each dead login that came back this week.
function shed() {
  const x = 211, b = 135;
  px(x + 1, b - 9, 14, 9, "#5b4636"); px(x + 1, b - 9, 14, 1, "#8a6a4a");
  for (let i = 0; i < 4; i++) px(x - 1 + i, b - 10 - i, 18 - 2 * i, 1, "#b8573f");
  px(x + 3, b - 12, 1, 1, "#f2efe9"); px(x + 9, b - 11, 1, 1, "#f2efe9"); px(x + 12, b - 12, 1, 1, "#f2efe9");
  px(x + 6, b - 6, 4, 6, "#3a2c22");
  glyph(8, x + 10, b - 7, "#e3c06b");
  const back = Math.min(6, sum(F.days.slice(-7), (d) => d.back));
  for (let i = 0; i < back; i++) { const mx = x - 6 + (i % 3) * 2 + (i > 2 ? 22 : 0); px(mx, b - 2, 1, 2, "#e6f2ea"); px(mx - 1, b - 3, 3, 1, i % 2 ? "#d97b5f" : "#c2bdbc"); }
}
// The 12th house's Bedroom, beside the 6th's Clinic (the Virgo-Pisces axis, Mr. Levine, 2026-11-18): a cottage whose
// window glows at night. Nothing in it is counted.
function bedroom() {
  const x = 271, b = 179;
  px(x, b - 10, 13, 10, "#c2bdbc"); px(x + 11, b - 10, 2, 10, "#a6abbd");
  for (let i = 0; i < 5; i++) px(x - 1 + i, b - 11 - i, 15 - 2 * i, 1, "#5a749f");
  px(x + 2, b - 7, 3, 3, lampsOn() ? "#fbeac3" : "#43608c"); if (lampsOn()) light(x + 2, b - 7, 3, 3, "#fbeac3");
  px(x + 7, b - 5, 3, 5, "#5b4636");
  glyph(12, x + 4, b - 15, "#d8ceb8");
}
// Along the bottom (below the horizon on a chart): the 4th's Map Room, the 6th's Clinic and the 12th's Bedroom.
function mapRoom() {
  const x = 149, b = 179;
  px(x, b - 9, 22, 9, "#8a6a4a"); px(x, b - 9, 22, 1, "#a07a5a");
  for (let i = 0; i < 3; i++) px(x - 1 + i, b - 10 - i, 24 - 2 * i, 1, "#5b4636");
  px(x + 3, b - 7, 9, 5, "#f8dda5"); px(x + 5, b - 6, 2, 2, "#2f7a4f"); px(x + 8, b - 5, 3, 1, "#43608c"); px(x + 4, b - 4, 1, 1, "#d97b5f");
  px(x + 14, b - 5, 3, 5, "#3a2c22");
  glyph(4, x + 16, b - 12, "#e3c06b");
}
function clinic() {
  const x = 243, b = 179;
  px(x, b - 9, 22, 9, "#f2efe9"); px(x + 20, b - 9, 2, 9, "#d8ceb8");
  for (let i = 0; i < 3; i++) px(x - 1 + i, b - 10 - i, 24 - 2 * i, 1, "#7fb0a2");
  px(x + 3, b - 6, 3, 1, "#7fb0a2"); px(x + 4, b - 7, 1, 3, "#7fb0a2");
  px(x + 9, b - 5, 3, 5, "#43608c");
  px(x + 15, b - 7, 3, 3, "#5a749f");
  glyph(6, x + 14, b - 15 + 2, "#43608c");
}
// The 5th house's gazebo, in the 11th's corner (both social houses, Mr. Levine, 2026-11-18): admiration. A heart floats
// up while there's love from the last 6 hours (Mr. Levine, 2026-11-21; it was the last day).
function gazebo(t) {
  const x = 38, b = 134;
  px(x, b - 2, 26, 2, "#8a6a4a");
  for (const dx of [1, 8, 16, 24]) px(x + dx, b - 10, 1, 8, "#f2efe9");
  for (let i = 0; i < 5; i++) px(x - 1 + i * 2, b - 11 - i, 28 - 4 * i, 1, i % 2 ? "#fbeac3" : "#d97b5f");
  px(x + 12, b - 17, 2, 2, "#d97b5f");
  glyph(5, x + 10, b - 9, "#e3c06b");
  const fresh = F.houses.notes.some((n) => Date.now() - Date.parse(n.at) < 6 * 3600000); // 6 hours, like the walkers (Mr. Levine, 2026-11-21)
  if (fresh) { const y = b - 24 - (paused ? 0 : (t / 120) % 8); px(x + 11, y, 1, 1, "#d97b5f"); px(x + 13, y, 1, 1, "#d97b5f"); px(x + 11, y + 1, 3, 1, "#d97b5f"); px(x + 12, y + 2, 1, 1, "#d97b5f"); }
}
// The 11th house's garden gate: locked, with a gold lock, until 10 friends have joined through an invite; then it
// stands open onto the network room (Mr. Levine, 2026-11-18).
const UNLOCK_FRIENDS = 10;
const plazaOpen = () => F.friends >= UNLOCK_FRIENDS;
function gardenGate() {
  const x = 72, b = 134;
  for (const dx of [0, 13]) { px(x + dx, b - 13, 2, 13, "#8a6a4a"); px(x + dx, b - 14, 2, 1, "#a07a5a"); }
  for (let i = 0; i <= 13; i++) px(x + i, b - 14 - Math.round(Math.sin((i / 13) * Math.PI) * 4), 1, 1, "#5b8a5f");
  for (const dx of [3, 7, 11]) px(x + dx, b - 15 - (dx === 7 ? 3 : 2), 1, 1, "#c58bb0");
  if (plazaOpen()) { px(x + 2, b - 11, 1, 11, "#5b4636"); px(x + 12, b - 11, 1, 11, "#5b4636"); }
  else {
    for (let dx = 2; dx < 13; dx += 2) px(x + dx, b - 11, 1, 11, "#5b4636");
    px(x + 2, b - 7, 11, 1, "#5b4636");
    px(x + 6, b - 7, 3, 3, "#e3c06b"); px(x + 6, b - 9, 1, 2, "#e3c06b"); px(x + 8, b - 9, 1, 2, "#e3c06b"); px(x + 7, b - 6, 1, 1, "#5b4636");
  }
  glyph(11, x + 5, b - 22, "#43608c");
}
// The 7th house, MyTextMate's office (Mr. Levine, 2026-11-18): every window dark, since there are no employees or
// customer-facing agents yet, except one cool window lit day and night for MyTextMate itself (the AI), and, on the top
// floor, the 1st house's war room, its window warm on weekdays from 9 to 5 Eastern, Mr. Levine's hours. No flag.
const OFFICE = { x: 266, w: 30, top: 76, base: 135 };
const AI_WINDOW = "#7fd4e8", HUMAN_WINDOW = "#fbeac3", DARK_WINDOW = "#3a4866";
function ceoIn() { const d = ETF({ weekday: "short" }, nowMs()), h = etHour(nowMs()); return d !== "Sat" && d !== "Sun" && h >= 9 && h < 17; }
function office() {
  const { x, w, top, base } = OFFICE;
  px(x, top, w, base - top, "#c2bdbc"); px(x + w - 2, top, 2, base - top, "#a6abbd"); px(x - 1, top - 1, w + 2, 1, "#43608c");
  let row = 0;
  for (let y = top + 4; y <= base - 12; y += 6, row++) for (let col = 0, wx = x + 3; wx <= x + w - 6; wx += 5, col++) {
    const ai = row === 4 && col === 2;
    px(wx, y, 3, 3, ai ? AI_WINDOW : DARK_WINDOW);
    if (ai) light(wx, y, 3, 3, AI_WINDOW);
  }
  // The tower's top rows stand above the horizon, which the night overlay stops at, so they get the same dimming here.
  if (night > 0) { g.globalAlpha = 0.55 * night; px(x - 1, top - 1, w + 2, HORIZON - top + 1, "#0a1022"); g.globalAlpha = 1; }
  // The war room: a penthouse on the roof.
  const px0 = x + 4, pw = w - 8, ptop = top - 10;
  const dusk = clamp(night, 0, 1); // the penthouse darkens with the sky, so only its window and the AI's are lit (Mr. Levine, 2026-11-18)
  px(px0, ptop, pw, 9, mix("#d8ceb8", "#5a6478", dusk * 0.85)); px(px0 + pw - 2, ptop, 2, 9, mix("#c2bdbc", "#4a5468", dusk * 0.85)); px(px0 - 1, ptop - 1, pw + 2, 1, "#b8573f");
  glyph(1, px0 + 2, ptop + 2, "#b8573f");
  const lit = ceoIn();
  px(px0 + 10, ptop + 3, 8, 3, lit ? HUMAN_WINDOW : DARK_WINDOW);
  if (lit) light(px0 + 10, ptop + 3, 8, 3, HUMAN_WINDOW);
  px(x + Math.floor(w / 2) - 2, base - 6, 4, 6, "#5b4636"); px(x - 1, base, w + 2, 1, "#6e6a67");
  glyph(7, x + 3, base - 7, "#43608c");
}
function fireworks(t) {
  if (!F.fireworks) return;
  const colors = ["#f8dda5", "#d97b5f", "#c58bb0", "#7fb0a2", "#fbeac3"];
  for (let b = 0; b < 5; b++) {
    const cycle = 2400, at = paused ? 0.5 : ((t + b * 530) % cycle) / cycle, round = paused ? b : Math.floor((t + b * 530) / cycle);
    if (at > 0.85) continue;
    const cx = 30 + hash(b * 9.1 + round * 1.7) * 260, cy = 12 + hash(b * 4.3 + round * 2.1) * 34, rr = at * 14, c = colors[(b + round) % 5];
    for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; px(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.8, 1, 1, c); }
  }
}

// ---------- People: one walker per active user who texted in within the last 6 hours ----------
const HOUR = 3600000;
const STAY = 6 * HOUR; // how long someone who texted in stays in the park (Mr. Levine, 2026-11-17)
const walkers = new Map(); // who -> walker
// Walkers are only active users (Mr. Levine, 2026-11-20): the server's list of marks, with the page and every 30 seconds
// (the replay brings its own). Someone who becomes active walks in; someone who stops being active walks out.
let activeWho = new Set(DATA.hour.active || []);
let freshWho = new Set(DATA.hour.fresh || []); // new active users, first stretch in the park: they sparkle (Mr. Levine, 2026-11-21)
const isActive = (whoMark) => (replay && replay.active ? replay.active : activeWho).has(whoMark);
function setActive(list) {
  activeWho = new Set(list);
  if (replay) return;
  for (const p of walkers.values()) if (!p.leaving && !activeWho.has(p.who)) { p.leaving = true; p.v = -0.45; }
  const last = new Map();
  for (const e of hour.events) if (e.type === "in") last.set(e.who, Math.max(last.get(e.who) || 0, Date.parse(e.at)));
  for (const [whoMark, at] of last) if (activeWho.has(whoMark) && (!walkers.has(whoMark) || walkers.get(whoMark).leaving) && nowMs() - at < STAY) arrive(whoMark, at);
}
function walkerFor(whoMark, arrivedMs, inPark) {
  const r = (k) => hash(parseInt(whoMark.slice(0, 8), 16) % 100000 + k * 7.1);
  return { who: whoMark, last: arrivedMs, x: inPark ? 10 + r(1) * (W - 20) : -4, y: (r(2) < 0.5 ? 139 : 159) + Math.floor(r(3) * 5),
    v: (0.08 + r(4) * 0.2) * (inPark && r(5) < 0.45 ? -1 : 1), shirt: SHIRTS[Math.floor(r(6) * 8)], skin: SKIN[Math.floor(r(7) * 5)], phase: r(8) * 10, sparkle: 0 };
}
// A text from this person just came in: they walk in at the gate, or, already here, their 6 hours start over.
function arrive(whoMark, atMs) {
  if (!isActive(whoMark)) return;
  const w = walkers.get(whoMark);
  if (w && !w.leaving) { w.last = Math.max(w.last, atMs); if (!replay) w.sparkle = clock + 2500; return; }
  const n = walkerFor(whoMark, atMs, paused && !replay);
  if (!replay) n.sparkle = clock + 4000;
  walkers.set(whoMark, n);
}
function seedWalkers(events, inPark) {
  walkers.clear();
  const last = new Map();
  for (const e of events) if (e.type === "in") last.set(e.who, Math.max(last.get(e.who) || 0, Date.parse(e.at)));
  for (const [whoMark, at] of last) if (nowMs() - at < STAY && isActive(whoMark)) walkers.set(whoMark, walkerFor(whoMark, at, inPark));
}
function people(t) {
  const list = [...walkers.values()].sort((a, b) => a.y - b.y);
  for (const p of list) {
    if (!p.leaving && nowMs() - p.last > STAY) { p.leaving = true; p.v = -0.45; }
    if (!paused || replay) {
      p.x += p.v * (replay ? 2 : 1);
      if (p.leaving && p.x < -4) { walkers.delete(p.who); continue; }
      if (!p.leaving) { if (p.x > W - 3) p.v = -Math.abs(p.v); if (p.x < 18) p.v = Math.abs(p.v); }
    }
    const step = paused ? 0 : Math.floor((t / 160 + p.phase) % 2);
    const x = Math.round(p.x) - 1, y = p.y - 7;
    px(x, y, 3, 2, p.skin); px(x, y + 2, 3, 3, p.shirt);
    px(x + (step ? 0 : 1), y + 5, 1, 2, "#2b2f3a"); px(x + (step ? 2 : 1), y + 5, 1, 2, "#2b2f3a");
    if (p.sparkle > clock && Math.floor(t / 250) % 2 === 0) px(x + 1, y - 3, 1, 1, "#fff6dc");
    // A new active user sparkles over their head the whole time (Mr. Levine, 2026-11-21): a gold twinkle, a plus then a dot.
    else if (!replay && freshWho.has(p.who)) { const on = paused || Math.floor((t / 300 + p.phase) % 2) === 0; if (on) { px(x + 1, y - 5, 1, 3, "#f6d77a"); px(x, y - 4, 3, 1, "#f6d77a"); } else px(x + 1, y - 4, 1, 1, "#fff6dc"); }
  }
}

// ---------- Birds: every one a real text ----------
const COOP = [106, 112];
// One kind of bird, as a homing pigeon really looks (Mr. Levine, 2026-11-13): slate grey with dark wing bars. Which way
// it flies says what it is, leaving for a text sent, coming home for a text received, so no colors code anything.
const PIGEON = { body: "#6b707c", wing: "#3f434c" }; // dark enough to see against every sky band
const flights = [];
let flightSeed = 0;
function launch(e, delay) {
  const k = ++flightSeed, start = clock + delay, edge = hash(k * 3.3) * W;
  const dur = replay ? 1500 : 5000 + hash(k) * 3000;
  if (e.type === "out") flights.push({ from: COOP, to: [edge, -6], start, dur, ...PIGEON, sound: "out" });
  if (e.type === "in") flights.push({ from: [edge, -6], to: COOP, start, dur, ...PIGEON, who: e.who, at: Date.parse(e.at), sound: "in" });
}
function birds(t) {
  for (let i = flights.length - 1; i >= 0; i--) {
    const f = flights[i], s = (clock - f.start) / f.dur;
    if (s < 0) continue;
    if (!f.begun) { f.begun = true; if (f.who) arrive(f.who, f.at); chirp(f.sound); }
    if (s > 1) { flights.splice(i, 1); continue; }
    const x = f.from[0] + (f.to[0] - f.from[0]) * s, y = f.from[1] + (f.to[1] - f.from[1]) * s - Math.sin(Math.PI * s) * 16;
    const flap = paused && !replay ? 0 : Math.floor(t / 120 + i) % 2;
    px(x, y, 3, 1, f.body); px(x + 1, y - 1 + flap * 2, 1, 1, f.wing);
  }
  if (flights.length > 600) flights.splice(0, flights.length - 600);
}

// Night falls over everything drawn so far; lit windows, lamps and lanterns stay bright.
function nightfall() {
  if (night > 0) { g.globalAlpha = 0.55 * night; px(0, HORIZON, W, H - HORIZON, "#0a1022"); g.globalAlpha = 1; }
  const glowOn = night > 0.15 || SUN.alt < 2;
  for (const l of lights) {
    if (l[0] === "glow") { g.globalAlpha = (glowOn ? 0.5 : 0.25) * l[2]; px(l[1] - 3, 120, 7, 6, "#f8dda5"); g.globalAlpha = 1; px(l[1], 124, 1, 1, "#fbeac3"); }
    else if (l[0] === "lantern") { g.globalAlpha = 0.45 * l[3]; px(l[1] - 3, l[2] - 3, 7, 7, "#f8dda5"); g.globalAlpha = 1; px(l[1] - 1, l[2], 2, 2, "#fbeac3"); }
    else if (l[0] === "beam") {
      // The beam turns all the way round (Mr. Levine, 2026-11-20), seen from the side: its length is how far it points
      // sideways; turning toward us it widens and brightens, flashing as it faces us; turning away it dims, behind the lamp.
      const a = paused ? 0.5 : l[1] / 1400, across = Math.cos(a), toward = Math.sin(a);
      const reach = 230 * across, half = 6 + 10 * Math.max(0, toward), from = LX + (toward < 0 ? Math.sign(across) * 4 : 0);
      g.globalAlpha = toward >= 0 ? 0.25 + 0.2 * toward : 0.12 + 0.1 * (1 + toward); g.fillStyle = "#fff3c4";
      g.beginPath(); g.moveTo(from, 54); g.lineTo(from + reach, 54 - half); g.lineTo(from + reach, 54 + half); g.closePath(); g.fill();
      if (toward > 0.85) { g.globalAlpha = (toward - 0.85) / 0.15 * 0.7; px(LX - 9, 47, 18, 14, "#fff3c4"); px(LX - 14, 52, 28, 4, "#fff3c4"); px(LX - 2, 40, 4, 28, "#fff3c4"); }
      g.globalAlpha = 1;
    } else if (night > 0.15) px(l[0], l[1], l[2], l[3], l[4]);
  }
  lights.length = 0;
}

// ---------- Places in the town ----------
const PLACES = {
  war: { box: [OFFICE.x + 3, OFFICE.top - 11, OFFICE.w - 6, 11], name: "War room" },
  office: { box: [OFFICE.x, OFFICE.top, OFFICE.w, OFFICE.base - OFFICE.top], name: "Office" },
  greenhouse: { box: [176, 110, 34, 27], name: "Greenhouse" },
  post: { box: [94, 110, 24, 26], name: "Post Office" },
  maproom: { box: [147, 166, 26, 14], name: "Map Room" },
  bandstand: { box: [36, 108, 30, 27], name: "Gazebo" },
  clinic: { box: [241, 166, 26, 14], name: "Clinic" },
  shed: { box: [209, 120, 19, 17], name: "Mushroom Shed" },
  harbor: { box: [8, 84, 110, 18], name: "Harbor" },
  lighthouse: { box: [147, 44, 27, 61], name: "Lighthouse" },
  plaza: { box: [70, 110, 18, 25], name: "Garden gate" },
  bedroom: { box: [269, 162, 17, 18], name: "Bedroom" },
};
const SUNDIAL = [38, 146, 13, 12], GUIDE = [5, 127, 10, 12];
const ICONS = { pause: [296, 3, 9, 9], full: [308, 3, 9, 9], sound: [284, 3, 9, 9], door: [2, 150, 20, 28], who: [196, 152, 58, 26], range: [258, 152, 58, 26], next: [80, 155, 40, 16], newer: [26, 155, 46, 16], older: [76, 155, 46, 16], convos: [124, 153, 64, 14], zin: [196, 155, 20, 16], zout: [220, 155, 20, 16] };
const inside = (b, x, y) => x >= b[0] && x < b[0] + b[2] && y >= b[1] && y < b[1] + b[3];
function outline(b) { const c = "#fbeac3"; px(b[0] - 1, b[1] - 1, b[2] + 2, 1, c); px(b[0] - 1, b[1] + b[3], b[2] + 2, 1, c); px(b[0] - 1, b[1], 1, b[3], c); px(b[0] + b[2], b[1], 1, b[3], c); }
function icons() {
  const [a, b] = ICONS.pause;
  px(a, b, 9, 9, "#2b2f3a");
  if (paused) { for (let i = 0; i < 5; i++) px(a + 3, b + 2 + i, Math.min(i, 4 - i) + 1, 1, "#fbeac3"); }
  else { px(a + 2, b + 2, 2, 5, "#fbeac3"); px(a + 5, b + 2, 2, 5, "#fbeac3"); }
  const [c, d] = ICONS.full;
  px(c, d, 9, 9, "#2b2f3a");
  for (const [dx, dy] of [[2, 2], [5, 2], [2, 5], [5, 5]]) { px(c + dx, d + dy, 2, 1, "#fbeac3"); px(c + dx + (dx === 2 ? 0 : 1), d + dy + (dy === 2 ? 0 : -1), 1, 2, "#fbeac3"); }
  const [e, f] = ICONS.sound;
  px(e, f, 9, 9, "#2b2f3a");
  px(e + 2, f + 3, 2, 3, "#fbeac3"); px(e + 4, f + 2, 1, 5, "#fbeac3");
  if (sound) { px(e + 6, f + 3, 1, 3, "#fbeac3"); px(e + 7, f + 2, 1, 1, "#fbeac3"); px(e + 7, f + 6, 1, 1, "#fbeac3"); }
  else { px(e + 6, f + 3, 1, 1, "#d97b5f"); px(e + 7, f + 4, 1, 1, "#d97b5f"); px(e + 6, f + 5, 1, 1, "#d97b5f"); }
  for (const k of ["pause", "full", "sound"]) if (focused === k) outline(ICONS[k]);
  if (failures >= 10) { px(270, 6, 8, 3, "#8f8a86"); px(271, 4, 4, 2, "#8f8a86"); px(274, 3, 3, 3, "#a6a19c"); }
  if (replay) { const p = clamp((clock - replay.t0) / replay.length, 0, 1); px(0, 0, Math.round(W * p), 1, "#fbeac3"); }
}

function drawTown(t) {
  updateSky();
  sky(t); fireworks(t);
  const disc = sunDisc();
  mountains(); water(t, disc); harbor(t); lighthouse(t);
  ground(); office(); gate(); gazebo(t); gardenGate(); postOffice(); waterTower(t); greenhouse(); shed();
  mapRoom(); clinic(); bedroom();
  tree(134, 117); tree(24, 118);
  for (const x of [40, 124, 174, 290]) lamp(x, t);
  bench(86); bench(250);
  sundial();
  guide(t);
  people(t);
  nightfall();
  birds(t);
  const target = focused || hover;
  if (target && PLACES[target]) outline(PLACES[target].box);
  if (target === "sundial") outline(SUNDIAL);
  if (target && target.startsWith("walker:")) { const w = walkers.get(target.slice(7)); if (w) outline([Math.round(w.x) - 2, w.y - 9, 5, 10]); }
  if (target === "guide" && walkDay()) outline(GUIDE);
}

// One focus per house (Mr. Levine, 2026-11-18): every room is one picture. Every title is "Place: Subject" (Mr. Levine,
// 2026-11-20); the Bedroom has no subject, since nothing in it is to read. The 7th, MyTextMate's office, has a room again
// (2026-11-20): its partners on the wall, only our partner school for now; its top floor is the 1st's war room.
const ROOMS = {
  war: { title: "War Room: Sales Force", house: 1, whole: "war" },
  greenhouse: { title: "Greenhouse: New Users", house: 2, whole: "sources" },
  post: { title: "Post Office: Texts In and Out", house: 3, whole: "inout" },
  maproom: { title: "Map Room: Origins", house: 4, whole: "states" },
  bandstand: { title: "Wall of Love: Positive Feedback", house: 5, whole: "notes" },
  clinic: { title: "Clinic: Response Times", house: 6, whole: "replies" },
  office: { title: "Office: Active Users", house: 7, whole: "partners" },
  shed: { title: "Mushroom Shed: Potential Users", house: 8, whole: "pool" },
  harbor: { title: "Harbor: Canvas Schools", house: 9, whole: "map" },
  lighthouse: { get title() { return "Lighthouse: Climb to " + goalFor(activeNow("all")).toLocaleString("en-US"); }, house: 10, whole: "climb" },
  plaza: { title: "Garden Gate: Referrals", house: 11, whole: "chains" },
  bedroom: { title: "Bedroom", house: 12, whole: "bedroom" },
  thread: { title: "A conversation", whole: "thread" },
};
// Which levers each room has: who (everyone, our partner school, everyone else) and days (30 or 7), only where what's shown follows them.
// The Wall of Love and the garden gate follow Who too, so it shows there (Mr. Levine, 2026-11-19: they followed it unseen).
const LEVERS = { war: ["range"], greenhouse: ["who", "range"], post: ["who", "range"], maproom: ["who", "range"], bandstand: ["who"], clinic: ["who", "range"], office: ["who", "range"], shed: ["who"], plaza: ["who"] };
const hasLever = (k) => (LEVERS[scene] || []).includes(k) && !(scene === "plaza" && !plazaOpen());

function roomFrame(title, wall, floor) {
  px(0, 0, W, H, wall);
  for (let x = 0; x < W; x += 16) px(x, 0, 1, 150, mix(wall, "#000000", 0.06));
  px(0, 150, W, 30, floor);
  for (let y = 152; y < H; y += 5) px(0, y, W, 1, mix(floor, "#000000", 0.15));
  const pl = plate(title, W / 2, 2, "center");
  if (ROOMS[scene] && ROOMS[scene].house) { px(pl.x + pl.w + 2, 2, 9, 9, "#5b4636"); glyph(ROOMS[scene].house, pl.x + pl.w + 4, 4, "#e3c06b"); }
  px(4, 152, 14, 24, "#5b4636"); px(5, 153, 12, 23, "#8a6a4a"); px(14, 164, 2, 2, "#e3c06b");
  text("ESC", 11, 156, "#3a2c22", "center");
  if (focused === "door") outline(ICONS.door);
}
const WALLS = { war: ["#3a2f2a", "#5b4636"], greenhouse: ["#cfe3d6", "#5b4636"], post: ["#d8ceb8", "#8a6a4a"], maproom: ["#e8dcc0", "#8a6a4a"], bandstand: ["#f3d9c9", "#8a6a4a"],
  clinic: ["#e6f2ea", "#7fb0a2"], shed: ["#4a3a30", "#2e2620"], harbor: ["#43608c", "#3a4866"], lighthouse: ["#2f3b58", "#4d5f86"],
  plaza: ["#d8e3cf", "#8f8a86"], bedroom: ["#3a4866", "#5b4636"], thread: ["#d8ceb8", "#8a6a4a"], office: ["#c2bdbc", "#6e6a67"] };
const INK = { war: "#f8dda5", greenhouse: "#2b3a33", post: "#2b2f3a", maproom: "#3a2c22", bandstand: "#3a2c22", clinic: "#2b3a33", shed: "#f8dda5",
  harbor: "#f8dda5", lighthouse: "#f8dda5", plaza: "#2b3a33", bedroom: "#f8dda5", thread: "#2b2f3a", office: "#2b2f3a" };
// The levers on the floor: who (everyone, our partner school, everyone else) and range (30 or 7 days), the widest at the top, so pulling
// a lever down narrows what shows; 30 days is the default (Mr. Levine, 2026-11-17).
const hasLevers = () => hasLever("who") || hasLever("range");
function levers() {
  const list = [["who", "Who", WHO_SHORT[who], ["all", "partner", "others"].indexOf(who), 3], ["range", "Days", range + " days", range === 30 ? 0 : 1, 2]].filter((l) => hasLever(l[0]));
  for (const [k, label, value, knob, slots] of list) {
    const [x, y, w, h] = ICONS[k];
    px(x, y + 4, w, h - 6, "#3a2c22"); px(x + 1, y + 5, w - 2, h - 8, "#2b2f3a");
    text(label, x + 4, y + 7, "#a6abbd");
    text(value, x + 4, y + 14, "#fbeac3");
    px(x + w - 6, y + 6, 2, h - 10, "#6e6a67"); px(x + w - 8, y + 6 + Math.round((knob / (slots - 1 || 1)) * (h - 13)), 6, 3, "#e3c06b");
    if (focused === k) outline(ICONS[k]);
  }
}
function drawRoom(t) {
  const room = ROOMS[scene], [wall, floor] = WALLS[scene], ink = INK[scene];
  roomFrame(room.title, wall, floor);
  if (hasLevers()) levers();
  wholeRoom(scene === "plaza" && !plazaOpen() ? "locked" : room.whole, ink, t);
  if (walk) walkFooter();
}
// A dark board on the wall, for a room's chart.
function board(x, y, w, h) { px(x - 2, y - 2, w + 4, h + 4, "#5b4636"); px(x, y, w, h, "#2b2f3a"); }
// A line of values on a board (the Office's active users, 2026-11-22), its floor a little under the lowest value.
function lineChart(values, x, y, w, h, color) {
  const max = Math.max(1, ...values), min = Math.min(...values), lo = Math.max(0, min - (max - min) * 0.3), n = values.length;
  const at = (i) => [x + Math.round((i / Math.max(1, n - 1)) * w), y + h - Math.round(((values[i] - lo) / Math.max(1, max - lo)) * h)];
  for (let i = 1; i < n; i++) {
    const [x0, y0] = at(i - 1), [x1, y1] = at(i), steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let k = 0; k <= steps; k++) px(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, 1, 1, color);
  }
  const [lx, ly] = at(n - 1); px(lx - 1, ly - 1, 3, 3, "#fbeac3");
  return { lo, max };
}
// Mirrored bars on one center line, the same scale above and below (the 3rd and the 8th, 2026-11-18): each bar a stack
// of [value, color] parts, above the line and below it; this week so far striped.
function mirrored(cols, x, y, w, h, keyLabels) {
  const n = cols.length, gap = 4, bw = Math.floor((w - gap * (n - 1)) / n), mid = y + Math.round(h / 2);
  const total = (parts) => sum(parts, (p) => p[0]);
  const max = Math.max(1, ...cols.flatMap((c) => [total(c.up), total(c.down)])), scale = (v) => Math.round((v / max) * (h / 2 - 10));
  px(x, mid, w, 1, "#a6abbd");
  cols.forEach((c, i) => {
    const bx = x + i * (bw + gap);
    const stack = (parts, dir) => {
      let edge = mid + (dir < 0 ? 0 : 1);
      for (const [v, color] of parts) {
        const bh = v ? Math.max(1, scale(v)) : 0;
        const y0 = dir < 0 ? edge - bh : edge;
        if (c.partial) for (let yy = y0; yy < y0 + bh; yy += 2) px(bx, yy, bw, 1, color); else px(bx, y0, bw, bh, color);
        edge = dir < 0 ? edge - bh : edge + bh;
      }
      return edge;
    };
    const top = stack(c.up, -1), bottom = stack(c.down, 1);
    if (total(c.up)) text(fmt(total(c.up)), bx + bw / 2, top - 7, "#d8ceb8", "center");
    if (total(c.down)) text(fmt(total(c.down)), bx + bw / 2, bottom + 2, "#d8ceb8", "center");
    text(c.label, bx + bw / 2, y + h + 3, "#a6abbd", "center");
  });
  if (keyLabels) { text(keyLabels[0], x - 4, y + 2, "#a6abbd", "right"); text(keyLabels[1], x - 4, y + h - 6, "#a6abbd", "right"); }
}
// A crosstab drawn as bars (2026-11-17): rows of [key, buckets], the first the total; every bar on its own baseline, the
// rows below the total on one shared scale; this week so far striped.
// A crosstab as a heatmap table (Mr. Levine, 2026-11-22, it was bars): every cell shows its number, colored on the Map
// Room's ramp by one log scale shared by every source row, so darker always means more and a row of 1s still reads;
// 0 is the empty sand. The total on top is numbers only, since it would always be darkest. This week so far is striped.
function crosstab(rows, names, colors, x, y, w, h) {
  const all = rows[0][1], n = all.length, left = x + 50, cw = Math.floor((w - 84) / n), rh = Math.min(15, Math.floor((h - 18) / rows.length));
  const peak = Math.max(1, ...rows.slice(1).flatMap((r) => r[1].map((c) => c.v))), scale = (v) => Math.log(1 + v) / Math.log(1 + peak);
  rows.forEach(([k, b], r) => {
    const yy = y + 6 + r * rh + (r ? 3 : 0), cellH = rh - 2;
    text(names[k], x + 6, yy + (cellH - 5) / 2, colors[k]);
    b.forEach((c, i) => {
      const bx = left + i * cw, mid = bx + (cw - 2) / 2, ty = yy + (cellH - 5) / 2;
      if (!r) { text(fmt(c.v), mid, ty, "#fbeac3", "center"); return; }
      const fill = heat(scale(c.v), !c.v);
      px(bx, yy, cw - 2, cellH, fill);
      if (c.partial) for (let q = yy + 1; q < yy + cellH; q += 2) px(bx, q, cw - 2, 1, mix(fill, "#fbeac3", 0.35));
      text(fmt(c.v), mid, ty, heatInk(fill), "center");
    });
    text(fmt(sum(b, (c) => c.v)), x + w - 6, yy + (cellH - 5) / 2, "#fbeac3", "right");
  });
  all.forEach((c, i) => text(c.label, left + i * cw + (cw - 2) / 2, y + h - 9, "#a6abbd", "center"));
}
// The Post Office's kinds of texts (2026-11-18), each in its own color.
const KIND_ORDER = ["lists", "replies", "in", "winback", "welcomes", "reminders", "other"];
const textsOn = (d) => sum(KIND_ORDER, (k) => d.kinds[k]);
function quantile(list, q) { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; }
// Reply wait as a dot strip: a strip a day, one dot per reply at its wait on a log scale from 1 to 60 seconds (slower ones
// sit on the top edge), spread across the strip by a fixed jitter so dots don't move between frames; today brightest.
const WAIT_TICKS = [1, 2, 5, 10, 30, 60];
// ---------- The newer houses (Mr. Levine, 2026-11-18) ----------
const HS = () => F.houses;
// The Harbor's map: the land from Natural Earth, then every school Wikidata could place, dim with the key off, gold with
// it on, bright and larger where we have students.
let schoolsData = null, schoolsLoading = false, picked = null, mapDots = [];
async function loadSchools() { if (schoolsData || schoolsLoading) return; schoolsLoading = true; try { schoolsData = await getJson("schools=1"); } catch (error) {} schoolsLoading = false; }
// The Bedroom's painting (Mr. Levine, 2026-11-20): the words most used in texts in and out over 30 days (parkWords.ts),
// framed pixel art like a Minecraft painting: a dithered night canvas, the biggest word in the middle, the rest spiraling
// out in the sunset's colors, sized by use. No numbers, no hover, no click. Laid out once, the same on every frame.
let paintingWords = null, paintingLoading = false, paintingLayout = null;
async function loadPainting() { if (paintingWords || paintingLoading) return; paintingLoading = true; try { paintingWords = (await getJson("words=1")).words || []; } catch (error) {} paintingLoading = false; announce(); }
const PAINT_COLORS = ["#f8dda5", "#e3c06b", "#ded1b6", "#d97b5f", "#c2bdbc", "#a6abbd", "#c58bb0", "#8f9abc"];
function layoutPainting(words, x, y, w, h) {
  const placed = [], boxes = [];
  const overlaps = (b) => boxes.some((o) => b[0] < o[0] + o[2] + 2 && o[0] < b[0] + b[2] + 2 && b[1] < o[1] + o[3] + 2 && o[1] < b[1] + b[3] + 2);
  words.forEach(([word, weight], i) => {
    const scale = weight > 0.6 ? 3 : weight > 0.3 ? 2 : 1, tw = textWidth(word, scale), th = 5 * scale;
    if (tw > w - 4) return;
    for (let s = 0; s < 4000; s++) {
      const a = s * 0.08, r = s * 0.03;
      const bx = Math.round(x + w / 2 + Math.cos(a) * r * 1.7 - tw / 2), by = Math.round(y + h / 2 + Math.sin(a) * r * 0.75 - th / 2);
      const b = [bx, by, tw, th];
      if (bx < x + 2 || by < y + 2 || bx + tw > x + w - 2 || by + th > y + h - 2 || overlaps(b)) continue;
      boxes.push(b); placed.push([word, bx, by, scale, PAINT_COLORS[i % PAINT_COLORS.length]]); return;
    }
  });
  return placed;
}
function painting() {
  const fx = 34, fy = 22, fw = 124, fh = 76, ix = fx + 4, iy = fy + 4, iw = fw - 8, ih = fh - 8;
  px(fx + 2, fy + 2, fw, fh, "#24304a"); // its shadow on the wall
  px(fx, fy, fw, fh, "#8a6a4a"); px(fx, fy, fw, 1, "#b08a5e"); px(fx, fy, 1, fh, "#b08a5e"); px(fx, fy + fh - 1, fw, 1, "#5b4636"); px(fx + fw - 1, fy, 1, fh, "#5b4636");
  for (let cy = 0; cy < ih; cy += 4) for (let cx = 0; cx < iw; cx += 4) { const v = hash(cx * 0.37 + cy * 1.91); px(ix + cx, iy + cy, 4, 4, v < 0.33 ? "#1e2742" : v < 0.66 ? "#232d4c" : "#28335a"); }
  if (!paintingWords || !paintingWords.length) return;
  if (!paintingLayout) paintingLayout = layoutPainting(paintingWords, ix, iy, iw, ih);
  for (const [word, wx, wy, scale, color] of paintingLayout) { text(word, wx + 1, wy + 1, "#141a2e", "left", scale); text(word, wx, wy, color, "left", scale); }
}
// The Bandstand's notes: a page of 12, newest first; a click reads one whole.
let notePage = 0, noteOpen = null, noteBoxes = [];
const notesFor = () => HS().notes.filter((n) => who === "all" || (who === "partner") === n.partner);
// A walker's conversation (2026-11-18): anonymous, names, numbers, emails and addresses blanked on the server.
let threadData = null, threadScroll = 0, threadMax = 0, walkerTurn = 0;
async function openThread(mark) {
  threadData = { loading: true, messages: [] }; threadScroll = 0; go("thread");
  try { const d = await getJson("thread=" + mark); threadData = { messages: d.messages || [], missing: !d.messages }; } catch (error) { threadData = { messages: [], missing: true }; }
  announce();
}
// The Post Office's conversations (Mr. Levine, 2026-11-20): every walker's, most recent text first, stepped with newer
// and older; Escape goes back to the Post Office. The order is fixed when it opens, so nobody jumps while reading.
let threadList = null, threadAt = 0;
function walkersByRecent() { return [...walkers.values()].filter((p) => !p.leaving).sort((a, b) => b.last - a.last).map((p) => p.who); }
function openConversations() { threadList = walkersByRecent(); threadAt = 0; if (threadList.length) openThread(threadList[0]); else threadList = null; }
function stepConversation(by) { if (!threadList) return; const at = threadAt + by; if (at < 0 || at >= threadList.length) return; threadAt = at; openThread(threadList[at]); fadeIn = 0; } // no fade between people
// Stepping through the Post Office's conversations: newer and older, and where this one is, 1 the most recent.
function convoNav() {
  if (!threadList) return;
  for (const [k, label, on] of [["newer", "newer", threadAt > 0], ["older", "older", threadAt < threadList.length - 1]]) { const [bx, by, bw, bh] = ICONS[k]; px(bx, by, bw, bh, on ? "#3a2c22" : "#8a7a6a"); text(label, bx + bw / 2, by + 5, "#fbeac3", "center"); if (hover === k) outline(ICONS[k]); }
  text((threadAt + 1) + " of " + threadList.length, 128, 160, "#3a2c22");
}
// The keyboard's button: the next walker, most recent first, from the Post Office's list.
function nextWalker() { if (scene === "thread" && threadList && threadAt < threadList.length - 1) return stepConversation(1); openConversations(); }
function nextSchool() {
  if (!schoolsData) return;
  const list = schoolsData.schools.map((s, i) => [s, i]).filter(([s]) => s[4] !== "off" && s[4] !== "on").map(([, i]) => i);
  if (!list.length) return;
  picked = list[(list.indexOf(picked) + 1) % list.length];
  const s = schoolsData.schools[picked]; mapC = [s[2], s[1]]; mapZoom = Math.max(mapZoom, 8);
  announce();
}

// The Lighthouse's climb (Mr. Levine, 2026-11-20): the tower cut open, a spiral staircase of 3 turns from the floor to the
// lamp, and two cats on it at the share of the goal reached, the black cat leading and the smaller tuxedo cat just behind.
const CATS = {
  black: { rows: ["......k.k", "k.....kek", ".kkkkkkkk", "..kkkkkk."], legs: ["..k.k.k.k", "...k.k.k."], k: "#17171c", w: "#f2efe9", e: "#e3c06b" },
  tuxedo: { rows: [".....k.k", "k....kek", ".kkkkkww", "..kkkww."], legs: ["..w.w.w.", "...w.w.w"], k: "#17171c", w: "#f2efe9", e: "#7fbf6a" },
};
function cat(kind, x, y, left, step) {
  const c = CATS[kind], rows = c.rows.concat([c.legs[step]]), w = rows[0].length, x0 = Math.round(x) - w, y0 = Math.round(y) - rows.length * 2;
  rows.forEach((row, r) => { for (let i = 0; i < w; i++) { const ch = row[left ? w - 1 - i : i]; if (ch !== ".") px(x0 + i * 2, y0 + r * 2, 2, 2, c[ch]); } });
}
// Stretched across the room (Mr. Levine, 2026-11-21), and as tall as the room allows: no big number above it, no
// history and no levers (simplified the same day); today's number, everyone's, small above the black cat.
function climb(t, now, goal) {
  const cx = W / 2, top = 30, bottom = 146, turns = 3, low = bottom - 2, high = top + 2;
  const half = (y) => 112 + ((y - top) / (bottom - top)) * 24;
  // The lamp room and gallery, lit at night like the town's beacon, as wide as the tower calls for.
  for (let i = 0; i < 3; i++) px(cx - 20 - i * 8, top - 13 + i, 41 + i * 16, 1, "#d97b5f");
  px(cx - 44, top - 10, 89, 7, "#2b2f3a");
  px(cx - 42, top - 9, 85, 5, lampsOn() ? "#fff3c4" : "#5a6b8f");
  for (let x = cx - 30; x <= cx + 30; x += 15) px(x, top - 10, 1, 7, "#2b2f3a");
  px(cx - 60, top - 3, 121, 1, "#2b2f3a"); for (let x = cx - 60; x <= cx + 60; x += 3) px(x, top - 3, 1, 3, "#2b2f3a");
  // The tower, cut open: banded walls, a light stone inside.
  for (let y = top; y < bottom; y++) {
    const h = Math.round(half(y)), band = Math.floor((y - top) / 10) % 2 ? "#d97b5f" : "#fbeac3";
    px(cx - h, y, 2 * h + 1, 1, "#c2bdbc");
    px(cx - h - 3, y, 3, 1, band); px(cx + h + 1, y, 3, 1, band);
  }
  px(cx - half(bottom) - 3, bottom, 2 * half(bottom) + 7, 2, "#2b2f3a");
  // The staircase: back steps, the center post, then front steps, so the stair winds behind and in front of it.
  const at = (s) => { const th = s * turns * 2 * Math.PI, y = low - s * (low - high); return { x: cx + (half(y) - 14) * Math.sin(th), y, front: Math.cos(th) > 0, left: Math.cos(th) < 0 }; };
  // Each step a tread on a stringer that joins it to the next, so the spiral reads as one stair.
  const steps = turns * 60, treads = [];
  for (let k = 0; k <= steps; k++) treads.push(at(k / steps));
  const flight = (front) => treads.forEach((p, k) => {
    if (p.front !== front) return;
    const q = treads[k + 1];
    if (q) { const n = Math.max(1, Math.round(Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)))); for (let i = 0; i < n; i++) px(p.x + ((q.x - p.x) * i) / n, p.y + 2 + ((q.y - p.y) * i) / n, 1, 1, front ? "#5b4636" : "#b3a79f"); }
    px(p.x - 2, p.y, 5, 2, front ? "#8a6a4a" : "#a6948a");
  });
  flight(false);
  px(cx - 1, high, 3, low - high + 2, "#8a6a4a");
  flight(true);
  px(cx - 20, high - 1, 41, 1, "#5b4636");
  // The goal at the top landing, and 0 at the floor, inside the walls.
  text(goal.toLocaleString("en-US"), cx + half(high) - 4, high + 1, "#d97b5f", "right");
  text("0", cx + half(low) - 4, low - 6, "#6e6a67", "right");
  // The cats: the black one at the share reached, the tuxedo just behind it on the stair, far enough back on screen that
  // they never overlap (or on the floor beside the stair, at the start), legs stepping unless paused.
  const step = paused ? 0 : Math.floor(t / 280) % 2, s = clamp(now / goal, 0, 1), black = at(s);
  let back = s, tux = black;
  while (back > 0 && Math.hypot(tux.x - black.x, tux.y - black.y) < 18) { back = Math.max(0, back - 0.002); tux = at(back); }
  if (Math.hypot(tux.x - black.x, tux.y - black.y) < 18) tux = { x: black.x - 18, y: low, left: false };
  cat("tuxedo", tux.x, tux.y, tux.left, 1 - step);
  cat("black", black.x, black.y, black.left, step);
  text(fmt(now), black.x - 9, black.y - 18, "#2b2f3a", "center");
}

// A room that is one picture, with no objects to open (2026-11-18).
function wholeRoom(kind, ink, t) {
  const x = 14, y = 16, w = 292, h = 132;
  if (kind === "war") {
    // 1st house, the sales force (Mr. Levine, 2026-11-21): not whether it works (other houses judge that), only how hard
    // we're pushing: gross revenue (paying schools' yearly contracts) over the touches to schools, by day on Days 7 and
    // by Monday week on Days 30, this week or today striped. Never a streak, a target or a missed day.
    const revenue = sum(F.schools.filter((s) => s.stage === "paying"), (s) => s.contract || 0);
    text("$" + fmt(revenue), W / 2, 22, "#fbeac3", "center", 4);
    text("gross revenue a year", W / 2, 46, "#a6abbd", "center");
    board(40, 64, 240, 78);
    const list = F.days.map((d, i) => ({ date: d.date, n: F.touches[i] || 0 }));
    labeledBars(groups(list).map((g) => ({ label: g.label, v: sum(g.days, (d) => d.n), partial: g.partial })), 52, 70, 216, 68, "#d97b5f", true);
    text("touches to schools", W / 2, 146, "#a6abbd", "center");
    return;
  }
  if (kind === "sources") {
    // 2nd house (Mr. Levine, 2026-11-18): New or back, full screen. How many started each week, and from where.
    board(x, y + 2, w, h - 4);
    sourcesChart(x, y + 2, w, h - 4);
    return;
  }
  if (kind === "inout") {
    // 3rd house (Mr. Levine, 2026-11-18): are texts going out and coming in? Out above the line, in below, one scale.
    board(x, y + 2, w, h - 4);
    const cols = groups().map((g) => ({ label: g.label, partial: g.partial, up: [[sum(g.days, (d) => textsOn(d) - d.kinds.in), "#8fa9d4"]], down: [[sum(g.days, (d) => d.kinds.in), "#e3c06b"]] }));
    mirrored(cols, x + 36, y + 12, w - 46, h - 28, ["out", "in"]);
    // The conversations button (Mr. Levine, 2026-11-20): every walker's, most recent first.
    const [cx, cy, cw, ch] = ICONS.convos, any = walkersByRecent().length > 0;
    px(cx, cy, cw, ch, any ? "#3a2c22" : "#8a7a6a"); text("conversations", cx + cw / 2, cy + 5, "#fbeac3", "center");
    if (focused === "convos" || hover === "convos") outline(ICONS.convos);
    return;
  }
  if (kind === "replies") return replyRoom(x, y, w, h, ink);
  if (kind === "pool") return poolRoom();
  if (kind === "map") return mapRoomWorld(x, y, w, h);
  if (kind === "locked") {
    // A locked room shows only what opens it (Mr. Levine, 2026-11-18), as static text until it's revisited.
    const gx = W / 2 - 30, gb = 120;
    for (const dx of [0, 58]) px(gx + dx, gb - 60, 4, 60, "#8a6a4a");
    for (let i = 0; i <= 62; i++) px(gx + i, gb - 62 - Math.round(Math.sin((i / 62) * Math.PI) * 14), 2, 2, "#5b8a5f");
    for (let dx = 8; dx < 56; dx += 8) px(gx + dx, gb - 50, 3, 50, "#5b4636");
    px(gx + 6, gb - 30, 50, 3, "#5b4636");
    px(gx + 25, gb - 36, 12, 12, "#e3c06b"); px(gx + 27, gb - 44, 2, 8, "#e3c06b"); px(gx + 33, gb - 44, 2, 8, "#e3c06b"); px(gx + 29, gb - 46, 4, 2, "#e3c06b"); px(gx + 30, gb - 32, 2, 4, "#5b4636");
    text("locked", W / 2, gb + 8, ink, "center", 2);
    text("open when " + UNLOCK_FRIENDS + " active users have joined through a referral", W / 2, gb + 22, ink, "center");
    return;
  }
  if (kind === "states") {
    // 4th house, roots and nation (Mr. Levine, 2026-11-18): active people (the War Room's measure) in the levers' days, by
    // state, as color alone: a log scale, since one state holds most of them, so a state with a handful still stands out
    // from an empty one. From area codes, so where a phone was bought, not always where someone lives. No numbers, no text.
    const st = placesFor().states, most = Math.max(1, ...Object.values(st)), tw = 23, th = 15, ox = x + 8, oy = y + 4;
    for (const [code, col, row] of TILES) {
      const n = st[code] || 0, tx = ox + col * (tw + 1), ty = oy + row * (th + 1), c = heat(n ? Math.log(1 + n) / Math.log(1 + most) : 0, !n);
      px(tx, ty, tw, th, c);
      text(code, tx + tw / 2 + 1, ty + 5, heatInk(c), "center");
    }
    for (let i = 0; i < 48; i++) px(ox + 24 * 2 + i * 3, oy + 3, 3, 6, heat(i / 47, false)); // the ramp, empty to most, with no words
    return;
  }
  if (kind === "notes") {
    // 5th house, the love (2026-11-18): paper notes, newest first; a heart for a reaction; a click reads one whole.
    const list = notesFor(), per = 12, pages = Math.max(1, Math.ceil(list.length / per)), page = list.slice(notePage * per, notePage * per + per);
    noteBoxes = [];
    if (noteOpen !== null && list[noteOpen]) {
      const n = list[noteOpen];
      px(x + 30, y + 6, w - 60, h - 10, "#fbf3dc"); px(x + 30, y + 6, w - 60, 2, "#e3c06b");
      text(shortDate(etDateOf(n.at)) + (n.kind === "thanks" ? ", a thank-you" : n.kind === "loved" ? ", a reaction" : ", feedback"), x + 38, y + 14, "#8a6a4a");
      wrap(n.kind === "loved" ? (n.body === "laughed" ? "laughed at" : n.body) + " one of our texts" : n.body, w - 80).slice(0, 14).forEach((l, i) => text(l, x + 38, y + 26 + i * 7, "#3a2c22"));
      text("escape to go back", x + w - 38, y + h - 12, "#8a6a4a", "right");
      return;
    }
    if (!list.length) { text("no notes yet", W / 2, y + h / 2, ink, "center"); return; }
    page.forEach((n, i) => {
      const nx = x + 6 + (i % 4) * 72, ny = y + 4 + Math.floor(i / 4) * 42, tilt = i % 3 === 1 ? 1 : 0;
      px(nx + 1, ny + 1 + tilt, 66, 38, "#c9b89a"); px(nx, ny + tilt, 66, 38, n.kind === "loved" ? (REACTION_LOOK[n.body] || REACTION_LOOK.loved)[0] : "#fbf3dc"); px(nx + 30, ny - 1 + tilt, 5, 3, "#d97b5f");
      if (n.kind === "loved") reactionIcon(n.body, nx + 28, ny + 12 + tilt);
      else wrap(n.body, 60).slice(0, 4).forEach((l, k) => text(l, nx + 3, ny + 4 + k * 7 + tilt, "#3a2c22"));
      text(shortDate(etDateOf(n.at)), nx + 3, ny + 31 + tilt, "#8a6a4a");
      noteBoxes.push([nx, ny, 66, 38, notePage * per + i]);
      if (focused === "note" + i || hover === "note:" + (notePage * per + i)) outline([nx, ny, 66, 38]);
    });
    if (pages > 1) {
      for (const [k, label, on] of [["newer", "newer", notePage > 0], ["older", "older", notePage < pages - 1]]) { const [bx, by, bw, bh] = ICONS[k]; px(bx, by, bw, bh, on ? "#3a2c22" : "#8a7a6a"); text(label, bx + bw / 2, by + 5, "#fbeac3", "center"); if (hover === k) outline(ICONS[k]); }
      text((notePage + 1) + " of " + pages, 128, 160, ink);
    }
    return;
  }
  if (kind === "health") {
    // 6th house (2026-11-18): a light for each system now, and a dot for each of the last 14 days.
    const c = clinicState(), days = HS().clinic.days;
    c.rows.forEach((r, i) => {
      const ry = y + 8 + i * 40;
      text(r.name, x + 8, ry, ink);
      px(x + 8, ry + 9, 13, 13, "#2b2f3a"); px(x + 10, ry + 11, 9, 9, LIGHT[r.now]); light(x + 10, ry + 11, 9, 9, LIGHT[r.now]);
      r.dots.forEach((d, k) => px(x + 30 + k * 9, ry + 13, 6, 6, LIGHT[d]));
      text(r.say, x + 30, ry + 23, "#4a5560");
      if (r.extra) text(r.extra, x + 30, ry + 30, "#4a5560");
    });
    text(shortDate(days[0].date), x + 30, y + h - 4, "#6e7790"); text("today", x + 30 + 13 * 9 + 3, y + h - 4, "#6e7790", "center");
    [["green", "fine"], ["amber", "a few"], ["red", "look"], ["grey", "nothing to judge"]].forEach(([k, label], i) => { px(x + 176, y + 10 + i * 9, 5, 5, LIGHT[k]); text(label, x + 184, y + 10 + i * 9, "#4a5560"); });
    return;
  }
  if (kind === "climb") {
    // 10th house (Mr. Levine, 2026-11-21): everyone's number, today's peak of people active at once, as two cats on the
    // spiral staircase, as high as it is toward the goal at the top.
    const now = activeNow("all");
    climb(t, now, goalFor(now));
    return;
  }
  if (kind === "chains") {
    // 11th house (2026-11-18): each inviter a gold dot, a line to each friend who joined, green if they started.
    const chains = HS().chains[who], seeds = HS().seeds[who];
    if (!chains.length) text("no friend has joined by invite yet", W / 2, y + 40, ink, "center");
    chains.slice(0, 12).forEach((c, i) => {
      const cx = x + 26 + (i % 6) * 46, cy = y + 14 + Math.floor(i / 6) * 50;
      px(cx - 1, cy - 1, 3, 3, "#e3c06b");
      c.friends.slice(0, 7).forEach((started, k) => {
        const fx = cx - 15 + k * 5 + (c.friends.length < 7 ? (7 - c.friends.length) * 2.5 : 0), fy = cy + 22;
        for (let s2 = 0; s2 <= 1; s2 += 0.08) px(cx + (fx - cx) * s2, cy + 1 + (fy - cy - 1) * s2, 1, 1, "#a6a19c");
        px(fx - 1, fy, 3, 3, started ? "#5fbf7f" : "#a6abbd");
      });
    });
    for (let i = 0; i < Math.min(40, seeds); i++) px(x + 26 + i * 6, y + h - 22, 3, 2, SHIRTS[i % SHIRTS.length]);
    const started = sum(chains, (c) => c.friends.filter(Boolean).length), pl = (n, one, many) => n + " " + (n === 1 ? one : many);
    text(pl(chains.length, "inviter", "inviters") + ", " + pl(started, "friend", "friends") + " started; " + seeds + " asked for an invite, no friend yet", x + 10, y + h - 12, ink);
    return;
  }
  if (kind === "partners") {
    // 7th house, MyTextMate's office (Mr. Levine, 2026-11-20): its partners' names on the wall, only our partner school for now, a gold
    // name on a wooden plaque, small in the corner (2026-11-22); another school joins when it signs.
    const pw = 56, ph = 22, pxl = 20, pyl = 20;
    px(pxl + 2, pyl + 2, pw, ph, mix("#c2bdbc", "#000000", 0.25));
    px(pxl, pyl, pw, ph, "#5b4636"); px(pxl + 3, pyl + 3, pw - 6, ph - 6, "#8a6a4a");
    text(PARTNER, pxl + pw / 2 + 1, pyl + 7, "#3a2c22", "center", 2);
    text(PARTNER, pxl + pw / 2, pyl + 6, "#e3c06b", "center", 2);
    // Active users (Mr. Levine, 2026-11-22, in place of the Friday reports' bars, which only moved at a new weekly
    // high): today's peak of people active at once so far, huge, over each day's peak for the Days lever's 30 or 7 days,
    // by the Who lever, with move day marked when in view.
    const list = F.war[who].slice(-range), now = list[list.length - 1].n;
    text(fmt(now), W / 2, 22, "#fbeac3", "center", 6);
    board(40, 66, 240, 72);
    const r = lineChart(list.map((d) => d.n), 52, 74, 216, 52, "#e3c06b");
    text(fmt(r.max), 48, 73, "#a6abbd", "right"); text(fmt(Math.round(r.lo)), 48, 122, "#a6abbd", "right");
    text(shortDate(list[0].date), 52, 130, "#a6abbd"); text("today", 268, 130, "#a6abbd", "right");
    const moved = list.findIndex((d) => d.date === "2026-11-02");
    if (moved > 0) { const mx = 52 + Math.round((moved / Math.max(1, list.length - 1)) * 216); px(mx, 126, 1, 3, "#a6abbd"); text("move day", mx, 130, "#a6abbd", "center"); }
    return;
  }
  if (kind === "bedroom") {
    // 12th house: rest. A bed, a lamp and a window onto the real sky; nothing here is counted (2026-11-18).
    updateSky();
    px(196, 26, 70, 56, "#5b4636"); for (let i = 0; i < 9; i++) px(198, 28 + i * 6, 66, 6, skyColor(i));
    if (night > 0.2) for (let i = 0; i < 18; i++) px(200 + hash(i * 3.1) * 62, 30 + hash(i * 5.7) * 40, 1, 1, "#fff6dc");
    px(230, 28, 1, 52, "#5b4636"); px(198, 54, 66, 1, "#5b4636");
    // Furniture stands on the floor, which starts at y 150, so every foot ends at 152 (it floated above it before).
    px(60, 156, 90, 8, "#7a8bb3"); px(62, 158, 86, 4, "#8f9abc"); // the rug, on the floor under the bed's front
    px(40, 126, 110, 26, "#5b4636"); px(42, 120, 106, 10, "#c58bb0"); px(42, 118, 24, 8, "#f2efe9"); px(40, 110, 4, 42, "#3a2c22"); px(146, 118, 4, 34, "#3a2c22");
    px(162, 130, 18, 22, "#8a6a4a"); px(168, 118, 6, 12, "#e3c06b"); px(170, 114, 2, 4, "#3a2c22");
    if (lampsOn()) { g.globalAlpha = 0.35; px(158, 106, 26, 26, "#f8dda5"); g.globalAlpha = 1; }
    painting(); // above the bed (Mr. Levine, 2026-11-20)
    return;
  }
  if (kind === "thread") {
    // A walker's last two days of texts, anonymous (2026-11-18): theirs on the left, ours on the right, newest at the bottom.
    convoNav(); // drawn first, so an empty or loading conversation can still be stepped past
    if (!threadData || threadData.loading) { text("opening the conversation", W / 2, y + 60, ink, "center"); return; }
    if (threadData.missing || !threadData.messages.length) { text("no words to show: their texts are older than 30 days, or they've left the park", W / 2, y + 60, ink, "center"); return; }
    // Saves on the settings page aren't texts (2026-11-20): one centered grey note for each run of them, in words.
    const blocks = [];
    for (const m of threadData.messages) {
      const last = blocks[blocks.length - 1];
      if (m.kind === "settings" && last && last.m.kind === "settings") { last.saves.push(m.body); continue; }
      blocks.push({ m, saves: m.kind === "settings" ? [m.body] : null });
    }
    for (const b of blocks) b.lines = b.saves ? wrap("settings page, " + ETF({ weekday: "short", hour: "numeric", minute: "2-digit" }, Date.parse(b.m.at)) + ": " + [...new Set(b.saves.join(", ").split(", "))].join(", "), 280)
      // Each line of a text stays its own line, as on a phone (2026-11-20: a list's items ran together), blank lines kept once.
      : b.m.body.replace(/\n\s*\n+/g, "\n\n").split("\n").flatMap((line) => (line.trim() ? wrap(line.replace(/\s+/g, " ").trim(), 176) : [""]));
    const lineH = 7, rows = [];
    for (const b of blocks) {
      if (b.saves) { for (const l of b.lines) rows.push({ note: l }); rows.push({ gap: true }); continue; }
      const bw = Math.min(184, Math.max(...b.lines.map((l) => textWidth(l))) + 8); // a bubble as wide as its words, like a phone's
      rows.push({ head: true, m: b.m, bw }); for (const l of b.lines) rows.push({ l, m: b.m, bw }); rows.push({ gap: true });
    }
    const fit = Math.floor((h - 8) / lineH);
    threadMax = Math.max(0, rows.length - fit); threadScroll = Math.min(threadScroll, threadMax);
    const end = Math.max(fit, rows.length - threadScroll), shown = rows.slice(Math.max(0, end - fit), end);
    shown.forEach((r, i) => {
      const ry = y + 4 + i * lineH, out = r.m && r.m.out, bx = out ? x + w - 4 - r.bw : x + 8;
      if (r.gap) return;
      if (r.note) { text(r.note, x + w / 2, ry, "#8a7a6a", "center"); return; }
      if (r.head) { const head = (out ? "MyTextMate, " + r.m.kind : "them") + ", " + ETF({ weekday: "short", hour: "numeric", minute: "2-digit" }, Date.parse(r.m.at)); text(head, out ? x + w - 6 : bx + 2, ry + 1, "#8a7a6a", out ? "right" : "left"); return; }
      px(bx, ry - 1, r.bw, lineH, out ? "#cfdcef" : "#fbf3dc"); text(r.l, bx + 4, ry, "#2b2f3a");
    });
    text("names, numbers, emails and addresses blanked", x + 12, y + h + 2, "#8a7a6a");
    if (rows.length > fit) text("scroll for more", x + w - 4, y + h + 2, "#8a7a6a", "right");
    return;
  }
}
// 6th house, the Clinic (Mr. Levine, 2026-11-18): how long each reply took, one dot per reply, a strip a day on a log
// scale (slow ones stand out); click a dot for its 3 timed parts and what the AI read, blanked.
let replyDots = [], replyPick = null, replyInfo = null;
const PART_COLOR = { hop: "#a6abbd", ai: "#c58bb0", rest: "#7fb0a2" };
function replyRoom(x, y, w, h, ink) {
  const days = daysFor().slice(-range), sx0 = x + 34, sw0 = w - 40, sh = replyPick ? 74 : 112, sy = y + 6;
  board(x, y + 2, w, sh + 18);
  const n = days.length, sw = Math.max(2, Math.floor(sw0 / n)), lg = (v) => Math.log(Math.max(1, Math.min(60, v))) / Math.log(60), at = (v) => sy + sh - 1 - Math.round(lg(v) * (sh - 1));
  for (const tk of WAIT_TICKS) { px(sx0, at(tk), n * sw, 1, "#343b4f"); text(tk + "s", sx0 - 4, at(tk) - 2, "#a6abbd", "right"); }
  replyDots = [];
  days.forEach((day, i) => {
    const bx = sx0 + i * sw, room = Math.max(1, sw - 2);
    day.replyParts.forEach((r, j) => {
      const dx = bx + ((j * 7 + i * 3) % room), dy = at(r[1]), picked = replyPick === r[0];
      px(dx, dy, picked ? 3 : 1, picked ? 3 : 1, picked ? "#fbeac3" : r[1] >= 60 ? "#d97b5f" : r[3] / r[1] > 0.6 ? PART_COLOR.ai : "#8fa9d4");
      replyDots.push([dx, dy, r[0], r]);
    });
    if (n <= 7 || i === 0 || i === n - 1) text(n <= 7 ? String(Number(day.date.slice(8, 10))) : shortDate(day.date), bx + room / 2, sy + sh + 4, "#a6abbd", n <= 7 ? "center" : i ? "right" : "left");
  });
  if (!replyPick) { text("click a dot to see one reply", x + w - 4, y + h - 6, ink, "right"); px(x + 4, y + h - 6, 5, 5, PART_COLOR.ai); text("mostly the AI", x + 12, y + h - 6, ink); return; }
  // The reply up close: its wait in 3 parts, then what came in and what we said.
  const r = replyDots.find((d) => d[2] === replyPick), py = y + sh + 24;
  if (!r) { replyPick = null; return; }
  const [, , , [, wait, hop, ai]] = r, rest = Math.max(0, wait - hop - ai), bw = w - 120;
  let bx = x + 4;
  for (const [v, k, label] of [[hop, "hop", "to us"], [ai, "ai", "the AI"], [rest, "rest", "the rest"]]) {
    const pw = Math.round((v / Math.max(0.1, wait)) * bw);
    px(bx, py, pw, 7, PART_COLOR[k]);
    if (pw > 26) text(label, bx + 2, py + 1, "#2b2f3a");
    bx += pw;
  }
  text(wait.toFixed(1) + "s: " + hop.toFixed(1) + " to us, " + ai.toFixed(1) + " AI, " + rest.toFixed(1) + " rest", x + w - 4, py + 1, ink, "right");
  if (!replyInfo || replyInfo.id !== replyPick) { text("opening", x + 4, py + 12, ink); return; }
  const d = replyInfo.data;
  if (!d) { text("not found", x + 4, py + 12, ink); return; }
  text("in: " + (d.text === null ? "(wording cleared after 30 days)" : d.text.replace(/\s+/g, " ")).slice(0, 72), x + 4, py + 11, ink);
  text("did: " + (d.actions || "-").slice(0, 70), x + 4, py + 18, "#4a5560");
  text("out: " + (d.reply === null ? "-" : d.reply.replace(/\s+/g, " ")).slice(0, 71), x + 4, py + 25, ink);
}
async function pickReply(id) {
  replyPick = id; replyInfo = null; announce();
  try { const d = await getJson("reply=" + encodeURIComponent(id)); replyInfo = { id, data: d.reply }; } catch (error) { replyInfo = { id, data: null }; }
  announce();
}
function nextReply() { const list = daysFor().slice(-range).flatMap((d) => d.replyParts).sort((a, b) => b[1] - a[1]); if (!list.length) return; const i = list.findIndex((r) => r[0] === replyPick); pickReply(list[(i + 1) % list.length][0]); }

// 8th house, the Mushroom Shed: Potential Users (Mr. Levine, 2026-11-20): reachable people (no STOP) not active right now
// (src/core/active.ts), as a mound of dirt with mushrooms on top (scenery, counting nothing), in 5 layers, one win-back
// campaign each, by the milestone that says what would bring them back, newest on top; each layer as thick as its count,
// but never too thin for its label. Everyone, no levers: win-back works from the top layer down on each solstice and equinox.
const POOL_NAMES = { started: "Started, never finished", quiet: "Used it, went quiet", breach: "Lost at the breach", unreachable: "Can't reach" };
// A layer's name: a campaign's, or how long they've been quiet in legacy (2026-11-22).
const poolName = (key) => POOL_NAMES[key] || (key === "y0" ? "Quiet under 1 year" : "Quiet " + key.slice(1) + "+ years"); // "Quiet 2+ years" (Mr. Levine, 2026-11-22)
function mushroom(x, y, size, cap) {
  const r = size, stem = Math.max(2, Math.round(size / 2));
  px(x - Math.floor(stem / 2), y - stem - 1, stem, stem + 1, "#f2efe9");
  for (let i = 0; i < r; i++) { const w = 2 * (r - Math.floor((i * i) / r)) - 1; px(x - Math.floor(w / 2), y - stem - 2 - i, w, 1, cap); }
  if (cap === "#c0453a") { px(x - Math.floor(r / 2), y - stem - 3, 1, 1, "#f2efe9"); px(x + Math.floor(r / 3), y - stem - 2 - Math.floor(r / 2), 1, 1, "#f2efe9"); }
}
function poolRoom() {
  const P = F.pool[who], layers = P.layers, total = Math.max(1, P.total), cx = W / 2, bottom = 148, room = 106, least = 9; // on the floor line, above the Who lever (Mr. Levine, 2026-11-22)
  // Each layer's thickness on a log scale of its count, like the heatmaps (Mr. Levine, 2026-11-22), so a layer of 3 still
  // reads beside one of 5,000; one too thin for its label gets the least, and the rest share what's left.
  const logs = layers.map((l) => Math.log(1 + l.n)), logSum = Math.max(1e-9, sum(logs));
  const thick = logs.map((v) => (v / logSum) * room), small = thick.map((h) => h < least);
  const left = room - least * small.filter(Boolean).length, big = sum(thick.filter((_, i) => !small[i]));
  const heights = thick.map((h, i) => Math.round(small[i] ? least : (h / Math.max(1, big)) * left));
  const top = bottom - sum(heights);
  const half = (y) => Math.round(80 + 54 * Math.sqrt((y - top) / Math.max(1, bottom - top)));
  let y0 = top;
  layers.forEach((l, i) => {
    const dirt = mix("#a0714a", "#3b2c25", i / Math.max(1, layers.length - 1));
    for (let y = y0; y < y0 + heights[i]; y++) { const h = half(y); px(cx - h, y, 2 * h, 1, dirt); px(cx - h - 1, y, 1, 1, "#1c1612"); px(cx + h, y, 1, 1, "#1c1612"); }
    px(cx - half(y0), y0, 2 * half(y0), 1, mix(dirt, "#000000", 0.25));
    text(poolName(l.key) + ": " + fmt(l.n), cx, y0 + Math.floor((heights[i] - 5) / 2), "#fbeac3", "center");
    y0 += heights[i];
  });
  // Grass along the top, and the mushrooms.
  const h0 = half(top);
  px(cx - h0, top - 1, 2 * h0, 1, "#5f8a4a");
  for (let x = cx - h0 + 2; x < cx + h0 - 1; x += 5) px(x, top - 2, 1, 1, "#7fb06a");
  mushroom(cx - 30, top - 1, 6, "#c0453a");
  mushroom(cx - 19, top - 1, 3, "#c9a46a");
  mushroom(cx + 22, top - 1, 5, "#c9a46a");
  mushroom(cx + 33, top - 1, 3, "#c0453a");
}

// 9th house, the Harbor (Mr. Levine, 2026-11-18): one world map of Canvas schools, zoomed with the buttons, the wheel or
// a click on empty sea or land, dragged to move; each school a dot to click, its card linking to Wikipedia.
let mapZoom = 1, mapC = [0, 10], dragFrom = null, dragged = false;
const MAP_COLOR = { paying: "#ffffff", talking: "#e3a23b", lead: "#d97b5f", us: "#7fd4e8", on: "#c2bdbc", off: "#5a6b8f" };
const MAP_NAME = { paying: "paying", talking: "talking", lead: "lead", us: "ours", on: "key on", off: "key off" };
const MAP_BOX = [14, 18, 292, 118];
function mapBounds() {
  const hw = 180 / mapZoom, hh = 75 / mapZoom;
  mapC[0] = clamp(mapC[0], -180 + hw, 180 - hw); mapC[1] = clamp(mapC[1], -65 + hh, 85 - hh);
  return [mapC[0] - hw, mapC[0] + hw, mapC[1] + hh, mapC[1] - hh];
}
function mapRoomWorld(x, y, w, h) {
  loadSchools();
  const [bx, by, bw, bh] = MAP_BOX;
  board(bx, by, bw, bh);
  if (!schoolsData) { text(schoolsLoading ? "loading the map" : "map not loaded", W / 2, by + bh / 2, "#a6abbd", "center"); return; }
  const [l0, l1, t0, t1] = mapBounds(), sx = bw / (l1 - l0), sy = bh / (t0 - t1), at = (lat, lon) => [bx + (lon - l0) * sx, by + (t0 - lat) * sy];
  const cw = Math.max(1, Math.ceil(1.5 * sx)), chh = Math.max(1, Math.ceil(1.5 * sy));
  schoolsData.land.forEach((row, r) => { const lat = 85 - r * 1.5; if (lat - 1.5 > t0 || lat < t1) return; for (let c = 0; c < row.length; c++) if (row[c] === "1") { const lon = -180 + c * 1.5; if (lon + 1.5 < l0 || lon > l1) continue; const p = at(lat, lon); const x0 = Math.max(bx, p[0]), y0 = Math.max(by, p[1]); px(x0, y0, Math.min(bx + bw, p[0] + cw) - x0, Math.min(by + bh, p[1] + chh) - y0, "#3f5a4f"); } });
  mapDots = [];
  const size = mapZoom >= 8 ? 3 : mapZoom >= 3 ? 2 : 1;
  for (const status of ["off", "on", "us", "lead", "talking", "paying"]) schoolsData.schools.forEach((s, i) => {
    if (s[4] !== status || s[1] > t0 || s[1] < t1 || s[2] < l0 || s[2] > l1) return;
    const [dx, dy] = at(s[1], s[2]), big = status === "paying" || status === "talking" || status === "lead" ? size + 1 : size;
    px(dx, dy, big, big, MAP_COLOR[status]);
    mapDots.push([dx, dy, i]);
  });
  if (picked !== null) { const s = schoolsData.schools[picked]; if (s[1] <= t0 && s[1] >= t1 && s[2] >= l0 && s[2] <= l1) { const [dx, dy] = at(s[1], s[2]); outline([dx - 1, dy - 1, size + 3, size + 3]); } }
  Object.keys(MAP_COLOR).forEach((k, i) => { px(bx + 2 + i * 48, by + bh + 4, 4, 4, MAP_COLOR[k]); text(MAP_NAME[k], bx + 8 + i * 48, by + bh + 4, "#d8ceb8"); });
  for (const [k, label] of [["zin", "+"], ["zout", "-"]]) { const [ix, iy, iw, ih] = ICONS[k]; px(ix, iy, iw, ih, "#2b2f3a"); text(label, ix + iw / 2, iy + 5, "#fbeac3", "center"); if (hover === k || focused === k) outline(ICONS[k]); }
  text("x" + mapZoom, 246, 160, "#a6abbd");
  text("key off includes schools we can't test", 26, 149, "#a6abbd"); // the weekly scan's "can't tell" (about 430) show as off (2026-11-19)
  if (picked !== null) {
    const s = schoolsData.schools[picked], st = s[4] === "us" ? s[5] + " students with us" : MAP_NAME[s[4]] + (s[5] ? ", " + s[5] + " students" : "");
    px(bx, by + bh - 15, bw, 15, "#1c2229");
    text(s[0].slice(0, 70), bx + 4, by + bh - 13, "#fbeac3"); text(st + (s[3] ? ".  click here for wikipedia" : ""), bx + 4, by + bh - 6, "#a6abbd");
  } else text(fmt(schoolsData.schools.length) + " of " + fmt(schoolsData.total) + " schools placed. click to zoom, drag to move, click a dot", bx + 4, by + bh - 7, "#a6abbd");
}
function zoomMap(factor, lon, lat) {
  const z = clamp(mapZoom * factor, 1, 32);
  if (lon !== undefined) { mapC = [lon + (mapC[0] - lon) * (mapZoom / z), lat + (mapC[1] - lat) * (mapZoom / z)]; }
  mapZoom = z; announce();
}
function mapPoint(x, y) { const [bx, by, bw, bh] = MAP_BOX, [l0, l1, t0, t1] = mapBounds(); return [l0 + ((x - bx) / bw) * (l1 - l0), t0 - ((y - by) / bh) * (t0 - t1)]; }
const etDateOf = (iso) => ETF({ year: "numeric", month: "2-digit", day: "2-digit" }, Date.parse(iso)).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");


// New or back's crosstab (Mr. Levine, 2026-11-17): how many started each week, and from where. The total on top, then a
// row per source, its name in its own color, largest first, as a heatmap table (2026-11-22).
// The Greenhouse's rows, largest first in the levers' days; the Mushroom Shed uses the same order, so the two line up.
function greenhouseOrder() {
  return SOURCE_ORDER.slice(1).map((k) => [k, sum(buckets((day) => day.joined[k]), (c) => c.v)]).sort((a, b) => b[1] - a[1]).map((r) => r[0]); // every source shows, even at 0 (Mr. Levine, 2026-11-18)
}
function sourcesChart(x, y, w, h) {
  const cols = (k) => buckets(k === "all" ? joinedOn : (day) => day.joined[k]);
  crosstab([["all", cols("all")]].concat(greenhouseOrder().map((k) => [k, cols(k)])), SOURCE_SHORT, SOURCE_COLOR, x, y, w, h);
}
// A positive iPhone reaction as a small picture, each its own (Mr. Levine, 2026-11-18): a heart for loved, a thumbs up for
// liked, a laughing face for laughed at.
const REACTION_LOOK = { loved: ["#f6d5cf", "#d97b5f"], liked: ["#fbe6c0", "#c98a3a"], laughed: ["#fbf0b8", "#e3a23b"] };
const THUMB = ["...XX......", "...XX......", "XX.XXXXXX..", "XX.XXXXXXX.", "XX.XXXXXXX.", "XX.XXXXXX..", "XX.XXXXX..."];
const HEART = [".XX..XX.", "XXXXXXXX", "XXXXXXXX", ".XXXXXX.", "..XXXX..", "...XX..."];
const FACE = ["...XXXX...", ".XXXXXXXX.", "XXXXXXXXXX", "XXXXXXXXXX", "XXXXXXXXXX", "XXXXXXXXXX", ".XXXXXXXX.", "...XXXX..."];
function reactionIcon(kind, hx, hy) {
  const color = (REACTION_LOOK[kind] || REACTION_LOOK.loved)[1];
  const draw = (rows, ox, oy, c) => rows.forEach((row, r) => { for (let q = 0; q < row.length; q++) if (row[q] === "X") px(ox + q, oy + r, 1, 1, c); });
  if (kind === "liked") draw(THUMB, hx - 1, hy, color);
  else if (kind === "laughed") { draw(FACE, hx, hy, color); px(hx + 2, hy + 2, 2, 1, "#3a2c22"); px(hx + 6, hy + 2, 2, 1, "#3a2c22"); px(hx + 2, hy + 5, 6, 1, "#3a2c22"); px(hx + 3, hy + 6, 4, 1, "#3a2c22"); }
  else draw(HEART, hx, hy, color);
}
// The Map Room's heat: pale to deep, light to dark in one direction, so darker always means more (Mr. Levine, 2026-11-18).
const HEAT = ["#f6e3a1", "#e8b04a", "#d2713a", "#9c3a35", "#4a2540"];
function heat(t, empty) {
  if (empty) return "#e4dac2";
  const f = clamp(t, 0, 1) * (HEAT.length - 1), i = Math.min(HEAT.length - 2, Math.floor(f));
  return mix(HEAT[i], HEAT[i + 1], f - i);
}
const heatInk = (c) => { const [r, g, b] = rgb(c); return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#8a6a4a" : "#fbeac3"; };
// The states as tiles, colored by active people in the levers' days.
const TILES = [
  ["AK", 0, 0], ["ME", 11, 0], ["VT", 10, 1], ["NH", 11, 1],
  ["WA", 1, 2], ["ID", 2, 2], ["MT", 3, 2], ["ND", 4, 2], ["MN", 5, 2], ["WI", 6, 2], ["MI", 8, 2], ["NY", 9, 2], ["MA", 10, 2],
  ["OR", 1, 3], ["NV", 2, 3], ["WY", 3, 3], ["SD", 4, 3], ["IA", 5, 3], ["IL", 6, 3], ["IN", 7, 3], ["OH", 8, 3], ["PA", 9, 3], ["NJ", 10, 3], ["CT", 11, 3],
  ["CA", 1, 4], ["UT", 2, 4], ["CO", 3, 4], ["NE", 4, 4], ["MO", 5, 4], ["KY", 6, 4], ["WV", 7, 4], ["VA", 8, 4], ["MD", 9, 4], ["DE", 10, 4], ["RI", 11, 4],
  ["AZ", 2, 5], ["NM", 3, 5], ["KS", 4, 5], ["AR", 5, 5], ["TN", 6, 5], ["NC", 7, 5], ["SC", 8, 5], ["DC", 9, 5],
  ["OK", 4, 6], ["LA", 5, 6], ["MS", 6, 6], ["AL", 7, 6], ["GA", 8, 6],
  ["HI", 0, 7], ["TX", 4, 7], ["FL", 9, 7], ["PR", 11, 7],
];

// ---------- The Friday walk: one answer per room, then the question ----------
// The Friday guide walks the houses in order, 1st to 12th (Mr. Levine, 2026-11-20).
const WALK = ["war", "greenhouse", "post", "maproom", "bandstand", "clinic", "office", "shed", "harbor", "lighthouse", "plaza", "bedroom"];
function walkFooter() {
  WALK.forEach((_, i) => px(130 + i * 5, 170, 4, 3, i <= walk.step ? "#fbeac3" : "#6e6a67")); // ends at x 190, clear of the levers
  const [x, y, w, h] = ICONS.next;
  px(x, y, w, h, "#3a2c22"); text(walk.step === WALK.length - 1 ? "done" : "next", x + w / 2, y + 7, "#fbeac3", "center");
  if (focused === "next" || hover === "next") outline(ICONS.next);
}
function startWalk() { walk = { step: 0 }; go(WALK[0]); countRoom("walk"); }
function stepWalk() { if (!walk) return; walk.step++; if (walk.step >= WALK.length) { walk = null; go("town"); } else go(WALK[walk.step]); }

// ---------- Replay the day: the last 24 hours in 30 seconds ----------
async function startReplay() {
  if (replay) return stopReplay();
  try {
    const r = await fetch("/park/data?replay=1", { credentials: "same-origin", cache: "no-store" });
    const d = await r.json();
    countRoom("replay");
    replay = { from: Date.parse(d.now) - 86400000, t0: clock, length: 30000, events: d.events, i: 0, active: new Set(d.active || []) };
    walkers.clear(); flights.length = 0;
    if (scene !== "town") go("town");
  } catch (error) {}
}
function stopReplay() { replay = null; flights.length = 0; seedWalkers(hour.events, true); }
function tickReplay() {
  if (!replay) return;
  const now = nowMs();
  while (replay.i < replay.events.length && Date.parse(replay.events[replay.i].at) <= now) { launch(replay.events[replay.i], 0); replay.i++; }
  if (clock - replay.t0 > replay.length + 2000) stopReplay();
}

// ---------- Sound: waves and a soft coo per text, off until turned on ----------
let lastChirp = 0;
function toggleSound() {
  if (sound) { sound.ctx.close(); sound = null; document.getElementById("sound").textContent = "Turn sound on"; return; }
  const ctx = new AudioContext(), noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 420;
  const gain = ctx.createGain(); gain.gain.value = 0.02;
  const lfo = ctx.createOscillator(), depth = ctx.createGain(); lfo.frequency.value = 0.09; depth.gain.value = 0.015; lfo.connect(depth).connect(gain.gain);
  src.connect(filter).connect(gain).connect(ctx.destination); src.start(); lfo.start();
  sound = { ctx };
  document.getElementById("sound").textContent = "Turn sound off";
}
function chirp(kind) {
  if (!sound || !kind || performance.now() - lastChirp < 120) return;
  lastChirp = performance.now();
  const ctx = sound.ctx, o = ctx.createOscillator(), v = ctx.createGain(), t = ctx.currentTime;
  const [a, b] = kind === "out" ? [620, 780] : [440, 360];
  o.type = "sine"; o.frequency.setValueAtTime(a, t); o.frequency.exponentialRampToValueAtTime(b, t + 0.12);
  v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.025, t + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
  o.connect(v).connect(ctx.destination); o.start(t); o.stop(t + 0.2);
}

// ---------- The frame loop, and the view: landscape, or on a phone held upright ----------
const portrait = () => innerHeight > innerWidth * 1.1;
function frame(now) {
  const dt = Math.min(100, now - lastFrame); lastFrame = now;
  if (!paused || replay) clock += dt;
  const t = clock;
  tickReplay();
  if (scene === "town") drawTown(t); else drawRoom(t);
  icons();
  if (fadeIn > 0) { g.globalAlpha = fadeIn; px(0, 0, W, H, "#0b1020"); g.globalAlpha = 1; fadeIn = Math.max(0, fadeIn - dt / 250); }
  present();
  requestAnimationFrame(frame);
}
// Upright phone: the town as two stacked halves, split just west of the lighthouse (east above, the rest below, its
// edges widened with the sky and grass at its sides), and a room turned sideways.
const SPLIT = 176, PAD = (SPLIT - (W - SPLIT)) / 2;
function present() {
  const mode = !portrait() ? "wide" : scene === "town" ? "halves" : "turned";
  const size = { wide: [W, H], halves: [SPLIT, H * 2], turned: [H, W] }[mode];
  if (view.width !== size[0] || view.height !== size[1]) { view.width = size[0]; view.height = size[1]; fit(); }
  vg.imageSmoothingEnabled = false;
  vg.setTransform(1, 0, 0, 1, 0, 0);
  if (mode === "wide") vg.drawImage(world, 0, 0);
  else if (mode === "halves") {
    vg.drawImage(world, 0, 0, SPLIT, H, 0, 0, SPLIT, H);
    vg.drawImage(world, SPLIT, 0, W - SPLIT, H, PAD, H, W - SPLIT, H);
    vg.drawImage(world, SPLIT, 0, 1, H, 0, H, PAD, H); vg.drawImage(world, W - 1, 0, 1, H, PAD + W - SPLIT, H, PAD, H);
  }
  else { vg.setTransform(0, 1, -1, 0, H, 0); vg.drawImage(world, 0, 0); }
}
function fit() {
  const s = Math.min(innerWidth / view.width, innerHeight / view.height);
  view.style.width = Math.floor(view.width * s) + "px"; view.style.height = Math.floor(view.height * s) + "px";
}
// A point on the screen, in the world's own pixels.
function at(e) {
  const r = view.getBoundingClientRect();
  const vx = ((e.clientX - r.left) / r.width) * view.width, vy = ((e.clientY - r.top) / r.height) * view.height;
  if (view.width === W) return [vx, vy];
  if (view.width === SPLIT) return vy < H ? [vx, vy] : [clamp(vx - PAD, 0, W - SPLIT - 1) + SPLIT, vy - H];
  return [vy, H - vx];
}

// ---------- Input ----------
function syncLevers() {
  for (const id of ["who", "range"]) document.getElementById(id).hidden = !hasLever(id);
}
function go(where) {
  scene = where; fadeIn = 1; hover = null; noteOpen = null; replyPick = null;
  if (where === "harbor") loadSchools();
  if (where === "bedroom") loadPainting();
  if (where !== "town" && !walk) countRoom(where);
  syncLevers();
  announce();
}
function back() {
  if (replay) return stopReplay();
  if (noteOpen !== null) { noteOpen = null; announce(); return; }
  if (picked !== null && scene === "harbor") { picked = null; announce(); return; }
  if (replyPick !== null) { replyPick = null; announce(); return; }
  if (scene === "thread" && threadList) { threadList = null; go("post"); return; } // back to the Post Office it came from
  if (walk) walk = null;
  if (scene !== "town") go("town");
}
function togglePause() { paused = !paused; document.getElementById("pause").textContent = paused ? "Play animation" : "Pause animation"; }
function toggleFull() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }
function setWho() { who = { all: "partner", partner: "others", others: "all" }[who]; notePage = 0; noteOpen = null; document.getElementById("who").textContent = "Who: " + WHO_NAME[who]; announce(); }
function setRange() { range = range === 7 ? 30 : 7; document.getElementById("range").textContent = "Days: " + range; announce(); }
function hit(x, y) {
  if (inside(ICONS.pause, x, y)) return "pause";
  if (inside(ICONS.full, x, y)) return "full";
  if (inside(ICONS.sound, x, y)) return "sound";
  if (scene === "town") {
    if (inside(SUNDIAL, x, y)) return "sundial";
    if (walkDay() && inside(GUIDE, x, y)) return "guide";
    if (!replay) for (const p of walkers.values()) if (!p.leaving && Math.abs(x - p.x) <= 2 && y >= p.y - 9 && y <= p.y + 1) return "walker:" + p.who;
    for (const k in PLACES) if (inside(PLACES[k].box, x, y)) return k;
    return null;
  }
  if (inside(ICONS.door, x, y)) return "door";
  if (walk && inside(ICONS.next, x, y)) return "next";
  if (hasLever("who") && inside(ICONS.who, x, y)) return "who";
  if (hasLever("range") && inside(ICONS.range, x, y)) return "range";
  if (scene === "post" && inside(ICONS.convos, x, y)) return "convos";
  if (scene === "thread" && threadList) {
    if (inside(ICONS.newer, x, y)) return "newer";
    if (inside(ICONS.older, x, y)) return "older";
  }
  if (scene === "bandstand") {
    if (noteOpen === null) for (const b of noteBoxes) if (inside(b, x, y)) return "note:" + b[4];
    if (inside(ICONS.newer, x, y)) return "newer";
    if (inside(ICONS.older, x, y)) return "older";
  }
  if (scene === "harbor") {
    if (inside(ICONS.zin, x, y)) return "zin";
    if (inside(ICONS.zout, x, y)) return "zout";
    if (!schoolsData || !inside(MAP_BOX, x, y)) return null;
    if (picked !== null && y >= MAP_BOX[1] + MAP_BOX[3] - 15) return "wiki"; // the card along the map's bottom
    let best = null, bd = 10;
    for (const [dx, dy, i] of mapDots) { const d = (dx - x) * (dx - x) + (dy - y) * (dy - y); if (d < bd) { bd = d; best = i; } }
    return best !== null ? "school:" + best : "mapzoom:" + x + ":" + y;
  }
  if (scene === "clinic") {
    let best = null, bd = 10;
    for (const [dx, dy, id] of replyDots) { const d = (dx - x) * (dx - x) + (dy - y) * (dy - y); if (d < bd) { bd = d; best = id; } }
    if (best !== null) return "reply:" + best;
  }
  return null;
}
function act(target) {
  if (!target) return;
  if (target === "pause") return togglePause();
  if (target === "full") return toggleFull();
  if (target === "sound") return toggleSound();
  if (target === "sundial") return startReplay();
  if (target === "guide") return startWalk();
  if (target === "door") return back();
  if (target === "next") return stepWalk();
  if (target === "who") return setWho();
  if (target === "range") return setRange();
  if (target === "zin") return zoomMap(2);
  if (target === "zout") return zoomMap(0.5);
  if (target.startsWith("mapzoom:")) { if (dragged) return; const [, mx, my] = target.split(":").map(Number), [lon, lat] = mapPoint(mx, my); return zoomMap(2, lon, lat); }
  if (target.startsWith("reply:")) return pickReply(target.slice(6));
  if (target.startsWith("walker:")) { threadList = null; return openThread(target.slice(7)); }
  if (target === "convos") return openConversations();
  if (target.startsWith("note:")) { noteOpen = Number(target.slice(5)); announce(); return; }
  if (scene === "thread" && (target === "newer" || target === "older")) return stepConversation(target === "newer" ? -1 : 1);
  if (target === "newer") { notePage = Math.max(0, notePage - 1); return; }
  if (target === "older") { notePage++; return; }
  if (target.startsWith("school:")) { if (dragged) return; picked = Number(target.slice(7)); announce(); return; }
  if (target === "wiki") { const s = schoolsData && picked !== null ? schoolsData.schools[picked] : null; if (s && s[3]) open("https://en.wikipedia.org/wiki/" + encodeURIComponent(s[3].replace(/ /g, "_")), "_blank", "noopener"); return; }
  if (PLACES[target]) go(target);
}
view.addEventListener("mousemove", (e) => {
  const [x, y] = at(e);
  // Dragging the Harbor's map moves it.
  if (dragFrom && scene === "harbor") {
    const [bx, , bw, bh] = MAP_BOX, [l0, l1, t0, t1] = mapBounds();
    const dx = x - dragFrom[0], dy = y - dragFrom[1];
    if (Math.abs(dx) + Math.abs(dy) > 2) dragged = true;
    if (dragged) { mapC = [dragFrom[2] - (dx / bw) * (l1 - l0), dragFrom[3] + (dy / bh) * (t0 - t1)]; }
  }
  hover = hit(x, y); view.style.cursor = dragFrom && dragged ? "grabbing" : hover ? "pointer" : "default";
});
view.addEventListener("mousedown", (e) => { const [x, y] = at(e); dragged = false; if (scene === "harbor" && inside(MAP_BOX, x, y)) dragFrom = [x, y, mapC[0], mapC[1]]; });
addEventListener("mouseup", () => { dragFrom = null; });
view.addEventListener("click", (e) => { if (touchScrolled) { touchScrolled = false; return; } const [x, y] = at(e); act(hit(x, y)); dragged = false; });
// A conversation scrolls with a finger on a phone too (Mr. Levine, 2026-11-21: only the wheel and keys did): the text
// follows the finger, a line for every 7 of the world's pixels, sideways or upright; a drag is never read as a tap.
let touchFrom = null, touchScrolled = false;
view.addEventListener("touchstart", (e) => { touchScrolled = false; touchFrom = scene === "thread" && e.touches.length === 1 ? [at(e.touches[0])[1], threadScroll] : null; }, { passive: true });
view.addEventListener("touchmove", (e) => {
  if (!touchFrom || scene !== "thread") return;
  e.preventDefault();
  const dy = at(e.touches[0])[1] - touchFrom[0];
  if (Math.abs(dy) > 3) touchScrolled = true;
  threadScroll = clamp(touchFrom[1] + Math.round(dy / 7), 0, threadMax);
}, { passive: false });
view.addEventListener("touchend", () => { touchFrom = null; });
view.addEventListener("wheel", (e) => {
  // A conversation scrolls with the wheel or a trackpad too (2026-11-20: arrow keys only before), 3 lines a notch.
  if (scene === "thread") { e.preventDefault(); threadScroll = Math.max(0, Math.min(threadMax, threadScroll + (e.deltaY < 0 ? 3 : -3))); return; }
  if (scene !== "harbor") return; e.preventDefault(); const [x, y] = at(e), [lon, lat] = mapPoint(x, y); zoomMap(e.deltaY < 0 ? 1.5 : 1 / 1.5, lon, lat); }, { passive: false });
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Escape") back();
  else if (scene === "thread" && threadList && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { stepConversation(e.key === "ArrowLeft" ? -1 : 1); e.preventDefault(); }
  else if (scene === "thread" && ["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(e.key)) { threadScroll = Math.max(0, Math.min(threadMax, threadScroll + ({ ArrowUp: 3, ArrowDown: -3, PageUp: 15, PageDown: -15 })[e.key])); e.preventDefault(); }
  else if (scene === "harbor" && (e.key === "+" || e.key === "=")) zoomMap(2);
  else if (scene === "harbor" && e.key === "-") zoomMap(0.5);
  else if (scene === "harbor" && e.key.startsWith("Arrow")) { const step = 40 / mapZoom; mapC = [mapC[0] + (e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0), mapC[1] + (e.key === "ArrowUp" ? step / 2 : e.key === "ArrowDown" ? -step / 2 : 0)]; e.preventDefault(); }
  else if (walk && (e.key === "Enter" || e.key === "ArrowRight") && document.activeElement === document.body) stepWalk();
  else if (e.key === "p" || e.key === "P") togglePause();
  else if (e.key === "f" || e.key === "F") toggleFull();
  else if (e.key === "s" || e.key === "S") toggleSound();
});
document.querySelectorAll("[data-go]").forEach((b) => {
  b.addEventListener("click", () => (b.dataset.go === "town" ? back() : go(b.dataset.go)));
  b.addEventListener("focus", () => { focused = b.dataset.go === "town" ? "door" : b.dataset.go; });
  b.addEventListener("blur", () => { focused = null; });
});
for (const [id, fn, name] of [["pause", togglePause, "pause"], ["full", toggleFull, "full"], ["sound", toggleSound, "sound"], ["who", setWho, "who"], ["range", setRange, "range"], ["walk", startWalk, "guide"], ["replay", startReplay, "sundial"], ["walker", nextWalker, "walker"], ["schoolnext", nextSchool, "school"], ["replynext", nextReply, "reply"]]) {
  const b = document.getElementById(id);
  b.addEventListener("click", fn); b.addEventListener("focus", () => { focused = name; }); b.addEventListener("blur", () => { focused = null; });
}
addEventListener("resize", fit);

// ---------- Live: what happened every 3 seconds, the numbers every 30, everything else every 5 minutes ----------
const hour = DATA.hour;
let cursor = hour.now, lastStats = Date.now(), lastFull = Date.now();
let flown = new Set(hour.events.map((e) => e.id)); // each look reaches back 3 minutes (texts in are saved late), so each bird flies once
let liveFrom = Date.parse(hour.now) - 30000, livePaused = false; // after a hidden tab or a replay, only what came after it flies
async function getJson(q) { const r = await fetch("/park/data?" + q, { credentials: "same-origin", cache: "no-store" }); if (!r.ok) throw new Error(String(r.status)); return r.json(); }
async function pollNews() {
  if (document.hidden || replay) { livePaused = true; return; }
  if (livePaused) { livePaused = false; liveFrom = Date.now() - 5000; }
  try {
    const d = await getJson("news=" + encodeURIComponent(cursor));
    const before = Date.parse(cursor);
    for (const e of d.events) { if (flown.has(e.id) || Date.parse(e.at) < liveFrom) continue; flown.add(e.id); launch(e, clamp(Date.parse(e.at) - before, 0, 3000)); hour.events.push(e); }
    hour.events = hour.events.filter((e) => Date.now() - Date.parse(e.at) < STAY);
    flown = new Set(hour.events.map((e) => e.id));
    cursor = d.now; failures = 0;
  } catch (error) { failures++; }
  if (Date.now() - lastStats > 30000) {
    lastStats = Date.now();
    const wantFull = Date.now() - lastFull > 300000;
    try { const d = await getJson("stats=1" + (wantFull ? "&full=1" : "")); L = d.live; if (d.active) setActive(d.active); if (d.fresh) freshWho = new Set(d.fresh); if (d.full) { F = d.full; lastFull = Date.now(); } announce(); } catch (error) {}
  }
}
function countRoom(room) { fetch("/park/data?room=" + room, { credentials: "same-origin" }).catch(() => {}); }

// A screen reader gets everything the world shows, as text, refreshed with the data.
function announce() {
  const hs = HS(), place = scene === "town" ? "the town" : ROOMS[scene].title + "." + (hasLevers() ? " Showing " + (hasLever("who") ? WHO_NAME[who] : "everyone") + (hasLever("range") ? ", " + range + " days" : "") + "." : "");
  const d = daysFor().slice(-range), g = groups();
  const lines = [
    "Now showing " + place,
    walkers.size + " active users in the park texted in the last 6 hours. MyTextMate's window in the office is lit; Mr. Levine's war room window is " + (ceoIn() ? "lit (weekdays 9 to 5)." : "dark."),
    "War room, sales force: $" + fmt(sum(F.schools.filter((s) => s.stage === "paying"), (s) => s.contract || 0)) + " gross revenue a year; touches to schools in the last " + range + " days: " + sum(F.touches.slice(-range), (n) => n) + ".",
    "Greenhouse, " + WHO_NAME[who] + ", last " + range + " days: " + sum(d, joinedOn) + " became active for the first time: " + SOURCE_ORDER.slice(1).map((k) => SOURCE_SHORT[k] + " " + sum(d, (day) => day.joined[k])).join(", ") + ".",
    "Post Office, " + WHO_NAME[who] + ", last " + range + " days: " + sum(d, (day) => textsOn(day) - day.kinds.in) + " texts out, " + sum(d, (day) => day.kinds.in) + " in.",
    (() => { const st = placesFor().states, ranked = Object.entries(st).sort((a, b) => b[1] - a[1]); return "Map Room, Origins, " + WHO_NAME[who] + ", last " + range + " days: active people in " + ranked.length + " states, most in " + (ranked.slice(0, 3).map((s) => s[0]).join(", ") || "none") + "."; })(),
    "Wall of Love, Positive Feedback: " + notesFor().length + " notes of love" + (noteOpen !== null && notesFor()[noteOpen] ? ". Reading: " + notesFor()[noteOpen].body : "") + ".",
    (() => { const all = d.flatMap((day) => day.replyParts); return "Clinic, " + WHO_NAME[who] + ", last " + range + " days: " + all.length + " replies; middle wait " + (all.length ? quantile(all.map((r) => r[1]), 0.5).toFixed(1) + " seconds, slowest tenth " + quantile(all.map((r) => r[1]), 0.9).toFixed(1) + " seconds; the AI's middle share " + Math.round(quantile(all.map((r) => r[3] / r[1]), 0.5) * 100) + "%" : "none") + "." + (replyPick && replyInfo && replyInfo.id === replyPick && replyInfo.data ? " Picked reply: in, " + (replyInfo.data.text || "wording cleared") + "; did " + (replyInfo.data.actions || "nothing") + "; out, " + (replyInfo.data.reply || "none") + "." : ""); })(),
    (() => { const war = F.war[who].slice(-range); return "Office, Active Users: " + PARTNER + ". Active users, " + WHO_NAME[who] + ": " + fmt(war[war.length - 1].n) + " active at once today, at the peak; " + fmt(war[0].n) + " on " + shortDate(war[0].date) + ", " + range + " days ago."; })(),
    "Bedroom: a bed, a lamp, a window onto the real sky, and a painting of the words most used in texts in and out over 30 days" + (paintingWords && paintingWords.length ? ": " + paintingWords.slice(0, 12).map((w) => w[0]).join(", ") : "") + ".",
    "Mushroom Shed, Potential Users, " + WHO_NAME[who] + ": " + F.pool[who].total + " reachable people not active right now, by layer, newest on top: " + F.pool[who].layers.map((l) => poolName(l.key) + " " + l.n).join(", ") + ".",
    "Harbor: " + (schoolsData ? schoolsData.schools.length + " of " + schoolsData.total + " Canvas schools placed on the map, zoom " + mapZoom + (picked !== null ? ". Picked: " + schoolsData.schools[picked][0] + ", " + MAP_NAME[schoolsData.schools[picked][4]] : "") : "the map loads when the Harbor opens") + ".",
    "Lighthouse, Climb to " + goalFor(activeNow("all")).toLocaleString("en-US") + ": " + activeNow("all") + " people active at once today, at the peak; a black cat and a smaller tuxedo cat are " + Math.round((activeNow("all") / goalFor(activeNow("all"))) * 100) + "% of the way up the lighthouse's spiral staircase.",
    "Garden gate: " + (plazaOpen() ? hs.chains[who].length + " inviters, " + sum(hs.chains[who], (c) => c.friends.filter(Boolean).length) + " referrals active." : "locked; open when " + UNLOCK_FRIENDS + " active users have joined through a referral."),
    (scene === "thread" && threadData && threadData.messages ? "Conversation: " + threadData.messages.map((m) => (m.out ? "MyTextMate: " : "Them: ") + m.body).join(" | ") : ""),
    F.costs.minimum.floor ? "Bandwidth's monthly minimum: $" + F.costs.minimum.soFar + " of $" + F.costs.minimum.floor + " so far this month." : "",
  ];
  document.getElementById("summary").textContent = lines.join(" ");
}

seedWalkers(hour.events, true);
fit(); announce();
if (paused) document.getElementById("pause").textContent = "Play animation";
requestAnimationFrame(frame);
setInterval(pollNews, 3000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) pollNews(); });
`;
