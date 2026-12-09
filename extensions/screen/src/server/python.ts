import { execFile } from "node:child_process";
import { promisify } from "node:util";

const started = promisify(execFile);

/**
 * A Python interpreter the capture engine may be run with, and what it is
 * started with: on Windows `py -3` is the launcher, not an interpreter, and it
 * is the one place Python is certain to be when it was installed with the
 * launcher at all.
 */
export interface Interpreter {
  command: string;
  args: string[];
}

/** What the engine needs: a modern `ctypes`, `zlib` and f-strings are all it uses. Older than this is not supported. */
const OLDEST = { major: 3, minor: 9 };

/**
 * What `PITHAGORAS_PYTHON` names, when anything does: the interpreter the engine
 * is run with, for a machine whose `python` on the PATH is not the one wanted —
 * a virtual environment, or a launcher of another name. It is a command line,
 * split on spaces, so `py -3.12` and `C:\Python312\python.exe` both go in as
 * they are written.
 */
function configured(): Interpreter[] {
  const named = process.env.PITHAGORAS_PYTHON?.trim();
  if (!named) return [];
  const [command, ...args] = named.split(/\s+/);
  return command ? [{ command, args }] : [];
}

/** The interpreters the engine may be run with: the named one first, then the ones a machine of this kind usually has. */
export function interpreters(): Interpreter[] {
  const usual: Interpreter[] =
    process.platform === "win32"
      ? [
          { command: "py", args: ["-3"] },
          { command: "python", args: [] },
          { command: "python3", args: [] },
        ]
      : [
          { command: "python3", args: [] },
          { command: "python", args: [] },
        ];
  return [...configured(), ...usual];
}

/** What was found: an interpreter, none at all, or `undefined` while nobody has looked. */
let found: Interpreter | null | undefined;

/**
 * The first of `interpreters()` that runs and is new enough, looked for once and
 * kept: each look is a process started, and a tool that runs often would pay for
 * it on every call. Null when this machine has none — a Windows desktop without
 * Python cannot be captured — and the tool says so where it was called.
 */
export async function interpreter(): Promise<Interpreter | null> {
  if (found !== undefined) return found;
  found = null;
  for (const candidate of interpreters()) {
    try {
      const { stdout } = await started(candidate.command, [...candidate.args, "-c", "import sys;print('%d.%d' % sys.version_info[:2])"], {
        timeout: 10_000,
        windowsHide: true,
      });
      const [major, minor] = String(stdout).trim().split(".").map(Number);
      const newEnough = major > OLDEST.major || (major === OLDEST.major && minor >= OLDEST.minor);
      if (newEnough) {
        found = candidate;
        break;
      }
    } catch {
      // Not there, or not a Python that runs: the next one.
    }
  }
  return found;
}

/** Forgets what was found. For a test that answers for PITHAGORAS_PYTHON after a look was already made. */
export const forgetInterpreter = (): void => void (found = undefined);
