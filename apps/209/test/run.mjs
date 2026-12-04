// Runs test/run.ps1 with whichever PowerShell is installed: pwsh on GitHub's runners, Windows PowerShell on Mr. Levine's PC.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./run.ps1", import.meta.url));
for (const shell of ["pwsh", "powershell"]) {
  const run = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { stdio: "inherit" });
  if (!run.error) process.exit(run.status ?? 1);
}
console.error("No PowerShell found (tried pwsh, powershell).");
process.exit(1);
