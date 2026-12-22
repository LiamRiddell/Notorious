/**
 * @module
 * The placeholder that asks for the update (ADR-0408 §2), shared by the two places that draw it:
 * a pointed block whose content is newer than this build reads (`PointedBody`) and an inline
 * block of a plugin below its vault's floor (`PlaceholderCard`). It lives apart from both so
 * neither imports the other.
 */
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { pluginOfKind } from "@notorious/plugins";
import { Placeholder } from "@notorious/ui/react";
import { useMessagesReady, useTranslate } from "../../language.ts";
import { LABS_PLUGINS } from "../../labsPlugins.ts";
import { CardActionsContext, type CardAppCommand } from "./cardActions.ts";
import type { SceneBlock } from "./contract.ts";

/**
 * The core command a placeholder's action runs, or null when there is nothing to run it on:
 * Restore takes the block's own pointed document out of the trash, and Update gets the update.
 */
export function placeholderCommand(
  action: "restore" | "update",
  block: SceneBlock,
): { readonly command: CardAppCommand; readonly input: Readonly<Record<string, unknown>> } | null {
  if (action === "update") return { command: "app.update.install", input: {} };
  const asset = block.content?.asset;
  return asset === undefined
    ? null
    : { command: "vault.asset.restore", input: { assets: [asset] } };
}

/**
 * How long a second press of Update is taken for the first one: the release page opens once, not
 * once for every press of an impatient hand.
 */
export const UPDATE_PRESS_MS = 2_000;

/**
 * A guard for Update: each call answers whether this press should run, true for the first press
 * and for any press at least `UPDATE_PRESS_MS` after the last that ran. `now` is the clock, a
 * parameter so a test can move it.
 */
export function pressGuard(now: () => number = () => performance.now()): () => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const at = now();
    if (at - last < UPDATE_PRESS_MS) return false;
    last = at;
    return true;
  };
}

/**
 * The placeholder that asks for the update (ADR-0408 §2), drawn in the block's stored box for
 * content newer than this build reads and for an inline block of a plugin below the vault's floor:
 * "Update Notorious to work with" the plugin's own display name from Labs, once those words are
 * in, and Update, which gets the update (`app.update.install`, a registered command an agent can
 * run too). The name is the catalog's, drawn as text; a kind no plugin owns is never named. Update
 * pressed again within `UPDATE_PRESS_MS` runs nothing more.
 */
export function UpdateBody(props: {
  readonly block: SceneBlock;
  readonly width: number;
  readonly height: number;
}): ReactNode {
  const translate = useTranslate();
  const actions = useContext(CardActionsContext);
  const named = useMessagesReady("settings");
  const guard = useRef(pressGuard());
  // The enter: the placeholder fades in over `duration-swap` as the card it replaces leaves, and
  // in one frame under reduced motion. The box is the block's stored one throughout.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    setEntered(true);
  }, []);
  const owner = pluginOfKind(props.block.kind);
  const title = named && owner !== undefined
    ? translate("pointed.updateTitle", { plugin: translate(LABS_PLUGINS[owner].title) })
    : translate("pointed.updateTitleUnnamed");
  return (
    <div
      className="transition-opacity duration-[var(--duration-swap)] ease-[var(--ease-standard)] motion-reduce:transition-none"
      style={{ width: props.width, height: props.height, opacity: entered ? 1 : 0 }}
      data-update-placeholder=""
    >
      <Placeholder
        state="updateRequired"
        title={title}
        description={translate("pointed.updateDescription")}
        width={props.width}
        height={props.height}
        action={{
          label: translate("pointed.update"),
          run: () => {
            if (!guard.current()) return;
            const command = placeholderCommand("update", props.block);
            if (command !== null) actions.runApp?.(command.command, command.input);
          },
        }}
      />
    </div>
  );
}
