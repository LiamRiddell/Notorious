/**
 * @module
 * The selected connectors' part of the context toolbar (#62): the connector's sections with the
 * connectors selected now, offered beside the kind instances' so the toolbar composes both the
 * same way. Its version goes up when the connector selection changes and when a patch changes or
 * removes a selected connector, so the bar is composed again only then. The sections are the
 * connectors plugin's (`PagePlugin.lines.toolbar`, ADR-0397), read when the bar is composed: with
 * the plugin off a selected line offers no toolbar.
 *
 * ```mermaid
 * flowchart LR
 *   PLUGIN["shownLines(): the plugin's sections, while on"] --> OFFERS
 *   SELECTION["Connector selection"] -->|"changed"| OFFERS["ConnectorOffers: version"]
 *   PATCH["A patch touching a selected connector"] -->|"patched"| OFFERS
 *   OFFERS & INSTANCES["Kind instances"] --> SOURCE["SelectionToolbarSource"]
 *   SOURCE --> COMPOSED["ComposedToolbar"]
 * ```
 */
import type { SceneConnector } from "@notorious/canvas";
import type { ToolbarOffer } from "./blocks/kindInstances.ts";
import type { ToolbarSource } from "./composedToolbar.ts";
import { shownLines } from "./plugins/pageComposition.ts";

/**
 * What the offers read from the board.
 */
export interface ConnectorOfferHost {
  connectorSelection(): readonly string[];
  connector(id: string): SceneConnector | undefined;
}

/**
 * The selected connectors' offer, kept outside React.
 */
export class ConnectorOffers {
  readonly #host: ConnectorOfferHost;
  readonly #listeners = new Set<() => void>();
  #version = 0;
  /**
   * The selected connectors, read the first time they are asked for after a change.
   */
  #connectors: readonly SceneConnector[] | null = null;

  constructor(host: ConnectorOfferHost) {
    this.#host = host;
  }

  /**
   * The connector selection changed, or a selected connector did.
   */
  changed(): void {
    this.#connectors = null;
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  /**
   * A patch arrived: changed when it changed or removed a selected connector.
   */
  patched(patch: {
    readonly connectors: readonly { readonly id: string }[];
    readonly disconnected: readonly string[];
  }): void {
    const selected = this.#host.connectorSelection();
    if (selected.length === 0) return;
    const ids = new Set(selected);
    const touched = patch.connectors.some((connector) => ids.has(connector.id)) ||
      patch.disconnected.some((id) => ids.has(id));
    if (touched) this.changed();
  }

  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  snapshot = (): number => this.#version;

  /**
   * The connector's sections with the selected connectors, or null when none is selected or no
   * plugin that edits lines is on.
   */
  offer(): ToolbarOffer | null {
    const lines = shownLines();
    const sections = lines?.toolbar;
    if (sections === undefined) return null;
    this.#connectors ??= this.#host.connectorSelection().flatMap((id) =>
      this.#host.connector(id) ?? []
    );
    if (this.#connectors.length === 0) return null;
    return {
      kind: "connector",
      sections,
      blocks: [],
      connectors: this.#connectors,
      ...(lines?.toolbarWidth === undefined ? {} : { widthCap: lines.toolbarWidth }),
    };
  }
}

/**
 * The kind instances' offers and the connectors' as one source for the toolbar: composed again
 * when either changes.
 */
export class SelectionToolbarSource implements ToolbarSource {
  readonly #instances: ToolbarSource;
  readonly #connectors: ConnectorOffers;
  #seen: { readonly instances: number; readonly connectors: number } | null = null;
  #version = 0;

  constructor(instances: ToolbarSource, connectors: ConnectorOffers) {
    this.#instances = instances;
    this.#connectors = connectors;
  }

  subscribe = (listener: () => void): () => void => {
    const stopInstances = this.#instances.subscribe(listener);
    const stopConnectors = this.#connectors.subscribe(listener);
    return () => {
      stopInstances();
      stopConnectors();
    };
  };

  /**
   * A version that goes up whenever the instances' or the connectors' does.
   */
  snapshot = (): number => {
    const now = { instances: this.#instances.snapshot(), connectors: this.#connectors.snapshot() };
    const seen = this.#seen;
    if (seen === null || seen.instances !== now.instances || seen.connectors !== now.connectors) {
      this.#seen = now;
      this.#version++;
    }
    return this.#version;
  };

  toolbarOffers(): readonly ToolbarOffer[] {
    const offer = this.#connectors.offer();
    const offers = this.#instances.toolbarOffers();
    return offer === null ? offers : [...offers, offer];
  }

  covers(): boolean {
    return this.#instances.covers();
  }
}
