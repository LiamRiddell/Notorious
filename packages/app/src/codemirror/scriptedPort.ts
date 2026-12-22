/**
 * @module
 * The page's end of the second script (ADR-0167): the port `secondScriptLoader.ts` works through,
 * made from the page's bound function, its head, the browser's hashing and its script elements.
 * Everything is read from the scope and document it is given, so a test gives fakes.
 */
import { PAGE_SECOND_SCRIPT_BINDING, PAGE_SECOND_SCRIPT_META } from "@notorious/protocol";
import type * as state from "@codemirror/state";
import { boundFunction } from "../pageBindings.ts";
import { bytesToBase64 } from "../base64.ts";
import { IOError, NotSupportedError, UnauthorizedError } from "@notorious/validation/errors";
import {
  HANDOFF_KEY,
  type HandoffSlot,
  isHandoff,
  type SecondScriptPort,
} from "./secondScriptLoader.ts";

/**
 * How long the port waits for the browser to report a policy refusal after a script was added.
 */
export const REFUSAL_WAIT_MS = 0;

/**
 * The part of a document the port uses: its head's meta elements, the browser's report of a
 * refused script, and a way to add an inline script.
 */
export interface PortDocument {
  /**
   * Adds an inline classic script holding `text` to the page, which runs it as it is added;
   * answers a way to take the element out again.
   */
  addScript(text: string): { remove(): void };
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
  addEventListener(name: "securitypolicyviolation", listener: () => void): void;
  removeEventListener(name: "securitypolicyviolation", listener: () => void): void;
}

/**
 * The port's document over the browser's own.
 */
export function browserDocument(document: Document): PortDocument {
  return {
    addScript: (text) => {
      const element = document.createElement("script");
      element.textContent = text;
      document.head.append(element);
      return element;
    },
    querySelector: (selectors) => document.querySelector(selectors),
    addEventListener: (name, listener) => document.addEventListener(name, listener),
    removeEventListener: (name, listener) => document.removeEventListener(name, listener),
  };
}

/**
 * The slot over an object's symbol property (the global object in the page).
 */
export function globalHandoffSlot(scope: object): HandoffSlot {
  return {
    open: (handoff) => {
      Reflect.set(scope, HANDOFF_KEY, handoff);
    },
    read: () => {
      const found: unknown = Reflect.get(scope, HANDOFF_KEY);
      return isHandoff(found) ? found : undefined;
    },
    close: () => {
      Reflect.deleteProperty(scope, HANDOFF_KEY);
    },
  };
}

/**
 * The hash the document's head names for the second script: a base64 SHA-256, or undefined.
 */
export function expectedSecondHash(
  document: Pick<PortDocument, "querySelector">,
): string | undefined {
  const content = document.querySelector(`meta[name="${PAGE_SECOND_SCRIPT_META}"]`)
    ?.getAttribute("content");
  return typeof content === "string" && /^[A-Za-z0-9+/]{43}=$/.test(content) ? content : undefined;
}

/**
 * The base64 SHA-256 of a text, or undefined where the browser cannot hash (a page that is not a
 * secure context). The browser's own check against the policy still applies then.
 */
export async function sha256Base64(text: string, scope: object): Promise<string | undefined> {
  const crypto: unknown = Reflect.get(scope, "crypto");
  const subtle: unknown = typeof crypto === "object" && crypto !== null
    ? Reflect.get(crypto, "subtle")
    : undefined;
  if (typeof subtle !== "object" || subtle === null) return undefined;
  const digest: unknown = await Reflect.apply(Reflect.get(subtle, "digest"), subtle, [
    "SHA-256",
    new TextEncoder().encode(text),
  ]);
  return digest instanceof ArrayBuffer ? bytesToBase64(new Uint8Array(digest)) : undefined;
}

/**
 * Runs `text` as an inline script in `document`, and rejects when the browser's policy reported
 * a refusal. A classic inline script runs as it is added, so what it did is done by then.
 */
export async function runInlineScript(text: string, document: PortDocument): Promise<void> {
  let refused = false;
  const onViolation = () => {
    refused = true;
  };
  document.addEventListener("securitypolicyviolation", onViolation);
  try {
    const element = document.addScript(text);
    try {
      // The browser reports a refusal as an event, queued after the add.
      await new Promise<void>((done) => setTimeout(done, REFUSAL_WAIT_MS));
    } finally {
      element.remove();
    }
  } finally {
    document.removeEventListener("securitypolicyviolation", onViolation);
  }
  if (refused) {
    throw new UnauthorizedError({
      message: "the page's policy refused the second script",
      part: "page",
    });
  }
}

/**
 * The port for a page: `scope` is the window (its bound functions and `crypto`), `document` its
 * document, `stateModule` the state package this script uses and `shared` the other packages the
 * second script takes from it by name.
 */
export function pagePort(
  scope: object,
  document: PortDocument,
  stateModule: typeof state,
  shared?: Readonly<Record<string, unknown>>,
): SecondScriptPort {
  return {
    request: async () => {
      // Looked up at each request, so a binding that arrives late is still found.
      const bound = boundFunction(scope, PAGE_SECOND_SCRIPT_BINDING);
      if (bound === undefined) {
        throw new NotSupportedError({
          message: "the app does not offer the second script",
          part: "page",
        });
      }
      try {
        return await bound();
      } catch (error) {
        // The binding is the channel to the core: a failure of its own is an IOError.
        throw new IOError({
          message: "the core did not hand over the second script",
          part: "page",
          cause: error,
        });
      }
    },
    expectedHash: () => expectedSecondHash(document),
    hash: (text) => sha256Base64(text, scope),
    run: (text) => runInlineScript(text, document),
    state: stateModule,
    shared,
    slot: globalHandoffSlot(scope),
  };
}
