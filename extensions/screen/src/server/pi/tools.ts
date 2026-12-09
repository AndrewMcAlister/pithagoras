import type { Chat } from "@pithagoras/extension-api/server";
import { takeScreenshotTool } from "./take-screenshot-tool";

/**
 * Screen's tools in a chat's pi, registered by the server half
 * (`portal.chats.extend`), so that they hold what it holds: the portal, and
 * where each chat's folder is. Settings → Tools is told the same
 * (`portal.tools.offer`), so the tool is listed there and can be switched off
 * for a chat like any other.
 */

/** A part of what a tool answers: its words for the model, or a picture for a model that sees pictures. */
export type ToolPart = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** What a tool answers: its words and its picture for the model, and `details` for the chat — the files it gave, and what the call found. */
export type ToolResult = { content: ToolPart[]; details: unknown };

/** One of the tools, as pi registers it, but made for no chat: `run` is its `execute`, given the chat it is called in. */
export interface ScreenTool {
  name: string;
  label: string;
  description: string;
  parameters: unknown;
  run(chat: Chat, params: any, signal?: AbortSignal): Promise<ToolResult>;
}

/** The tools there are: the screen, for a chat running on a machine that has one. */
export const screenTools = (): ScreenTool[] => [takeScreenshotTool];

/** Registers them in a chat's pi as it loads. */
export function registerTools(pi: any, chat: Chat): void {
  for (const { run, ...tool } of screenTools()) {
    pi.registerTool({ ...tool, execute: (_id: string, params: unknown, signal?: AbortSignal) => run(chat, params, signal) });
  }
}

/** What Settings → Tools is told of them: the tools there are now, whether a chat has had them or not. */
export const offeredTools = (): { name: string; description: string }[] => screenTools().map(({ name, description }) => ({ name, description }));
