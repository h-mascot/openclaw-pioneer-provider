# OpenClaw Pioneer Provider

OpenClaw provider plugin for Pioneer model routing.

Pioneer exposes both OpenAI-compatible and Anthropic-compatible endpoints at `https://api.pioneer.ai/v1`, plus `GET /v1/models` and the richer `GET /base-models?supports_inference=true` catalog. This plugin registers a `pioneer` provider, discovers available models when `PIONEER_API_KEY` is present, and routes Claude-family models through the Anthropic Messages adapter while routing other models through the OpenAI-compatible chat adapter.

## Install

```bash
openclaw plugins install ./plugins/pioneer-provider --link
openclaw plugins enable pioneer
openclaw config validate
```

## Configure

Use an environment-backed secret. Do not paste the raw API key into config.

```json5
{
  models: {
    providers: {
      pioneer: {
        baseUrl: "https://api.pioneer.ai/v1",
        apiKey: { source: "env", provider: "default", id: "PIONEER_API_KEY" },
        auth: "api-key",
        api: "openai-completions",
        models: [
          { id: "claude-opus-4-7", api: "anthropic-messages", reasoning: true },
          { id: "gpt-5.5", api: "openai-completions", reasoning: true }
        ],
        store: false
      }
    }
  }
}
```

Model discovery is enabled by default. Without a key, the plugin can still populate Pioneer’s public inference catalog from `GET https://api.pioneer.ai/base-models?supports_inference=true`. With a live key, it also calls `GET https://api.pioneer.ai/v1/models`, then merges discovered models with any explicitly configured models.

`store` defaults to `false` in the plugin so development and smoke-test prompts do not get persisted by Pioneer unless you opt in.

## Claude Code

For Claude Code, source the helper:

```bash
export PIONEER_API_KEY="..."
source ./scripts/claude-code-env.sh
claude
```

The helper sets:

```bash
ANTHROPIC_BASE_URL=https://api.pioneer.ai/v1
ANTHROPIC_API_KEY=$PIONEER_API_KEY
CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1
```

Claude Code gateway discovery only adds model IDs that begin with `claude` or `anthropic` to the picker. Non-Claude Pioneer models still belong in OpenClaw provider config or a direct OpenAI-compatible client path.

## Add Many Models

There are two supported paths:

1. Let Pioneer discovery populate models from `/v1/models` and `/base-models?supports_inference=true`.
2. Add explicit entries under `models.providers.pioneer.models` for stable aliases, model-specific API adapters, context windows, and token limits.

Claude-family IDs should use `api: "anthropic-messages"`. GPT, Qwen, Llama, DeepSeek, and other OpenAI-compatible IDs should use `api: "openai-completions"`.

## Test

```bash
npm test
```

Live inference requires `PIONEER_API_KEY`.
