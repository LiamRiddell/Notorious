/**
 * @module
 * The calm banner on a board whose edits wait for a plugin update (#3565, child of #2452,
 * ADR-0319, ADR-0408): some of this device's changes touch a plugin below the floor the vault now
 * asks for, so they are kept in the vault and held back from sync until Notorious is updated. It
 * says first that the work is safe, then what waits and what ends the wait. It shows while the
 * core's snapshot names this board in `plugins.held`, goes by itself when the list no longer
 * does, and the person can close it; it shows again the next time the board is held. Nothing
 * about the board changes either way.
 *
 * The words come from the catalog by the error's code (`migration.plugin-held`), under its message
 * key (`errorMessageKey`), never from text in a board, a name or a plugin.
 */
import { BannerSlot } from "./bannerSlot.tsx";
import { type ReactNode, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { useAppStore } from "./store/appStore.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * The catalog's words for the banner, each under `errorMessageKey("migration.plugin-held")` and a
 * part.
 */
export const HELD_BOARD_WORDS = Object.freeze(
  {
    title: "error.migration.pluginHeld.title",
    body: "error.migration.pluginHeld.body",
    close: "error.migration.pluginHeld.close",
  } as const,
);

/**
 * Whether `document`, the board shown, is one the core says has edits waiting for an update: its
 * id is exactly in `held`, never matched by prefix or case. No board, no list or no id is none.
 */
export function isHeldBoard(
  held: readonly string[] | undefined,
  document: string | null | undefined,
): boolean {
  return typeof document === "string" && document !== "" && held !== undefined &&
    held.includes(document);
}

/**
 * The words, drawn in the banner lane.
 */
function HeldNotice(props: { readonly onClose: () => void }): ReactNode {
  const translate = useTranslate();
  return (
    <div data-held-board-banner="">
      <Nui.Banner
        placement="canvas"
        tone="info"
        icon="info"
        title={translate(HELD_BOARD_WORDS.title)}
        description={translate(HELD_BOARD_WORDS.body)}
        onDismiss={props.onClose}
        dismissLabel={translate(HELD_BOARD_WORDS.close)}
      />
    </div>
  );
}

/**
 * The banner while the board shown has edits waiting for an update, or nothing. `held` and
 * `document` are for a story or a test; the app reads the core's snapshot and the board shown.
 */
export function HeldBoardBanner(
  props: { readonly held?: readonly string[]; readonly document?: string },
): ReactNode {
  const fromCore = useAppStore((state) => state.app?.plugins?.held);
  const shown = useAppStore((state) => state.board?.documentId);
  const held = isHeldBoard(props.held ?? fromCore, props.document ?? shown);
  const [closed, setClosed] = useState(false);
  // A board no longer held re-arms the banner, so the next hold shows it again.
  useEffect(() => {
    if (!held) setClosed(false);
  }, [held]);
  if (!held || closed) return null;
  return (
    <BannerSlot name="held-board">
      <WithMessages slice="vault">
        <HeldNotice onClose={() => setClosed(true)} />
      </WithMessages>
    </BannerSlot>
  );
}
