import type { ServerPortal } from "@pithagoras/extension-api/server";
import { setPortal } from "./server/host";
import { offeredTools, registerTools } from "./server/pi/tools";

/**
 * Screen's server half: the agent's `take_screenshot` tool in each chat, which
 * captures the desktop of the machine the portal runs on and puts it in front of
 * the model and in the chat (see server/pi/take-screenshot-tool.ts).
 *
 * There is nothing else to it — no routes, no page, nothing kept — because the
 * picture belongs to the chat that asked for it: it is written into the chat's
 * folder and goes with the chat when the chat does. Nothing here needs to be
 * stopped, so the half gives the portal no stop function.
 */
export default function screen(portal: ServerPortal): void {
  setPortal(portal);
  portal.tools.offer(offeredTools);
  portal.chats.extend(registerTools);
}
