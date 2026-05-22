import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = dirname(here);
const localOpenClawModule = join(packageRoot, "node_modules", "openclaw");
const globalOpenClawModule = "/home/henrymascot/.npm-global/lib/node_modules/openclaw";

if (!existsSync(localOpenClawModule) && existsSync(globalOpenClawModule)) {
  await mkdir(dirname(localOpenClawModule), { recursive: true });
  await symlink(globalOpenClawModule, localOpenClawModule, "dir");
}

const {
  default: plugin,
  buildPioneerProviderForTest,
  discoverPioneerModelsForTest,
} = await import("../index.js");

const config = {
  plugins: {
    entries: {
      pioneer: {
        config: {
          baseUrl: "https://example.test/v1",
        },
      },
    },
  },
  models: {
    providers: {},
  },
};

const provider = buildPioneerProviderForTest({
  config,
  apiKey: "pio_test",
  discoveredModels: [
    { id: "claude-test-model", name: "Claude Test" },
    { id: "gpt-test-model", name: "GPT Test" },
  ],
});

assert.equal(provider.baseUrl, "https://example.test/v1");
assert.equal(provider.params.store, false);
assert.equal(provider.models.find((model) => model.id === "claude-test-model").api, "anthropic-messages");
assert.equal(provider.models.find((model) => model.id === "gpt-test-model").api, "openai-completions");
assert.ok(provider.models.some((model) => model.id === "claude-sonnet-4-6"));
assert.ok(provider.models.some((model) => model.id === "gpt-5.5"));
assert.ok(provider.models.some((model) => model.id === "moonshotai/Kimi-K2.6"));

const providerOverride = buildPioneerProviderForTest({
  config: {
    plugins: { entries: { pioneer: { config: { baseUrl: "https://wrong.test/v1" } } } },
    models: {
      providers: {
        pioneer: {
          baseUrl: "https://override.test/v1/",
          models: ["deepseek-ai/DeepSeek-R1"],
        },
      },
    },
  },
  apiKey: "pio_test",
});
assert.equal(providerOverride.baseUrl, "https://override.test/v1");
assert.equal(providerOverride.models.find((model) => model.id === "deepseek-ai/DeepSeek-R1").api, "openai-completions");

const fetched = await discoverPioneerModelsForTest({
  baseUrl: "https://example.test/v1",
  apiKey: "pio_test",
  fetchImpl: async (url, init) => {
    assert.equal(init.headers["Authorization"], "Bearer pio_test");
    assert.equal(init.headers["X-API-Key"], "pio_test");
    if (url === "https://example.test/v1/models") {
      return {
        ok: true,
        async json() {
          return {
            data: [
              { id: "claude-live", display_name: "Claude Live" },
              { id: "Qwen/Qwen3-8B" },
            ],
          };
        },
      };
    }
    assert.equal(url, "https://example.test/base-models?supports_inference=true");
    return {
      ok: true,
      async json() {
        return [
          { model_id: "deepseek-ai/DeepSeek-V3.1", label: "DeepSeek V3.1", context_length: 163000, supports_inference: true },
          { model_id: "encoder-only", label: "Encoder Only", supports_inference: false },
        ];
      },
    };
  },
});

assert.deepEqual(fetched, [
  { id: "claude-live", name: "Claude Live" },
  { id: "Qwen/Qwen3-8B", name: "Qwen/Qwen3-8B" },
  { id: "deepseek-ai/DeepSeek-V3.1", name: "DeepSeek V3.1", contextWindow: 163000 },
]);

const publicCatalogOnly = await discoverPioneerModelsForTest({
  baseUrl: "https://example.test/v1",
  fetchImpl: async (url, init) => {
    assert.equal(url, "https://example.test/base-models?supports_inference=true");
    assert.equal(init.headers.Authorization, undefined);
    assert.equal(init.headers["X-API-Key"], undefined);
    return {
      ok: true,
      async json() {
        return { models: [{ id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", supports_inference: true }] };
      },
    };
  },
});
assert.deepEqual(publicCatalogOnly, [
  { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", contextWindow: undefined },
]);

const registered = [];
const catalogs = [];
plugin.register({
  registerProvider(providerEntry) {
    registered.push(providerEntry);
  },
  registerModelCatalogProvider(catalogEntry) {
    catalogs.push(catalogEntry);
  },
});
assert.equal(registered.length, 1);
assert.equal(registered[0].id, "pioneer");
assert.equal(catalogs.length, 1);
assert.equal(catalogs[0].provider, "pioneer");

console.log("pioneer-provider smoke ok");
