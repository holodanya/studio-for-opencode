import test from "node:test";
import assert from "node:assert/strict";
import { changedAssignments, subagentProviders } from "../src/lib/subagentProviders.ts";

test("provider choices preserve nested model IDs and omit offline or unsupported models", () => {
  const models = {
    good: { id: "org/model:thinking", name: "Example" },
    unknown: { id: "local", name: "Local" },
    retired: { id: "old", status: "deprecated" },
    image: { id: "image", capabilities: { toolcall: false } },
  };
  const providers = subagentProviders({
    connected: ["nano-gpt"], default: {},
    all: [{ id: "nano-gpt", name: "NanoGPT", models }, { id: "other", name: "Other", models }],
  });
  assert.deepEqual(providers.flatMap(p => p.models.map(m => m.key)),
    ["nano-gpt/org/model:thinking", "nano-gpt/local"]);
});

test("bulk assignment skips unchanged, unselected and unrecognized roles", () => {
  const roles = [
    { id: "coder", model: "go/flash" }, { id: "researcher", model: "go/flash" },
    { id: "tester", model: "other/model" }, { id: "reviewer", model: "offline/model" },
  ];
  const model = "other/model";
  assert.deepEqual(changedAssignments(roles, { coder: model, researcher: model, tester: model, invalid: model }),
    [{ id: "coder", model }, { id: "researcher", model }]);
});
