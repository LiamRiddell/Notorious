/**
 * @module
 * The style diff card of a thread (docs/architecture/dev-feedback.md, Visual CSS diff): every
 * property the page's style changes moved on the element the thread follows, with the value before
 * and after, a swatch for a color and the kit token that holds the value. It leaves its place to
 * the thread's color: the card's edge and its heading mark take the thread's color. Made of the kit's
 * icon and the overlay's own rows, with the same open and close head as a tool call.
 */
import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { StyleDiff } from "../../schema.ts";
import { isReducedMotion } from "../overlayHelpers.ts";
import { threadColorAttribute } from "../threadColor.ts";
import {
  collapseInside,
  type DiffRow,
  NO_TOKENS,
  rowsOf,
  type StyleDiffStore,
  swatchOf,
  themeKey,
  type TokenIndexes,
  tokensFor,
  wordsOfProperty,
} from "../styleDiff.ts";
import { Nui } from "./kitInstance.ts";
import { tokenDuration, usePresence } from "./primitives.tsx";

/**
 * One value of a row: a swatch when it is a color, the value as the browser computed it and the
 * token that holds it, with the other tokens of the same value in its title.
 */
function Value(
  props: {
    readonly row: DiffRow;
    readonly value: string;
    readonly side: "before" | "after";
    readonly tokens: readonly string[];
  },
): ReactNode {
  const { row, value, side, tokens } = props;
  const swatch = row.kind === "color" ? swatchOf(value) : null;
  const first = tokens[0];
  return (
    <span className="style-value" data-side={side}>
      {swatch === null
        ? null
        : <span className="style-swatch" style={{ background: swatch }} aria-hidden="true" />}
      <span className="style-text">{value}</span>
      {first === undefined
        ? null
        : (
          <span className="style-token" title={tokens.map((name) => name.slice(2)).join(", ")}>
            {first.slice(2)}
            {tokens.length > 1 ? ` +${tokens.length - 1}` : ""}
          </span>
        )}
    </span>
  );
}

/**
 * A value with the name of the token that holds it, for a row's spoken label.
 */
function spoken(value: string, tokens: readonly string[]): string {
  const first = tokens[0];
  return first === undefined ? value : `${value} (${first.slice(2)})`;
}

/**
 * One property's row: its name in words, then the value before, an arrow and the value after. The
 * old side is named by the tokens read before the swap, the new side by the page's tokens now.
 */
function Row(props: { readonly row: DiffRow; readonly indexes: TokenIndexes }): ReactNode {
  const { row, indexes } = props;
  const name = wordsOfProperty(row.property);
  const before = row.single ? row.beforeTokens : [];
  const after = tokensFor(row, row.after, indexes);
  return (
    <li
      className="style-row"
      aria-label={`${name}, was ${spoken(row.before, before)}, now ${spoken(row.after, after)}`}
    >
      <span className="style-prop">{name}</span>
      <Value row={row} value={row.before} side="before" tokens={before} />
      <Nui.Icon name="arrow-right" size="xs" />
      <Value row={row} value={row.after} side="after" tokens={after} />
    </li>
  );
}

/**
 * The card's body: the element's own rows, then each descendant that changed under its label, a
 * group of descendants that changed alike once with how many there were.
 */
function Body(
  props: { readonly diff: StyleDiff; readonly indexes: TokenIndexes; readonly id: string },
): ReactNode {
  const { diff, indexes, id } = props;
  return (
    <div className="style-body" id={id}>
      {diff.changes.length === 0 ? null : (
        <ul className="style-rows">
          {rowsOf(diff.changes).map((row) => (
            <Row
              key={row.property}
              row={row}
              indexes={indexes}
            />
          ))}
        </ul>
      )}
      {collapseInside(diff.inside).map((group) => (
        <section
          className="style-inside"
          key={`${group.label}${JSON.stringify(group.entry.changes)}`}
          aria-label={`Inside, ${group.label}${group.count > 1 ? `, ${group.count} alike` : ""}`}
        >
          <h4 className="style-label">
            {group.label}
            {group.count > 1 ? ` ×${group.count}` : ""}
          </h4>
          <ul className="style-rows">
            {rowsOf(group.entry.changes).map((row) => (
              <Row key={row.property} row={row} indexes={indexes} />
            ))}
          </ul>
        </section>
      ))}
      {diff.truncated === true
        ? <p className="style-more" role="note">Some changes are not shown</p>
        : null}
    </div>
  );
}

/**
 * How many properties the diff shows in all, for its heading.
 */
function countOf(diff: StyleDiff): number {
  return rowsOf(diff.changes).length +
    collapseInside(diff.inside).reduce(
      (total, group) => total + rowsOf(group.entry.changes).length,
      0,
    );
}

/**
 * The key of the page's theme, which changes when the person switches it, so the card reads the
 * names of the tokens again.
 */
function useThemeKey(): string {
  const [key, setKey] = useState(() => themeKey(document));
  useEffect(() => {
    const read = (): void => setKey(themeKey(document));
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    const query = document.defaultView?.matchMedia?.("(prefers-color-scheme: dark)");
    query?.addEventListener("change", read);
    return () => {
      observer.disconnect();
      query?.removeEventListener("change", read);
    };
  }, []);
  return key;
}

/**
 * The style diff card of the thread `id`, drawn while the thread's page has changed and kept for
 * the beat of the exit after the diff empties (a revert). The card carries the thread's own
 * `data-thread-color` (ADR-0640), so its edge takes the thread's color, not what the pin passes down.
 */
export function StyleDiffCard(
  props: { readonly id: string; readonly number: number; readonly store: StyleDiffStore },
): ReactNode {
  const all = useSyncExternalStore(props.store.subscribe, props.store.snapshot);
  const diff = all.get(props.id);
  const [last, setLast] = useState<StyleDiff | undefined>(diff);
  if (diff !== undefined && diff !== last) setLast(diff);
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  const exitMs = isReducedMotion(document)
    ? 0
    : tokenDuration(document.documentElement, "--duration-swap", 0);
  const presence = usePresence(diff !== undefined, exitMs);
  const head = useRef<HTMLButtonElement>(null);
  // A card that leaves with the focus on its head hands the focus to the thread's log, never the page.
  useEffect(() => {
    const button = head.current;
    if (!presence.closing || button === null) return;
    const root = button.getRootNode();
    if (root instanceof ShadowRoot && root.activeElement === button) {
      button.closest(".thread-view")?.querySelector<HTMLElement>(".log")?.focus();
    }
  }, [presence.closing]);
  const shown = diff ?? last;
  const theme = useThemeKey();
  // The names of the new side are read after the render, once for each theme and style generation,
  // never during it, and the old side's names are the ones stored with the diff.
  const [indexes, setIndexes] = useState<TokenIndexes>(NO_TOKENS);
  useEffect(() => {
    if (shown !== undefined) setIndexes(props.store.tokens.read(document));
  }, [shown, theme, props.store]);
  if (!presence.mounted || shown === undefined) return null;
  const count = countOf(shown);
  return (
    <section
      className="style-diff"
      data-thread-color={threadColorAttribute(props.number)}
      data-closing={presence.closing ? "true" : "false"}
      aria-label="Style changes"
    >
      <button
        ref={head}
        type="button"
        className="step-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
      >
        <Nui.Icon name="palette" size="sm" />
        <span className="step-tool">Style changes</span>
        <span className="step-target">
          {count === 1 ? "1 property" : `${count} properties`}
        </span>
        <Nui.Icon name={open ? "chevron-down" : "chevron-right"} size="xs" />
      </button>
      {open ? <Body diff={shown} indexes={indexes} id={bodyId} /> : null}
    </section>
  );
}
