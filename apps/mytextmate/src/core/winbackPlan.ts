export type Touch = {
  campaign: string;
  season: string;
  number: 1 | 2 | 3;
  wording: string;
  at: Date;
  refused?: boolean;
};

export type Person = {
  optedOut: boolean;
  active: boolean;
  lastReplyAt: Date | null;
  touches: Touch[];
};

export type ActivePerson = Person & { activeAt: Date[] };

export type StopReason = "said STOP" | "active" | "number refused" | "replied" | "season done" | "2 seasons done";

export type NextTouch = { due: 1 | 2 | 3 } | { waitUntil: Date } | { stop: StopReason };

export type CampaignResult = {
  campaign: string;
  wording: string;
  people: number;
  texts: number;
  refused: number;
  replied: number;
  stopped: number;
  wonBack: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_4_MS = 4 * DAY_MS;
const DAY_11_MS = 11 * DAY_MS;
const WON_BACK_MS = 14 * DAY_MS;

export function nextTouch(person: Person, { season }: { campaign: string; season: string }, now: Date): NextTouch {
  if (person.optedOut) return { stop: "said STOP" };
  if (person.active) return { stop: "active" };
  if (person.touches.some((touch) => touch.refused)) return { stop: "number refused" };

  const inSeason = person.touches.filter((touch) => touch.season === season);
  const first = inSeason.length
    ? inSeason.reduce((earliest, touch) => (touch.at.getTime() < earliest.at.getTime() ? touch : earliest))
    : null;

  if (first && person.lastReplyAt && person.lastReplyAt.getTime() > first.at.getTime()) return { stop: "replied" };
  if (inSeason.length >= 3) return { stop: "season done" };
  if (!inSeason.length) {
    const seasons = new Set(person.touches.map((touch) => touch.season));
    if (seasons.size >= 2) return { stop: "2 seasons done" };
    return { due: 1 };
  }

  const next = (inSeason.length + 1) as 1 | 2 | 3;
  const dueAt = new Date(first!.at.getTime() + (next === 2 ? DAY_4_MS : DAY_11_MS));
  if (now.getTime() >= dueAt.getTime()) return { due: next };
  return { waitUntil: dueAt };
}

type Row = {
  campaign: string;
  wording: string;
  people: Set<Person>;
  texts: number;
  refused: Set<Person>;
  replied: Set<Person>;
  stopped: Set<Person>;
  wonBack: Set<Person>;
};

export function results(people: ActivePerson[]): CampaignResult[] {
  const rows = new Map<string, Row>();
  for (const person of people) {
    for (const touch of person.touches) {
      const key = `${touch.campaign}\u0000${touch.wording}`;
      let row = rows.get(key);
      if (!row) {
        row = {
          campaign: touch.campaign,
          wording: touch.wording,
          people: new Set(),
          texts: 0,
          refused: new Set(),
          replied: new Set(),
          stopped: new Set(),
          wonBack: new Set(),
        };
        rows.set(key, row);
      }
      row.people.add(person);
      row.texts++;
      if (touch.refused) row.refused.add(person);
      if (person.optedOut) row.stopped.add(person);
      const from = touch.at.getTime();
      const until = from + WON_BACK_MS;
      if (person.lastReplyAt && person.lastReplyAt.getTime() > from && person.lastReplyAt.getTime() <= until) {
        row.replied.add(person);
      }
      if (person.activeAt.some((at) => at.getTime() > from && at.getTime() <= until)) row.wonBack.add(person);
    }
  }
  return [...rows.values()].map((row) => ({
    campaign: row.campaign,
    wording: row.wording,
    people: row.people.size,
    texts: row.texts,
    refused: row.refused.size,
    replied: row.replied.size,
    stopped: row.stopped.size,
    wonBack: row.wonBack.size,
  }));
}
