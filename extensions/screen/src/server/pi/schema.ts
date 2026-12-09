/**
 * The parameters of Screen's tools, as JSON schemas: a server half is plain Node
 * and has no `typebox` of pi's to write them with (as Media's tools are written:
 * see extensions/media/src/server/pi/schema.ts).
 */

/** A text parameter, with the values it may have when it has only some. */
export const text = (description: string, values?: readonly string[]) => ({
  type: "string",
  ...(values ? { enum: [...values] } : {}),
  description,
});

/** A number parameter, with what else the schema says of it: a minimum, a maximum, its default. */
export const number = (description: string, more: Record<string, unknown> = {}) => ({ type: "number", description, ...more });

/** A whole-number parameter, with what else the schema says of it. */
export const integer = (description: string, more: Record<string, unknown> = {}) => ({ type: "integer", description, ...more });

/** A yes-or-no parameter. */
export const boolean = (description: string) => ({ type: "boolean", description });

/** A list of `items`, with what else the schema says of it. */
export const list = (items: unknown, more: { minItems: number; maxItems: number; description: string }) => ({ type: "array", items, ...more });

/** The parameters, all of them required but those named `optional`. */
export const object = (properties: Record<string, unknown>, optional: string[] = []) => ({
  type: "object",
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
  properties,
});
