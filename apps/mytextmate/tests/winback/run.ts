// Checks the win-back plan (src/core/winbackPlan.ts): who is due for which text, who we stop texting and why, and how
// each campaign and wording did. Plain functions only, no database or sending.
//   npm run test:winback

import { nextTouch, results, type ActivePerson, type Person, type Touch } from "../../src/core/winbackPlan.ts";

const at = (iso: string) => new Date(iso);
const touch = (
  campaign: string,
  season: string,
  number: 1 | 2 | 3,
  wording: string,
  when: string,
  refused = false,
): Touch => ({
  campaign,
  season,
  number,
  wording,
  at: at(when),
  ...(refused ? { refused: true } : {}),
});
const person = (fields: Partial<Person> = {}): Person => ({
  optedOut: false,
  active: false,
  lastReplyAt: null,
  touches: [],
  ...fields,
});
const plan = (who: Person, target: { campaign: string; season: string }, now: string) => {
  const next = nextTouch(who, target, at(now));
  return "waitUntil" in next ? { waitUntil: next.waitUntil.toISOString() } : next;
};

const FALL = { campaign: "fall", season: "2026-fall" };
const WINTER = { campaign: "winter", season: "2026-winter" };
const SPRING = { campaign: "spring", season: "2027-spring" };

const seasonDone = [
  touch("fall", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z"),
  touch("fall", "2026-fall", 2, "hello", "2026-10-05T12:00:00Z"),
  touch("fall", "2026-fall", 3, "hello", "2026-10-12T12:00:00Z"),
];
const twoSeasons = [
  touch("fall", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z"),
  touch("winter", "2026-winter", 1, "hello", "2027-01-01T12:00:00Z"),
];

const cases: { name: string; run: () => unknown; expect: unknown }[] = [
  // Stop reasons, each one alone and in the order they're checked.
  {
    name: "saying STOP stops first, before being active, a refused number, a reply, or a finished season",
    run: () =>
      plan(
        person({
          optedOut: true,
          active: true,
          lastReplyAt: at("2026-10-02T12:00:00Z"),
          touches: [touch("fall", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z", true), ...seasonDone],
        }),
        FALL,
        "2026-10-20T12:00:00Z",
      ),
    expect: { stop: "said STOP" },
  },
  {
    name: "being active stops before a refused number, a reply, or a finished season",
    run: () =>
      plan(
        person({
          active: true,
          lastReplyAt: at("2026-10-02T12:00:00Z"),
          touches: [touch("fall", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z", true), ...seasonDone],
        }),
        FALL,
        "2026-10-20T12:00:00Z",
      ),
    expect: { stop: "active" },
  },
  {
    name: "a refused number stops before a reply or a finished season, even from another season",
    run: () =>
      plan(
        person({
          lastReplyAt: at("2026-10-02T12:00:00Z"),
          touches: [touch("winter", "2026-winter", 1, "hello", "2026-09-01T12:00:00Z", true), ...seasonDone],
        }),
        FALL,
        "2026-10-20T12:00:00Z",
      ),
    expect: { stop: "number refused" },
  },
  {
    name: "a reply after this season's first text stops before a finished season",
    run: () =>
      plan(
        person({ lastReplyAt: at("2026-10-02T12:00:00Z"), touches: seasonDone }),
        FALL,
        "2026-10-20T12:00:00Z",
      ),
    expect: { stop: "replied" },
  },
  {
    name: "a reply before this season's first text does not stop it",
    run: () =>
      plan(
        person({ lastReplyAt: at("2026-09-30T12:00:00Z"), touches: seasonDone }),
        WINTER,
        "2026-10-20T12:00:00Z",
      ),
    expect: { due: 1 },
  },
  {
    name: "all 3 texts sent stops the season",
    run: () => plan(person({ touches: seasonDone }), FALL, "2026-10-20T12:00:00Z"),
    expect: { stop: "season done" },
  },
  {
    name: "starting a third season stops after two seasons",
    run: () => plan(person({ touches: twoSeasons }), SPRING, "2027-04-01T12:00:00Z"),
    expect: { stop: "2 seasons done" },
  },

  // Days 4 and 11 count from the season's first text, exactly 4 and 11 times 24 hours.
  {
    name: "text 2 is due exactly 4 days after the season's first text",
    run: () => {
      const who = person({ touches: [touch("fall", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z")] });
      return [
        plan(who, FALL, "2026-10-05T11:59:59.999Z"),
        plan(who, FALL, "2026-10-05T12:00:00.000Z"),
      ];
    },
    expect: [{ waitUntil: "2026-10-05T12:00:00.000Z" }, { due: 2 }],
  },
  {
    name: "text 3 is due exactly 11 days after the season's first text",
    run: () => {
      const who = person({
        touches: [
          touch("fall", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z"),
          touch("fall", "2026-fall", 2, "hello", "2026-10-05T12:00:00Z"),
        ],
      });
      return [
        plan(who, FALL, "2026-10-12T11:59:59.999Z"),
        plan(who, FALL, "2026-10-12T12:00:00.000Z"),
      ];
    },
    expect: [{ waitUntil: "2026-10-12T12:00:00.000Z" }, { due: 3 }],
  },

  // A second season gets its own 3 texts, and a third is refused.
  {
    name: "a second season starts at text 1 even after the first season sent all 3",
    run: () => plan(person({ touches: seasonDone }), WINTER, "2027-01-01T12:00:00Z"),
    expect: { due: 1 },
  },
  {
    name: "a third season is refused once two seasons have been sent",
    run: () => plan(person({ touches: [...seasonDone, ...twoSeasons.slice(1)] }), SPRING, "2027-04-01T12:00:00Z"),
    expect: { stop: "2 seasons done" },
  },

  // Two campaigns in one season are one season, with only 3 texts total.
  {
    name: "two campaigns in one season share its days and its 3 texts",
    run: () => {
      const one = person({ touches: [touch("quiet", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z")] });
      const two = person({
        touches: [
          touch("quiet", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z"),
          touch("lost", "2026-fall", 2, "other", "2026-10-05T12:00:00Z"),
        ],
      });
      const three = person({
        touches: [
          touch("quiet", "2026-fall", 1, "hello", "2026-10-01T12:00:00Z"),
          touch("lost", "2026-fall", 2, "other", "2026-10-05T12:00:00Z"),
          touch("quiet", "2026-fall", 3, "hello", "2026-10-12T12:00:00Z"),
        ],
      });
      return [
        plan(one, { campaign: "lost", season: "2026-fall" }, "2026-10-05T11:59:59.999Z"),
        plan(one, { campaign: "lost", season: "2026-fall" }, "2026-10-05T12:00:00.000Z"),
        plan(two, { campaign: "quiet", season: "2026-fall" }, "2026-10-12T12:00:00.000Z"),
        plan(three, { campaign: "lost", season: "2026-fall" }, "2026-10-20T12:00:00Z"),
      ];
    },
    expect: [
      { waitUntil: "2026-10-05T12:00:00.000Z" },
      { due: 2 },
      { due: 3 },
      { stop: "season done" },
    ],
  },

  // How each campaign and wording did.
  {
    name: "results gives a row per campaign and wording, counting each person once",
    run: () => {
      const people: ActivePerson[] = [
        {
          ...person({
            lastReplyAt: at("2026-01-03T12:00:00Z"),
            touches: [
              touch("fall", "2026-fall", 1, "hello", "2026-01-01T12:00:00Z"),
              touch("fall", "2026-fall", 2, "hello", "2026-01-05T12:00:00Z"),
              touch("fall", "2026-fall", 3, "other", "2026-01-20T12:00:00Z"),
            ],
          }),
          activeAt: [at("2026-01-10T12:00:00Z")],
        },
        {
          ...person({
            optedOut: true,
            lastReplyAt: at("2026-02-10T12:00:00Z"),
            touches: [
              touch("fall", "2026-fall", 1, "hello", "2026-01-01T12:00:00Z", true),
              touch("fall", "2026-fall", 3, "other", "2026-01-20T12:00:00Z"),
            ],
          }),
          activeAt: [at("2026-02-10T12:00:00Z")],
        },
        {
          ...person({
            lastReplyAt: at("2026-02-01T12:00:00Z"),
            touches: [touch("fall", "2026-fall", 3, "other", "2026-01-20T12:00:00Z")],
          }),
          activeAt: [at("2026-02-01T12:00:00Z")],
        },
      ];
      return results(people);
    },
    expect: [
      { campaign: "fall", wording: "hello", people: 2, texts: 3, refused: 1, replied: 1, stopped: 1, wonBack: 1 },
      { campaign: "fall", wording: "other", people: 3, texts: 3, refused: 0, replied: 1, stopped: 1, wonBack: 1 },
    ],
  },
];

let failed = 0;
for (const testCase of cases) {
  const actual = JSON.stringify(testCase.run());
  const ok = actual === JSON.stringify(testCase.expect);
  if (!ok) failed++;
  console.log(`${ok ? "pass" : "FAIL"}  ${testCase.name}${ok ? "" : `: got ${actual}`}`);
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
