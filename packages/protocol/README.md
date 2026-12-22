# @notorious/protocol

Message types and schemas shared by the server and every client, and the typed worker channel.

May depend on: nothing inside Notorious (see engineering.md).

## What is here

- `src/collaboration.ts`, `src/collaborationMessages.ts` and `src/collaborationValidate.ts`: the
  collaboration protocol, the schemas of every client message (whose types are inferred from them),
  and the reader that refuses a bad one with a code (collaboration-protocol.md).
- `src/transport.ts`: the in-process and MessagePort transports clients and the server use.
- `src/channel.ts`, `src/messages.ts`, `src/validate.ts`: the typed worker channel. Each message is
  a `@notorious/validation` schema in `messages.ts`, and its type is inferred from it.
- `src/schema.ts`: the schema library: one description of a value reads it from untrusted input and
  writes its JSON Schema. Command inputs and the Core API are written with it. Each schema is a
  `@notorious/validation` schema with `read` and `json` added (validation.md).
- `src/coreApi.ts`, `src/coreTopics.ts`, `src/coreBoard.ts`, `src/coreDocument.ts`: the Core API
  between the headless core and its clients: its messages, topics, methods and events, and the JSON
  Schema document `deno task core:reference` writes (core.md, ADR-0041).
- `src/replay.ts`, `src/replayValidate.ts`: the history worker's messages, each a
  `@notorious/validation` schema in `replay.ts` with its type inferred from it.
