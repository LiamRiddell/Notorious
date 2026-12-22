/**
 * @module
 * The body of a block that points at a content document (#1670, ADR-0434 §7), built from the kit's
 * parts alone. It draws the kind's skeleton in the block's stored box from its derived summary (the
 * shape and count from the index fields, worked out on this device and never synced), then the
 * content through `ContentSwap` once the page holds it (`PointedContent`, by level of detail),
 * and a placeholder when the load failed: Arriving for content not synced here yet, Update for
 * content newer than this build reads (ADR-0408 §2), Unreadable for the rest. Nothing changes the
 * box: the skeleton, the content and the placeholder are all the block's stored width and height.
 */
import { type ReactNode, useContext, useSyncExternalStore } from "react";
import type { ContentState, PointedContent } from "@notorious/canvas";
import { pluginOfKind } from "@notorious/plugins";
import type { SkeletonShape } from "@notorious/ui";
import { ContentSwap, Placeholder, Skeleton } from "@notorious/ui/react";
import type { NotoriousError } from "@notorious/validation/errors";
import { useMessagesReady, useTranslate } from "../../language.ts";
import { LABS_PLUGINS } from "../../labsPlugins.ts";
import { openLabs } from "../../placeholderCard.tsx";
import { CardActionsContext } from "./cardActions.ts";
import { placeholderCommand, UpdateBody } from "./updateBody.tsx";
import type { SceneBlock } from "./contract.ts";
import { side } from "./cardSide.ts";

export { placeholderCommand };

/**
 * A block's derived summary: what its skeleton draws, from its index fields.
 */
export interface DerivedSummary {
  readonly shape: SkeletonShape;
  readonly count: number;
  readonly rowHeight?: number;
  readonly columns?: number;
}

/**
 * Block `id`'s content state in `content`, kept current.
 */
export function useBlockContent<T>(content: PointedContent<T>, id: string): ContentState<T> {
  return useSyncExternalStore(
    (listener) => content.subscribe(id, listener),
    () => content.state(id),
    () => content.state(id),
  );
}

/**
 * A pointed block's body: its skeleton, then its content drawn by `render`, in its stored box.
 */
export function PointedBody<T>(props: {
  readonly block: SceneBlock;
  readonly content: PointedContent<T>;
  readonly summary: DerivedSummary;
  readonly render: (value: T) => ReactNode;
}): ReactNode {
  const state = useBlockContent(props.content, props.block.id);
  const width = side(props.block.w);
  const height = side(props.block.h);
  if (state.kind === "failed") {
    return <FailedBody block={props.block} error={state.error} width={width} height={height} />;
  }
  const skeleton = (
    <Skeleton
      shape={props.summary.shape}
      width={width}
      height={height}
      count={props.summary.count}
      {...(props.summary.rowHeight === undefined ? {} : { rowHeight: props.summary.rowHeight })}
      {...(props.summary.columns === undefined ? {} : { columns: props.summary.columns })}
    />
  );
  return (
    <ContentSwap ready={state.kind === "loaded"} width={width} height={height} skeleton={skeleton}>
      {state.kind === "loaded" ? props.render(state.value) : null}
    </ContentSwap>
  );
}

/**
 * The placeholder of a pointed block whose content did not load, by why: its error's code. Each
 * state the kit draws has its own words (ADR-0434 §7); a code the page does not know is Unreadable.
 */
function FailedBody(props: {
  readonly block: SceneBlock;
  readonly error: NotoriousError;
  readonly width: number;
  readonly height: number;
}): ReactNode {
  const translate = useTranslate();
  const box = { width: props.width, height: props.height };
  if (props.error.code === "content.update-required") return <UpdateBody {...props} />;
  if (props.error.code === "content.trashed") return <TrashedBody {...props} />;
  if (props.error.code === "content.plugin-off") return <PluginBody {...props} state="pluginOff" />;
  if (props.error.code === "content.unreleased") {
    return <PluginBody {...props} state="unreleased" />;
  }
  if (props.error.code === "content.newer") {
    return (
      <Placeholder
        state="newer"
        title={translate("pointed.newerTitle")}
        description={translate("pointed.newerDescription")}
        {...box}
      />
    );
  }
  if (props.error.code === "content.arriving") {
    return (
      <Placeholder
        state="arriving"
        title={translate("pointed.arrivingTitle")}
        description={translate("pointed.arrivingDescription")}
        {...box}
      />
    );
  }
  return (
    <Placeholder
      state="unreadable"
      title={translate("pointed.unreadableTitle")}
      description={translate("pointed.unreadableDescription")}
      {...box}
    />
  );
}

/**
 * The plugin's display name for the block's kind from Labs, or null while those words are not in
 * or when no plugin owns the kind. A hostile kind or id names no plugin, so nothing but the
 * catalog's own title is ever said.
 */
function pluginNameOf(kind: string): string | null {
  const translate = useTranslate();
  const named = useMessagesReady("settings");
  const owner = pluginOfKind(kind);
  return named && owner !== undefined ? translate(LABS_PLUGINS[owner].title) : null;
}

/**
 * The placeholder of content in the trash: kept as it is, with Restore, which takes its asset out
 * of the trash (`vault.asset.restore`). A block with no pointer has nothing to restore, so offers
 * no action.
 */
function TrashedBody(props: {
  readonly block: SceneBlock;
  readonly width: number;
  readonly height: number;
}): ReactNode {
  const translate = useTranslate();
  const actions = useContext(CardActionsContext);
  const command = placeholderCommand("restore", props.block);
  return (
    <Placeholder
      state="trashed"
      title={translate("pointed.trashedTitle")}
      description={translate("pointed.trashedDescription")}
      width={props.width}
      height={props.height}
      {...(command === null ? {} : {
        action: {
          label: translate("pointed.restore"),
          run: () => actions.runApp?.(command.command, command.input),
        },
      })}
    />
  );
}

/**
 * The placeholder of content whose plugin is off, which offers Open Labs where the person turns it
 * on, or is held back until its own release, which offers nothing since nothing turns it on
 * (ADR-0403). The plugin is named by its display name from Labs when known.
 */
function PluginBody(props: {
  readonly block: SceneBlock;
  readonly width: number;
  readonly height: number;
  readonly state: "pluginOff" | "unreleased";
}): ReactNode {
  const translate = useTranslate();
  const plugin = pluginNameOf(props.block.kind);
  const box = { width: props.width, height: props.height };
  if (props.state === "unreleased") {
    return (
      <Placeholder
        state="unreleased"
        title={plugin === null
          ? translate("pointed.unreleasedTitleUnnamed")
          : translate("pointed.unreleasedTitle", { plugin })}
        description={translate("pointed.unreleasedDescription")}
        {...box}
      />
    );
  }
  return (
    <Placeholder
      state="pluginOff"
      title={plugin === null
        ? translate("pointed.pluginOffTitleUnnamed")
        : translate("pointed.pluginOffTitle", { plugin })}
      description={translate("pointed.pluginOffDescription")}
      {...box}
      action={{ label: translate("pointed.openLabs"), run: openLabs }}
    />
  );
}
