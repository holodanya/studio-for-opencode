import assert from "node:assert/strict";
import test from "node:test";
import {
  DANGEROUS_TOOLS,
  TOOLS_RESET_MARKER_LOAD_FAILED_MESSAGE,
  TOOLS_RESET_MARKER_SAVE_FAILED_MESSAGE,
  TOOLS_RESET_UNSAFE_MESSAGE,
  TOOLS_RESET_UNVERIFIED_MESSAGE,
  ToolsResetCoordinator,
  buildResetToolsMap,
  hasFalseTools,
  makeToolsResetKey,
  planToolsTransport,
} from "../src/lib/chatToolsReset.ts";

interface FakeState {
  marker: boolean;
  safe: boolean;
  failSave: boolean;
  failLoad: boolean;
  failSafety: boolean;
  loads: number;
  saves: number;
  safetyChecks: number;
}

function newState(overrides: Partial<FakeState> = {}): FakeState {
  return {
    marker: false,
    safe: true,
    failSave: false,
    failLoad: false,
    failSafety: false,
    loads: 0,
    saves: 0,
    safetyChecks: 0,
    ...overrides,
  };
}

function fakeTransport(state: FakeState) {
  return {
    loadAppliedMarker: async () => {
      state.loads += 1;
      if (state.failLoad) throw new Error("marker store offline");
      return state.marker;
    },
    saveAppliedMarker: async () => {
      state.saves += 1;
      if (state.failSave) throw new Error("marker store offline");
      state.marker = true;
    },
    checkResetSafe: async () => {
      state.safetyChecks += 1;
      if (state.failSafety) throw new Error("safety endpoint offline");
      return state.safe;
    },
  };
}

/**
 * Minimal model of OpenCode 1.19.6 session.permission semantics: a non-empty tools map
 * REPLACES the whole map; undefined/{} is a no-op. This is the "fake session engine" we
 * assert transitions against.
 */
class FakeSessionEngine {
  permission: Record<string, boolean> = {};
  sent: Array<{ agent: string; tools: Record<string, boolean> | undefined }> = [];

  prompt(agent: string | undefined, tools: Record<string, boolean> | undefined): void {
    this.sent.push({ agent: agent ?? "", tools });
    if (tools && Object.keys(tools).length > 0) {
      this.permission = { ...tools };
    }
  }

  denies(): string[] {
    return Object.keys(this.permission)
      .filter((key) => this.permission[key] === false)
      .sort();
  }
}

type ToolAction = "allow" | "deny" | "ask";

interface FakePermissionRule {
  permission: string;
  pattern?: string;
  action: ToolAction;
}

function patternMatches(pattern: string | undefined, value: string): boolean {
  if (!pattern || pattern === "*") return true;
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp("^" + escaped.replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
  return regex.test(value);
}

/**
 * Models OpenCode 1.19.6 effective permissions: agent rules, then global rules, then
 * the session map appended LAST (last match wins). A session `read: true` therefore
 * outranks a custom-agent `read: deny` and the default `read *.env -> ask`; an unknown,
 * non-wildcard sentinel key matches no tool/path and changes nothing.
 */
class FakeEffectiveEvaluator {
  readonly agentRules: FakePermissionRule[];
  readonly globalRules: FakePermissionRule[];

  constructor(agentRules: FakePermissionRule[] = [], globalRules: FakePermissionRule[] = []) {
    this.agentRules = agentRules;
    this.globalRules = globalRules;
  }

  evaluate(tool: string, path: string, session: Record<string, boolean>): ToolAction {
    const sessionRules: FakePermissionRule[] = Object.entries(session).map(
      ([permission, allowed]) => ({ permission, action: allowed ? "allow" : "deny" })
    );
    const rules = [...this.agentRules, ...this.globalRules, ...sessionRules];
    for (let index = rules.length - 1; index >= 0; index -= 1) {
      const rule = rules[index];
      if (
        (rule.permission === tool || rule.permission === "*") &&
        patternMatches(rule.pattern, path)
      ) {
        return rule.action;
      }
    }
    return "ask";
  }
}

/** Children inherit only explicit parent denies; sentinel allow entries are filtered out. */
function inheritedChildDenies(parent: Record<string, boolean>): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(parent).filter(([, allowed]) => allowed === false)
  );
}

const identity = { machine: "local", directory: "/proj/x", sessionId: "ses_1" };

test("planToolsTransport: clean all and orchestrator emit no tools map", () => {
  assert.deepEqual(
    planToolsTransport({ isOrchestrator: false, tools: undefined, markerApplied: false }),
    { kind: "none" }
  );
  // Orchestrator never forwards even a hostile false map.
  assert.deepEqual(
    planToolsTransport({ isOrchestrator: true, tools: { edit: false }, markerApplied: false }),
    { kind: "none" }
  );
});

test("planToolsTransport: false maps forward and arm the marker", () => {
  const plan = planToolsTransport({
    isOrchestrator: false,
    tools: { edit: false, bash: false },
    markerApplied: false,
  });
  assert.deepEqual(plan, {
    kind: "forward",
    tools: { edit: false, bash: false },
    armsMarker: true,
  });
});

test("planToolsTransport: true-only raw map forwards only when never filtered", () => {
  assert.deepEqual(
    planToolsTransport({ isOrchestrator: false, tools: { read: true }, markerApplied: false }),
    { kind: "forward", tools: { read: true }, armsMarker: false }
  );
  assert.deepEqual(
    planToolsTransport({ isOrchestrator: false, tools: { read: true }, markerApplied: true }),
    { kind: "reset" }
  );
});

test("planToolsTransport: unrestricted prompt after marker becomes a reset", () => {
  assert.deepEqual(
    planToolsTransport({ isOrchestrator: false, tools: undefined, markerApplied: true }),
    { kind: "reset" }
  );
  assert.deepEqual(
    planToolsTransport({ isOrchestrator: true, tools: { edit: false }, markerApplied: true }),
    { kind: "reset" }
  );
});

test("reset map is exactly one non-wildcard unknown-tool sentinel", () => {
  const map = buildResetToolsMap();
  assert.deepEqual(map, { __opencode_studio_reset__: true });
  assert.equal(Object.keys(map).length, 1, "one sentinel key is a real non-empty replacement");
  assert.equal(
    Object.values(map).every((value) => value === true),
    true,
    "must never contain false entries"
  );
  assert.equal(
    Object.keys(map).some((key) => key.includes("*")),
    false,
    "sentinel must not be a wildcard permission"
  );
  const realTools = [
    ...DANGEROUS_TOOLS,
    "read",
    "glob",
    "grep",
    "list",
    "lsp",
    "webfetch",
    "websearch",
    "todowrite",
    "task",
  ];
  for (const tool of realTools) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(map, tool),
      false,
      `${tool} must remain governed by agent/global policy`
    );
  }
  assert.equal(hasFalseTools(map), false);

  // Independent copies so callers cannot mutate the shared baseline.
  map.__opencode_studio_reset__ = false;
  assert.equal(buildResetToolsMap().__opencode_studio_reset__, true);
});

test("Lite -> All -> Orchestrator clears sticky denies and never sends false on orchestrator", async () => {
  const state = newState();
  const engine = new FakeSessionEngine();
  const coordinator = new ToolsResetCoordinator();
  const io = fakeTransport(state);

  const lite = { edit: false, write: false, bash: false, task: false, read: false };
  const first = await coordinator.resolve(
    { ...identity, isOrchestrator: false, tools: lite },
    io
  );
  engine.prompt("build", first.tools);
  assert.equal(first.markerArmed, true);
  assert.equal(first.resetApplied, false);
  assert.equal(state.marker, true);
  assert.equal(state.saves, 1);
  assert.deepEqual(engine.denies(), ["bash", "edit", "read", "task", "write"]);

  const second = await coordinator.resolve(
    { ...identity, isOrchestrator: false, tools: undefined },
    io
  );
  engine.prompt("build", second.tools);
  assert.equal(second.resetApplied, true);
  assert.equal(state.loads, 0, "in-memory marker avoids a prefs GET");
  assert.deepEqual(engine.denies(), []);
  assert.deepEqual(second.tools, buildResetToolsMap());
  assert.equal(second.tools?.read, undefined, "reset must not enable read");
  assert.equal(second.tools?.edit, undefined);
  assert.equal(second.tools?.bash, undefined);

  const third = await coordinator.resolve(
    { ...identity, isOrchestrator: true, tools: { edit: false, bash: false } },
    io
  );
  engine.prompt("orchestrator", third.tools);
  assert.equal(third.resetApplied, true);
  assert.deepEqual(third.tools, buildResetToolsMap());
  assert.equal(hasFalseTools(third.tools), false);
  assert.deepEqual(engine.denies(), []);
  assert.equal(state.saves, 1, "orchestrator never persists a marker");
});

test("plan deny override arms the marker and a later Build turn resets it", async () => {
  const state = newState();
  const engine = new FakeSessionEngine();
  const coordinator = new ToolsResetCoordinator();
  const io = fakeTransport(state);

  const planGuard = {
    write: false,
    edit: false,
    patch: false,
    apply_patch: false,
    bash: false,
  };
  const plan = await coordinator.resolve(
    { ...identity, sessionId: "ses_plan", isOrchestrator: false, tools: planGuard },
    io
  );
  engine.prompt("plan", plan.tools);
  assert.equal(state.marker, true);
  assert.deepEqual(engine.denies(), ["apply_patch", "bash", "edit", "patch", "write"]);

  const build = await coordinator.resolve(
    { ...identity, sessionId: "ses_plan", isOrchestrator: false, tools: undefined },
    io
  );
  engine.prompt("build", build.tools);
  assert.equal(build.resetApplied, true);
  assert.deepEqual(engine.denies(), []);
});

test("cross-reload / new factory reloads the persisted marker on unrestricted send", async () => {
  const state = newState();
  const io = fakeTransport(state);

  const firstFactory = new ToolsResetCoordinator();
  await firstFactory.resolve(
    { ...identity, isOrchestrator: false, tools: { edit: false } },
    io
  );
  assert.equal(state.marker, true, "marker is persisted before the false map");

  const reloaded = new ToolsResetCoordinator();
  const reset = await reloaded.resolve(
    { ...identity, isOrchestrator: false, tools: undefined },
    io
  );
  assert.equal(state.loads, 1, "fresh coordinator must GET the persisted marker");
  assert.equal(reset.resetApplied, true);
  assert.deepEqual(reset.tools, buildResetToolsMap());

  // Every later unrestricted prompt re-emits the same baseline (no clearing race).
  const again = await reloaded.resolve(
    { ...identity, isOrchestrator: false, tools: undefined },
    io
  );
  assert.equal(state.loads, 1, "marker true is cached for the factory lifetime");
  assert.equal(again.resetApplied, true);
});

test("sentinel reset preserves custom-agent read/glob/grep/webfetch denies", async () => {
  const state = newState({ marker: true });
  const coordinator = new ToolsResetCoordinator();
  const io = fakeTransport(state);
  const engine = new FakeSessionEngine();
  engine.prompt("build", { read: false, glob: false, grep: false, webfetch: false });

  const reset = await coordinator.resolve(
    { ...identity, isOrchestrator: false, tools: undefined },
    io
  );
  assert.equal(reset.resetApplied, true);
  engine.prompt("build", reset.tools);

  const evaluator = new FakeEffectiveEvaluator([
    { permission: "read", action: "deny" },
    { permission: "glob", action: "deny" },
    { permission: "grep", action: "deny" },
    { permission: "webfetch", action: "deny" },
  ]);
  for (const tool of ["read", "glob", "grep", "webfetch"]) {
    assert.equal(
      evaluator.evaluate(tool, "src/file.ts", engine.permission),
      "deny",
      `${tool} must stay denied after the reset`
    );
  }
});

test("sentinel reset preserves the default read *.env ask rule", async () => {
  const state = newState({ marker: true });
  const coordinator = new ToolsResetCoordinator();
  const io = fakeTransport(state);
  const engine = new FakeSessionEngine();
  engine.prompt("build", { read: false });

  const reset = await coordinator.resolve(
    { ...identity, isOrchestrator: false, tools: undefined },
    io
  );
  assert.equal(reset.resetApplied, true);
  engine.prompt("build", reset.tools);

  const evaluator = new FakeEffectiveEvaluator(
    [],
    [{ permission: "read", pattern: "*.env", action: "ask" }]
  );
  assert.equal(evaluator.evaluate("read", ".env", engine.permission), "ask");
  assert.equal(evaluator.evaluate("read", "config/prod.env", engine.permission), "ask");
});

test("sentinel reset leaves no inherited session deny for orchestrator children", async () => {
  const state = newState();
  const coordinator = new ToolsResetCoordinator();
  const io = fakeTransport(state);
  const engine = new FakeSessionEngine();

  const first = await coordinator.resolve(
    { ...identity, isOrchestrator: false, tools: { edit: false, bash: false, read: false } },
    io
  );
  engine.prompt("build", first.tools);

  const reset = await coordinator.resolve(
    { ...identity, isOrchestrator: true, tools: { edit: false, bash: false } },
    io
  );
  assert.equal(reset.resetApplied, true);
  engine.prompt("orchestrator", reset.tools);
  assert.deepEqual(engine.permission, { __opencode_studio_reset__: true });

  const childDenies = inheritedChildDenies(engine.permission);
  assert.deepEqual(childDenies, {}, "sentinel allow must not become a child deny");
  const childEvaluator = new FakeEffectiveEvaluator([
    { permission: "edit", action: "allow" },
    { permission: "bash", action: "allow" },
  ]);
  assert.equal(childEvaluator.evaluate("edit", "", childDenies), "allow");
  assert.equal(childEvaluator.evaluate("bash", "", childDenies), "allow");
});

test("unsafe guard rejects without emitting a reset map", async () => {
  const state = newState({ marker: true, safe: false });
  const coordinator = new ToolsResetCoordinator();
  await assert.rejects(
    () =>
      coordinator.resolve(
        { ...identity, isOrchestrator: false, tools: undefined },
        fakeTransport(state)
      ),
    (err: Error) => err.message === TOOLS_RESET_UNSAFE_MESSAGE
  );
  assert.equal(state.safetyChecks, 1);
});

test("safety endpoint outage rejects with an actionable error", async () => {
  const state = newState({ marker: true, failSafety: true });
  const coordinator = new ToolsResetCoordinator();
  await assert.rejects(
    () =>
      coordinator.resolve(
        { ...identity, isOrchestrator: false, tools: undefined },
        fakeTransport(state)
      ),
    (err: Error) => err.message === TOOLS_RESET_UNVERIFIED_MESSAGE
  );
});

test("marker save failure fails closed before any prompt data is produced", async () => {
  const state = newState({ failSave: true });
  const coordinator = new ToolsResetCoordinator();
  await assert.rejects(
    () =>
      coordinator.resolve(
        { ...identity, isOrchestrator: false, tools: { edit: false } },
        fakeTransport(state)
      ),
    (err: Error) => err.message === TOOLS_RESET_MARKER_SAVE_FAILED_MESSAGE
  );
  assert.equal(state.saves, 1);
  assert.equal(state.marker, false);
});

test("marker load failure on a fresh unrestricted send fails closed", async () => {
  const state = newState({ failLoad: true });
  const coordinator = new ToolsResetCoordinator();
  await assert.rejects(
    () =>
      coordinator.resolve(
        { ...identity, isOrchestrator: false, tools: undefined },
        fakeTransport(state)
      ),
    (err: Error) => err.message === TOOLS_RESET_MARKER_LOAD_FAILED_MESSAGE
  );
  assert.equal(state.loads, 1);
});

test("overlapping sends on one identity serialize marker preparation", async () => {
  const state = newState();
  const coordinator = new ToolsResetCoordinator();
  const io = fakeTransport(state);

  const [restricted, unrestricted] = await Promise.all([
    coordinator.resolve(
      { ...identity, isOrchestrator: false, tools: { edit: false } },
      io
    ),
    coordinator.resolve(
      { ...identity, isOrchestrator: false, tools: undefined },
      io
    ),
  ]);

  assert.equal(state.saves, 1, "only one marker write despite overlap");
  assert.equal(restricted.resetApplied, false);
  assert.equal(unrestricted.resetApplied, true, "queued later send sees the armed marker");
});

test("identity key separates machine, directory and session", () => {
  assert.notEqual(
    makeToolsResetKey(identity),
    makeToolsResetKey({ ...identity, sessionId: "ses_2" })
  );
  assert.notEqual(
    makeToolsResetKey(identity),
    makeToolsResetKey({ ...identity, directory: "/proj/y" })
  );
  assert.notEqual(
    makeToolsResetKey(identity),
    makeToolsResetKey({ ...identity, machine: "peer" })
  );
});
