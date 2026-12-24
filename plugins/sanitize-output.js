const PLUGIN_ID = "studio-for-opencode.sanitize-output";

/**
 * Strips NUL bytes (\u0000) from strings and nested tool/message payloads.
 * Strict API validators (e.g. Venice AI Zod schema) reject the entire request
 * with HTTP 400 "String must not contain null bytes" if any tool output
 * (such as raw HID/binary stdout) contains a NUL character.
 */
export function stripNullBytesFromString(value) {
  if (typeof value !== "string" || !value.includes("\u0000")) return value;
  return value.replace(/\u0000/g, "");
}

export function sanitizePayloadInPlace(obj, seen = new WeakSet()) {
  if (!obj || typeof obj !== "object") return obj;
  if (seen.has(obj)) return obj;
  seen.add(obj);

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const item = obj[i];
      if (typeof item === "string") {
        if (item.includes("\u0000")) obj[i] = item.replace(/\u0000/g, "");
      } else if (item && typeof item === "object") {
        sanitizePayloadInPlace(item, seen);
      }
    }
    return obj;
  }

  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (typeof val === "string") {
      if (val.includes("\u0000")) obj[key] = val.replace(/\u0000/g, "");
    } else if (val && typeof val === "object") {
      sanitizePayloadInPlace(val, seen);
    }
  }
  return obj;
}

export async function server() {
  return {
    "tool.execute.after": async (_input, output) => {
      if (!output || typeof output !== "object") return;
      if (typeof output.output === "string") {
        output.output = stripNullBytesFromString(output.output);
      }
      if (typeof output.title === "string") {
        output.title = stripNullBytesFromString(output.title);
      }
      if (output.metadata && typeof output.metadata === "object") {
        sanitizePayloadInPlace(output.metadata);
      }
    },
    "experimental.chat.messages.transform": async (_input, output) => {
      if (!output || !Array.isArray(output.messages)) return;
      sanitizePayloadInPlace(output.messages);
    },
  };
}

export async function setup(ctx) {
  if (ctx?.tool?.hook) {
    await ctx.tool.hook("execute.after", async (_i, o) => {
      if (o && typeof o === "object") sanitizePayloadInPlace(o);
    });
  }
}

export const id = PLUGIN_ID;
export default { id: PLUGIN_ID, server, setup };
