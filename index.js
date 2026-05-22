import { defineSingleProviderPluginEntry } from "openclaw/plugin-sdk/provider-entry";
import { buildProviderReplayFamilyHooks } from "openclaw/plugin-sdk/provider-model-shared";

const PROVIDER_ID = "pioneer";
const DEFAULT_BASE_URL = "https://api.pioneer.ai/v1";
const DEFAULT_API_BASE_URL = "https://api.pioneer.ai";
const DEFAULT_CONTEXT_WINDOW = 200_000;
const DEFAULT_MAX_TOKENS = 16_384;
const DISCOVERY_TIMEOUT_MS = 10_000;

const FALLBACK_MODELS = [
  { id: "claude-opus-4-7", name: "Claude Opus 4.7", api: "anthropic-messages", reasoning: true },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", api: "anthropic-messages", reasoning: true },
  { id: "gpt-5.5", name: "GPT-5.5", api: "openai-completions", reasoning: true },
  { id: "gpt-4.1", name: "GPT-4.1", api: "openai-completions", reasoning: false },
  { id: "Qwen/Qwen3-8B", name: "Qwen3 8B", api: "openai-completions", reasoning: true, contextWindow: 131_000 },
  { id: "deepseek-ai/DeepSeek-V3.1", name: "DeepSeek V3.1", api: "openai-completions", reasoning: true, contextWindow: 163_000 },
  { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", api: "openai-completions", reasoning: true, contextWindow: 131_000 },
  { id: "moonshotai/Kimi-K2.6", name: "Kimi K2.6", api: "openai-completions", reasoning: true, contextWindow: 262_000 },
];

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function readPluginConfig(config) {
  const raw = asObject(config?.plugins?.entries?.[PROVIDER_ID]?.config);
  return {
    baseUrl: readString(raw.baseUrl) ?? DEFAULT_BASE_URL,
    modelDiscovery: raw.modelDiscovery !== false,
    defaultContextWindow: readPositiveInteger(raw.defaultContextWindow, DEFAULT_CONTEXT_WINDOW),
    defaultMaxTokens: readPositiveInteger(raw.defaultMaxTokens, DEFAULT_MAX_TOKENS),
    store: raw.store === true,
  };
}

function readConfiguredProvider(config) {
  return asObject(config?.models?.providers?.[PROVIDER_ID]);
}

function resolveBaseUrl(config) {
  const pluginConfig = readPluginConfig(config);
  const configured = readConfiguredProvider(config);
  return readString(configured.baseUrl) ?? pluginConfig.baseUrl;
}

function readString(value) {
  return typeof value === "string" && value.trim() ? value.trim().replace(/\/+$/u, "") : undefined;
}

function readPositiveInteger(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallback;
}

function isAnthropicModel(modelId) {
  const normalized = String(modelId || "").toLowerCase();
  return normalized.startsWith("claude") || normalized.startsWith("anthropic/");
}

function modelDefinition(model, defaults) {
  const id = typeof model === "string" ? model : model.id;
  const name = typeof model === "string" ? model : model.name ?? model.display_name ?? model.id;
  const api = typeof model === "string" ? undefined : model.api;
  const contextWindow = typeof model === "object"
    ? readPositiveInteger(model.contextWindow ?? model.context_length ?? model.context, defaults.contextWindow)
    : defaults.contextWindow;
  const maxTokens = typeof model === "object"
    ? readPositiveInteger(model.maxTokens ?? model.max_tokens, defaults.maxTokens)
    : defaults.maxTokens;
  return {
    id,
    name: name || id,
    api: api ?? (isAnthropicModel(id) ? "anthropic-messages" : "openai-completions"),
    baseUrl: defaults.baseUrl,
    reasoning: typeof model === "object" && typeof model.reasoning === "boolean" ? model.reasoning : isReasoningLikely(id),
    input: ["text"],
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow,
    maxTokens,
  };
}

function isReasoningLikely(modelId) {
  const normalized = String(modelId || "").toLowerCase();
  return normalized.includes("opus")
    || normalized.includes("sonnet")
    || normalized.includes("gpt-5")
    || normalized.includes("qwen3")
    || normalized.includes("deepseek")
    || normalized.includes("reason");
}

function normalizeModelListPayload(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : [];
  return data
    .map((entry) => {
      if (typeof entry === "string") return { id: entry };
      if (!entry || typeof entry !== "object") return null;
      const id = readString(entry.id ?? entry.model ?? entry.name);
      if (!id) return null;
      return {
        id,
        name: readString(entry.display_name ?? entry.name) ?? id,
      };
    })
    .filter(Boolean);
}

function normalizeBaseModelsPayload(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : Array.isArray(payload) ? payload : [];
  return data
    .map((entry) => {
      if (typeof entry === "string") return { id: entry };
      if (!entry || typeof entry !== "object") return null;
      if (entry.supports_inference === false || entry.supportsInference === false) return null;
      const id = readString(entry.id ?? entry.model_id ?? entry.model ?? entry.name);
      if (!id) return null;
      return {
        id,
        name: readString(entry.display_name ?? entry.label ?? entry.name) ?? id,
        contextWindow: readPositiveInteger(entry.context_length ?? entry.contextWindow ?? entry.context, undefined),
      };
    })
    .filter(Boolean);
}

async function fetchJsonOrEmpty({ url, apiKey, fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    "Accept": "application/json",
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers["X-API-Key"] = apiKey;
  }
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (!response.ok) return undefined;
    return await response.json();
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPioneerModels({ baseUrl, apiKey, fetchImpl = fetch, timeoutMs = DISCOVERY_TIMEOUT_MS }) {
  if (!fetchImpl) return [];
  const normalizedBaseUrl = readString(baseUrl) ?? DEFAULT_BASE_URL;
  const apiBaseUrl = normalizedBaseUrl.endsWith("/v1")
    ? normalizedBaseUrl.slice(0, -3)
    : DEFAULT_API_BASE_URL;
  const catalogRequests = [
    fetchJsonOrEmpty({ url: `${apiBaseUrl}/base-models?supports_inference=true`, apiKey, fetchImpl, timeoutMs }),
  ];
  if (apiKey) {
    catalogRequests.unshift(fetchJsonOrEmpty({ url: `${normalizedBaseUrl}/models`, apiKey, fetchImpl, timeoutMs }));
  }
  const [firstPayload, secondPayload] = await Promise.all(catalogRequests);
  const v1ModelsPayload = apiKey ? firstPayload : undefined;
  const baseModelsPayload = apiKey ? secondPayload : firstPayload;
  return uniqueModels([
    ...normalizeModelListPayload(v1ModelsPayload),
    ...normalizeBaseModelsPayload(baseModelsPayload),
  ]);
}

function uniqueModels(models) {
  const seen = new Set();
  const out = [];
  for (const model of models) {
    const id = String(typeof model === "string" ? model : model?.id ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(model);
  }
  return out;
}

function buildProvider({ config, apiKey, discoveredModels = [] }) {
  const pluginConfig = readPluginConfig(config);
  const configured = readConfiguredProvider(config);
  const baseUrl = readString(configured.baseUrl) ?? pluginConfig.baseUrl;
  const contextWindow = readPositiveInteger(configured.contextWindow, pluginConfig.defaultContextWindow);
  const maxTokens = readPositiveInteger(configured.maxTokens, pluginConfig.defaultMaxTokens);
  const store = typeof configured.store === "boolean" ? configured.store : pluginConfig.store;
  const configuredModels = Array.isArray(configured.models) ? configured.models : [];
  const models = uniqueModels([
    ...configuredModels,
    ...discoveredModels,
    ...FALLBACK_MODELS,
  ]).map((model) => modelDefinition(model, { baseUrl, contextWindow, maxTokens }));

  return {
    baseUrl,
    apiKey,
    auth: "api-key",
    api: "openai-completions",
    request: {
      auth: {
        mode: "authorization-bearer",
        token: apiKey,
      },
    },
    params: {
      store,
    },
    models,
  };
}

const replayHooks = buildProviderReplayFamilyHooks({ family: "hybrid-anthropic-openai" });

export async function discoverPioneerModelsForTest(params) {
  return await fetchPioneerModels(params);
}

export function buildPioneerProviderForTest(params) {
  return buildProvider(params);
}

export default defineSingleProviderPluginEntry({
  id: PROVIDER_ID,
  name: "Pioneer Provider",
  description: "Pioneer OpenAI- and Anthropic-compatible model provider for OpenClaw.",
  provider: {
    id: PROVIDER_ID,
    label: "Pioneer",
    docsPath: "/providers/pioneer",
    envVars: ["PIONEER_API_KEY"],
    auth: [{
      methodId: "api-key",
      label: "Pioneer API key",
      hint: "OpenAI- and Anthropic-compatible Pioneer models",
      optionKey: "pioneerApiKey",
      flagName: "--pioneer-api-key",
      envVar: "PIONEER_API_KEY",
      promptMessage: "Enter Pioneer API key",
      defaultModel: "pioneer/claude-sonnet-4-6",
      expectedProviders: [PROVIDER_ID],
      applyConfig: (cfg) => ({
        ...cfg,
        models: {
          ...cfg.models,
          providers: {
            ...cfg.models?.providers,
            [PROVIDER_ID]: buildProvider({ config: cfg, apiKey: "${PIONEER_API_KEY}" }),
          },
        },
      }),
    }],
    catalog: {
      run: async (ctx) => {
        const { apiKey } = ctx.resolveProviderApiKey(PROVIDER_ID);
        if (!apiKey) return null;
        const pluginConfig = readPluginConfig(ctx.config);
        const baseUrl = resolveBaseUrl(ctx.config);
        const discoveredModels = pluginConfig.modelDiscovery
          ? await fetchPioneerModels({ baseUrl, apiKey })
          : [];
        return { provider: buildProvider({ config: ctx.config, apiKey, discoveredModels }) };
      },
      staticRun: async (ctx) => ({ provider: buildProvider({ config: ctx.config, apiKey: "" }) }),
    },
    resolveDynamicModel: (ctx) => modelDefinition(ctx.modelId, {
      baseUrl: resolveBaseUrl(ctx.config),
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxTokens: DEFAULT_MAX_TOKENS,
    }),
    normalizeTransport: ({ api, baseUrl }) => {
      const normalized = readString(baseUrl);
      return normalized && normalized !== baseUrl ? { api, baseUrl: normalized } : undefined;
    },
    ...replayHooks,
  },
});
