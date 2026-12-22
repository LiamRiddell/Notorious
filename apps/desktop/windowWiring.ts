/**
 * @module
 * Joins the window host (windowHost.ts) to the core host and the app's lifetime (#246, ADR-0269):
 * the core's requests to open a vault in a window reach the host, the vault the core shows is the
 * vault the first window holds, the host's word on which vaults other windows hold reaches the
 * core (and so the launcher), and the folder a second start was started on is acted on.
 *
 * The core host starts before the window host can (the host asks the core for the recent list),
 * so the core is given `LateWindowRequests` first and the host is bound to it once it exists. A
 * request that arrives before then is refused by name.
 */
import type { WindowOutcome } from "@notorious/core";
import { isNotoriousError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import type { LaunchRequest } from "./launchRequest.ts";
import type { WindowRequests } from "./coreHostTypes.ts";
import { WindowHost, type WindowHostOptions } from "./windowHost.ts";

/**
 * The window requests the core is started with, before the window host exists.
 */
export class LateWindowRequests implements WindowRequests {
  readonly available: boolean;
  #host: WindowHost | null = null;

  constructor(available: boolean) {
    this.available = available;
  }

  /**
   * Gives requests to the host from now on.
   */
  bind(host: WindowHost): void {
    this.#host = host;
  }

  open(request: { readonly vault: string; readonly path: string }): Promise<WindowOutcome> {
    return this.#host?.open(request) ??
      Promise.resolve({ kind: "refused", reason: "sessions_unavailable" });
  }
}

/**
 * What the wiring reads and tells the core.
 */
export interface WiringCore {
  listen(listener: (event: { readonly type: string; readonly id?: string }) => void): () => void;
  snapshot(): Promise<{
    readonly vault?: { readonly id: string } | null;
    readonly recent?: readonly { readonly id: string; readonly path: string }[];
  }>;
  announceWindows(
    state: { readonly canOpen: boolean; readonly elsewhere: readonly string[] },
  ): void;
}

/**
 * Makes the window host for the core, following the vault the core shows and telling the core
 * what the other windows hold.
 */
export function wireWindows(
  core: WiringCore,
  requests: LateWindowRequests,
  options: Omit<WindowHostOptions, "known" | "announce">,
): WindowHost {
  const host = new WindowHost({
    ...options,
    known: async () => (await core.snapshot()).recent ?? [],
    announce: (state) => core.announceWindows(state),
  });
  let followed = false;
  core.listen((event) => {
    if (event.type !== "vault.shown" || typeof event.id !== "string") return;
    followed = true;
    host.adopt(event.id);
  });
  requests.bind(host);
  // The last vault reopens as the core starts, possibly before this listener; ask once, and let
  // an event that has already said better stand.
  void core.snapshot().then((snapshot) => {
    if (!followed) host.adopt(snapshot.vault?.id ?? null);
    else host.announce();
  }, (error) => {
    // A core that failed has said so itself; any other failure to answer is logged. Either way
    // the windows' state is told as it is.
    if (!isNotoriousError(error, "core.failed")) logFailure(error, "shell");
    host.announce();
  });
  return host;
}

/**
 * Acts on the folder a later start was started on, in the host, saying what came of it.
 */
export async function actOnLaunch(
  host: WindowHost,
  launch: LaunchRequest,
  say: (line: string) => void,
): Promise<void> {
  if (launch.vault === null) return;
  const outcome = await host.launch(launch.vault);
  if (outcome.kind === "refused") {
    say(`launch: the vault at ${launch.vault} was not opened in a window (${outcome.reason})`);
  } else {
    say(`launch: the vault at ${launch.vault} is ${outcome.kind}`);
  }
}
