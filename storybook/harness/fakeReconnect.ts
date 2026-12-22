/**
 * @module
 * The fake board's `board.block.remove` with reconnect (#502): the core's own `planReconnect`
 * over the draft's connectors, each new connector put in the draft before the block goes, drawn
 * as the core draws it. A refusal is answered with its code, never thrown.
 */
import type { SceneConnector } from "@notorious/canvas";
import { CommandError, planReconnect, type ReconnectSource } from "@notorious/commands";
import { planConnectMany } from "@notorious/plugin-connectors/commands";
import { CONNECTION_RULES, type ConnectionRule } from "@notorious/model/blocks";
import type { Connector } from "@notorious/model";
import type { CommandDraft } from "./fakeBoard/commandDraft.ts";

/**
 * A draft connector as the core's planner reads one: no stacking key, and `auto` where an end
 * names no anchor.
 */
function asConnector(line: SceneConnector): Connector {
  return {
    id: line.id,
    from: line.from,
    to: line.to,
    label: line.label,
    z: "",
    fromAnchor: line.fromAnchor ?? "auto",
    toAnchor: line.toAnchor ?? "auto",
    ...(line.style === undefined ? {} : { style: line.style }),
  };
}

/**
 * The draft as reconnecting reads it.
 */
function draftSource(draft: CommandDraft): ReconnectSource {
  return {
    connectorsTouching: (id) =>
      [...draft.connectors.values()]
        .filter((line) => line.from === id || line.to === id)
        .map(asConnector),
    hasConnector: (id) => draft.connectors.has(id),
  };
}

/**
 * Joins what fed block `id` to what it fed, in the draft, before a removal of `removed` (which
 * holds `id`); answers the refusal's code when the core refuses.
 */
export function joinAroundInDraft(
  draft: CommandDraft,
  id: string,
  removed: ReadonlySet<string>,
): string | undefined {
  let plan;
  try {
    plan = planReconnect(draftSource(draft), id, removed);
  } catch (error) {
    if (error instanceof CommandError) return error.code;
    throw error;
  }
  for (const operation of plan) {
    if (operation.action !== "connect") continue;
    const { action: _action, label, ...line } = operation;
    draft.connectors.set(line.id, { ...line, label: label ?? "" });
    draft.changedConnectors.add(line.id);
  }
  return undefined;
}

/**
 * Joins many blocks to one in the draft, as `board.connector.add_many` does (#525): the core's
 * own `planConnectMany` over the draft; answers the refusal's code when the core refuses.
 */
export function connectManyInDraft(
  draft: CommandDraft,
  input: Record<string, unknown>,
): string | undefined {
  const from = input["from"];
  const to = input["to"];
  if (!Array.isArray(from) || !from.every((each) => typeof each === "string")) {
    return "not ids";
  }
  if (typeof to !== "string") return "not an id";
  // The rules are read as the core reads them: only the three names count.
  const refuse = input["refuse"];
  const rules = Array.isArray(refuse) ? refuse.filter(isRule) : undefined;
  let plan;
  try {
    plan = planConnectMany({
      hasBlock: (id) => draft.blocks.has(id),
      hasConnector: (id) => draft.connectors.has(id),
      connectors: () => draft.connectors.values(),
      // The story board is one that says nothing about its lines, so they stay elbowed.
      newLineShape: () => "elbowed",
    }, {
      from,
      to,
      ...(rules === undefined ? {} : { refuse: rules }),
      ...(input["skip_refused"] === true ? { skip_refused: true } : {}),
    });
  } catch (error) {
    if (error instanceof CommandError) return error.code;
    throw error;
  }
  for (const operation of plan) {
    if (operation.action !== "connect") continue;
    const { action: _action, label, ...line } = operation;
    draft.connectors.set(line.id, { ...line, label: label ?? "" });
    draft.changedConnectors.add(line.id);
  }
  return undefined;
}

/**
 * Whether a value names one of the connection rules.
 */
function isRule(value: unknown): value is ConnectionRule {
  return CONNECTION_RULES.some((rule) => rule === value);
}
