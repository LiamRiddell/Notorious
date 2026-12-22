/**
 * @module
 * The card a block of a kind whose plugin is off draws as (#1561, ADR-0357): a calm, read-only
 * placeholder at the block's stored place and size, saying the plugin that shows it is turned off
 * by the plugin's display name ("Tables", never its id) and offering Open Labs, where the person
 * can turn it on. The block's data is never read beyond its kind and size, and never written: it
 * is kept byte for byte while the plugin is off, and the real card is drawn in its place the
 * moment the plugin is turned on.
 *
 * A block of a kind whose plugin is held back until its own release (ADR-0403) draws the same card
 * saying, by the plugin's display name, that it comes from a feature that is not released yet. It
 * offers no Open Labs, since Labs does not list the plugin and nothing turns it on.
 *
 * A block of a plugin that is on but runs below its vault's floor (ADR-0408 §2) draws the kit's
 * Update placeholder instead: "Update Notorious to work with" the plugin's display name, and an
 * Update action that gets the update. Its content is never opened and it stays movable, lockable
 * and framable as the board's gate allows.
 *
 * A block of a kind this build does not know (a later version's, #1570) draws the same card with
 * other words: it was made in a newer version of Notorious, which shows it. It names no plugin
 * and offers no action, and its stored kind is never read into the words.
 *
 * The plugin's name comes from Labs' own words, so the card waits for the settings messages
 * (`WithMessages`), which arrive the first time a placeholder is drawn. Every name is drawn as
 * text, so a prototype word or script-shaped text in a kind's name is never run.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { pluginOfKind } from "@notorious/plugins";
import { useTranslate } from "./language.ts";
import { LABS_PLUGINS } from "./labsPlugins.ts";
import { side } from "./blocks/shared/cardSide.ts";
import { kindNoun } from "./blocks/shared/kindNoun.ts";
import type { CardBodyProps } from "./blocks/shared/contract.ts";
import { WithMessages } from "./withMessages.tsx";
import { useAppStore } from "./store/appStore.ts";
import { isForeignBlock } from "./blocks/shared/foreignBlock.ts";
import { kindIsUnreleased, kindNeedsUpdate, PAGE_PLUGINS } from "./pagePlugins.ts";
import { UpdateBody } from "./blocks/shared/updateBody.tsx";

/**
 * Opens Settings on Labs, where the plugin's switch is.
 */
export function openLabs(): void {
  useAppStore.getState().openSettings("labs");
}

/**
 * The words of a later version's block (#1570): it was made in a newer Notorious, which shows
 * it. Its stored kind is never shown, so a hostile kind's name never reaches the words.
 */
function NewerNotice(props: CardBodyProps): ReactNode {
  const translate = useTranslate();
  const { block } = props;
  return (
    <div
      role="group"
      aria-label={translate("settings.labs.placeholder.newerTitle")}
      data-placeholder-card={block.id}
      data-placeholder-newer=""
      className="flex h-full w-full items-start overflow-hidden rounded-xl border border-dashed border-border bg-card p-[var(--space-2)]"
    >
      <div className="pointer-events-auto min-w-0" data-edit-keep="">
        <Nui.Notice
          tone="info"
          icon="puzzle"
          title={translate("settings.labs.placeholder.newerTitle")}
        >
          {translate("settings.labs.placeholder.newerDescription")}
        </Nui.Notice>
      </div>
    </div>
  );
}

/**
 * The words of a block whose plugin is held back until its own release (ADR-0403): the plugin by
 * its display name, the block kept as it is, and no action.
 */
function UnreleasedNotice(props: CardBodyProps & { readonly plugin: string }): ReactNode {
  const translate = useTranslate();
  const { block, plugin } = props;
  const title = translate("settings.labs.placeholder.unreleasedTitle", { plugin });
  return (
    <div
      role="group"
      aria-label={title}
      data-placeholder-card={block.id}
      data-placeholder-plugin={pluginOfKind(block.kind) ?? ""}
      data-placeholder-unreleased=""
      className="flex h-full w-full items-start overflow-hidden rounded-xl border border-dashed border-border bg-card p-[var(--space-2)]"
    >
      <div className="pointer-events-auto min-w-0" data-edit-keep="">
        <Nui.Notice tone="info" icon="puzzle" title={title}>
          {translate("settings.labs.placeholder.unreleasedDescription", {
            kind: kindNoun(block.kind),
          })}
        </Nui.Notice>
      </div>
    </div>
  );
}

/**
 * The placeholder's words and its Open Labs action, once the settings messages are in.
 */
function PlaceholderNotice(props: CardBodyProps): ReactNode {
  const translate = useTranslate();
  const { block } = props;
  if (isForeignBlock(block)) return <NewerNotice {...props} />;
  const owner = pluginOfKind(block.kind);
  const plugin = owner === undefined
    ? translate("settings.labs.placeholder.somePlugin")
    : translate(LABS_PLUGINS[owner].title);
  if (kindIsUnreleased(block.kind)) return <UnreleasedNotice {...props} plugin={plugin} />;
  // A plugin that is on but runs below the vault's floor asks for the update (ADR-0408 §2).
  if (kindNeedsUpdate(block.kind) && PAGE_PLUGINS.isKindEnabled(block.kind)) {
    return <UpdateBody block={block} width={side(block.w)} height={side(block.h)} />;
  }
  const kind = kindNoun(block.kind);
  return (
    <div
      role="group"
      aria-label={translate("settings.labs.placeholder.title", { plugin })}
      data-placeholder-card={block.id}
      data-placeholder-plugin={owner ?? ""}
      className="flex h-full w-full items-start overflow-hidden rounded-xl border border-dashed border-border bg-card p-[var(--space-2)]"
    >
      <div className="pointer-events-auto min-w-0" data-edit-keep="">
        <Nui.Notice
          tone="info"
          icon="puzzle"
          title={translate("settings.labs.placeholder.title", { plugin })}
          action={translate("settings.labs.placeholder.open")}
          onAction={openLabs}
        >
          {translate("settings.labs.placeholder.description", { kind, plugin })}
        </Nui.Notice>
      </div>
    </div>
  );
}

/**
 * The placeholder card, the size of the block, drawn once its words are in.
 */
export function PlaceholderCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  return (
    <div style={{ width: side(block.w), height: side(block.h) }}>
      <WithMessages slice="settings">
        <PlaceholderNotice {...props} />
      </WithMessages>
    </div>
  );
}
