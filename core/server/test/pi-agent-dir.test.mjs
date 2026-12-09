import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Where the portal writes pi's files, and where pi reads them: one folder, or a
 * provider saved in Settings sits in a models.json pi never opens — it is not in
 * a chat's model menu, and the setup assistant waits for a first model that
 * never comes.
 *
 * pi finds its folder from the account's home (`~/.pi/agent`), not from `$HOME`,
 * which Windows does not set. The portal used to fall back to a fixed
 * `/data/home`, which on Windows is another folder altogether (resolved on the
 * drive it was started from), so the two disagreed there and nowhere else.
 *
 * Asked of both in a process of their own: the environment is what is under
 * test, and the modules read it as they load.
 */
const server = fileURLToPath(new URL("../", import.meta.url));

/** pi's folder as the portal has it, and as pi itself has it, under `env`. */
function folders(env) {
  const script = `
    const { piAgentDir } = await import("./dist/pi-settings.js");
    const pi = await import("@earendil-works/pi-coding-agent");
    process.stdout.write(JSON.stringify({ portal: piAgentDir(), pi: pi.getAgentDir() }));
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: server, env, encoding: "utf8" });
  return JSON.parse(out);
}

/** The environment as the server would have it, less the folder it might be told to use. */
function environment() {
  const env = { ...process.env };
  delete env.PI_CODING_AGENT_DIR;
  return env;
}

test("without a folder named, the portal keeps pi's files where pi reads them — also where HOME is not set, as on Windows", () => {
  const env = environment();
  delete env.HOME;
  const found = folders(env);
  assert.equal(found.portal, found.pi, "the portal and pi would read two different models.json");
});

test("a PI_CODING_AGENT_DIR is the folder both use", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pithagoras-agent-dir-"));
  try {
    const found = folders({ ...environment(), PI_CODING_AGENT_DIR: dir });
    assert.equal(path.resolve(found.portal), path.resolve(dir));
    assert.equal(path.resolve(found.pi), path.resolve(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
