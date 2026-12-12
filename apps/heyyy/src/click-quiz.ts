// heyyy's click quiz (ADR 0014), modeled on Claude's: 2 to 4 options, each a short label with a one-line
// description, one tagged Recommended, then an Other box to type in, and Send. Plain radio buttons in a form,
// so it works with a keyboard, a screen reader and no JavaScript. The start quiz uses it (#169); so will requests (#171).
import { escape } from "./page.ts";

export interface Option {
  label: string;
  description: string;
  recommended: boolean;
}

export interface ClickQuiz {
  action: string;
  question: string;
  // "1 of 3", read out as part of the question.
  step?: string;
  options: Option[];
  hidden?: Record<string, string>;
  otherLabel: string;
  otherPlaceholder: string;
  maxOther: number;
  // Checkboxes instead of radio buttons: the owner can pick several (#202).
  multi?: boolean;
  // Up to this many photos can go with the answer (ADR 0023).
  photos?: number;
}

// The form posts `choice` (the picked option's words, once per pick) and `other` (what was typed). On a one-answer
// quiz typing wins; on a several-answer quiz both count. See answerFrom.
// Sending the words, not a number, means a page that's out of date still sends what the owner saw.
export function clickQuiz(quiz: ClickQuiz): string {
  const hidden = Object.entries(quiz.hidden ?? {})
    .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`)
    .join("\n");
  const step = quiz.step ? `<span class="step">${escape(quiz.step)}</span> ` : "";
  const options = quiz.options
    .map(
      (option, i) => `<label class="option"><input type="${quiz.multi ? "checkbox" : "radio"}" name="choice" value="${escape(option.label)}"><span class="number" aria-hidden="true">${i + 1}.</span><span><span class="option-label">${escape(option.label)}</span>${
        option.recommended ? ` <span class="tag">Recommended</span>` : ""
      }<span class="option-description">${escape(option.description)}</span></span></label>`,
    )
    .join("\n");
  const photos = quiz.photos
    ? `<div class="photos"><label for="quiz-photos" class="option-label">Photos <span class="muted">(optional, up to ${quiz.photos})</span></label>
<input id="quiz-photos" name="photo" type="file" accept="image/jpeg,image/png,image/webp" multiple data-max="${quiz.photos}" aria-describedby="quiz-photos-status">
<p id="quiz-photos-status" class="muted" role="status" aria-live="polite"></p></div>
${PHOTO_SCRIPT}`
    : "";
  return `<form method="post" action="${escape(quiz.action)}" class="quiz"${quiz.photos ? ` enctype="multipart/form-data"` : ""}>
${hidden}
<fieldset>
<legend>${step}${escape(quiz.question)}${quiz.multi ? ` <span class="pick-any">Pick all that fit.</span>` : ""}</legend>
${options}
<div class="option other"><span class="number" aria-hidden="true">${quiz.options.length + 1}.</span><span><label for="quiz-other" class="option-label">${escape(quiz.otherLabel)}</label>
<input id="quiz-other" name="other" type="text" maxlength="${quiz.maxOther}" placeholder="${escape(quiz.otherPlaceholder)}" autocomplete="off"></span></div>
</fieldset>
${photos}<button type="submit">Send</button>
</form>
${QUIZ_SCRIPT}`;
}

// Typing in Other clears the picked option, and picking an option clears Other, so what's showing is what's sent.
// Without this script the server's rule still holds: anything typed wins.
const QUIZ_SCRIPT = `<script>
for (const quiz of document.querySelectorAll(".quiz")) {
  const other = quiz.querySelector("[name=other]");
  other.addEventListener("input", () => {
    if (other.value.trim()) for (const radio of quiz.querySelectorAll("[name=choice][type=radio]")) radio.checked = false;
  });
  quiz.addEventListener("change", (event) => {
    if (event.target.name === "choice" && event.target.type === "radio") other.value = "";
  });
}
</script>`;

// Shrinks photos on the owner's phone before they're sent: at most 1,400 px on the long side, the most a site keeps, as JPEG. Drawing a
// photo again also leaves its location and camera data behind. heyyy strips those again on arrival, so a phone
// without this script is just slower.
const PHOTO_SCRIPT = `<script>
for (const input of document.querySelectorAll("[name=photo][data-max]")) {
  const form = input.form;
  const status = document.getElementById(input.getAttribute("aria-describedby"));
  const max = Number(input.dataset.max);
  let ready = false;
  input.addEventListener("change", () => {
    const n = input.files.length;
    status.textContent = n > max ? "Pick up to " + max + " photos." : n ? n + (n === 1 ? " photo" : " photos") + " picked." : "";
  });
  form.addEventListener("submit", async (event) => {
    if (input.files.length > max) {
      event.preventDefault();
      status.textContent = "Pick up to " + max + " photos.";
      return input.focus();
    }
    if (ready || !input.files.length || !window.DataTransfer || !window.createImageBitmap) return;
    event.preventDefault();
    status.textContent = "Getting your photos ready…";
    try {
      const shrunk = new DataTransfer();
      for (const file of input.files) {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
        shrunk.items.add(new File([blob], file.name.replace(/\\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" }));
      }
      input.files = shrunk.files;
    } catch {
      // Sends them as they are; heyyy still cleans them.
    }
    ready = true;
    status.textContent = "Sending…";
    form.requestSubmit(event.submitter);
  });
}
</script>`;

// What the owner answered. One answer: what they typed, else the option they picked. Several: every option they
// picked, then what they typed, in one line. Nothing at all is null. Either way it's the owner's own words to heyyy,
// so a picked option is trusted no more than typing.
export function answerFrom(form: FormData, max: number, multi = false): string | null {
  const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
  const typed = clean(form.get("other"));
  const picked = form.getAll("choice").map(clean).filter(Boolean);
  const parts = multi ? [...new Set([...picked, typed].filter(Boolean))] : [typed || picked[0] || ""].filter(Boolean);
  return parts.length ? parts.join(", ").slice(0, max) : null;
}

// Options from the AI, made safe to show: 2 to 4 with labels, no repeats, exactly one recommended and listed first.
export function cleanOptions(raw: unknown): Option[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const options: Option[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { label, description, recommended } = item as Record<string, unknown>;
    const cleanLabel = typeof label === "string" ? label.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    if (!cleanLabel || seen.has(cleanLabel.toLowerCase())) continue;
    seen.add(cleanLabel.toLowerCase());
    const cleanDescription = typeof description === "string" ? description.replace(/\s+/g, " ").trim().slice(0, 140) : "";
    options.push({ label: cleanLabel, description: cleanDescription, recommended: recommended === true });
    if (options.length === 4) break;
  }
  if (options.length < 2) return null;
  const pick = Math.max(0, options.findIndex((option) => option.recommended));
  const ordered = [options[pick], ...options.filter((_, i) => i !== pick)];
  return ordered.map((option, i) => ({ ...option, recommended: i === 0 }));
}
