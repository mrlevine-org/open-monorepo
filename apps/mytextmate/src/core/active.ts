// Who is an active user (Mr. Levine, 2026-11-19, the day our partner school's announcement brought 259 students): someone MyTextMate
// is serving. One rule for the daily list, the park (the War Room, the Greenhouse, Potential Users, the Map Room and the
// 11th's gate) and our partner school's Friday report, so they always agree. A sign of use is any of these:
// - got a list with something on it (a digest marked "items", delivered);
// - got a reminder or habit text (delivered): someone who only uses daily meds reminders is being served;
// - connected Canvas (the "Canvas is connected!" notice, marked "connected"), so a student counts the day they connect,
//   not the next morning;
// - texted something saved, changed, finished or deleted on their list.
// Only what means someone can receive a list counts (Mr. Levine, 2026-11-22, after a student who only set a list time
// and never connected Canvas got "All clear"): changing a setting, asking for the list or an invite, a lone "yes" to an
// invite, a STOP or chit-chat isn't use.
// It reads one `messages` row, aliased `m`.
export const ACTIVE = `((m.direction = 'in' AND m.kind = 'text' AND (m.actions LIKE '%createEvent%' OR m.actions LIKE '%updateEvent%' OR m.actions LIKE '%deleteEvent%'))
  OR (m.direction = 'out' AND m.status = 'sent' AND m.deliveryError IS NULL AND ((m.kind = 'digest' AND m.actions = 'items') OR m.kind IN ('reminder', 'habit')))
  OR (m.kind = 'notice' AND m.actions = 'connected'))`;

// Active right now (Mr. Levine, 2026-11-20, replacing "a sign of use in the last 7 days"): a sign of use makes someone
// active, and they stay active until an empty daily list goes out to them ("All clear", or "Nothing in the next 7 days.
// Next up: ..."), they text STOP, or their number is stopped (3 texts refused in a row: our texts can't reach them). Then
// they're a potential user (the park's 8th house) until their next sign of use. "All clear" goes only to someone active
// right now, so nobody in the 8th gets one.
// An empty daily list that went out (a failed pull's "can't tell" list is marked "unknown", not "empty"). Reads one
// `messages` row, aliased `m`.
export const EMPTY = `(m.direction = 'out' AND m.kind = 'digest' AND m.actions = 'empty' AND m.status IN ('sent', 'queued', 'sending'))`;

// What ends an active stretch for the daily list's "All clear", besides a stopped number: an empty list that went out,
// or a STOP. Texts keep this rule (Mr. Levine, 2026-11-22), or a student with nothing due would get "All clear" daily.
export const TEXTS_OFF = `(${EMPTY} OR (m.direction = 'in' AND m.actions = 'stop'))`;

// The contract term (Mr. Levine, 2026-11-22): the school year, Aug 1 to Jul 31, for everyone, as the latest Aug 1 (7 months back
// lands in the term's year). Read against today, so a window from a past term is judged by this one.
export const TERM_START = `(strftime('%Y', 'now', '-7 months') || '-08-01')`;

// What ends an active stretch for every count (the park, our partner school's numbers), besides a stopped number (Mr. Levine,
// 2026-11-22): a STOP, or an empty list, except one that reached someone with Canvas connected during the contract term.
// Anyone who connected Canvas and got a list this term stays active through July 31, a dead Canvas login included,
// until a STOP or a number our texts can't reach. An empty list only goes to someone active (or a "Next up" list), so
// the empty list itself is their list this term.
export const OFF = `((m.direction = 'in' AND m.actions = 'stop')
  OR (${EMPTY} AND NOT (m.deliveryError IS NULL AND m.createdAt >= ${TERM_START}
    AND EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = m.userId AND c.input = 'canvas'))))`;

// Each sign of use (act 1) and each end of an active stretch (act 0, a stopped number too) from `?1` on, for the users
// `keep` keeps (a condition on `u`), with `tag` (an expression on `u`, such as at our partner school). Everything before `?1` folds into
// one row (at '') for each user still active then, so a window reads only its own rows.
export function signalsSql(tag: string, keep = "1"): string {
  return `WITH s AS (
      SELECT m.userId, m.createdAt AS at, CASE WHEN ${ACTIVE} THEN 1 ELSE 0 END AS act FROM messages AS m WHERE ${ACTIVE} OR ${OFF}
      UNION ALL SELECT userId, stoppedAt, 0 FROM contacts WHERE stoppedAt IS NOT NULL)
    SELECT s.userId, s.at, s.act, ${tag} AS tag FROM s JOIN users AS u ON u.id = s.userId WHERE s.at >= ?1 AND ${keep}
    UNION ALL
    SELECT s.userId, '' AS at, 1 AS act, ${tag} AS tag FROM s JOIN users AS u ON u.id = s.userId WHERE s.at < ?1 AND ${keep}
      GROUP BY s.userId HAVING MAX(CASE WHEN s.act = 1 THEN s.at END) > COALESCE(MAX(CASE WHEN s.act = 0 THEN s.at END), '')`;
}

export interface Signal<Tag = number> {
  userId: string;
  at: string;
  act: number;
  tag: Tag;
}

// Every count of active users is a peak (Mr. Levine, 2026-11-20): the most people active at the same moment within its
// span (a day, a week), not the count at one moment, which misses everyone whose stretch began and ended in between.
// `windows` are [from, to) ISO times; `keep` picks whose signals count (by tag). Returns each window's peak.
export function peakActive<Tag>(signals: Signal<Tag>[], windows: [string, string][], keep: (tag: Tag) => boolean = () => true): number[] {
  const byUser = new Map<string, Signal<Tag>[]>();
  for (const signal of signals) {
    if (!keep(signal.tag)) continue;
    const list = byUser.get(signal.userId);
    if (list) list.push(signal);
    else byUser.set(signal.userId, [signal]);
  }
  // Each person's changes of state, as +1 (became active) and -1 (stopped), then everyone's in time order.
  const changes: [string, number][] = [];
  for (const list of byUser.values()) {
    list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.act - b.act));
    let on = false;
    for (const signal of list) {
      const now = signal.act === 1;
      if (now !== on) changes.push([signal.at, now ? 1 : -1]);
      on = now;
    }
  }
  changes.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
  return windows.map(([from, to]) => {
    let count = 0;
    let i = 0;
    for (; i < changes.length && changes[i][0] < from; i++) count += changes[i][1];
    let peak = count;
    for (; i < changes.length && changes[i][0] < to; i++) peak = Math.max(peak, (count += changes[i][1]));
    return peak;
  });
}

const ACTED = /createEvent|updateEvent|deleteEvent/;

// The same rule for a row already read: `failed` is a delivery error.
export function isActive(row: { direction: string; kind: string; status: string | null; actions: string | null; failed?: number | boolean | null }): boolean {
  if (row.direction === "in") return row.kind === "text" && ACTED.test(row.actions ?? "");
  if (row.kind === "notice") return row.actions === "connected";
  if (row.status !== "sent" || row.failed) return false;
  return (row.kind === "digest" && row.actions === "items") || row.kind === "reminder" || row.kind === "habit";
}
