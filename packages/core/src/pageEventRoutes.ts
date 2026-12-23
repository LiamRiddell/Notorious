/**
 * @module
 * Where each event from the core goes on the page bridge (ADR-0041): the topic it belongs to and
 * its name there, and which of a board's events a window that is not on screen is still sent.
 */
import type { AppEvent } from "./appCoreTypes.ts";

/**
 * An event bound for one topic, before its number is given.
 */
export interface Routed {
  readonly topic: string;
  readonly name: string;
  readonly data: unknown;
}

/**
 * Where an event from the core goes: a board's events to its board topic, a vault's to that
 * vault's topic (the page follows only the vault it shows), and the rest to the app topic.
 */
export function routeOf(event: AppEvent): Routed {
  switch (event.type) {
    case "board.patch":
      return { topic: `board/${event.patch.board}`, name: event.type, data: event.patch };
    case "board.locks":
    case "board.presence":
    case "board.votes":
    case "board.results":
    case "board.content.window":
    case "board.reloaded":
    case "board.image.request": {
      const { type: name, ...data } = event;
      return { topic: `board/${event.board}`, name, data };
    }
    // A board's connector events go to the board's own connections topic (#531, ADR-0201).
    case "board.connections":
      return {
        topic: `connections/${event.batch.board}`,
        name: "connections.changed",
        data: event.batch,
      };
    case "app.changed":
    case "vault.shown":
    case "agent.approvals":
    case "export.progress":
    case "folder.waiting": {
      const { type: name, ...data } = event;
      return { topic: "app", name, data };
    }
    // A replay's frames and its closing go to its own topic, which the replay view follows.
    case "replay.frame":
      return { topic: `replay/${event.frame.session}`, name: event.type, data: event.frame };
    case "replay.closed": {
      const { type: name, ...data } = event;
      return { topic: `replay/${event.session}`, name, data };
    }
    // A vault's activity goes to its own topic, which the activity log follows.
    case "activity.added":
      return {
        topic: `activity/${event.vault}`,
        name: event.type,
        data: { entries: event.entries },
      };
    // A thread's messages go to its own topic, which the thread panel follows.
    case "thread.message":
      return {
        topic: `thread/${event.thread}`,
        name: event.type,
        data: { thread: event.thread, message: event.message },
      };
    // A run's progress goes to the topic of its run id, which the chat follows (ADR-0538).
    case "run.event":
      return { topic: `run/${event.run}`, name: event.event.name, data: event.event.data };
    default: {
      const { type: name, vault, ...data } = event;
      return { topic: `vault/${vault}`, name, data };
    }
  }
}

/**
 * The events a board's topics still send a window that is not on screen: who is here, a picture
 * an agent waits for, and a board worker started again, which the page reads the board after.
 */
const SENT_WHILE_HIDDEN: ReadonlySet<string> = new Set([
  "board.presence",
  "board.image.request",
  "board.reloaded",
]);

/**
 * Whether a window that is not on screen is sent nothing of `routed`: an event of a board or
 * its connections that draws the board.
 */
export function heldWhileHidden(routed: Routed): boolean {
  const board = routed.topic.startsWith("board/") || routed.topic.startsWith("connections/");
  return board && !SENT_WHILE_HIDDEN.has(routed.name);
}
