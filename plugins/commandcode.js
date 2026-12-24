import { createHash } from "node:crypto";

// UUIDv5, scoped to the OpenCode child session (never to the shared model or parent).
export function commandSessionId(sessionID) {
  const bytes = createHash("sha1")
    .update(Buffer.from("eee946e13be34f0080237dcff18a68b7", "hex"))
    .update(sessionID).digest();
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.subarray(0, 16).toString("hex");
  return [h.slice(0,8), h.slice(8,12), h.slice(12,16), h.slice(16,20), h.slice(20)].join("-");
}

export async function server() {
  return {
    "chat.headers": async ({ model, sessionID }, output) => {
      if (model.providerID === "commandcode" && sessionID) {
        output.headers["CommandCode-Session-Id"] = commandSessionId(sessionID);
      }
    },
  };
}

export const id = "studio-for-opencode.commandcode";
export default { id, server };
