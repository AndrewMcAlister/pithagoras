import path from "node:path";
import semver from "semver";

/**
 * A package as pi is given it: its spec, the one `pi install` and `pi remove` take.
 *
 * It reaches the CLI as a single argument, never a shell string, but only the
 * shapes pi documents are let through, so a typo fails fast and nothing odd
 * reaches execFile: `npm:pkg@1.0.0`, `git:github.com/user/repo`, `https://…`, or
 * the path of a folder of this machine's.
 *
 * A folder is pi's to read from where it runs, so the portal hands it a full
 * path — the one a shipped extension is installed by, and what Settings →
 * Extensions → Discover sends — and Windows spells one with a drive letter or a
 * server's name. A folder's name may hold a space; the CLI takes it as the one
 * argument it is, so a space is only a character.
 *
 * In a module of its own, so that the rule is read where it is tested, without
 * the router's own imports.
 */

/** The shapes pi knows by a prefix, and a path of `/`-paths: a folder given relative to where a chat runs. */
const SPEC_RE = /^(npm:|git:|https:\/\/|\.{0,2}\/)[\w@./:+-]+$/;

/** An npm package within a range of versions, as an extension that requires it says it: `npm:<name>@^1.0.0` (see install-plan.ts). */
const inRange = (spec: string) => {
  const match = /^npm:((?:@[\w.~-]+\/)?[\w.~-]+)@(.+)$/.exec(spec);
  return !!match && semver.validRange(match[2]) !== null;
};

/** A folder by its full path, however this machine spells one: `/opt/ext`, `C:\work\ext`, `\\share\ext`. */
const aFolder = (spec: string): boolean =>
  (path.win32.isAbsolute(spec) || path.posix.isAbsolute(spec)) && !/[\0\r\n]/.test(spec);

/** Whether `spec` is one pi takes: a package's, from npm, git or the web, or a folder of this machine's by its full path. */
export const isSpec = (spec: unknown): spec is string =>
  typeof spec === "string" && (SPEC_RE.test(spec) || inRange(spec) || aFolder(spec));
