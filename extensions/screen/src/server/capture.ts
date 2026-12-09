import { execFile } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { interpreter } from "./python";

const started = promisify(execFile);

/**
 * One capture of the screen, by the engine in py/screenshot.py: the file it wrote, and of what.
 *
 * The capture itself is Python's, run as a command (see that file, and why it is
 * not PowerShell's or Node's). What this does is what a server half can: find
 * the interpreter, name the folder in the chat the picture belongs in, ask for
 * the part of the screen wanted, and believe the engine only as far as the file
 * it says it wrote.
 */

/** A screen that could not be captured, with what to say about it: the engine's own words, or the reason there were none. */
export class ScreenError extends Error {}

/** How long one capture may take before it is given up on. A screen is read in well under a second; this is for a machine that is stuck. */
const TIMEOUT_MS = 20_000;

/** How much the engine may print before it is cut off: one line of JSON is all it is asked for. */
const MAX_SAID = 1 << 20;

/** Which display: the primary one, the first secondary one, or every monitor as one wide picture. */
export type Monitor = "primary" | "secondary" | "all";

export interface CaptureRequest {
  /** The folder the PNG is written to, which is the chat's own (see pi/take-screenshot-tool.ts). Made when it is not there. */
  outDir: string;
  monitor?: Monitor;
  /** An exact display, by its index from `list_monitors`, instead of `monitor`. */
  index?: number;
  /** A part of the desktop instead of a whole display: `[x, y, width, height]`, in absolute desktop pixels. */
  region?: number[];
  /** What the capture's size is multiplied by, from 0.05 to 4. */
  scale?: number;
  /** The widest the picture may be, in pixels: a wider capture is scaled down to it. 0 for no cap. */
  maxWidth?: number;
  /** Stops the capture: the engine is ended, and the call fails as one that was stopped. */
  signal?: AbortSignal;
}

/** What the engine wrote, as it says it: see py/screenshot.py. */
export interface CaptureResult {
  /** Where the PNG is, absolutely. */
  path: string;
  fileName: string;
  mime: string;
  width: number;
  height: number;
  /** Of the display, or of the region, before any scaling: what the screen really has. */
  sourceWidth: number;
  sourceHeight: number;
  /** What the size was multiplied by: `scale`, or less where `maxWidth` cut it further. */
  scale: number;
  /** The display's name as Windows has it: `\\.\DISPLAY1`. */
  monitor: string;
  monitorCount: number;
  bytes: number;
  capturedAt: string;
}

/**
 * Where the engine is. Built, this module is server.js at the package's root and
 * the engine is in py/ beside it; run from its source, as the tests do, it is two
 * folders down. An installed package keeps its own files, so one of these is
 * where it is, and a package with the engine missing says so rather than
 * capturing nothing.
 */
export function engine(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const above of [[], [".."], ["..", ".."]]) {
    const at = path.join(here, ...above, "py", "screenshot.py");
    if (existsSync(at)) return at;
  }
  throw new ScreenError("The capture engine (py/screenshot.py) is missing from the extension's folder");
}

/** The engine's own words for a failed capture, or the machine's, when the engine never got to say any. */
function why(error: unknown): string {
  const failed = error as { name?: string; code?: string; killed?: boolean; signal?: string; stderr?: string; message?: string };
  if (failed?.name === "AbortError") return "the call was stopped before the screen was read";
  if (failed?.code === "ENOENT") return "Python could not be started: neither py nor python is on the PATH";
  if (failed?.killed || failed?.signal === "SIGTERM") return `the capture took longer than ${TIMEOUT_MS / 1000} seconds`;
  const said = String(failed?.stderr ?? "")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .pop();
  if (said) return said.replace(/^take_screenshot:\s*/, "");
  return failed?.message ?? String(error);
}

/**
 * Takes one capture, and answers with what the engine said of it once the file
 * it names is really there: a picture the chat will draw and the model will be
 * shown is one the portal can read.
 */
export async function capture(request: CaptureRequest): Promise<CaptureResult> {
  if (process.platform !== "win32") {
    throw new ScreenError(`The screen can be captured on the machine the portal runs on, and that machine is running Windows: this one is ${process.platform}.`);
  }
  const python = await interpreter();
  if (!python) {
    throw new ScreenError(
      "take_screenshot needs Python 3.9 or newer on the PATH of the machine the portal runs on (or the one PITHAGORAS_PYTHON names), and found none",
    );
  }

  mkdirSync(request.outDir, { recursive: true });
  const args = [engine(), "--json", "--out-dir", request.outDir];
  if (request.monitor) args.push("--monitor", request.monitor);
  if (typeof request.index === "number") args.push("--index", String(request.index));
  if (request.region?.length === 4) args.push("--region", request.region.map((value) => Math.round(value)).join(","));
  if (typeof request.scale === "number") args.push("--scale", String(request.scale));
  if (typeof request.maxWidth === "number" && request.maxWidth > 0) args.push("--max-width", String(request.maxWidth));

  let stdout: string;
  try {
    ({ stdout } = await started(python.command, [...python.args, ...args], {
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_SAID,
      windowsHide: true,
      ...(request.signal ? { signal: request.signal } : {}),
    }));
  } catch (error) {
    throw new ScreenError(why(error));
  }

  const said = String(stdout)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .pop();
  let result: CaptureResult;
  try {
    result = JSON.parse(said ?? "");
  } catch {
    throw new ScreenError(`the capture engine said something that is not a capture: ${String(said).slice(0, 300)}`);
  }
  if (typeof result?.path !== "string" || !existsSync(result.path)) {
    throw new ScreenError("the capture engine said it wrote a picture, and there is none where it said");
  }
  if (!(statSync(result.path).size > 0)) throw new ScreenError("the capture engine wrote an empty picture");
  return result;
}
