/**
 * @module
 * The one writer an agent's content is written as (ADR-0406, ADR-0505): `agent:<id>` for an agent
 * with a key, and `agent:<name>` for one let in another way, so every content write of one agent
 * (its first content in a new document, and a plugin's command on a pointed block) is one writer
 * with one undo stack, and two agents with no key are never merged into one.
 */
import type { ContentWriter } from "@notorious/collaboration-server";

/**
 * The longest a content writer's id may be.
 */
const MAX_WRITER_ID = 128;

/**
 * The content writer of the agent whose key is `agent` (null for none) and whose name is `name`.
 */
export function agentContentWriter(agent: string | null, name: string): ContentWriter {
  return { id: `agent:${agent ?? name}`.slice(0, MAX_WRITER_ID), agent: true };
}
