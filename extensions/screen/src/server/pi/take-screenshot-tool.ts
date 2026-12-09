import { readFileSync } from "node:fs";
import path from "node:path";
import type { Chat } from "@pithagoras/extension-api/server";
import { capture, ScreenError, type Monitor } from "../capture";
import { portal } from "../host";
import { boolean, integer, list, number, object, text } from "./schema";
import type { ScreenTool } from "./tools";

/**
 * The screen of the machine the portal runs on, in front of the agent.
 *
 * A person can show the agent a picture; this is the agent looking for itself:
 * what the desktop has on it now, which is the only way it can read a window it
 * cannot reach any other way — a dialog, a page an application drew, the state a
 * step left a program in. It is the Windows desktop of the portal's own machine
 * (capture.ts says why the calls are Python's), so it is the person's screen and
 * nobody else's.
 *
 * The picture goes to two places at once. To the chat: saved in the chat's own
 * folder and named in the result's `details.files` as any tool's pictures are,
 * so that it is drawn under the call, opens in the viewer and goes with the chat
 * when the chat is exported. And to the model: as an image part of the tool's
 * result, which pi carries to a model that takes pictures. Nothing of the pixels
 * is in the words of the result, so a model that cannot see one still gets a line
 * saying what was captured, and where it is.
 */

/** Where in the chat's folder the screenshots go: a folder of their own, so that a chat's files are not all pictures of the screen. */
const FOLDER = "screenshots";

const MONITORS: readonly Monitor[] = ["primary", "secondary", "all"];

/** The display's name without the device path Windows puts before it: `DISPLAY1`, not `\\.\DISPLAY1`. */
const displayOf = (monitor: string): string => monitor.replace(/^\\+\.\\+/, "");

/** A weight as a person reads one: `412 KB`, `2.4 MB`. */
const weight = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** The display the call asked for. A name that is not one is refused, saying the ones there are. */
function monitorOf(value: unknown): Monitor {
  if (value === undefined || value === null) return "primary";
  if (!MONITORS.includes(value as Monitor)) throw new ScreenError(`"${String(value)}" is not a display to capture: it is ${MONITORS.join(", ")}`);
  return value as Monitor;
}

/** The part of the desktop the call asked for, `[x, y, width, height]`, or nothing for as much of the display as there is. */
function regionOf(value: unknown): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  const given = Array.isArray(value) ? value.map(Number) : [];
  if (given.length !== 4 || !given.every(Number.isFinite)) throw new ScreenError("region is a part of the desktop as [x, y, width, height], in pixels");
  const [, , width, height] = given;
  if (width <= 0 || height <= 0) throw new ScreenError("a region's width and height are more than 0 pixels");
  return given;
}

export const takeScreenshotTool: ScreenTool = {
  name: "take_screenshot",
  label: "take screenshot",
  description:
    "Take a picture of the screen of the machine this portal runs on (Windows) and look at it: whatever is on the person's desktop now, as one picture. " +
    "The picture comes back with this call for you to read — on-screen text, buttons, dialogs, what a step left a program showing — and is saved in the " +
    "chat's folder as well, so the person sees it too. Use `monitor` to pick a display, `region` to read one part of the screen closely, and `scale` below " +
    "1 when only the layout matters and less should be sent. It shows the screen, not what is behind it: for what a program printed, read its output; for " +
    "what is in a file, read the file.",
  parameters: object(
    {
      monitor: text("Which display to capture: the primary one, the first secondary one, or every monitor side by side as one wide picture", MONITORS),
      monitor_index: integer("An exact display, by its 0-based index, instead of `monitor`: 0 is the first", { minimum: 0 }),
      region: list(integer("A pixel"), {
        minItems: 4,
        maxItems: 4,
        description: "A part of the desktop to keep instead of a whole display, in absolute desktop pixels: [x, y, width, height]",
      }),
      scale: number("What the picture's size is multiplied by: 0.5 halves it, sending a quarter of the pixels. 1 keeps every pixel", {
        minimum: 0.05,
        maximum: 4,
        default: 1,
      }),
      max_width: integer("The widest the picture may be, in pixels: a wider capture is scaled down to it. 0 keeps it as it is", { minimum: 0, default: 0 }),
      include_image: boolean("Whether the picture comes back with this call for you to look at (the default), or only its file is made"),
    },
    ["monitor", "monitor_index", "region", "scale", "max_width", "include_image"],
  ),
  run: async (chat: Chat, params: any, signal?: AbortSignal) => {
    const monitor = monitorOf(params?.monitor);
    const region = regionOf(params?.region);
    const scale = Number.isFinite(Number(params?.scale)) ? Math.min(4, Math.max(0.05, Number(params?.scale))) : 1;
    const maxWidth = Number.isFinite(Number(params?.max_width)) ? Math.max(0, Math.round(Number(params?.max_width))) : 0;
    const index = Number.isInteger(Number(params?.monitor_index)) ? Number(params?.monitor_index) : undefined;
    const attach = params?.include_image !== false;

    const shot = await capture({ outDir: path.join(portal().chats.folder(chat.id), FOLDER), monitor, index, region, scale, maxWidth, signal });

    // As the page reaches it: the path a file under a call is given, inside the chat's folder.
    const rel = `${FOLDER}/${shot.fileName}`;
    const of = region ? `the screen, from ${region[0]},${region[1]}` : displayOf(shot.monitor);
    const said = `Screenshotted ${of}: ${shot.width}×${shot.height} px, saved as ${rel} (${weight(shot.bytes)}).`;
    const hint = attach ? " The picture is with this call: read it." : " It is not with this call: call again with include_image true to see it.";
    return {
      content: [
        { type: "text", text: said + hint },
        ...(attach ? [{ type: "image" as const, data: readFileSync(shot.path).toString("base64"), mimeType: shot.mime }] : []),
      ],
      details: {
        files: [{ path: rel, title: `The screen, ${shot.width}×${shot.height}` }],
        monitor: displayOf(shot.monitor),
        monitorCount: shot.monitorCount,
        width: shot.width,
        height: shot.height,
        sourceWidth: shot.sourceWidth,
        sourceHeight: shot.sourceHeight,
        scale: shot.scale,
        bytes: shot.bytes,
        capturedAt: shot.capturedAt,
      },
    };
  },
};

