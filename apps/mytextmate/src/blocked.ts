// Words MyTextMate never texts in a name or greeting: slurs and strong profanity (Mr. Levine, 2026-11-06, after a moved
// student's saved name held a slur). Carriers filter texts for them, so one could get the shared number blocked. Mild
// pet names ("Sexy", "Mommy", "Huzz") still work.
//
// Each word is read lowercase, with lookalikes as letters and repeats squeezed ("B!!!!TTcchhh" is "bitch", "niggaaa"
// is "niga"), and letters spelled out one by one ("f u c k") are read as a word, so a spelling meant to slip past a
// filter doesn't. Words are never joined, so two ordinary ones can't make a bad one ("Shi Thomas").

// Caught inside a longer word ("fuckface", "BigBitch").
const INSIDE = /fuck|cunt|bitch|fagot|slut|whore|shit|retard|trany|wetback|beaner|niglet/;
// Caught at a word's end, since real names start the same way ("Nigam", "Nigel", "Nigeria").
const ENDING = /nig(a|ah|uh|az|as)$|niger(s|z)?$/;
// Caught only as a whole word, since they hide inside ordinary names ("Hoang", "Spicer", "Coonan").
const WHOLE = new Set(["ho", "hoe", "hos", "fag", "fags", "spic", "spics", "kike", "kikes", "chink", "chinks", "dyke", "dykes", "coon", "coons", "nig", "nigs"]);

const LOOKALIKES: Record<string, string> = { "!": "i", "1": "i", "|": "i", "3": "e", "4": "a", "@": "a", "0": "o", "$": "s", "5": "s", "7": "t" };

// One word as letters only: punctuation around it dropped ("Ho!"), lookalikes inside it read as letters, repeats
// squeezed ("B!!!!TTcchhh" is "bitch").
function squeeze(word: string, keepRepeats = false): string {
  const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
  const letters = [...bare].map((char) => LOOKALIKES[char] ?? char).join("").replace(/[^a-z]/g, "");
  return keepRepeats ? letters : letters.replace(/(.)\1+/g, "$1");
}

// Invite codes (referral slice 1) are stricter than names: a code is MyTextMate's own text, forwarded to a friend, so
// it never reads as anything rude, sexual, violent or hateful, even mildly, anywhere inside it (Mr. Levine,
// 2026-11-10). Codes have no I, O, 0 or 1, so words with an I or O can't come up. Skipping too many costs nothing: a
// skipped code is just tried again.
const CODE_WORDS = ["fuc", "fuk", "fck", "cunt", "twat", "slut", "fag", "nig", "spic", "kike", "dyke", "jew", "gay", "kkk", "ass", "cum", "sex", "tit", "anal", "rape", "damn", "hell", "nude", "puss", "hoe", "wtf", "stfu", "milf", "suck", "hate", "kys", "dead", "die", "gun", "nazi", "sht", "crap", "turd", "pee", "poo", "butt", "boob", "barf", "uck"];

export function isBlockedCode(code: string): boolean {
  const letters = squeeze(code, true);
  return isBlocked(code) || CODE_WORDS.some((word) => letters.includes(word) || squeeze(code).includes(word));
}

export function isBlocked(text: string | null | undefined): boolean {
  if (!text) return false;
  const words: string[] = [];
  let spelled = "";
  for (const token of text.split(/\s+/)) {
    const word = squeeze(token);
    if (word.length === 1) spelled += word;
    else {
      if (spelled.length > 1) words.push(spelled.replace(/(.)\1+/g, "$1"));
      spelled = "";
      if (word) words.push(word);
    }
  }
  if (spelled.length > 1) words.push(spelled.replace(/(.)\1+/g, "$1"));
  // A whole word is checked as typed too, since squeezing can make a bad word a good one ("coon" is "con").
  const typed = text.split(/\s+/).map((token) => squeeze(token, true));
  return words.some((word) => INSIDE.test(word) || ENDING.test(word) || WHOLE.has(word)) || typed.some((word) => WHOLE.has(word));
}
