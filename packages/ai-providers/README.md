# @notorious/ai-providers

How the agent chat asks a model (ADR-0530, ai.md). The package holds the AI provider interface we
own and the two files that import the AI SDK (`ai` and its provider packages), so the model worker
and the core import the interface and never the library.

May depend on: `common` and `validation` (see engineering.md). The boundary check allows `@ai-sdk/*`
and `ai` in `src/sdkAdapter.ts` and `src/turnRunner.ts` alone, and refuses the package's own files
any Deno API, so nothing here reads the environment or the disk.

## What is here

- `src/providerTypes.ts`: the messages, tools and capability notices we own.
- `src/sdkAdapter.ts`: the SDK's models. `@ai-sdk/openai-compatible` serves every OpenAI-style
  server (hosted, OpenRouter, Ollama, LM Studio, llama.cpp, vLLM) and the messages model of
  `@ai-sdk/anthropic` serves Anthropic. It learns what its server cannot do (tools, streamed usage,
  streaming) and says so once.
- `src/turnRunner.ts`: one turn over the `ai` package's `streamText`. Streams words, runs each call
  through the caller's `executeTool` (the gateway, where the approval hold and the per-turn undo
  stay), and ends every way, Stop and failure included, with an `end` event and never a throw.
- `src/fencedFetch.ts`: the `fetch` the SDK is given, bound to one host and port. It refuses any
  other host, port, scheme or sign-in and every redirect before anything leaves, caps a reply, and
  times the first byte (five minutes for a local kind) and the quiet after.
- `src/addressRule.ts`: which addresses are accepted. `https` anywhere, plain `http` only for
  `localhost`, loopback and private address literals, never a sign-in, a query or look-alike
  letters.
- `src/toolInput.ts`: a model's tool name and arguments are untrusted; prototype names and keys are
  refused.
- `src/modelDiscovery.ts`: `GET /v1/models` through the fence, bounded: a list of at most 500 plain
  names with no duplicate or prototype name, or one of four reasons (`unreachable`, `not-offered`,
  `not-protocol`, `key-refused`), under its own limits and a 30 second deadline (ADR-0545).
- `src/providerKinds.ts`: the provider kinds as data (OpenRouter, OpenAI, Anthropic, any compatible
  service, Ollama, LM Studio and a local server), the names a kind's list holds that cannot chat,
  and the key placeholders that mean no key.
- `src/discoveryHost.ts`: the `./discovery` entry the core and the model worker import to discover
  models: the address rule, the fenced `fetch`, discovery and the kinds, with none of the AI SDK.
- `src/streamWorker.ts`: the worker body, run under `net` for one host and port and nothing else.
- `fixtures/`: recorded reply shapes for each kind. They follow each vendor's documented streaming
  format; a capture from a live server replaces a file without changing a test.

Every failure is a typed error with a code in `@notorious/validation/errors` (`model.*`), whose
message holds no key, no address and no word a server sent.
