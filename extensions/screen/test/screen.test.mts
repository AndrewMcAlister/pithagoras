import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import screen from "../src/server.ts";
import { forgetInterpreter, interpreter, interpreters } from "../src/server/python.ts";
import { scratch } from "../../../tests/helpers.mts";

/**
 * Screen's server half: the tool it puts in a chat, and what a call of it
 * captures and gives back. It is given a portal as the portal gives it one, with
 * the folder of each chat.
 *
 * A capture is the desktop of the machine running the tests, read by Python's
 * calls: the tests that take one are skipped where the machine is not Windows or
 * has no Python 3.9, and those that never capture run everywhere.
 */

const home = scratch("pithagoras-screen-");
mkdirSync(path.join(home, "a-chat"), { recursive: true });

/** A chat of the portal's, in a folder of its own here. */
const chat = { id: "a-chat", title: "A chat", workspace: path.join(home, "a-chat"), status: "idle" } as any;

/** What a chat's pi was given, by the tool's name. */
const registered = new Map<string, any>();
const pi = { registerTool: (tool: any) => void registered.set(tool.name, tool) };

let offered: { name: string; description: string }[] = [];
const portal = {
  tools: { offer: (tools: () => { name: string; description: string }[]) => void (offered = tools()) },
  chats: {
    extend: (factory: (pi: any, chat: any) => void) => factory(pi, chat),
    folder: (id: string) => path.join(home, id),
  },
};

screen(portal as any);

/** The tool as a chat's pi has it. */
const tool = (): any => registered.get("take_screenshot");

/** Whether this machine can capture at all: the Windows desktop, and a Python new enough to read it. */
const windows = process.platform === "win32";
const capturing = windows && (await interpreter()) !== null;
const noCapture = capturing ? false : windows ? "this machine has no Python 3.9 or newer" : "only a Windows machine has a desktop to capture";

/** Where a file the tool gave is, in the chat's folder, from the path the call gave it by. */
const saved = (rel: string): string => path.join(home, chat.id, ...rel.split("/"));

test("it offers take_screenshot to Settings → Tools, and registers it in a chat", () => {
  assert.deepEqual(
    offered.map((one) => one.name),
    ["take_screenshot"],
  );
  assert.match(offered[0].description, /screen of the machine this portal runs on/);
  assert.equal(tool().name, "take_screenshot");
  assert.equal(tool().label, "take screenshot");
  assert.equal(typeof tool().execute, "function");
});

test("its parameters are the displays, the part of the screen, and what to send of it", () => {
  const { type, properties, required } = tool().parameters;
  assert.equal(type, "object");
  assert.deepEqual(Object.keys(properties), ["monitor", "monitor_index", "region", "scale", "max_width", "include_image"]);
  assert.deepEqual(properties.monitor.enum, ["primary", "secondary", "all"]);
  assert.equal(properties.region.minItems, 4);
  assert.deepEqual([properties.scale.minimum, properties.scale.maximum], [0.05, 4]);
  // All of them have a default: a call with nothing to say captures the primary display as it is.
  assert.deepEqual(required, []);
});

test("a call captures the screen, keeps it in the chat's folder, and comes back with the picture", { skip: noCapture }, async () => {
  const result = await tool().execute("call-1", {});

  const [words, picture] = result.content;
  assert.equal(words.type, "text");
  assert.match(words.text, /^Screenshotted DISPLAY\d+: \d+×\d+ px, saved as screenshots\/pithagoras-screenshot-[\d-]+\.png \(\d+ KB\)\./);
  assert.match(words.text, /The picture is with this call/);

  assert.equal(picture.type, "image");
  assert.equal(picture.mimeType, "image/png");
  const bytes = Buffer.from(picture.data, "base64");
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "a PNG");
  // The size the PNG itself gives, which is the size the call says it is.
  assert.equal(bytes.readUInt32BE(16), result.details.width);
  assert.equal(bytes.readUInt32BE(20), result.details.height);

  const [file] = result.details.files;
  assert.match(file.path, /^screenshots\/pithagoras-screenshot-/);
  assert.equal(file.title, `The screen, ${result.details.width}×${result.details.height}`);
  assert.ok(existsSync(saved(file.path)), "the picture is in the chat's folder");
  assert.deepEqual(readFileSync(saved(file.path)), bytes, "the file is the picture that came with the call");
  assert.equal(result.details.bytes, bytes.length);
  assert.equal(result.details.monitorCount >= 1, true);
});

test("a call with a part of the screen and a size comes back as that part, that size", { skip: noCapture }, async () => {
  const result = await tool().execute("call-2", { region: [0, 0, 400, 300], scale: 0.25, include_image: false });

  assert.equal(result.content.length, 1, "no picture with the call");
  assert.equal(result.content[0].type, "text");
  assert.match(result.content[0].text, /include_image true/);
  assert.deepEqual([result.details.sourceWidth, result.details.sourceHeight], [400, 300]);
  assert.deepEqual([result.details.width, result.details.height], [100, 75]);
  assert.equal(result.details.scale, 0.25);
  assert.ok(existsSync(saved(result.details.files[0].path)));
});

test("a display that is not one of the three is refused, before anything is captured", async () => {
  await assert.rejects(
    () => tool().execute("call-3", { monitor: "third" }),
    /"third" is not a display to capture: it is primary, secondary, all/,
  );
});

test("a region that is not four pixels with a size is refused", async () => {
  await assert.rejects(() => tool().execute("call-4", { region: [0, 0, 100] }), /\[x, y, width, height\]/);
  await assert.rejects(() => tool().execute("call-5", { region: [0, 0, 100, 0] }), /more than 0 pixels/);
});

test("a machine that is not Windows has no desktop to capture", { skip: windows ? "this machine is Windows" : false }, async () => {
  await assert.rejects(() => tool().execute("call-6", {}), /and that machine is running Windows/);
});

test("PITHAGORAS_PYTHON names the interpreter the captures are run with, before the usual ones", () => {
  const had = process.env.PITHAGORAS_PYTHON;
  process.env.PITHAGORAS_PYTHON = "py -3.12";
  try {
    assert.deepEqual(interpreters()[0], { command: "py", args: ["-3.12"] });
    assert.ok(interpreters().length > 1, "and the usual ones are still there, after it");
  } finally {
    if (had === undefined) delete process.env.PITHAGORAS_PYTHON;
    else process.env.PITHAGORAS_PYTHON = had;
  }
});

test("an interpreter named that is nowhere is passed over for one that is there", async () => {
  const had = process.env.PITHAGORAS_PYTHON;
  process.env.PITHAGORAS_PYTHON = "no-python-by-this-name";
  forgetInterpreter();
  try {
    assert.notEqual((await interpreter())?.command, "no-python-by-this-name");
  } finally {
    if (had === undefined) delete process.env.PITHAGORAS_PYTHON;
    else process.env.PITHAGORAS_PYTHON = had;
    forgetInterpreter();
  }
});

