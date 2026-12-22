/**
 * @module
 * What a board actor is given besides its board (boardActor.ts): its clock, where its changes go to be
 * kept, who hears its activity and its connectors' events, its commands and its relationship
 * index's store.
 */
import type { CommandRegistry } from "@notorious/commands";
import type { ActivityChange, ConnectionsBatch } from "@notorious/protocol";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import type { ActorClock } from "./actorClock.ts";
import type { RelationshipStore } from "./boardRelationships.ts";

/**
 * What the run under way carries besides its commands: the assets the core vouched for
 * (ADR-0404 §2) and the group of a command that wrote other documents first (ADR-0404 §5).
 */
export interface RunContext {
  readonly grants: readonly PointerGrant[];
  readonly link: GroupLink | null;
}

/**
 * The context of a run by `client`: its grants, and its group link only when the client is a
 * person or a host's own grouped connection (ADR-0505); an agent's link is never written.
 */
export function runContextFor(
  client: { readonly peer: { readonly kind: string }; readonly grouped?: boolean },
  grants: RunContext["grants"],
  link: RunContext["link"],
): RunContext {
  const linking = client.peer.kind === "person" || client.grouped === true;
  return { grants, link: linking ? link : null };
}

/**
 * The session the locks a writer's change is checked against belong to: a grouped connection that
 * names its agent's own session acts under that session's locks (ADR-0505), any other writer under
 * its own.
 */
export function lockHolder(
  client: { readonly peer: { readonly session: string }; readonly holder?: string | null },
): string {
  return client.holder ?? client.peer.session;
}

/**
 * No run under way.
 */
export const NO_RUN: RunContext = Object.freeze({ grants: [], link: null });

/**
 * Takes a batch of a board's changes to the vault, answering a promise that settles once the
 * vault keeps it where a crash of its worker cannot lose it, or undefined when nothing will say.
 */
export type Persist = (update: Uint8Array) => Promise<void> | undefined;

/**
 * What the actor needs besides its board.
 */
export interface ActorOptions {
  readonly clock?: ActorClock;
  /**
   * Receives each batch of changes, to append to the vault. It may answer a promise that settles
   * once the vault keeps the batch; a writer's done waits for it (ADR-0317).
   */
  readonly persist?: Persist;
  /**
   * Receives the changes each batch committed, with who made them and in which thread, for
   * the core's activity stream (docs/architecture/core.md, step 10).
   */
  readonly activity?: (changes: readonly ActivityChange[]) => void;
  /**
   * Receives what each batch did to connectors, and what it refused to do, for the core's
   * connection events (#531, ADR-0201).
   */
  readonly connections?: (batch: ConnectionsBatch) => void;
  readonly batchMs?: number;
  /**
   * The commands a `run` may name; every command in Notorious unless given.
   */
  readonly registry?: CommandRegistry;
  /**
   * Where the board's relationship index was saved and is saved again (#1270); kept in memory
   * only when not given.
   */
  readonly relationships?: RelationshipStore;
}
