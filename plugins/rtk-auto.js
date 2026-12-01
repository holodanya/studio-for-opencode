import { DEFAULT_RTK_PATH, rewriteCommandForRtk } from "./rtk-utils.mjs";

const PLUGIN_ID = "studio-for-opencode.rtk-auto";

function resolveRtkPath() {
  if (process.env.OPENCODE_STUDIO_RTK_PATH) return process.env.OPENCODE_STUDIO_RTK_PATH;
  if (DEFAULT_RTK_PATH) return DEFAULT_RTK_PATH;
  return "rtk";
}

function maybeRewriteArgs(toolName, args) {
  if (!args || typeof args !== "object") return;
  const t = String(toolName || "").toLowerCase();
  if (t !== "bash" && !t.endsWith("_bash") && t !== "shell") return;
  if (typeof args.command !== "string") return;
  if (process.env.OPENCODE_STUDIO_DISABLE_RTK === "1") return;
  args.command = rewriteCommandForRtk(args.command, resolveRtkPath());
}

export async function server() {
  return {
    "tool.execute.before": async (input, output) => {
      maybeRewriteArgs(input?.tool, output?.args);
    },
  };
}

export async function setup(ctx) {
  if (ctx?.tool?.hook) {
    await ctx.tool.hook("execute.before", async (i) => {
      maybeRewriteArgs(i?.tool, i?.input);
    });
  }
}

export const id = PLUGIN_ID;
export default { id: PLUGIN_ID, server, setup };
