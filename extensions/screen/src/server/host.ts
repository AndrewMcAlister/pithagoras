import type { ServerPortal } from "@pithagoras/extension-api/server";

/**
 * The portal, for the parts of the tool that are given a chat and not the
 * portal. `chats.extend` hands a factory the chat's pi and the chat, and a
 * tool's call is handed the chat alone, so a screenshot's folder — the chat's
 * own — is asked of the portal kept here, as Media's pictures are.
 */
let held: ServerPortal | undefined;

/** Keeps the portal, as the portal calls the server half. */
export const setPortal = (portal: ServerPortal): void => void (held = portal);

/** The portal. There is no call to make without one: the server half is loaded by a portal or not at all. */
export function portal(): ServerPortal {
  if (!held) throw new Error("pithagoras-screen is not loaded by a portal");
  return held;
}
