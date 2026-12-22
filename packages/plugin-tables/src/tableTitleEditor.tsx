/**
 * @module
 * Naming a table where its name sits (#1250, ADR-0331): its title bar becomes a one line field in
 * the bar's own type, the whole name selected so typing replaces it, as a frame's name is renamed.
 * The rest of the card stays drawn under it, read only; a collapsed table is drawn open while its
 * name is edited (#1507). Enter, Escape and a click away keep the
 * typed name, and a name past 500 characters is refused with a note, never cut.
 */
import { memo, type ReactNode } from "react";
import { TABLE_TITLE_HEIGHT } from "@notorious/model/blocks";
import { type BlockEditorProps, titleField } from "@notorious/app/plugin";
import { TextField } from "@notorious/app/fieldEditor";
import { TableView } from "./tableCard.tsx";
import { translate } from "./tablesWords.ts";

/**
 * The name field: Enter keeps the name and leaves.
 */
const NAME = titleField(() => translate("table.nameLabel"), () => translate("table.untitled"), {
  enter: "leave",
});

/**
 * A table's name being edited in its title bar.
 */
export const TableTitleEditor = memo(function TableTitleEditor(props: BlockEditorProps): ReactNode {
  const { block, link } = props;
  return (
    <div data-table-editing="" style={{ position: "relative", width: block.w }}>
      {/* A collapsed table is drawn open while its name is edited, as a collapsed note is. */}
      <TableView block={block.collapsed ? { ...block, collapsed: false } : block} />
      <div
        style={{
          position: "absolute",
          insetInline: 0,
          top: 0,
          height: TABLE_TITLE_HEIGHT,
          padding: "11px 14px 0",
          boxSizing: "border-box",
          font: "600 15px/1.4 var(--font-sans, sans-serif)",
          color: "var(--card-foreground)",
          background: "var(--card)",
          borderRadius: "12px 12px 0 0",
        }}
      >
        <TextField link={link} field="title" behavior={NAME} />
      </div>
    </div>
  );
});
