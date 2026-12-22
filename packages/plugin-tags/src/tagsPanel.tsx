/**
 * @module
 * The sticky toolbar's tags popover (#231, ADR-0123), as the reference whiteboard's: a field to
 * search the board's tags or make a new one, over the board's tags as a checklist, each checked
 * when every selected sticky carries it and marked Some when only part of them do. Checking a tag
 * puts it on every selected sticky as one change (`board.block.tag`), unchecking takes it off
 * (`board.block.untag`), and Enter on a name no tag has makes the tag in the next color and puts it
 * on them. Edit tags turns the list into one field per tag, to rename it (`board.tag.rename`) or
 * remove it from the board (`board.tag.remove`). Every change is a registered command, and so an
 * agent's tool too. The context toolbar draws it for a sticky's Tags row while the tags plugin is
 * on (ADR-0364).
 *
 * ```mermaid
 * flowchart LR
 *   SEARCH["Search field"] -->|"Enter, a new name"| CREATE["board.block.tag: tag made and put on"]
 *   LIST["Checklist"] -->|"check"| TAG["board.block.tag"]
 *   LIST -->|"uncheck"| UNTAG["board.block.untag"]
 *   EDIT["Edit tags"] --> RENAME["board.tag.rename"]
 *   EDIT --> REMOVE["board.tag.remove"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { type BoardColor, isBoardColor } from "@notorious/model/blocks";
import { MAX_TAG_NAME, type Tag, TAG_NAME, tagNamed } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { SIZE } from "@notorious/ui";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import {
  paletteToken,
  type StylePorts,
  type TagCommand,
  type TagsPanelProps,
  type TagTarget,
  translate as translateCore,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./tagsWords.ts";

/**
 * The colors new tags take in turn, as the reference whiteboard's tags cycle theirs.
 */
export const TAG_COLOR_CYCLE: readonly BoardColor[] = Object.freeze([
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "violet",
  "pink",
]);

/**
 * The color the board's next new tag takes: the one after the colors its tags already use, in
 * the cycle.
 */
export function nextTagColor(tags: readonly Tag[]): BoardColor {
  return TAG_COLOR_CYCLE[tags.length % TAG_COLOR_CYCLE.length] ?? "gray";
}

/**
 * How many of the selected blocks carry a tag: all, some or none.
 */
export function carriedBy(target: TagTarget, tag: string): "all" | "some" | "none" {
  const count = target.carried.filter((tags) => tags.includes(tag)).length;
  return count === 0 ? "none" : count === target.carried.length ? "all" : "some";
}

/**
 * Whether a name may be a tag's: 1 to 60 plain characters, as the board takes it.
 */
export function isTagName(name: string): boolean {
  return check(TAG_NAME, name).ok;
}

/**
 * The checklist's rows: the tags whose names hold the search, then, for a name no tag reads as,
 * a row that makes it.
 */
export function tagRows(
  tags: readonly Tag[],
  target: TagTarget,
  search: string,
): NuiMenuItem[] {
  const wanted = search.trim();
  const shown = tags.filter((tag) =>
    tag.name.toLocaleLowerCase().includes(wanted.toLocaleLowerCase())
  );
  const rows: NuiMenuItem[] = shown.map((tag) => {
    const carried = carriedBy(target, tag.id);
    return {
      type: "checkbox",
      label: tag.name,
      value: `tag:${tag.id}`,
      checked: carried === "all",
      ...(carried === "some" ? { hint: translate("tag.some") } : {}),
      content: <TagSwatch tag={tag} />,
    };
  });
  if (wanted !== "" && isTagName(wanted) && tagNamed(tags, wanted) === undefined) {
    rows.unshift({
      type: "item",
      icon: "plus",
      label: translate("tag.create", { name: wanted }),
      value: "create",
    });
  }
  if (rows.length === 0) {
    rows.push({
      type: "label",
      label: translate(tags.length === 0 ? "tag.none" : "tag.noMatch"),
    });
  }
  return rows;
}

/**
 * A tag's name in a pill of its color, as its chip on a sticky.
 */
function TagSwatch(props: { readonly tag: Tag }): ReactNode {
  const color = isBoardColor(props.tag.color) ? props.tag.color : "gray";
  const token = paletteToken(color);
  return (
    <span
      dir="auto"
      className="rounded-full px-[var(--space-2)] text-small"
      style={{
        background: `var(--${token})`,
        color: `var(--${token}-ink)`,
        unicodeBidi: "isolate",
        maxWidth: 200,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {props.tag.name}
    </span>
  );
}

/**
 * The tags popover: the checklist with its search field, or the tags as fields to rename.
 */
export function TagsPanel(props: TagsPanelProps): ReactNode {
  const [editing, setEditing] = useState(false);
  return editing
    ? <TagEditor {...props} onDone={() => setEditing(false)} />
    : <TagChecklist {...props} onEdit={() => setEditing(true)} />;
}

/**
 * The search field over the checklist, and Edit tags under it.
 */
function TagChecklist(props: TagsPanelProps & { onEdit(): void }): ReactNode {
  const { target, ports } = props;
  const translate = useTranslate();
  const tags = ports.tags?.() ?? [];
  const [search, setSearch] = useState("");
  const run = (command: TagCommand, input: Readonly<Record<string, unknown>>) =>
    ports.runTags?.(command, input);
  const create = () => {
    const name = search.trim();
    if (!isTagName(name)) return;
    const known = tagNamed(tags, name);
    const color = known === undefined ? { color: nextTagColor(tags) } : {};
    run("board.block.tag", { ids: target.ids, name, ...color });
    setSearch("");
  };
  return (
    <div className="flex min-h-0 flex-col gap-[var(--space-1)]" data-part="tags-panel">
      <Nui.Input
        size="sm"
        type="search"
        aria-label={translate("tag.search")}
        placeholder={translate("tag.search")}
        maxLength={MAX_TAG_NAME}
        value={search}
        autoFocus={!props.keyboard}
        onChange={(event) => setSearch(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") create();
        }}
      />
      <Nui.Menu
        label={props.label}
        items={tagRows(tags, target, search)}
        width={SIZE["menu-width"]}
        autoFocus={props.keyboard}
        onSelect={(value) => {
          if (value === "create") return create();
          const tag = tags.find((one) => `tag:${one.id}` === value);
          if (tag === undefined) return;
          const all = carriedBy(target, tag.id) === "all";
          run(all ? "board.block.untag" : "board.block.tag", { ids: target.ids, name: tag.name });
        }}
        onClose={() => props.onClose()}
      />
      <Nui.Button
        size="sm"
        variant="ghost"
        icon="pencil"
        data-part="edit-tags"
        onClick={() => props.onEdit()}
      >
        {translate("tag.edit")}
      </Nui.Button>
    </div>
  );
}

/**
 * Each tag of the board as a field to rename it, with a button to remove it from the board.
 */
function TagEditor(props: TagsPanelProps & { onDone(): void }): ReactNode {
  const translate = useTranslate();
  const tags = props.ports.tags?.() ?? [];
  return (
    <div
      className="flex min-h-0 w-[var(--menu-width)] flex-col gap-[var(--space-1)] p-[var(--space-1)]"
      data-part="tags-editor"
    >
      {tags.length === 0
        ? <span className="text-small text-muted-foreground">{translate("tag.none")}</span>
        : null}
      {tags.map((tag) => <TagField key={tag.id} tag={tag} ports={props.ports} />)}
      <Nui.Button
        size="sm"
        variant="ghost"
        onClick={() => props.onDone()}
      >
        {translateCore("u.done")}
      </Nui.Button>
    </div>
  );
}

/**
 * One tag's field: Enter or leaving it renames the tag when the name is new and one the board
 * takes; the bin removes the tag from the board and from every sticky carrying it.
 */
function TagField(props: { readonly tag: Tag; readonly ports: StylePorts }): ReactNode {
  const { tag, ports } = props;
  const [name, setName] = useState(tag.name);
  const [invalid, setInvalid] = useState(false);
  const rename = () => {
    const to = name.trim();
    if (to === tag.name) return;
    if (!isTagName(to)) {
      setInvalid(true);
      return;
    }
    ports.runTags?.("board.tag.rename", { name: tag.name, to });
  };
  return (
    <div className="flex items-center gap-[var(--space-1)]" data-tag-field={tag.id}>
      <Nui.Input
        size="sm"
        aria-label={translate("tag.rename", { name: tag.name })}
        maxLength={MAX_TAG_NAME}
        value={name}
        invalid={invalid}
        onChange={(event) => {
          setName(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") rename();
        }}
        onBlur={rename}
      />
      <Nui.Button
        size="icon-sm"
        variant="ghost"
        icon="trash"
        aria-label={translate("tag.remove", { name: tag.name })}
        onClick={() => ports.runTags?.("board.tag.remove", { name: tag.name })}
      />
    </div>
  );
}
