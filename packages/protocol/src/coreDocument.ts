/**
 * @module
 * The Core API written out as one JSON Schema document (docs/reference/core-api.json), so a
 * client or a core in another language can be checked against the same contract the
 * TypeScript core reads its messages with. `deno task core:reference` writes it, and a test
 * fails when the checked-in file differs from what this builds.
 *
 * ```mermaid
 * flowchart LR
 *   SCHEMAS["Envelope, method and event schemas"] --> DOCUMENT["coreApiDocument"]
 *   TOPICS["Topic kinds"] --> DOCUMENT
 *   DOCUMENT --> FILE["docs/reference/core-api.json"]
 * ```
 */
import {
  CORE_API_VERSION,
  CORE_CLIENT_SCHEMAS,
  CORE_ERROR_CODES,
  CORE_EVENTS,
  CORE_METHODS,
  CORE_SERVER_SCHEMAS,
} from "./coreApi.ts";
import { CORE_EVENT_DESCRIPTIONS, CORE_METHOD_DESCRIPTIONS } from "./coreApiDescriptions.ts";
import { TOPIC_KIND_NAMES, TOPIC_KINDS, topicPattern } from "./coreTopics.ts";
import type { JsonSchema } from "./schema.ts";
import { PROTOCOL_VERSION } from "./version.ts";

/**
 * The Core API as one JSON Schema document: the envelopes under `$defs`, then each method's
 * parameters, each event's data and each topic kind, in name order.
 */
export function coreApiDocument(): JsonSchema {
  // Entries in name order, so the written file only changes when the contract does.
  const byName = <T>(entries: Iterable<[string, T]>) =>
    [...entries].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  // What each method does and each event is, by name: read here, not when the module loads, so a
  // page that imports the protocol does not carry the words.
  const METHOD_WORDS = new Map(Object.entries(CORE_METHOD_DESCRIPTIONS));
  const EVENT_WORDS = new Map(Object.entries(CORE_EVENT_DESCRIPTIONS));
  const topic = { type: "string", pattern: topicPattern() };
  const withTopic = (schema: JsonSchema): JsonSchema => {
    const properties = schema["properties"];
    const fields = typeof properties === "object" && properties !== null ? properties : {};
    return { ...schema, properties: { ...fields, topic } };
  };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Notorious Core API",
    description:
      "The messages between the headless core and its clients (docs/architecture/core.md)",
    version: CORE_API_VERSION,
    protocol: PROTOCOL_VERSION,
    $defs: {
      request: CORE_CLIENT_SCHEMAS.request.json,
      subscribe: withTopic(CORE_CLIENT_SCHEMAS.subscribe.json),
      unsubscribe: withTopic(CORE_CLIENT_SCHEMAS.unsubscribe.json),
      reply: { oneOf: [CORE_SERVER_SCHEMAS.replied.json, CORE_SERVER_SCHEMAS.refused.json] },
      event: withTopic(CORE_SERVER_SCHEMAS.event.json),
    },
    errorCodes: [...CORE_ERROR_CODES],
    methods: Object.fromEntries(
      byName(CORE_METHODS).map(([name, method]) => [
        name,
        {
          description: METHOD_WORDS.get(name) ?? "",
          remembered: method.remembered,
          params: method.params.json,
          reply: method.reply.json,
        },
      ]),
    ),
    events: Object.fromEntries(
      byName(CORE_EVENTS).map(([name, event]) => [
        name,
        { topic: event.topic, description: EVENT_WORDS.get(name) ?? "", data: event.data.json },
      ]),
    ),
    topics: Object.fromEntries(
      TOPIC_KIND_NAMES.map((kind) => {
        const id = TOPIC_KINDS[kind].id;
        return [kind, { description: TOPIC_KINDS[kind].description, id: id?.source ?? null }];
      }),
    ),
  };
}
