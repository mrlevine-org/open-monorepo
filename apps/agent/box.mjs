// The locked box a model works in: no internet beyond the proxy, no keys, and it can't change the checkout's own git folder,
// so nothing it leaves there runs outside the box later.
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

export const HARNESS = 'opencode run --format json --auto "$(cat /prompt.md)"';

// BOX=none runs without Docker, for trying the scripts themselves.
export function makeBox({ name, work, out }) {
  return (command, { network = "none", folder = "", limit = 10 } = {}) => {
    const options = { encoding: "utf8", maxBuffer: 1e9, timeout: limit * 60_000, killSignal: "SIGKILL" };
    if (process.env.BOX === "none") return spawnSync("sh", ["-c", command], { ...options, cwd: join(work, folder) });
    const id = `box-${name}-${Date.now()}`;
    const run = spawnSync("docker", ["run", "--rm", "--name", id, "--network", network, "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "6g", "--pids-limit", "1000",
      "-u", `${process.getuid()}:${process.getgid()}`, "-e", "HOME=/tmp", "-e", "GIT_OPTIONAL_LOCKS=0", "-e", "OPENCODE_CONFIG=/agent/opencode.json", "-e", "OPENCODE_DISABLE_MODELS_FETCH=1", "-e", "OPENCODE_DISABLE_AUTOUPDATE=1",
      "-v", `${work}:/work`, "-v", `${work}/.git:/work/.git:ro`, "-v", `${resolve(import.meta.dirname)}:/agent:ro`, "-v", `${out}/prompt.md:/prompt.md:ro`, "-w", join("/work", folder), "agent-box", "sh", "-c", command], options);
    spawnSync("docker", ["kill", id], { stdio: "ignore" });
    return run;
  };
}

export const eventsOf = (run) => (run.stdout ?? "").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
