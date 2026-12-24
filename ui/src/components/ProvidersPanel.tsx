import React, { useMemo, useRef, useState } from "react";
import {
  KeyRound,
  RefreshCw,
  Plus,
  CheckCircle2,
  ExternalLink,
  Trash2,
  Search,
  Cpu,
  Cloud,
  Sparkles,
  Copy,
  Check,
  Loader2,
} from "lucide-react";
import {
  MachineTarget,
  OcProviderCatalog,
  ProviderAuthAuthorization,
  ProviderAuthMethod,
} from "../lib/types";
import { getOcApi, getStudioApi } from "../lib/api";
import { openExternalUrl } from "../lib/openExternal";
import { GoPoolPanel } from "./GoPoolPanel";

const TOP_USEFUL_PROVIDERS: Array<{ id: string; tag: string; hint: string }> = [
  { id: "opencode", tag: "Built-in Free", hint: "Free OpenCode Zen models — works out of the box, no API key needed" },
  { id: "lmstudio", tag: "Local GPU", hint: "Local GPU · actively loaded LM Studio models" },
  { id: "commandcode", tag: "GOAT", hint: "GOAT · Command Code CLI or Provider API key" },
  { id: "venice", tag: "Direct API", hint: "Venice AI direct (134 models, native OpenCode)" },
  { id: "openai", tag: "OAuth / API", hint: "ChatGPT Plus/Pro Codex OAuth & GPT-5" },
  { id: "anthropic", tag: "API / OAuth", hint: "Claude Sonnet & Opus" },
  { id: "google", tag: "API / OAuth", hint: "Gemini 2.5 / 3 Pro & Flash" },
  { id: "deepseek", tag: "API Key", hint: "DeepSeek V3 / R1 reasoning" },
  { id: "openrouter", tag: "Aggregator", hint: "300+ models via single API key" },
  { id: "groq", tag: "Fast API", hint: "Ultra-fast inference" },
  { id: "xai", tag: "API Key", hint: "Grok models" },
];

interface ProvidersPanelProps {
  machine: MachineTarget;
  catalog: OcProviderCatalog | null;
  authMethods: Record<string, ProviderAuthMethod[]>;
  onRefresh: () => Promise<void>;
}

export const ProvidersPanel: React.FC<ProvidersPanelProps> = ({
  machine,
  catalog,
  authMethods,
  onRefresh,
}) => {
  const ocApi = getOcApi(machine);
  const studioApi = getStudioApi(machine);
  const [search, setSearch] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [editingKeyFor, setEditingKeyFor] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [oauthState, setOauthState] = useState<{
    providerId: string;
    methodIdx: number;
    methodLabel: string;
    auth: ProviderAuthAuthorization;
    codeDraft: string;
    copiedCode?: boolean;
    copiedUrl?: boolean;
  } | null>(null);
  const oauthAttemptRef = useRef(0);

  // Custom OpenAI-compatible provider form
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customId, setCustomId] = useState("");
  const [customName, setCustomName] = useState("");
  const [customUrl, setCustomUrl] = useState("http://127.0.0.1:8000/v1");
  const [customModels, setCustomModels] = useState("my-model-id");
  const [customKey, setCustomKey] = useState("");

  const connectedSet = useMemo(() => new Set(catalog?.connected || []), [catalog]);

  const providers = useMemo(() => {
    if (!catalog) return [];
    const q = search.trim().toLowerCase();
    const featuredIds = new Set(TOP_USEFUL_PROVIDERS.map((p) => p.id));

    const list = catalog.all.filter((p) => {
      if (q) {
        return p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
      }
      return featuredIds.has(p.id) || connectedSet.has(p.id);
    });

    list.sort((a, b) => {
      const ac = connectedSet.has(a.id);
      const bc = connectedSet.has(b.id);
      const ai = TOP_USEFUL_PROVIDERS.findIndex((x) => x.id === a.id);
      const bi = TOP_USEFUL_PROVIDERS.findIndex((x) => x.id === b.id);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      if (ac !== bc) return ac ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [catalog, connectedSet, search]);

  const handleSyncLocal = async () => {
    setSyncing(true);
    setStatusMsg(null);
    try {
      const res = await studioApi.syncLocalProviders();
      await onRefresh();
      const lmsCount = res.lmstudio.models.length;
      setStatusMsg(
        `Synced LM Studio loaded models (${lmsCount}: ${res.lmstudio.models.join(", ") || "none loaded"}${res.lmstudio.note ? ` · ${res.lmstudio.note}` : ""}).`
      );
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const [commandBusy, setCommandBusy] = useState(false);
  async function connectCommandCode(action: "login" | "sync" | "key") {
    if (action === "key" && commandBusy) return;
    setCommandBusy(true);
    setStatusMsg(action === "login"
      ? "Complete cmdc login in the browser on the selected machine."
      : "Syncing Command Code models…");
    try {
      if (action === "login") await studioApi.loginCommandCode();
      if (action === "key") {
        await ocApi.setApiKey("commandcode", apiKeyDraft.trim());
        setApiKeyDraft("");
        setEditingKeyFor(null);
        await studioApi.requestEngineReload("commandcode-key");
      }
      const result = await studioApi.syncCommandCode().catch(e => {
        if (action === "sync") throw e;
        return null;
      });
      const note = result ? result.count + " models synced." : "Credentials saved. Model sync failed. Retry Sync models.";
      setStatusMsg("Command Code · " + note + " Applying when idle…");
      for (let i = 0; i < 15; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const { reload } = await studioApi.getEngineReloadState();
        if (!reload.pendingReasons.length && !reload.busy) {
          setStatusMsg("Command Code · " + note);
          break;
        }
      }
      await onRefresh();
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Command Code connection failed");
    } finally {
      setCommandBusy(false);
    }
  }

  const handleSaveApiKey = async (providerId: string) => {
    const key = apiKeyDraft.trim();
    if (!key) return;
    if (providerId === "commandcode") {
      if (commandBusy) return;
      return connectCommandCode("key");
    }
    const otherMachine: MachineTarget = machine === "local" ? "peer" : "local";
    try {
      await ocApi.setApiKey(providerId, key);
      // Idle-safe: never cancel in-flight chats/subagents just to pick up new auth.
      await studioApi.requestEngineReload("provider-auth").catch(() => {});
      // For cloud providers (not local LM Studio), mirror auth seamlessly to the peer machine too if online
      if (providerId !== "lmstudio") {
        const peerOc = getOcApi(otherMachine);
        await peerOc.setApiKey(providerId, key).catch(() => {});
        await getStudioApi(otherMachine)
          .requestEngineReload("provider-auth")
          .catch(() => {});
      }
      setApiKeyDraft("");
      setEditingKeyFor(null);
      await onRefresh();
      setStatusMsg(
        providerId !== "lmstudio"
          ? `API key saved & synced across both machines for ${providerId}.`
          : `API key saved & applied for ${providerId}.`
      );
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Failed to save API key");
    }
  };

  const extractDeviceCode = (instructions?: string): string | null => {
    if (!instructions) return null;
    const m =
      instructions.match(/(?:code[:\s]+)`?([A-Z0-9]{3,8}-[A-Z0-9]{3,8})`?/i) ||
      instructions.match(/\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/);
    return m ? m[1] : null;
  };

  const handleStartOAuth = async (providerId: string, methodIdx: number, methodLabel: string) => {
    setStatusMsg(null);
    const attemptId = ++oauthAttemptRef.current;
    try {
      const auth = await ocApi.oauthAuthorize(providerId, methodIdx);
      if (attemptId !== oauthAttemptRef.current) return;
      setOauthState({ providerId, methodIdx, methodLabel, auth, codeDraft: "" });
      if (auth.url) {
        void openExternalUrl(auth.url);
      }
      if (auth.method === "auto") {
        // Complete callback asynchronously
        ocApi
          .oauthCallback(providerId, methodIdx)
          .then(async () => {
            if (attemptId !== oauthAttemptRef.current) return;
            await studioApi.requestEngineReload("provider-oauth").catch(() => {});
            setOauthState(null);
            await onRefresh();
            setStatusMsg(`OAuth connected for ${providerId}!`);
          })
          .catch((err) => {
            if (attemptId !== oauthAttemptRef.current) return;
            setStatusMsg(err instanceof Error ? err.message : "OAuth callback failed");
          });
      }
    } catch (e) {
      if (attemptId !== oauthAttemptRef.current) return;
      setStatusMsg(e instanceof Error ? e.message : "OAuth authorize failed");
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const models = customModels
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((id) => ({ id, name: id }));
    try {
      await studioApi.upsertCustomProvider({
        id: customId || customName,
        name: customName || customId,
        baseURL: customUrl,
        apiKey: customKey || undefined,
        models,
      });
      setShowCustomForm(false);
      setCustomId("");
      setCustomName("");
      setCustomKey("");
      await onRefresh();
      setStatusMsg("Custom OpenAI-compatible provider added.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Failed to add provider");
    }
  };

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3">
      {/* Actions header */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleSyncLocal}
          disabled={syncing}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-active border border-line-strong text-[11.5px] font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-ink-3 ${syncing ? "animate-spin" : ""}`} />
          Sync local models
        </button>
        <button
          type="button"
          onClick={() => setShowCustomForm((v) => !v)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-accent/10 hover:bg-accent/15 border border-accent/25 text-[11.5px] font-medium text-accent-pale cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Custom
        </button>
      </div>

      {statusMsg && (
        <div className="px-2.5 py-2 rounded-lg bg-surface border border-line-strong text-[11.5px] text-zinc-200">
          {statusMsg}
        </div>
      )}

      {/* Active OAuth modal/card */}
      {oauthState && (() => {
        const deviceCode = extractDeviceCode(oauthState.auth.instructions);
        const isRemoteLocalhostFlow =
          machine === "peer" &&
          /localhost|127\.0\.0\.1/i.test(oauthState.auth.url || "") &&
          !/headless|device/i.test(oauthState.methodLabel);
        return (
          <div className="p-3 rounded-xl bg-elevated border border-accent/25 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white truncate">
                OAuth · {oauthState.providerId}
                {oauthState.methodLabel ? (
                  <span className="ml-1.5 text-meta font-normal text-ink-2">
                    ({oauthState.methodLabel})
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => {
                  oauthAttemptRef.current++;
                  setOauthState(null);
                }}
                className="text-meta text-ink-2 hover:text-white cursor-pointer shrink-0"
              >
                Cancel
              </button>
            </div>

            {isRemoteLocalhostFlow && (
              <div className="px-2.5 py-2 rounded-lg bg-white/[0.04] border border-line-medium text-meta text-ink-2 leading-snug">
                Browser OAuth redirects to <code className="font-mono">localhost</code> on the
                remote PC, so your Mac browser cannot reach it. Cancel and use{" "}
                <strong>headless (device code)</strong> instead.
              </div>
            )}

            <p className="text-[11.5px] text-zinc-300 leading-snug">
              {oauthState.auth.instructions}
            </p>

            {deviceCode && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-panel border border-accent/25">
                <span className="font-mono text-[15px] font-semibold tracking-widest text-white select-all">
                  {deviceCode}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(deviceCode).then(() => {
                      setOauthState((p) => (p ? { ...p, copiedCode: true } : null));
                      setTimeout(() => {
                        setOauthState((p) => (p ? { ...p, copiedCode: false } : null));
                      }, 1600);
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-accent/10 hover:bg-accent/15 border border-accent/25 text-meta text-accent-pale cursor-pointer"
                >
                  {oauthState.copiedCode ? (
                    <>
                      <Check className="w-3 h-3 text-ok" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy code
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap">
              {oauthState.auth.url && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <a
                    href={oauthState.auth.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      const desktop = (
                        window as unknown as {
                          studioDesktop?: { openExternal?: (u: string) => Promise<void> | void };
                        }
                      ).studioDesktop;
                      if (desktop?.openExternal) {
                        e.preventDefault();
                        void openExternalUrl(oauthState.auth.url);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent/10 hover:bg-accent/15 border border-accent/25 text-[11.5px] font-medium text-accent-pale cursor-pointer"
                  >
                    Open Authorization Page <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(oauthState.auth.url).then(() => {
                        setOauthState((p) => (p ? { ...p, copiedUrl: true } : null));
                        setTimeout(() => {
                          setOauthState((p) => (p ? { ...p, copiedUrl: false } : null));
                        }, 1600);
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-panel hover:bg-surface border border-line-strong text-meta text-zinc-300 cursor-pointer"
                  >
                    {oauthState.copiedUrl ? (
                      <>
                        <Check className="w-3 h-3 text-ok" />
                        Copied URL
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy URL
                      </>
                    )}
                  </button>
                </div>
              )}
              {oauthState.auth.method === "auto" && (
                <span className="inline-flex items-center gap-1.5 text-meta text-ink-2">
                  <Loader2 className="w-3 h-3 animate-spin text-accent-bright" />
                  Waiting for confirmation…
                </span>
              )}
            </div>
            {oauthState.auth.url && (
              <div className="font-mono text-meta text-ink-2 bg-canvas border border-line rounded-md px-2 py-1 truncate select-all">
                {oauthState.auth.url}
              </div>
            )}

            {oauthState.auth.method === "code" && (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={oauthState.codeDraft}
                  onChange={(e) =>
                    setOauthState((p) => (p ? { ...p, codeDraft: e.target.value } : null))
                  }
                  placeholder="Paste OAuth code..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-canvas border border-line-strong text-[12px] text-zinc-100 focus:outline-none focus:border-accent"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await ocApi.oauthCallback(
                        oauthState.providerId,
                        oauthState.methodIdx,
                        oauthState.codeDraft.trim()
                      );
                      await studioApi.requestEngineReload("provider-oauth").catch(() => {});
                      setOauthState(null);
                      await onRefresh();
                      setStatusMsg(`OAuth connected for ${oauthState.providerId}!`);
                    } catch (err) {
                      setStatusMsg(err instanceof Error ? err.message : "Invalid code");
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-accent text-accent-fg text-[12px] font-medium cursor-pointer"
                >
                  Verify
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Custom provider form */}
      {showCustomForm && (
        <form
          onSubmit={handleAddCustom}
          className="p-3 rounded-xl bg-surface border border-line-strong space-y-2"
        >
          <div className="text-[12px] font-semibold text-zinc-100 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-accent-bright" />
            Add OpenAI-Compatible Provider
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              required
              value={customId}
              onChange={(e) => setCustomId(e.target.value)}
              placeholder="id (e.g. ollama-lan)"
              className="px-2.5 py-1.5 rounded-lg bg-canvas border border-line-medium text-[12px] text-zinc-100 focus:outline-none focus:border-accent"
            />
            <input
              required
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Display Name"
              className="px-2.5 py-1.5 rounded-lg bg-canvas border border-line-medium text-[12px] text-zinc-100 focus:outline-none focus:border-accent"
            />
          </div>
          <input
            required
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="Base URL (https://.../v1)"
            className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-line-medium text-[12px] font-mono text-zinc-100 focus:outline-none focus:border-accent"
          />
          <input
            required
            value={customModels}
            onChange={(e) => setCustomModels(e.target.value)}
            placeholder="Model IDs (comma-separated)"
            className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-line-medium text-[12px] font-mono text-zinc-100 focus:outline-none focus:border-accent"
          />
          <input
            type="password"
            value={customKey}
            onChange={(e) => setCustomKey(e.target.value)}
            placeholder="Optional API Key (stored securely in OpenCode auth)"
            className="w-full px-2.5 py-1.5 rounded-lg bg-canvas border border-line-medium text-[12px] text-zinc-100 focus:outline-none focus:border-accent"
          />
          <div className="flex justify-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setShowCustomForm(false)}
              className="px-2.5 py-1 rounded-lg text-[11.5px] text-ink-2 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-1 rounded-lg bg-accent hover:bg-accent-hover text-accent-fg text-[11.5px] font-medium cursor-pointer"
            >
              Save Provider
            </button>
          </div>
        </form>
      )}

      {/* Search across all 75+ built-in OpenCode providers */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-ink-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search all ${catalog?.all.length || 75}+ providers (groq, mistral, bedrock...)`}
          className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-panel border border-line text-[12px] text-zinc-200 placeholder:text-ink-3 focus:outline-none focus:border-accent"
        />
      </div>

      {/* Providers list */}
      <div className="space-y-2">
        {providers.map((prov) => {
          const isConnected = connectedSet.has(prov.id);
          const meta = TOP_USEFUL_PROVIDERS.find((x) => x.id === prov.id);
          const methods = authMethods[prov.id] || [];
          const oauthMethods = methods
            .map((m, idx) => ({ m, idx }))
            .filter(({ m }) => m.type === "oauth");
          // When configuring a remote peer machine (e.g. from another device), prioritize headless/device-code OAuth
          // because browser OAuth redirects to localhost on the remote host.
          const orderedOAuthMethods =
            machine === "peer"
              ? [...oauthMethods].sort((a, b) => {
                  const aHeadless = /headless|device/i.test(a.m.label || "") ? 0 : 1;
                  const bHeadless = /headless|device/i.test(b.m.label || "") ? 0 : 1;
                  return aHeadless - bHeadless;
                })
              : oauthMethods;
          const modelCount = Object.keys(prov.models || {}).length;
          const isLocal = prov.id === "lmstudio";
          const isOpenCodeGo = prov.id === "opencode-go";

          return (
            <div
              key={prov.id}
              className={`min-w-0 p-3 rounded-xl border transition-colors ${
                isConnected
                  ? "bg-surface border-line-medium"
                  : "bg-surface border-line"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {isLocal ? (
                      <Cpu
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isConnected ? "text-ink-3" : "text-ink-2"
                        }`}
                      />
                    ) : (
                      <Cloud
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isConnected ? "text-ink-3" : "text-ink-2"
                        }`}
                      />
                    )}
                    <span className="text-[12.5px] font-semibold text-zinc-100 truncate">
                      {prov.name}
                    </span>
                    {isConnected && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" />
                    )}
                  </div>
                  <div className="text-meta text-ink-2 mt-0.5">
                    {meta?.hint || `${prov.id} · ${modelCount} models`}
                  </div>
                </div>
                <span className="font-mono text-meta px-1.5 py-0.5 rounded bg-canvas border border-line-medium text-ink-2 shrink-0">
                  {modelCount}m
                </span>
              </div>

              {/* Auth actions */}
              <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                {prov.id === "commandcode" && <>
                  <button type="button" className="btn-primary" disabled={commandBusy}
                    onClick={() => void connectCommandCode("login")}>
                    {commandBusy ? <Loader2 className="size-3 animate-spin" /> : <ExternalLink className="size-3" />}
                    Login (browser)
                  </button>
                  <button type="button" className="btn-secondary" disabled={commandBusy}
                    onClick={() => void connectCommandCode("sync")}>
                    <RefreshCw className="size-3" /> Sync models
                  </button>
                </>}
                {orderedOAuthMethods.map(({ m, idx }, orderPos) => {
                  const isHeadless = /headless|device/i.test(m.label || "");
                  const isPrimary = orderPos === 0;
                  return (
                    <button
                      key={`${prov.id}-oauth-${idx}`}
                      type="button"
                      title={
                        machine === "peer" && !isHeadless
                          ? "Redirects to localhost on target PC — use headless (device code) when connecting remotely"
                          : m.label
                      }
                      onClick={() => void handleStartOAuth(prov.id, idx, m.label || "OAuth")}
                      className={
                        isPrimary
                          ? "px-2.5 py-1 rounded-lg bg-accent/10 hover:bg-accent/15 border border-accent/25 text-meta font-medium text-accent-pale cursor-pointer"
                          : "px-2.5 py-1 rounded-lg bg-elevated hover:bg-active border border-line-strong text-meta text-zinc-300 cursor-pointer"
                      }
                    >
                      {m.label || "Connect OAuth"}
                    </button>
                  );
                })}

                {!isOpenCodeGo && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingKeyFor(editingKeyFor === prov.id ? null : prov.id);
                      setApiKeyDraft("");
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-elevated hover:bg-active border border-line-strong text-meta text-zinc-200 cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3 text-ink-3" />
                    {isConnected ? "Update key" : "API Key"}
                  </button>
                )}

                {isConnected && !isLocal && !isOpenCodeGo && (
                  <button
                    type="button"
                    onClick={async () => {
                      await ocApi.deleteAuth(prov.id);
                      await studioApi.requestEngineReload("provider-disconnect").catch(() => {});
                      await onRefresh();
                      setStatusMsg(`Disconnected ${prov.name}.`);
                    }}
                    title="Remove saved auth"
                    className="p-1 rounded-lg text-ink-3 hover:text-err hover:bg-white/[0.04] cursor-pointer ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {!isOpenCodeGo && editingKeyFor === prov.id && (
                <div className="mt-2.5 flex gap-1.5">
                  <input
                    type="password"
                    autoFocus
                    value={apiKeyDraft}
                    disabled={prov.id === "commandcode" && commandBusy}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        if (prov.id === "commandcode" && commandBusy) return;
                        void handleSaveApiKey(prov.id);
                      }
                    }}
                    placeholder={
                      prov.id === "lmstudio"
                        ? "Paste LM_API_TOKEN..."
                        : `Paste ${prov.name} API key...`
                    }
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-canvas border border-line-strong text-[12px] text-zinc-100 focus:outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    disabled={prov.id === "commandcode" && commandBusy}
                    onClick={() => void handleSaveApiKey(prov.id)}
                    className="px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-accent-fg text-[11.5px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Save
                  </button>
                </div>
              )}

              {isOpenCodeGo && <GoPoolPanel machine={machine} />}
            </div>
          );
        })}
      </div>
    </div>
  );
};
