/**
 * @module
 * The kit's interactive parts for the `Kit/States` stories (#1693, ADR-0410): each drawn alone,
 * with the control its pressed and focus checks find, the fill a press takes on its ground, and
 * whether a press also scales it. Not a story file of its own; kitStates.stories.tsx draws these.
 */
import type { ReactNode } from "react";
import { Nui, type NuiFlyoutSection } from "../kit.ts";
import { nothing } from "./kitPlay.ts";

/**
 * One interactive part: its drawing, the control the checks find, where its focus ring is drawn
 * (the control itself unless a field wraps it), the token its pressed fill reads (none for a
 * part with no pressed state, such as a field), and whether a press scales it.
 */
export interface StatePart {
  readonly draw: () => ReactNode;
  readonly control: string;
  readonly ring?: string;
  readonly pressed?: string;
  readonly scales?: boolean;
}

/**
 * A button of `variant`, with an icon and a label.
 */
const button = (variant: "ghost" | "outline" | "default", surface?: "ground") => () => (
  <Nui.Button variant={variant} surface={surface ?? "panel"} icon="download" onClick={nothing}>
    Export board
  </Nui.Button>
);

/**
 * A toggle that is on beside one that is off: outline Buttons with `aria-pressed`, as a preset
 * chip is.
 */
const toggles = () => (
  <div style={{ display: "flex", gap: 8 }}>
    <Nui.Button variant="outline" aria-pressed={false} onClick={nothing}>10 minutes</Nui.Button>
    <Nui.Button variant="outline" aria-pressed onClick={nothing}>15 minutes</Nui.Button>
  </div>
);

/**
 * The tool rail's island of tools, the first armed.
 */
const tools = () => (
  <Nui.Toolbar label="Tools" orientation="vertical" variant="glass" size="lg">
    <Nui.ToolbarButton icon="mouse-pointer-2" label="Select" kbd="V" active />
    <Nui.ToolbarButton icon="notepad-text" label="Note" kbd="D" />
  </Nui.Toolbar>
);

/**
 * A flyout of `sections` with the row, tile or color `value` chosen, as the rail opens one.
 */
const flyout = (sections: NuiFlyoutSection[], value: string) => () => (
  <Nui.ToolFlyout
    sections={sections}
    value={value}
    label="Tool choices"
    anchor={{ left: 64, top: 64, right: 104, bottom: 104 }}
    autoFocus={false}
    onSelect={nothing}
    onClose={nothing}
  />
);

/**
 * The Sticky note tool's flyout: its colors two to a row, then a row that rests on a fill of its own.
 */
const stickyFlyout = flyout([
  ...Nui.ToolFlyout.presets.sticky().map((section) => ({ ...section, cols: 2 })),
  { kind: "list", items: [{ id: "bulk", label: "Bulk add" }] },
], "yellow");

/**
 * A dialog with two buttons, drawn alone, the primary last as the app orders them.
 */
const dialog = () => (
  <Nui.Dialog
    open
    scrim={false}
    autoFocus={false}
    title="Export Trip budget"
    description="The board is saved to Documents."
    actions={[{ label: "Cancel", variant: "ghost" }, { label: "Export", variant: "default" }]}
    onAction={nothing}
    onClose={nothing}
  />
);

/**
 * A side sheet with two buttons, drawn alone. The primary is the last of the row (#1281).
 */
const sheet = () => (
  <Nui.Sheet
    scrim={false}
    title="What's new in 0.12.0"
    actions={[{ label: "All releases", variant: "outline" }, { label: "Done", variant: "default" }]}
    onAction={nothing}
    onClose={nothing}
  />
);

/**
 * Every interactive part, by the name its stories take, and the floating parts the material
 * story checks.
 */
export const STATE_PARTS: Readonly<Record<string, StatePart>> = {
  GhostButton: {
    draw: button("ghost"),
    control: ".nui-button",
    pressed: "accent-pressed",
    scales: true,
  },
  OutlineButton: {
    draw: button("outline"),
    control: ".nui-button",
    pressed: "accent-pressed",
    scales: true,
  },
  ToggleButton: { draw: toggles, control: ".nui-button[aria-pressed='true']" },
  PrimaryButton: { draw: button("default"), control: ".nui-button", scales: true },
  GroundButton: {
    draw: button("ghost", "ground"),
    control: ".nui-button",
    pressed: "accent-on-ground-pressed",
    scales: true,
  },
  Tool: {
    draw: tools,
    control: ".nui-toolbar-button:not([data-state='active'])",
    pressed: "accent-pressed",
    scales: true,
  },
  ArmedTool: {
    draw: tools,
    control: ".nui-toolbar-button[data-state='active']",
    pressed: "selection-soft-pressed",
    scales: true,
  },
  MenuRow: {
    draw: () => (
      <Nui.Menu
        label="Board"
        autoFocus={false}
        items={[{ label: "Add note", value: "note", icon: "notepad-text" }, {
          label: "Export board",
          value: "export",
          icon: "download",
        }]}
        onSelect={nothing}
        onClose={nothing}
      />
    ),
    control: ".nui-menu__item",
    pressed: "accent-pressed",
  },
  SidebarRow: {
    draw: () => (
      <Nui.Sidebar label="Settings">
        <Nui.SidebarItem icon="settings" label="General" onClick={nothing} />
      </Nui.Sidebar>
    ),
    control: ".nui-sidebar-item",
    pressed: "accent-on-ground-pressed",
  },
  CurrentSidebarRow: {
    draw: () => (
      <Nui.Sidebar label="Settings">
        <Nui.SidebarItem icon="settings" label="General" active onClick={nothing} />
      </Nui.Sidebar>
    ),
    control: ".nui-sidebar-item",
    pressed: "accent-on-ground-pressed",
  },
  FlyoutRow: {
    draw: flyout(Nui.ToolFlyout.presets.shapes(), "oval"),
    control: ".nui-tool-flyout__row:not([data-current='true'])",
    pressed: "accent-pressed",
  },
  CurrentFlyoutRow: {
    draw: flyout(Nui.ToolFlyout.presets.shapes(), "oval"),
    control: ".nui-tool-flyout__row[data-current='true']",
    pressed: "selection-soft-pressed",
  },
  FlyoutTile: {
    draw: flyout(Nui.ToolFlyout.presets.frame(), ""),
    control: ".nui-tool-flyout__tile",
    pressed: "accent-pressed",
  },
  StickyFlyoutRow: {
    draw: stickyFlyout,
    control: ".nui-tool-flyout__row",
    pressed: "accent-pressed",
  },
  SelectTrigger: {
    draw: () => (
      <Nui.Select
        label="Format"
        value="Markdown"
        options={["Markdown", "PDF", "PNG"]}
        onValueChange={nothing}
      />
    ),
    control: ".nui-select",
    pressed: "accent-pressed",
  },
  DialogFooter: {
    draw: dialog,
    control: ".nui-dialog__footer .nui-button",
    pressed: "accent-pressed",
    scales: true,
  },
  SheetFooter: {
    draw: sheet,
    control: ".nui-sheet__actions .nui-button",
    scales: true,
  },
  SidePanelButton: {
    draw: () => (
      <Nui.SidePanel
        variant="floating"
        view="activity"
        views="activity|history"
        heading="Activity"
        resizable={false}
        label="Board record"
        onViewChange={nothing}
        onHide={nothing}
      >
        <p className="m-0">Research agent moved 3 blocks.</p>
      </Nui.SidePanel>
    ),
    control: ".nui-side-panel .nui-button",
    pressed: "accent-pressed",
    scales: true,
  },
  Segment: {
    draw: () => (
      <Nui.SegmentedControl
        label="Show"
        items={[{ label: "Everyone", value: "everyone" }, { label: "People", value: "people" }]}
        value="everyone"
        onValueChange={nothing}
      />
    ),
    control: ".nui-segmented-control__item:not([data-state='active'])",
    pressed: "accent-pressed",
  },
  Tab: {
    draw: () => (
      <Nui.Tabs
        items={["Basics", "Tools"]}
        value="Basics"
        onValueChange={nothing}
        label="Shortcut categories"
        platform="windows"
      />
    ),
    control: ".nui-tabs__tab:not([data-state='active'])",
    pressed: "accent-pressed",
  },
  IconCell: {
    draw: () => <Nui.IconPicker value="plane" tone="blue" columns={10} onValueChange={nothing} />,
    control: ".nui-icon-picker__cell:not([data-state='checked'])",
    pressed: "accent-pressed",
    scales: true,
  },
  ToneSwatch: {
    draw: () => <Nui.TonePicker label="Tone" value="blue" onValueChange={nothing} />,
    control: ".nui-tone-picker__swatch:not([data-state='checked'])",
    scales: true,
  },
  Checkbox: {
    draw: () => <Nui.Checkbox label="Remember for this agent" onCheckedChange={nothing} />,
    control: ".nui-checkbox__box",
  },
  Switch: {
    draw: () => <Nui.Switch checked={false} onCheckedChange={nothing}>Reduce motion</Nui.Switch>,
    control: ".nui-switch",
  },
  Input: {
    draw: () => (
      <Nui.Field label="Name">
        <Nui.Input defaultValue="Japan trip 2027" />
      </Nui.Field>
    ),
    control: "input",
    ring: ".nui-input",
  },
  Textarea: {
    draw: () => <Nui.Textarea rows={3} defaultValue="Three boats" aria-label="Alt text" />,
    control: ".nui-textarea",
  },
  CopyField: {
    draw: () => (
      <Nui.Field label="Agent address">
        <Nui.CopyField value="http://127.0.0.1:47321/mcp" copied={false} onCopy={nothing} />
      </Nui.Field>
    ),
    control: ".nui-copy-field__text",
    ring: ".nui-copy-field",
  },
  CaptionButton: {
    draw: () => <Nui.CaptionButtons platform="windows" onAction={nothing} />,
    control: ".nui-caption-buttons__button",
  },
  FloatingMaterial: {
    draw: () => (
      <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
        {tools()}
        <Nui.Menu
          label="Board"
          autoFocus={false}
          items={[{ label: "Add note", value: "note" }, { label: "Export board", value: "export" }]}
          onSelect={nothing}
          onClose={nothing}
        />
        <Nui.Toast tone="success" title="Exported Trip budget to Documents" action="Undo" />
      </div>
    ),
    control: ".nui-toolbar",
  },
};
