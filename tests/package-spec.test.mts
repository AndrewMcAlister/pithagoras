import { test } from "node:test";
import assert from "node:assert/strict";
import { isSpec } from "../core/server/src/package-spec.ts";

/**
 * A package spec, as Settings → Extensions gives one to `pi install`. Only the
 * shapes pi documents are let through, so that a typo fails before pi runs and
 * no flag or shell syntax reaches the CLI.
 *
 * A folder is the case that matters on Windows: Discover installs a shipped
 * extension by the folder the server names, which is `C:\…` there and `/…` in
 * the image, and a folder's name may hold a space.
 */

test("a spec of a shape pi documents is taken: npm with a version or a range, git, the web, and a folder", () => {
  for (const spec of [
    "npm:pkg@1.0.0",
    "npm:@scope/pkg@2.1.0",
    "npm:pkg@^1.0.0",
    "npm:@scope/pkg@>=0.2.0 <1",
    "npm:pi-example",
    "git:github.com/user/repo",
    "https://example.test/pkg.tgz",
    "./local/pkg",
    "../beside/pkg",
    "/abs/pkg",
  ]) {
    assert.equal(isSpec(spec), true, spec);
  }
});

test("a folder by its full path is taken, as Windows spells one and as the image does", () => {
  for (const spec of [
    "/opt/pithagoras/extensions/screen",
    "/srv/my extensions/screen",
    "C:\\work\\pithagoras\\extensions\\screen",
    "C:/work/pithagoras/extensions/screen",
    "C:\\Program Files\\pithagoras\\extensions\\screen",
    "\\\\share\\extensions\\screen",
  ]) {
    assert.equal(isSpec(spec), true, spec);
  }
});

test("a folder given short of its full path is turned away: pi would read it from wherever it runs", () => {
  // A drive with nothing after it is a bad path rather than a folder's; `\\share` is absolute to Windows, so what pi
  // makes of either is pi's to say.
  for (const spec of ["extensions/screen", "screen", "..\\extensions\\screen", "C:"]) {
    assert.equal(isSpec(spec), false, spec);
  }
});

test("no flag, shell syntax or line break is taken, whatever it is dressed as", () => {
  for (const spec of [
    "--registry=https://registry.example.test",
    "-g",
    "pkg",
    "ftp://host/pkg",
    "npm:",
    "npm:pkg --registry=x",
    "npm:a;rm",
    "npm:a\nb",
    "npm:pkg@^1 --registry=x",
    "$(id)",
    "./--registry=x",
    "C:\\work\\ext\nrm",
    "/opt/ext\0",
  ]) {
    assert.equal(isSpec(spec), false, JSON.stringify(spec));
  }
});

test("a spec is a string, and only a string", () => {
  for (const spec of [42, null, undefined, {}, ["npm:pkg@1.0.0"], true]) {
    assert.equal(isSpec(spec), false, JSON.stringify(spec));
  }
});
