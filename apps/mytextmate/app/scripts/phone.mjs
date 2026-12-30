// Makes the iPhone or Android project around the built app (#1339), new each time from Capacitor's own template, so none
// of it is kept here. What's ours is below and in assets/.
//   node scripts/phone.mjs ios|android <build number>
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const VERSION = "3.0.0"; // what people see in the stores; the last one was 2.1.2
const LINKS = "app.mytextmate.com"; // whose /open links open the app
const [platform, build] = process.argv.slice(2);
if (!["ios", "android"].includes(platform) || !/^[1-9]\d*$/.test(build ?? "")) throw new Error("Say ios or android, then a build number.");
if (existsSync(platform)) throw new Error(`${platform}/ is already here. Delete it first.`);

const run = (...command) => execFileSync("npx", command, { stdio: "inherit" });
// Changes the template, and stops if a new Capacitor moved what we change.
const change = (file, ...changes) => {
  let text = readFileSync(file, "utf8");
  for (const [from, to] of changes) {
    if (!text.includes(from)) throw new Error(`${file} has no "${from}"`);
    text = text.replaceAll(from, to);
  }
  writeFileSync(file, text);
};

run("cap", "add", platform);
run("--yes", "@capacitor/assets@4.0.0", "generate", `--${platform}`);

if (platform === "ios") {
  const app = "ios/App/App";
  writeFileSync(
    `${app}/App.entitlements`,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.developer.associated-domains</key>
	<array>
		<string>applinks:${LINKS}</string>
	</array>
</dict>
</plist>
`,
  );
  change("ios/App/App.xcodeproj/project.pbxproj", ["MARKETING_VERSION = 1.0;", `MARKETING_VERSION = ${VERSION};`], ["CURRENT_PROJECT_VERSION = 1;", `CURRENT_PROJECT_VERSION = ${build};\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n\t\t\t\tDEVELOPMENT_TEAM = 9U58W265QT;`]);
  // Everything it sends goes over ordinary HTTPS, which Apple doesn't need papers for.
  change(`${app}/Info.plist`, ["<key>LSRequiresIPhoneOS</key>", "<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n\t<key>LSRequiresIPhoneOS</key>"]);
} else {
  change("android/app/build.gradle", ["versionCode 1\n", `versionCode ${build}\n`], ['versionName "1.0"', `versionName "${VERSION}"`]);
  // Signing in stays on the phone: it isn't copied to Google's backups.
  change("android/app/src/main/AndroidManifest.xml", ['android:allowBackup="true"', 'android:allowBackup="false"'], [
    "</intent-filter>",
    `</intent-filter>

            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${LINKS}" android:pathPrefix="/open/" />
            </intent-filter>`,
  ]);
}
