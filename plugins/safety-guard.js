import { evaluateSafetyGuard } from "./rtk-utils.mjs";

const PLUGIN_ID = "studio-for-opencode.safety-guard";

function enforceGuard(toolName, args) {
  const verdict = evaluateSafetyGuard(toolName, args);
  if (!verdict.allowed) {
    throw new Error(verdict.reason);
  }
}

export async function server() {
  return {
    "tool.execute.before": async (input, output) => {
      enforceGuard(input?.tool, output?.args);
    },
  };
}

export async function setup(ctx) {
  if (ctx?.tool?.hook) {
    await ctx.tool.hook("execute.before", async (i) => {
      enforceGuard(i?.tool, i?.input);
    });
  }
}

export const id = PLUGIN_ID;
export default { id: PLUGIN_ID, server, setup };
