// Dates travel as local times in the person's own zone ("2027-01-05T23:59"), so a phone set to another zone still shows
// and edits the time they'll be texted. Formatting reads them as UTC to leave them as they are.

const pad = (n: number) => String(n).padStart(2, "0");
const asDate = (local: string) => new Date(`${local.slice(0, 16)}Z`);

export function nowIn(timeZone: string): string {
  return new Date().toLocaleString("sv-SE", { timeZone }).slice(0, 16).replace(" ", "T");
}

export function addDays(local: string, days: number): string {
  const date = asDate(local);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 16);
}

// "Tue, Jan 5, 11:59 PM"
export function formatDue(local: string | null, allDay = false): string {
  if (!local) return "To do";
  if (allDay) return asDate(local).toLocaleString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  return asDate(local).toLocaleString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// "Jan 15"
export function formatDay(day: string): string {
  return asDate(`${day}T00:00`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });
}

export function weekday(local: string): number {
  return asDate(local).getUTCDay();
}

// "7:00 AM"
export function formatTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? "AM" : "PM"}`;
}

// "(555) 555-0100", as it's typed
export function formatPhone(digits: string): string {
  if (digits.length < 4) return digits;
  if (digits.length < 7) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export function phoneDigits(typed: string): string {
  return typed.replace(/\D/g, "").replace(/^1/, "").slice(0, 10);
}
