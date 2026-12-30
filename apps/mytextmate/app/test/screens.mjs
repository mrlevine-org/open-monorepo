// Opens the app with its made-up data in a real browser, tries what each screen is for, and checks each against WCAG
// 2.1 AA with axe-core. Does it all twice: Ionic draws its parts one way on iPhones and another everywhere else.
//   node test/screens.mjs [address] [folder for pictures]
// CHROME can name a browser; without it, the computer's own Chrome is used.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const [address = "http://localhost:8100", pictures] = process.argv.slice(2);
const axe = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
const failures = [];
let mode;

// Runs one walk through the app in its own window. `look` checks the screen as it stands.
async function walk(who, viewport, steps) {
  const name = `${mode}-${who}`;
  const page = await (await browser.newContext({ viewport, reducedMotion: "reduce" })).newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => failures.push(`${name}: ${error.message}`));
  page.on("console", (message) => message.type() === "error" && failures.push(`${name}: ${message.text()}`));
  const look = async (screen) => {
    await page.waitForTimeout(500);
    if (pictures) await page.screenshot({ path: `${pictures}/${name}-${screen}.png` });
    if (!(await page.evaluate("!!window.axe"))) await page.evaluate(axe);
    const { violations } = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }));
    for (const { id, nodes } of violations) for (const node of nodes) failures.push(`${name} ${screen}: ${id} at ${node.target.flat().join(" ")}: ${node.any[0]?.message ?? node.all[0]?.message ?? node.none[0]?.message}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) failures.push(`${name} ${screen}: ${wide}px wider than the screen`);
    // An iPhone zooms in on a box whose letters are under 16px, at any text size, so this looks at a small one.
    const small = await page.evaluate(() => {
      document.documentElement.style.fontSize = "14px";
      const sizes = [...document.querySelectorAll("input:not([type=checkbox], [type=radio], [type=hidden]), textarea")].map((box) => parseFloat(getComputedStyle(box).fontSize));
      document.documentElement.style.fontSize = "";
      return sizes.filter((size) => size < 16);
    });
    if (small.length) failures.push(`${name} ${screen}: an iPhone zooms in on boxes with ${small.join(", ")}px letters`);
  };
  const expect = async (what, locator) => locator.waitFor().catch(() => failures.push(`${name}: missing ${what}`));
  try {
    await steps(page, look, expect);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    if (pictures) await page.screenshot({ path: `${pictures}/${name}-stuck.png` });
  }
  await page.context().close();
}

async function signIn(page, phone, look) {
  await page.goto(`${address}/?ionic:mode=${mode}`);
  await page.getByRole("heading", { name: "Log In" }).waitFor();
  await look?.("login");
  await page.getByLabel("Phone number").pressSequentially(phone);
  await page.getByRole("button", { name: "Verify" }).click();
  await page.getByText("Enter the 6-digit code").waitFor();
  await look?.("code");
  await page.locator("ion-input-otp input").first().click();
  await page.keyboard.type("123456");
}

const tab = (page, name) => page.locator("ion-segment-button:visible, ion-tab-button:visible").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).click();
const phone = { width: 390, height: 844 };

for (mode of ["md", "ios"]) {
  await Promise.all([
    walk("student", phone, async (page, look, expect) => {
      await signIn(page, "5555550123", look);
      await expect("their events", page.getByText("Dentist"));
      await look("events");
      await page.getByRole("button", { name: /Add/ }).click();
      await page.getByLabel("Event Name:").locator("visible=true").fill("Turn in form");
      await expect("a saved change", page.getByText("Saved", { exact: true }));
      await look("event-open");
      await page.getByLabel("Event Date:").locator("visible=true").fill("");
      await expect("a to-do", page.getByText("To do", { exact: true }).first());
      await tab(page, "Preview");
      const row = page.getByRole("checkbox", { name: /Turn in form/ });
      await expect("the new to-do in the preview", row);
      await row.click();
      await expect("a finished event", page.locator('[role=checkbox][aria-checked="true"]'));
      await look("preview");
      await tab(page, "Preferences");
      await look("preferences");
      await page.getByLabel("Greeting").press("Enter");
      await page.getByRole("radio", { name: "Howdy" }).click();
      await look("greeting");
      await page.getByRole("button", { name: "OK" }).click();
      await tab(page, "Preview");
      await expect("the new greeting", page.getByText(/^Howdy Sam/));
    }),
    walk("account", phone, async (page, look, expect) => {
      await signIn(page, "5555550123");
      await tab(page, "Account");
      await expect("their number", page.getByText("(555) 555-0123"));
      await look("profile");
      for (const [name, heading] of [["School", "My School"], ["Calendars", "My Calendars"], ["Subscription", "Subscribe"], ["Phone", "My Phone Number"]]) {
        await tab(page, name);
        await expect(heading, page.getByRole("heading", { name: heading }));
        await look(name.toLowerCase());
      }
      await tab(page, "Subscription");
      await page.getByRole("button", { name: "Subscribe", exact: true }).click();
      await expect("a subscription", page.getByText("Your subscription is active."));
      await look("subscribed");
      await page.getByRole("button", { name: "Change or Cancel" }).click();
      await expect("a canceled one", page.getByRole("heading", { name: "Subscribe" }));
      await look("canceled");
      await tab(page, "Profile");
      await page.getByRole("button", { name: "Delete Account" }).click();
      await page.getByRole("alertdialog").waitFor();
      await look("delete");
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete Account" }).click();
      await expect("the way back in", page.getByRole("heading", { name: "Log In" }));
    }),
    walk("new", phone, async (page, look, expect) => {
      await signIn(page, "5555550100");
      await page.getByText("Example University").click();
      await expect("calendars next", page.getByRole("heading", { name: "My Calendars" }));
      await page.getByRole("button", { name: /Add/ }).click();
      await page.getByLabel("URL:").locator("visible=true").fill("https://example.com/a.ics");
      await expect("a saved calendar", page.getByText("From example.com."));
      await look("calendar-open");
      await tab(page, "Home");
      await expect("their Canvas work", page.getByText("Essay 2 draft"));
    }),
    walk("setup", phone, async (page, look, expect) => {
      const next = (name = "Next") => page.getByRole("button", { name, exact: true }).click();
      const at = (heading) => page.getByRole("heading", { name: heading }).waitFor();
      await page.goto(`${address}/start?ionic:mode=${mode}`);
      await at("What slips your mind?");
      await next();
      await expect("a nudge to pick", page.getByText("Pick at least one."));
      for (const kind of ["Schoolwork", "Appointments"]) await page.getByRole("checkbox", { name: kind }).click();
      await look("start-1");
      await next();
      await at("Let's fill your list");
      await next();
      await expect("a nudge to add something", page.getByText("Add one thing first"));
      await look("start-2");
      const day = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      for (const [title, date] of [["History essay", day(3)], ["Dentist", day(20)]]) {
        await page.getByLabel("What:").fill(title);
        await page.getByLabel("Date (if it has one):").fill(date);
        await page.getByRole("button", { name: "Add it" }).click();
        await expect(title, page.getByRole("listitem").filter({ hasText: title }));
      }
      await page.getByRole("button", { name: "Connect Canvas" }).click();
      await page.getByText("Example University").waitFor();
      await look("start-2-canvas");
      await page.getByText("Example University").click();
      await expect("their Canvas", page.getByText("4 things from Canvas"));
      await page.getByRole("button", { name: "Connect a calendar" }).click();
      await look("start-2-calendar");
      await page.getByRole("button", { name: "Not now" }).click();
      await look("start-2-filled");
      await next();
      await at("When should your list come?");
      await look("start-3");
      await page.getByRole("radio", { name: /8:00 PM/ }).click();
      await next();
      await at("How far ahead should it look?");
      await look("start-4");
      await next("Show me my list");
      await at("Here's your list");
      await expect("their essay in the text", page.getByText("History essay"));
      await expect("their Canvas work in the text", page.getByText("Essay 2 draft"));
      await expect("what comes later", page.getByText("Coming later"));
      await look("start-5");
      await next("Text me this every day");
      await at("Where should we text it?");
      await look("start-6");
      await page.getByLabel("Phone number").pressSequentially("5555550177");
      await page.getByRole("button", { name: "Verify" }).click();
      await page.locator("ion-input-otp input").first().click();
      await page.keyboard.type("123456");
      await at("Your list is ready");
      await look("start-7");
      await page.getByRole("button", { name: "Subscribe", exact: true }).click();
      await at("You're all set!");
      await look("start-done");
      await page.getByText("See my list").click();
      await expect("their events", page.getByText("Dentist"));
    }),
    walk("wide", { width: 1280, height: 800 }, async (page, look, expect) => {
      await signIn(page, "5555550123");
      await expect("their events", page.getByText("Dentist"));
      await look("events");
      await tab(page, "Preview");
      await page.getByRole("checkbox").first().waitFor();
      await look("preview");
    }),
  ]);
}
await browser.close();
if (failures.length) {
  console.error([...new Set(failures)].join("\n"));
  process.exit(1);
}
console.log("Every screen works and meets WCAG 2.1 AA.");
