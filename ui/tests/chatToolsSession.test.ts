import assert from "node:assert/strict";
import test from "node:test";
import {
  ChatToolsSessionController,
  defaultChatTools,
  makeChatToolsIdentityKey,
  normalizeChatToolsPreferences,
  normalizeDisabledTools,
  toChatToolsPayload,
} from "../src/lib/chatToolsSession.ts";
import { normalizeDisabledTools as normalizeDisabledToolsFilter } from "../src/lib/chatToolsFilter.ts";

const A = { machine: "local", directory: "/proj/a", sessionId: "ses_a" };
const B = { machine: "local", directory: "/proj/a", sessionId: "ses_b" };
const OTHER_DIR = { machine: "local", directory: "/proj/b", sessionId: "ses_c" };
const DIR_A = { machine: "local", directory: "/proj/a" };
const DIR_B = { machine: "local", directory: "/proj/b" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const catalog = {
  mcpServers: [{ name: "fs", status: "connected", prefix: "mcp_fs" }],
  groups: [{ id: "g", label: "Files", patterns: ["read*", "write*"] }],
};

test("normalizes legacy/null prefs to All and de-dupes disabled tools", () => {
  assert.deepEqual(normalizeChatToolsPreferences(null), defaultChatTools());
  assert.deepEqual(normalizeChatToolsPreferences({}), defaultChatTools());
  assert.deepEqual(normalizeChatToolsPreferences({ toolsPreset: "custom" }), {
    toolsPreset: "custom",
    disabledTools: [],
  });
  assert.deepEqual(
    normalizeChatToolsPreferences({
      toolsPreset: "custom",
      disabledTools: [" mcp_fs ", "mcp_fs", "", 42 as unknown as string, "bash"],
    }),
    { toolsPreset: "custom", disabledTools: ["mcp_fs", "bash"] }
  );
  // Unknown presets are treated as the safe default rather than leaking through.
  assert.deepEqual(
    normalizeChatToolsPreferences({ toolsPreset: "bogus" as never }),
    defaultChatTools()
  );
});

test("identity key is machine + project + session scoped", () => {
  assert.notEqual(makeChatToolsIdentityKey(A), makeChatToolsIdentityKey(B));
  assert.notEqual(makeChatToolsIdentityKey(A), makeChatToolsIdentityKey(OTHER_DIR));
  assert.notEqual(
    makeChatToolsIdentityKey(A),
    makeChatToolsIdentityKey({ ...A, machine: "peer" })
  );
  assert.equal(
    makeChatToolsIdentityKey({ ...A }),
    makeChatToolsIdentityKey({ ...A })
  );
});

test("per-chat prefs stay isolated and switch resets to All synchronously", () => {
  const controller = new ChatToolsSessionController();
  assert.deepEqual(controller.bind(A), defaultChatTools());
  const token = controller.activeToken(A);
  assert.notEqual(token, null);

  const applied = controller.applyPrefs(A, token, {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });
  assert.deepEqual(applied, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(controller.snapshotFor(A), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });

  // Switching chat immediately reports All for the new identity.
  assert.deepEqual(controller.bind(B), defaultChatTools());
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());
  // And the previous chat's filters must never leak into a send for the new one.
  const sendB = controller.snapshotFor(B);
  assert.equal(sendB.toolsPreset, "all");
  assert.deepEqual(sendB.disabledTools, []);
});

test("stale async loads are ignored after a chat or directory switch", () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const staleToken = controller.activeToken(A);
  assert.notEqual(staleToken, null);

  controller.bind(B);
  // A response for the previous chat must not overwrite the new chat.
  assert.equal(
    controller.applyPrefs(A, staleToken, { toolsPreset: "no-mcp" }),
    null
  );
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());

  // Directory switch is a distinct identity too.
  controller.bind(OTHER_DIR);
  assert.equal(
    controller.applyPrefs(B, controller.activeToken(B), { toolsPreset: "lite" }),
    null
  );
  assert.deepEqual(controller.snapshotFor(OTHER_DIR), defaultChatTools());
});

test("async save targeting does not stamp filters onto a different session", () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  controller.applyPrefs(A, controller.activeToken(A), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });

  const save = controller.beginSave(A);
  assert.notEqual(save, null);
  assert.equal(save?.sessionId, "ses_a");
  assert.equal(controller.isSaveCurrent(save), true);

  // Once we switch, the old save target must no longer be considered current,
  // and a save prepared for B can only contain B's (All) settings.
  controller.bind(B);
  assert.equal(controller.isSaveCurrent(save), false);
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());
  assert.equal(controller.beginSave(B)?.sessionId, "ses_b");
});

test("adopting a freshly created session keeps the picker snapshot, not stale filters", () => {
  const controller = new ChatToolsSessionController();
  // New chat identity (null session) carries the user's current picker choice.
  const draft = { machine: "local", directory: "/proj/a", sessionId: null };
  controller.bind(draft);
  controller.applyPicker(draft, { toolsPreset: "lite", disabledTools: ["webfetch"] });
  const pending = controller.snapshotFor(draft);

  // After creation the identity changes; adopt carries the pending snapshot forward.
  const created = { machine: "local", directory: "/proj/a", sessionId: "ses_new" };
  assert.deepEqual(controller.adopt(created, pending), pending);
  assert.deepEqual(controller.snapshotFor(created), pending);
  // A different existing chat still gets All.
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());
});

test("catalog is cached per machine+directory and never leaks across directories", async () => {
  const controller = new ChatToolsSessionController();
  assert.equal(controller.catalogFor(DIR_A), null);

  let calls = 0;
  const loader = async () => {
    calls += 1;
    return catalog;
  };
  const [first, second] = await Promise.all([
    controller.ensureCatalog(DIR_A, loader),
    controller.ensureCatalog(DIR_A, loader),
  ]);
  assert.equal(calls, 1, "concurrent loads are de-duped");
  assert.deepEqual(first, catalog);
  assert.deepEqual(second, catalog);
  assert.deepEqual(controller.catalogFor(DIR_A), catalog);

  // Switching session/pane does not drop the per-directory cache...
  controller.bind(B);
  assert.deepEqual(controller.catalogFor(DIR_A), catalog);
  // ...but another directory is fetched independently.
  assert.equal(controller.catalogFor(DIR_B), null);

  // Stale catalog load for A cannot populate B.
  const pending = controller.ensureCatalog(DIR_B, async () => {
    throw new Error("offline");
  });
  controller.bind(OTHER_DIR);
  assert.equal(await pending, null);
  assert.equal(controller.catalogFor(DIR_B), null);
});

test("toChatToolsPayload includes preset, disabled tools and catalog", () => {
  assert.deepEqual(toChatToolsPayload(defaultChatTools(), null), { preset: "all" });
  assert.deepEqual(
    toChatToolsPayload({ toolsPreset: "custom", disabledTools: ["mcp_fs"] }, catalog),
    { preset: "custom", disabledTools: ["mcp_fs"], catalog }
  );
});

test("prepareForSend loads persisted prefs before sending for a cold existing chat", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  assert.deepEqual(controller.snapshotFor(A), defaultChatTools());

  let loads = 0;
  const [first, second] = await Promise.all([
    controller.prepareForSend(
      A,
      async () => {
        loads += 1;
        return { toolsPreset: "custom", disabledTools: ["mcp_fs"] };
      },
      async () => catalog
    ),
    controller.prepareForSend(
      A,
      async () => {
        loads += 1;
        return { toolsPreset: "all" };
      },
      async () => catalog
    ),
  ]);

  assert.equal(loads, 1, "concurrent sends share one persisted-prefs GET");
  assert.deepEqual(first.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(second.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(first.catalog, catalog);
  assert.deepEqual(controller.snapshotFor(A), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });

  const third = await controller.prepareForSend(
    A,
    async () => {
      loads += 1;
      return { toolsPreset: "lite" };
    },
    async () => catalog
  );
  assert.equal(loads, 1, "already-loaded prefs are reused for later sends");
  assert.deepEqual(third.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
});

test("prepareForSend refuses restrictive presets when the catalog cannot load", async () => {
  for (const preset of ["no-mcp", "lite"] as const) {
    const controller = new ChatToolsSessionController();
    controller.bind(A);
    await assert.rejects(
      controller.prepareForSend(
        A,
        async () => ({ toolsPreset: preset }),
        async () => {
          throw new Error("catalog offline");
        }
      ),
      /catalog unavailable/i,
      `${preset} must not fail open without a catalog`
    );
  }

  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const all = await controller.prepareForSend(
    A,
    async () => ({ toolsPreset: "all" }),
    async () => {
      throw new Error("catalog offline");
    }
  );
  assert.equal(all.preferences.toolsPreset, "all");
  assert.equal(all.catalog, null, "All does not require a catalog");
});

test("prepareForSend rejects a failed persisted-prefs load instead of failing open", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  await assert.rejects(
    controller.prepareForSend(
      A,
      async () => {
        throw new Error("prefs offline");
      },
      async () => catalog
    ),
    /prefs offline/
  );
  assert.deepEqual(controller.snapshotFor(A), defaultChatTools());

  // The failed GET is not cached as All: a later send retries and uses real prefs.
  let loads = 0;
  const result = await controller.prepareForSend(
    A,
    async () => {
      loads += 1;
      return { toolsPreset: "all" };
    },
    async () => catalog
  );
  assert.equal(loads, 1);
  assert.deepEqual(result.preferences, { toolsPreset: "all", disabledTools: [] });
});

test("a stale prefs GET for A never mutates B and still returns A's own snapshot", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const pending = deferred<{ toolsPreset: "no-mcp" } | null>();
  const sendA = controller.prepareForSend(A, () => pending.promise, async () => catalog);

  controller.bind(B);
  controller.applyPicker(B, { toolsPreset: "lite", disabledTools: ["webfetch"] });
  pending.resolve({ toolsPreset: "no-mcp" });

  const result = await sendA;
  assert.deepEqual(result.preferences, { toolsPreset: "no-mcp", disabledTools: [] });
  assert.deepEqual(controller.snapshotFor(B), {
    toolsPreset: "lite",
    disabledTools: ["webfetch"],
  });
});

test("A -> B -> A reuses the in-flight GET without a stale generation clobbering A", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const pending = deferred<{ toolsPreset: "custom"; disabledTools: string[] } | null>();
  let loads = 0;

  const first = controller.prepareForSend(
    A,
    () => {
      loads += 1;
      return pending.promise;
    },
    async () => catalog
  );

  controller.bind(B);
  const second = controller.prepareForSend(
    A,
    () => {
      loads += 1;
      return Promise.resolve({ toolsPreset: "lite" });
    },
    async () => catalog
  );
  controller.bind(A);
  const third = controller.prepareForSend(
    A,
    () => {
      loads += 1;
      return Promise.resolve({ toolsPreset: "lite" });
    },
    async () => catalog
  );

  pending.resolve({ toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  const [r1, r2, r3] = await Promise.all([first, second, third]);
  assert.equal(loads, 1, "the same identity reuses the in-flight GET");
  assert.deepEqual(r1.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(r2.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(r3.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(controller.snapshotFor(A), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());
});

test("picker edits made while a prefs GET is pending win over the response", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const pending = deferred<{ toolsPreset: "no-mcp" } | null>();
  const send = controller.prepareForSend(A, () => pending.promise, async () => catalog);

  controller.applyPicker(A, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  pending.resolve({ toolsPreset: "no-mcp" });

  const result = await send;
  assert.deepEqual(result.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(controller.snapshotFor(A), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });
});

test("adopting a created session with a stale token cannot clobber the active chat", () => {
  const controller = new ChatToolsSessionController();
  const draft = { machine: "local", directory: "/proj/a", sessionId: null };
  controller.bind(draft);
  const token = controller.activeToken(draft);
  const pending = controller.snapshotFor(draft);
  const created = { ...draft, sessionId: "ses_new" };

  controller.bind(B);
  controller.applyPicker(B, { toolsPreset: "lite", disabledTools: ["webfetch"] });
  const result = controller.adopt(created, pending, token);

  assert.deepEqual(result, { toolsPreset: "lite", disabledTools: ["webfetch"] });
  assert.deepEqual(controller.snapshotFor(B), {
    toolsPreset: "lite",
    disabledTools: ["webfetch"],
  });
  assert.deepEqual(controller.snapshotFor(created), defaultChatTools());
});

test("adopting a created session keeps picker edits made during creation", async () => {
  const controller = new ChatToolsSessionController();
  const draft = { machine: "local", directory: "/proj/a", sessionId: null };
  controller.bind(draft);
  const token = controller.activeToken(draft);
  const pending = controller.snapshotFor(draft);
  controller.applyPicker(draft, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  const created = { ...draft, sessionId: "ses_new" };

  const result = controller.adopt(created, pending, token);
  assert.deepEqual(result, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(controller.snapshotFor(created), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });

  let loads = 0;
  const send = await controller.prepareForSend(
    created,
    async () => {
      loads += 1;
      return { toolsPreset: "all" };
    },
    async () => catalog
  );
  assert.equal(loads, 0, "the adopted picker state must not be replaced by a lazy GET");
  assert.deepEqual(send.preferences, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  assert.deepEqual(send.catalog, catalog);
});

test("an inactive background session loads its own persisted prefs, not All", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const result = await controller.prepareForSend(
    B,
    async () => ({ toolsPreset: "no-mcp" }),
    async () => catalog
  );

  assert.deepEqual(result.preferences, { toolsPreset: "no-mcp", disabledTools: [] });
  assert.deepEqual(result.catalog, catalog);
  assert.equal(controller.isActive(B), false);
  assert.deepEqual(controller.snapshotFor(A), defaultChatTools());
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());
});

test("failed saves and late poll responses cannot overwrite local picker state", () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  controller.applyPrefs(A, controller.activeToken(A), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });

  const token = controller.activeToken(A);
  const save = controller.beginSave(A);
  assert.notEqual(save, null);
  assert.equal(controller.isCurrent(token), true);

  controller.applyPicker(A, { toolsPreset: "lite", disabledTools: ["webfetch"] });
  assert.equal(controller.isSaveCurrent(save), true);
  assert.equal(controller.isSaveCurrent(save, B), false, "identity mismatch is never current");

  // Same generation, but a late server/poll response must not overwrite local edits.
  assert.equal(
    controller.applyPrefs(A, token, { toolsPreset: "custom", disabledTools: ["mcp_fs"] }),
    null
  );
  assert.deepEqual(controller.snapshotFor(A), {
    toolsPreset: "lite",
    disabledTools: ["webfetch"],
  });

  controller.bind(B);
  assert.equal(controller.isCurrent(token), false);
  assert.equal(controller.isSaveCurrent(save), false);
  assert.equal(controller.isSaveCurrent(save, A), false);
});

/* -------------------------------------------------------------------------- */
/* Review M2/M3 regressions                                                   */
/* -------------------------------------------------------------------------- */

test("normalizeDisabledTools matches the server/filter canonical rules", () => {
  const fixtures: unknown[][] = [
    [" mcp_fs ", "mcp_fs", "bash", "bash", "Bash"],
    ["mcp_fs\n", "mcp_fs\t", "\u0000mcp", "x\u007f"],
    ["a:b", "a*b", "*x", "a*b"] /* no interior star / leading star */,
    ["-bad", ".bad", "bad key", "a b", "a/b"],
    ["__proto__", "constructor", "prototype"],
    ["mcp_fs", "ctx_*", "Tool_1", "a.b-c"],
    [42, null, undefined, {}, [], true],
    [""],
  ];
  for (const fixture of fixtures) {
    assert.deepEqual(
      normalizeDisabledTools(fixture),
      normalizeDisabledToolsFilter(fixture),
      `parity fixture: ${JSON.stringify(fixture)}`
    );
  }
  assert.deepEqual(normalizeDisabledTools([" mcp_fs ", "mcp_fs", "", 42, "bash"]), [
    "mcp_fs",
    "bash",
  ]);
  assert.deepEqual(normalizeDisabledTools(["mcp_fs\n"]), []);
  assert.deepEqual(normalizeDisabledTools(["a:b", "a*b", "*x", "-bad"]), []);
  assert.deepEqual(normalizeDisabledTools(["bash", "Bash"]), ["bash", "Bash"]);
  assert.equal(normalizeDisabledTools(["x".repeat(64)])[0]?.length, 64);
  assert.deepEqual(normalizeDisabledTools(["x".repeat(65)]), []);
  assert.deepEqual(normalizeDisabledTools(["ctx_*"]), ["ctx_*"]);
  const many = Array.from({ length: 120 }, (_, i) => `tool_${i}`);
  assert.equal(normalizeDisabledTools(many).length, 100);
});

test("restricted sends refresh the project catalog so a newly added MCP cannot leak", async () => {
  const controller = new ChatToolsSessionController();
  // The UI listing cached the old catalog (only fs)...
  const cached = await controller.ensureCatalog(DIR_A, async () => catalog);
  assert.deepEqual(cached, catalog);
  assert.deepEqual(controller.catalogFor(DIR_A), catalog);

  const withB = {
    mcpServers: [
      ...catalog.mcpServers,
      { name: "new-server", status: "connected", prefix: "mcp_new" },
    ],
    groups: catalog.groups,
  };

  controller.bind(A);
  controller.applyPrefs(A, controller.activeToken(A), { toolsPreset: "custom" });

  let catalogCalls = 0;
  const first = await controller.prepareForSend(
    A,
    async () => ({ toolsPreset: "custom" }),
    async () => {
      catalogCalls += 1;
      return withB;
    }
  );
  assert.equal(catalogCalls, 1, "restricted send must fetch a fresh catalog");
  assert.deepEqual(first.catalog, withB, "new MCP added after UI cache must be included");
  assert.deepEqual(controller.catalogFor(DIR_A), withB);

  // Every prompt refreshes again (not the indefinite UI cache).
  const second = await controller.prepareForSend(
    A,
    async () => ({ toolsPreset: "custom" }),
    async () => {
      catalogCalls += 1;
      return catalog;
    }
  );
  assert.equal(catalogCalls, 2);
  assert.deepEqual(second.catalog, catalog);

  // A failed refresh blocks the send even though a prior catalog is cached.
  await assert.rejects(
    controller.prepareForSend(
      A,
      async () => ({ toolsPreset: "custom" }),
      async () => {
        catalogCalls += 1;
        throw new Error("catalog offline");
      }
    ),
    /catalog unavailable/i
  );
  assert.equal(catalogCalls, 3);
});

test("failed refreshed catalog does not overwrite the last good catalog for UI listing", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  controller.applyPrefs(A, controller.activeToken(A), { toolsPreset: "no-mcp" });
  const good = await controller.prepareForSend(
    A,
    async () => ({ toolsPreset: "no-mcp" }),
    async () => catalog
  );
  assert.deepEqual(good.catalog, catalog);

  await assert.rejects(
    controller.prepareForSend(
      A,
      async () => ({ toolsPreset: "no-mcp" }),
      async () => {
        throw new Error("offline");
      }
    ),
    /catalog unavailable/i
  );
  assert.deepEqual(controller.catalogFor(DIR_A), catalog, "old UI catalog is preserved");
});

test("a stale catalog refresh cannot overwrite a newer current snapshot", async () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  controller.applyPrefs(A, controller.activeToken(A), { toolsPreset: "custom" });
  const withB = {
    mcpServers: [
      ...catalog.mcpServers,
      { name: "new-server", status: "connected", prefix: "mcp_new" },
    ],
    groups: catalog.groups,
  };

  const old = deferred<typeof catalog>();
  const oldLoad = controller.ensureCatalog(DIR_A, () => old.promise);
  const send = await controller.prepareForSend(
    A,
    async () => ({ toolsPreset: "custom" }),
    async () => withB
  );
  assert.deepEqual(send.catalog, withB);
  assert.deepEqual(controller.catalogFor(DIR_A), withB);

  old.resolve(catalog);
  await oldLoad;
  assert.deepEqual(
    controller.catalogFor(DIR_A),
    withB,
    "older in-flight result must not clobber the newer catalog"
  );
});

test("acknowledged save clears local dirty so newer remote prefs can apply", () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const token = controller.activeToken(A);
  controller.applyPrefs(A, token, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });

  const save = controller.beginSave(A);
  controller.applyPicker(A, { toolsPreset: "lite", disabledTools: ["webfetch"] });

  // Failed save / late old poll while local edits are pending is still rejected.
  assert.equal(
    controller.applyPrefs(A, token, { toolsPreset: "custom", disabledTools: ["mcp_fs"] }),
    null
  );

  const acked = controller.acknowledgeSave(save);
  assert.deepEqual(acked, { toolsPreset: "lite", disabledTools: ["webfetch"] });

  // After a successful save, a newer server preference from another pane wins.
  const remote = controller.applyPrefs(A, token, {
    toolsPreset: "no-mcp",
    disabledTools: [],
  });
  assert.deepEqual(remote, { toolsPreset: "no-mcp", disabledTools: [] });
  assert.deepEqual(controller.snapshotFor(A), {
    toolsPreset: "no-mcp",
    disabledTools: [],
  });
});

test("stale/invalid save acknowledgements never clear local edits", () => {
  const controller = new ChatToolsSessionController();
  controller.bind(A);
  const save = controller.beginSave(A);
  controller.applyPicker(A, { toolsPreset: "lite", disabledTools: ["webfetch"] });

  assert.equal(controller.acknowledgeSave(null), null);
  // A missing target must not clear the local dirty flag either.
  assert.equal(
    controller.applyPrefs(A, controller.activeToken(A), { toolsPreset: "custom" }),
    null,
    "local edit is still protected after a null ack"
  );

  controller.bind(B);
  assert.equal(controller.acknowledgeSave(save), null, "save target from A is stale in B");
  assert.deepEqual(controller.snapshotFor(B), defaultChatTools());
});

test("draft tabs in one project get distinct identities while sessions ignore draftKey", () => {
  const draftA = { machine: "local", directory: "/proj/a", sessionId: null, draftKey: "tab_a" };
  const draftB = { machine: "local", directory: "/proj/a", sessionId: null, draftKey: "tab_b" };
  assert.notEqual(makeChatToolsIdentityKey(draftA), makeChatToolsIdentityKey(draftB));
  // Existing-session persistence keys stay byte-identical with legacy identities.
  assert.equal(makeChatToolsIdentityKey({ ...A, draftKey: "tab_a" }), makeChatToolsIdentityKey(A));

  const controller = new ChatToolsSessionController();
  controller.bind(draftA);
  controller.applyPicker(draftA, { toolsPreset: "lite", disabledTools: ["webfetch"] });
  const saveA = controller.beginSave(draftA);
  assert.notEqual(saveA, null);

  // Another draft in the same project must not inherit A's picker state.
  assert.deepEqual(controller.bind(draftB), defaultChatTools());
  controller.applyPicker(draftB, { toolsPreset: "custom", disabledTools: ["mcp_fs"] });
  const saveB = controller.beginSave(draftB);
  assert.notEqual(saveB, null);
  assert.notEqual(saveA?.key, saveB?.key, "draft A and B save targets are distinct");
  assert.equal(controller.isSaveCurrent(saveA), false);
  assert.equal(controller.isSaveCurrent(saveB), true);
  assert.deepEqual(controller.snapshotFor(draftB), {
    toolsPreset: "custom",
    disabledTools: ["mcp_fs"],
  });
});
