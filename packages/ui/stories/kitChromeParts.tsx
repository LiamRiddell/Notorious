/**
 * @module
 * The `Kit/Parts` drawings of the window's and the board's chrome (#1378): the title bar, the
 * tool rail and its flyout, a toolbar's buttons and rule, the zoom card, the context toolbar,
 * and the page and sidebar Home and Settings are laid out in, each with the props the app gives
 * it at a real moment. kit.stories.tsx makes a story of each. The app draws them together in
 * the `Board/Chrome`, `Board/ToolRail` and `Board/ContextToolbar` stories.
 */
import { Nui } from "../kit.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { type KitPart, mark, nothing, present, press } from "./kitPlay.ts";
import { flyoutGeometry, islandGeometry } from "./kitGeometry.ts";

/**
 * The board's chrome: the title bar, the rail and its flyout, toolbars and the zoom card.
 */
const BOARD_CHROME: Readonly<Record<string, KitPart>> = {
  CaptionButtons: {
    draw: () => (
      <Nui.CaptionButtons
        platform="windows"
        onAction={(name) => mark(`Caption ${name}`)}
      />
    ),
    shown: [],
  },
  TitleBar: {
    draw: () => (
      <Nui.TitleBar
        id="titlebar"
        variant="full"
        nav="none"
        home={false}
        search={false}
        menuRole="navigation"
        menuLabel="Navigation"
        navigationOpen={false}
        navigationId="navigation-panel"
        captions="web"
        label="Notorious"
        onAction={(name) => mark(`Title bar ${name}`)}
      />
    ),
    shown: [],
    act: (root) => {
      present("#titlebar", "the title bar")(root);
      // The mark is the navigation button (ADR-0462): named Navigation, collapsed, no menu popup.
      const mark = root.querySelector("#titlebar-menu");
      expectTrue(mark?.getAttribute("aria-label") === "Navigation", "the mark is named Navigation");
      expectTrue(mark?.getAttribute("aria-expanded") === "false", "the panel starts closed");
      expectTrue(mark?.getAttribute("aria-haspopup") === null, "the mark opens no menu");
    },
  },
  SearchTrigger: {
    draw: () => (
      <div style={{ width: 280 }}>
        <Nui.SearchTrigger variant="ghost" placeholder="Search" kbd="Mod K" width="100%" />
      </div>
    ),
    shown: ["Search"],
    act: (root) => {
      expectTrue(root.querySelector('[data-component="search-trigger"]') !== null, "the field");
    },
  },
  ToolRail: {
    draw: () => (
      <Nui.ToolRail
        id="tool-rail"
        tools={Nui.ToolRail.tools()}
        tool="select"
        ask={false}
        more
        moreLabel="More tools"
        canUndo
        canRedo={false}
        undoStep="Add a block"
        onTool={(id) => mark(`Tool ${id}`)}
        onUndo={nothing}
        onRedo={nothing}
      />
    ),
    shown: [],
    act: (root) => {
      islandGeometry(".nui-tool-rail__tools", "width")(root);
      press("#tool-rail-tool-note", "Tool note")(root);
      // Undo names the step it takes and Redo why it is off (#1738).
      const name = (selector: string) => root.querySelector(selector)?.getAttribute("aria-label");
      expectTrue(name("#tool-rail-undo") === "Undo Add a block", "Undo names its step");
      expectTrue(name("#tool-rail-redo") === "Nothing to redo", "a disabled Redo names its reason");
    },
  },
  ToolFlyout: {
    draw: () => (
      // The Shapes tool's list with Oval chosen, as the rail opens it again after an oval was
      // drawn: the chosen row's label in foreground, its glyph in selection (#1396). The Sticky
      // note tool's colors follow, so the play measures the 50 px squares too (ADR-0425).
      <Nui.ToolFlyout
        sections={[...Nui.ToolFlyout.presets.shapes(), ...Nui.ToolFlyout.presets.sticky()]}
        value="oval"
        label="Shapes"
        anchor={{ left: 64, top: 64, right: 104, bottom: 104 }}
        autoFocus={false}
        onSelect={(id) => mark(`Picked ${id}`)}
        onClose={nothing}
      />
    ),
    shown: ["Oval", "Rectangle"],
    act: async (root) => {
      chosenRowColors(root);
      await flyoutGeometry(root);
      press("[role='menu'][aria-label='Shapes'] [data-id='rectangle']", "Picked rectangle")(root);
    },
  },
  ToolbarButton: {
    draw: () => (
      // As crop mode draws it: every tool shown, none folded into More.
      <Nui.Toolbar label="Crop" variant="surface" size="sm" overflow="none">
        <Nui.ToolbarButton label="Free" showLabel active value="free" onClick={nothing} />
        <Nui.ToolbarButton label="Square" showLabel value="square" onClick={nothing} />
        <Nui.ToolbarButton label="Reset" icon="rotate-ccw" onClick={nothing} />
        <Nui.ToolbarButton
          label="Done"
          icon="check"
          kbd="Enter"
          onClick={() => mark("Crop done")}
        />
      </Nui.Toolbar>
    ),
    shown: ["Free", "Square"],
    act: press("button[aria-label='Done']", "Crop done"),
  },
  ToolbarSeparator: {
    draw: () => (
      <Nui.Toolbar label="Crop" variant="surface" size="sm" overflow="none">
        <Nui.ToolbarButton label="Free" showLabel active value="free" onClick={nothing} />
        <Nui.ToolbarSeparator />
        <Nui.ToolbarButton label="Cancel" icon="x" kbd="Escape" onClick={nothing} />
      </Nui.Toolbar>
    ),
    shown: ["Free"],
    act: present("[role='toolbar'][aria-label='Crop'] [role='separator']", "a rule"),
  },
  ZoomControl: {
    draw: () => (
      <Nui.ZoomControl
        id="zoom-control"
        variant="card"
        label="Canvas controls"
        level={100}
        min={10}
        max={400}
        help
        onFit={nothing}
        onZoomOut={() => mark("Zoomed out")}
        onZoomIn={nothing}
        onLevel={nothing}
        onHelp={nothing}
      />
    ),
    shown: ["100%"],
    act: (root) => {
      islandGeometry("#zoom-control .nui-toolbar", "height")(root);
      press("[aria-label='Canvas controls'] button[aria-label='Zoom out']", "Zoomed out")(root);
    },
  },
  ContextToolbar: {
    draw: () => (
      <Nui.ContextToolbar
        label="Sticky note"
        kind="sticky"
        sections={Nui.ContextToolbar.presets.sticky()}
        anchor={{ left: 120, top: 160, right: 340, bottom: 340 }}
        onAction={(id) => mark(`Toolbar ${id}`)}
      />
    ),
    shown: [],
    act: (root) => {
      present("[role='toolbar'][aria-label='Sticky note']", "the sticky's toolbar")(root);
      islandGeometry(".nui-context-toolbar__bar", "height", ".nui-context-toolbar__btn")(root);
    },
  },
};

/**
 * The page Home and Settings are laid out in, and the sidebar Settings is laid out in.
 */
const PAGE_CHROME: Readonly<Record<string, KitPart>> = {
  Page: {
    draw: () => (
      <Nui.Page
        variant="column"
        titleSize="title-lg"
        title="General"
        description="How Notorious opens and looks."
      >
        <p className="m-0">Reopen my last vault on launch.</p>
      </Nui.Page>
    ),
    shown: ["General", "How Notorious opens and looks.", "Reopen my last vault on launch."],
  },
  Sidebar: {
    draw: () => settingsSidebar(),
    shown: ["Settings", "General", "Agents"],
  },
  SidebarGroup: {
    draw: () => (
      <Nui.Sidebar id="kit-sidebar-groups" label="Groups">
        <Nui.SidebarGroup label="Projects" emptyText="No projects yet">
          {null}
        </Nui.SidebarGroup>
        <Nui.SidebarGroup label="This vault">
          <Nui.SidebarItem icon="board" label="Boards in no project" count={3} onClick={nothing} />
        </Nui.SidebarGroup>
      </Nui.Sidebar>
    ),
    shown: ["Projects", "No projects yet", "This vault", "Boards in no project"],
  },
  SidebarItem: {
    draw: () => settingsSidebar(),
    shown: ["General", "Appearance", "Agents"],
    act: press("#settings-sidebar button[aria-label='Agents']", "Section agents"),
  },
};

/**
 * The Settings screen's sidebar: Back, then its sections, General chosen.
 */
function settingsSidebar() {
  const sections = [
    { id: "general", icon: "settings", label: "General" },
    { id: "appearance", icon: "palette", label: "Appearance" },
    { id: "agents", icon: "assistant", label: "Agents" },
  ];
  return (
    <Nui.Sidebar
      id="settings-sidebar"
      label="Settings"
      header={
        <Nui.Button variant="ghost" surface="ground" icon="arrow-left" onClick={nothing}>
          Back
        </Nui.Button>
      }
    >
      <Nui.SidebarGroup label="Settings">
        {sections.map((section) => (
          <Nui.SidebarItem
            key={section.id}
            icon={section.icon}
            label={section.label}
            active={section.id === "general"}
            onClick={() => mark(`Section ${section.id}`)}
          />
        ))}
      </Nui.SidebarGroup>
    </Nui.Sidebar>
  );
}

/**
 * Checks the Shapes flyout's chosen row draws its label in the theme's `foreground` and its
 * glyph in `selection` (#1396): the blue on `selection-soft` is 3.47:1 in light, enough for a
 * glyph and not for words. Each token is read from a probe inside the row, so the theme the
 * story is drawn in decides it.
 */
function chosenRowColors(root: HTMLElement): void {
  const page = root.ownerDocument;
  const row = page.querySelector<HTMLElement>(
    "[role='menu'][aria-label='Shapes'] [data-current='true']",
  );
  expectTrue(row !== null, "the Shapes flyout marks its chosen row");
  if (row === null) return;
  const tokenColor = (token: string): string => {
    const probe = page.createElement("span");
    probe.style.color = `var(--${token})`;
    row.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };
  const label = row.querySelector(".nui-tool-flyout__row-label");
  const glyph = row.querySelector(".nui-tool-flyout__row-icon");
  expectTrue(label !== null && glyph !== null, "the chosen row has a label and a glyph");
  if (label === null || glyph === null) return;
  expectTrue(label.textContent === "Oval", "Oval is the chosen row");
  const words = getComputedStyle(label).color;
  expectTrue(words === tokenColor("foreground"), `the chosen label is foreground, not ${words}`);
  const drawn = getComputedStyle(glyph).color;
  expectTrue(drawn === tokenColor("selection"), `the chosen glyph is selection, not ${drawn}`);
}

/**
 * Every part this file draws, by name.
 */
export const CHROME_PARTS: Readonly<Record<string, KitPart>> = { ...BOARD_CHROME, ...PAGE_CHROME };
