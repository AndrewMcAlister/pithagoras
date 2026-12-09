/**
 * Builds Screen's server half (src/server.ts) into server.js, beside its
 * package.json, its packages left to be imported where it runs. The portal's own
 * `npm run build` runs this, so a checkout and the image build it the same way;
 * what it makes is not kept in git.
 *
 * It is a package of one half: no browser half, no stylesheet, and nothing from
 * npm of its own. So this does not go through `buildExtension`, which builds
 * `src/client.tsx` first and would have nothing to build here; it makes
 * server.js the way that does, with the same options, so that the halves of the
 * repository are bundled alike. What goes with the package and is not built —
 * py/screenshot.py — is found beside server.js where it runs (see
 * src/server/capture.ts).
 */
import path from "node:path";
import { build } from "esbuild";

const HERE = import.meta.dirname;

await build({
  entryPoints: [path.join(HERE, "src", "server.ts")],
  outfile: path.join(HERE, "server.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  packages: "external",
  legalComments: "eof",
  logLevel: "warning",
});
console.log("pithagoras-screen: built server.js");
