/**
 * @module
 * How messages travel between the collaboration server and a client. The server and its
 * actors see only this interface, so a WebSocket transport can be added later without
 * touching them (docs/architecture/collaboration.md, Built to be lifted out).
 *
 * Two transports exist today: in process, for clients on the same thread (tests, and the
 * MCP gateway when it runs beside the board), and over a MessagePort, for clients on another
 * thread, such as the core talking to a board worker.
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * One end of a connection.
 */
export interface Transport {
  /**
   * Sends a message to the other end. Never throws: a closed transport drops it.
   */
  send(message: unknown): void;
  /**
   * Receives every message from the other end. Set once.
   */
  onMessage(handler: (message: unknown) => void): void;
  /**
   * Called once when either end closes.
   */
  onClose(handler: () => void): void;
  close(): void;
}

/**
 * One end of an in-process pair.
 */
class InProcessEnd implements Transport {
  peer: InProcessEnd | null = null;
  #handler: ((message: unknown) => void) | null = null;
  #onClose: (() => void) | null = null;
  #closed = false;

  send(message: unknown): void {
    const peer = this.peer;
    if (this.#closed || peer === null) return;
    // Delivered on a later microtask, in order, so a reply never runs inside its request.
    queueMicrotask(() => peer.#deliver(message));
  }

  #deliver(message: unknown): void {
    if (!this.#closed) this.#handler?.(message);
  }

  onMessage(handler: (message: unknown) => void): void {
    this.#handler = handler;
  }

  onClose(handler: () => void): void {
    this.#onClose = handler;
  }

  /**
   * Closes after the messages already sent have arrived, so a last reply is never lost.
   */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    const peer = this.peer;
    queueMicrotask(() => {
      this.#onClose?.();
      peer?.close();
    });
  }
}

/**
 * Two connected in-process ends: one for the server, one for the client.
 */
export function inProcessPair(): [Transport, Transport] {
  const serverEnd = new InProcessEnd();
  const clientEnd = new InProcessEnd();
  serverEnd.peer = clientEnd;
  clientEnd.peer = serverEnd;
  return [serverEnd, clientEnd];
}

/**
 * The part of MessagePort a transport uses.
 */
export interface PortLike {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  close(): void;
}

/**
 * A transport over a MessagePort, for a client on another thread. Messages are cloned.
 */
export function portTransport(port: PortLike): Transport {
  let onClose: (() => void) | null = null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    port.onmessage = null;
    port.close();
    onClose?.();
  };
  return {
    send(message) {
      if (closed) return;
      try {
        port.postMessage(message);
      } catch (error) {
        // A port that cannot take a message ends the connection, and why is logged: a message
        // that cannot be cloned is a fault worth knowing about.
        logError(UnexpectedError.from(error));
        close();
      }
    },
    onMessage(handler) {
      port.onmessage = (event: MessageEvent) => {
        // A message the port could not clone, or a close notice, ends the connection.
        if (event.data === CLOSE) close();
        else handler(event.data);
      };
      port.onmessageerror = () => close();
    },
    onClose(handler) {
      onClose = handler;
    },
    close() {
      if (closed) return;
      try {
        port.postMessage(CLOSE);
      } catch (error) {
        // The other end is already gone, so the notice has nowhere to go; why is logged.
        logError(UnexpectedError.from(error));
      }
      close();
    },
  };
}

/**
 * Sent through a port to say this end is closing; ports have no close event of their own.
 */
export const CLOSE = "notorious.collaboration.close";
