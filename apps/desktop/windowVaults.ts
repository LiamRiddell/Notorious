/**
 * @module
 * Which window holds which vault (#246, ADR-0256): the rule behind "Open in another window" and
 * the vault launcher's open elsewhere state. A window shows one vault, and a vault shows in one
 * window, because each change folder has one writer and a vault's worker is fenced to its folder.
 * A window that asks for a vault another window holds is told which window, so the caller brings
 * that one forward instead of opening a second writer.
 *
 * A window that closes while its vault saves keeps its claim until the save settles, so a second
 * window can never open a vault that is still being written. A save that never settles gives the
 * claim up after `SAVE_WAIT_MS`, so a stuck save cannot keep a vault shut for good.
 *
 * The host holds the registry; the core gains per-window sessions before anything opens a second
 * window (docs/architecture/desktop-shell.md), and then asks it.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Free
 *   Free --> Held: claim by a window
 *   Held --> Held: claim by the same window
 *   Held --> Free: release, or the window takes another vault
 *   Held --> Closing: window closes with a save running
 *   Closing --> Free: save settles, or SAVE_WAIT_MS passes
 * ```
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * The most windows that may hold a vault at once.
 */
export const MAX_WINDOWS = 16;

/**
 * How long a closing window's claim waits for its vault to finish saving.
 */
export const SAVE_WAIT_MS = 10_000;

/**
 * A vault's id, as the core writes it.
 */
const VAULT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * A window's name, chosen by the host.
 */
const WINDOW_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The answer to a claim: the window holds the vault, another window already does, or the claim
 * was not one the registry will take.
 */
export type VaultClaim =
  | { readonly kind: "held" }
  | { readonly kind: "elsewhere"; readonly window: string }
  | {
    readonly kind: "refused";
    readonly reason: "bad_vault" | "bad_window" | "window_closing" | "too_many_windows";
  };

/**
 * How a closing window's claim ended.
 */
export type ClosingEnd = "saved" | "failed" | "timed-out";

/**
 * The windows and the vaults they hold.
 */
export class WindowVaults {
  readonly #vaultOf = new Map<string, string>();
  readonly #ownerOf = new Map<string, string>();
  readonly #closing = new Set<string>();
  readonly #wait: number;

  constructor(options: { readonly saveWaitMs?: number } = {}) {
    this.#wait = options.saveWaitMs ?? SAVE_WAIT_MS;
  }

  /**
   * The window asks to hold the vault. A window that holds another vault lets it go first, once
   * the claim is granted; a vault another window holds, or one whose window is still closing,
   * is `elsewhere`, naming the window.
   */
  claim(vault: string, window: string): VaultClaim {
    if (!VAULT_ID.test(vault)) return { kind: "refused", reason: "bad_vault" };
    if (!WINDOW_ID.test(window)) return { kind: "refused", reason: "bad_window" };
    const owner = this.#ownerOf.get(vault);
    if (owner !== undefined && owner !== window) return { kind: "elsewhere", window: owner };
    if (this.#closing.has(window)) return { kind: "refused", reason: "window_closing" };
    if (!this.#vaultOf.has(window) && this.#vaultOf.size >= MAX_WINDOWS) {
      return { kind: "refused", reason: "too_many_windows" };
    }
    const before = this.#vaultOf.get(window);
    if (before !== undefined && before !== vault) this.#ownerOf.delete(before);
    this.#vaultOf.set(window, vault);
    this.#ownerOf.set(vault, window);
    return { kind: "held" };
  }

  /**
   * The window lets go of its vault at once (it was switched away, or closed with nothing to
   * save). A window that holds nothing is not an error.
   */
  release(window: string): void {
    const vault = this.#vaultOf.get(window);
    if (vault === undefined) return;
    this.#vaultOf.delete(window);
    if (this.#ownerOf.get(vault) === window) this.#ownerOf.delete(vault);
  }

  /**
   * The window is closing while `saving` runs: its vault stays held until the save settles, and
   * for at most `SAVE_WAIT_MS`, then the window lets go. Answers how it ended; never rejects.
   */
  async closing(window: string, saving: Promise<unknown>): Promise<ClosingEnd> {
    if (!this.#vaultOf.has(window)) return "saved";
    this.#closing.add(window);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = await Promise.race([
      // A save that failed lets the vault go as one that ended; why it failed is logged.
      saving.then(
        (): ClosingEnd => "saved",
        (error): ClosingEnd => loggedFallback(error, "failed", "shell"),
      ),
      new Promise<ClosingEnd>((done) => {
        timer = setTimeout(() => done("timed-out"), this.#wait);
      }),
    ]);
    clearTimeout(timer);
    this.#closing.delete(window);
    this.release(window);
    return ended;
  }

  /**
   * The window that holds the vault, or null.
   */
  windowOf(vault: string): string | null {
    return this.#ownerOf.get(vault) ?? null;
  }

  /**
   * The vault the window holds, or null.
   */
  vaultOf(window: string): string | null {
    return this.#vaultOf.get(window) ?? null;
  }

  /**
   * Whether the vault is open in a window other than `window`: what the launcher shows as
   * open in another window. A vault held by no one is not.
   */
  openElsewhere(vault: string, window: string): boolean {
    const owner = this.#ownerOf.get(vault);
    return owner !== undefined && owner !== window;
  }

  /**
   * How many windows hold a vault now.
   */
  get size(): number {
    return this.#vaultOf.size;
  }
}
