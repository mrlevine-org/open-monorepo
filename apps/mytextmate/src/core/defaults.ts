// What a user's settings are when they never chose. Defaults live here, not in users' rows: a row holds only what the
// user chose, so changing a default here reaches everyone who never chose, as data shows what works (Mr. Levine,
// 2026-10-30). The greeting's default goes by the send time (see opener in format.ts).
export const DEFAULT_SEND_TIME = "08:00"; // "HH:mm", local
export const DEFAULT_TIME_ZONE = "America/New_York";
export const DEFAULT_LOOK_AHEAD_DAYS = 7;
export const DEFAULT_SKIP_DAYS: number[] = []; // 0 = Sunday
// 6 items is legacy's default, which 76% of partner-school students keep (decided 2026-10-29).
export const DEFAULT_MAX_ITEMS = 6;
export const DEFAULT_SHOW_CLASS = true;
