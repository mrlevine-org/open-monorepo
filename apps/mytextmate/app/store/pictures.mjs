// Takes the App Store page's pictures of the app with its made-up data (`npm start`), at the sizes Apple asks for.
//   node store/pictures.mjs <folder>
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const folder = process.argv[2];
await mkdir(folder, { recursive: true });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
const tab = (page, name) => page.locator("ion-segment-button:visible, ion-tab-button:visible").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).click();
// 1320 x 2868 and 2064 x 2752 pixels.
const devices = [["iphone", 440, 956, 3], ["ipad", 1032, 1376, 2]];
await Promise.all(
  devices.map(async ([device, width, height, deviceScaleFactor]) => {
    const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor, reducedMotion: "reduce", isMobile: true, hasTouch: true })).newPage();
    page.setDefaultTimeout(15_000);
    await page.goto("http://localhost:8100/?ionic:mode=ios");
    await page.getByLabel("Phone number").pressSequentially("5555550123");
    await page.getByRole("button", { name: "Verify" }).click();
    await page.locator("ion-input-otp input").first().click();
    await page.keyboard.type("123456");
    await page.getByText("Dentist").first().waitFor();
    await page.addStyleTag({ content: ".offer { display: none !important; }" }); // the button to subscribe, off while everyone is free
    const take = async (name) => {
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${folder}/${device}-${name}.jpg`, type: "jpeg", quality: 95 });
    };
    await take("2-events");
    await tab(page, "Preview");
    await take("1-preview");
    await tab(page, "Preferences");
    await take("3-preferences");
  }),
);
await browser.close();
