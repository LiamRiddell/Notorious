/**
 * @module
 * Every kit part the app draws, alone, in light and dark (issue #35 and #1378, the 0.8.0 goal).
 * Each story draws a part with the props a real moment gives it, its play function checks what
 * it shows (and, for the controls, that a press reaches its handler), and the accessibility check
 * runs on each as it does on every story. The parts first drawn here are in this file; those of
 * the fields and rows, the board's cards and record, and the chrome are in kitFormParts.tsx,
 * kitBoardParts.tsx and kitChromeParts.tsx. storybook/tests/kitPartStories.test.ts fails when the
 * app or the canvas draws a part with no story here. The app's screens draw these parts together
 * in packages/app/stories/screens.stories.tsx; the board's cards are drawn on the real board in
 * the Blocks stories. Story files import only their own package and the harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { BOARD_PARTS } from "./kitBoardParts.tsx";
import { CHROME_PARTS } from "./kitChromeParts.tsx";
import { FORM_PARTS } from "./kitFormParts.tsx";
import { menuGeometry } from "./kitGeometry.ts";
import { type KitPart, mark, nothing, press } from "./kitPlay.ts";

/**
 * A story's arguments: the part to draw.
 */
interface KitArgs {
  readonly part: string;
}

/**
 * What each part draws, by name.
 */
const PARTS: Readonly<Record<string, () => ReactNode>> = {
  Button: () => (
    // The primary last, on the right (#1281): the others come before it, the heavier nearer.
    <div className="flex gap-2">
      <Nui.Button variant="ghost" size="sm" icon="download">Export board</Nui.Button>
      <Nui.Button variant="outline">Cancel</Nui.Button>
      <Nui.Button icon="plus" onClick={() => mark("Button pressed")}>New project</Nui.Button>
    </div>
  ),
  Input: () => (
    <Nui.Field label="Name" description="The project's name.">
      <Nui.Input defaultValue="Japan trip 2027" />
    </Nui.Field>
  ),
  Checkbox: () => (
    <Nui.Checkbox
      label="Remember for this agent"
      onCheckedChange={() => mark("Checked")}
    />
  ),
  RadioGroup: () => (
    <Nui.RadioGroup
      label="On launch"
      value="last"
      onValueChange={(value) => mark(`Chose ${value}`)}
      items={[
        { value: "last", label: "Reopen my last vault", description: "Where you left it." },
        { value: "launcher", label: "Show the vault launcher", description: "Choose each time." },
      ]}
    />
  ),
  OptionCardGroup: () => (
    <Nui.OptionCardGroup
      label="Theme"
      columns={3}
      value="system"
      onValueChange={nothing}
      items={[
        { value: "system", title: "System", icon: "monitor" },
        { value: "light", title: "Light", icon: "sun" },
        { value: "dark", title: "Dark", icon: "moon" },
      ]}
    />
  ),
  CopyField: () => (
    <Nui.Field label="Agent address">
      <Nui.CopyField value="http://127.0.0.1:47321/mcp" copied={false} onCopy={nothing} />
    </Nui.Field>
  ),
  PathText: () => <Nui.PathText path="C:\\Users\\Sam\\Documents\\Notorious\\My vault" />,
  PropertyRow: () => <Nui.PropertyRow label="Version" value="0.3.0" mono />,
  Section: () => (
    <Nui.Section title="Health" description="Files that couldn't be read were skipped.">
      <p className="m-0">Every file in My vault opened normally.</p>
    </Nui.Section>
  ),
  Notice: () => (
    <Nui.Notice tone="danger" title="Can't open this vault">
      This folder's vault file is damaged.
    </Nui.Notice>
  ),
  Banner: () => (
    <Nui.Banner
      placement="workspace"
      tone="danger"
      icon="hard-drive"
      title="Notorious can't save: the drive with My vault is full"
      description="Your changes are kept and will save when there's room."
      actions={["Try again"]}
      onAction={nothing}
    />
  ),
  Toast: () => <Nui.Toast tone="success" title="Exported Trip budget to Documents" action="Undo" />,
  EmptyState: () => (
    <Nui.EmptyState
      size="lg"
      media={<Nui.AppMark size={64} tone="signal" aria-hidden />}
      title="Start your first project"
      description="A project holds the boards for one piece of work."
    />
  ),
  Dialog: () => (
    <Nui.Dialog
      open
      size="md"
      icon="folder"
      title="This folder isn't a Notorious vault"
      description="Make a vault there, or choose the folder of one you have."
      // The kit draws strings primary first, so the app names each variant in drawing order,
      // the primary last (#1281).
      actions={[
        { label: "Choose another folder", variant: "outline" },
        { label: "Create a vault here", variant: "default" },
      ]}
      onAction={nothing}
      onClose={nothing}
    />
  ),
  Sheet: () => (
    <Nui.Sheet
      title="What's new in 0.12.0"
      sections={[{ title: "Added", items: ["Notorious keeps running in the tray."] }]}
      actions={["Got it"]}
      onAction={nothing}
      onClose={nothing}
    />
  ),
  Menu: () => (
    <Nui.Menu
      at={{ x: 40, y: 40 }}
      label="Board"
      items={[
        { value: "0", label: "Add note", icon: "notepad-text", kbd: "N" },
        { value: "1", label: "Export board", icon: "download" },
      ]}
      onSelect={nothing}
      onClose={nothing}
    />
  ),
  List: () => (
    <Nui.List label="Skipped files" empty="Every file opened normally.">
      <Nui.ListRow
        icon="file-text"
        title="000004.chg"
        path="docs/01JAPAN/changes/01LAPTOP/000004.chg"
        status={{ text: "Cut short before its last change", tone: "danger" }}
      />
    </Nui.List>
  ),
  VaultRow: () => (
    <ul className="m-0 list-none p-0">
      <li>
        <Nui.VaultRow name="My vault" path="C:\\Vaults\\My vault" lastOpened="6 hours ago" />
      </li>
      <li>
        <Nui.VaultRow name="Archive 2025" path="D:\\Archive 2025" status="missing" />
      </li>
    </ul>
  ),
  AgentRow: () => (
    <Nui.AgentRow name="Research agent" scope="project" lastActive="Allowed 2026-10-06" />
  ),
  ModelRow: () => (
    <Nui.List label="Models">
      <Nui.ModelRow
        title="Claude Sonnet"
        provider="OpenRouter"
        keyStart="sk-or-"
        keyEnd="4f2c"
        isDefault
      />
      <Nui.ModelRow
        title="Local model"
        provider="A model on this computer"
        address="localhost:11434"
      />
    </Nui.List>
  ),
  ModelForm: () => <Nui.ModelForm id="story-model" provider="OpenRouter" model="Claude Sonnet" />,
  BoardCard: () => (
    <Nui.CardGrid label="Boards" columns={2}>
      <Nui.BoardCard title="Trip budget" meta="6 notes, edited 2 hours ago" preview="notes" />
      <Nui.BoardCard
        title="Itinerary"
        preview="tiles"
        blocks={[{ x: 0, y: 0, w: 60, h: 40, tone: "blue" }, {
          x: 65,
          y: 10,
          w: 30,
          h: 30,
          tone: "amber",
        }]}
        working="agent"
      />
    </Nui.CardGrid>
  ),
  BoardSwitcherList: () => (
    <Nui.BoardSwitcherList
      query=""
      project={{
        name: "Japan trip 2027",
        boards: [{ id: "b1", title: "Trip budget" }, { id: "b2", title: "Itinerary" }],
      }}
      onAction={nothing}
    />
  ),
  IconPicker: () => (
    <Nui.IconPicker value="plane" tone="blue" columns={10} onValueChange={nothing} />
  ),
  Logo: () => <Nui.Logo variant="stacked" size={120} />,
  AppMark: () => <Nui.AppMark size={64} tone="signal" label="Notorious" />,
  Icon: () => (
    <span className="flex gap-2">
      <Nui.Icon name="folder" size="md" label="Project" />
      <Nui.Icon name="board" size="md" label="Board" />
    </span>
  ),
  Avatar: () => <Nui.Avatar name="Research agent" size={28} title="Research agent" />,
  AgentCursor: () => <Nui.AgentCursor label="Research agent" tone="assistant" />,
  Toolbar: () => (
    <Nui.Toolbar label="Tools">
      <Nui.ToolbarButton icon="mouse-pointer-2" label="Select" kbd="V" active />
      <Nui.ToolbarButton icon="notepad-text" label="Note" kbd="D" />
      <Nui.ToolbarSeparator />
      <Nui.ToolbarButton icon="undo-2" label="Undo" kbd="Ctrl Z" />
    </Nui.Toolbar>
  ),
  Minimap: () => (
    <Nui.Minimap
      label="Board overview"
      blocks={[{ x: 10, y: 10, w: 30, h: 20, tone: "blue" }, {
        x: 50,
        y: 40,
        w: 25,
        h: 25,
        tone: "amber",
      }]}
      viewport={{ x: 5, y: 5, w: 60, h: 50 }}
    />
  ),
  Note: () => (
    <Nui.Note title="Budget" width={320} variant="solve">
      <Nui.NoteHeading>Flights</Nui.NoteHeading>
      <Nui.NoteLine expr="2 * 420" result="840" />
      <Nui.NoteText>Book before March.</Nui.NoteText>
    </Nui.Note>
  ),
  FoldedNote: () => (
    <Nui.Note title="Monthly costs" width={320} variant="solve" collapsed summary="£1,500.00">
      <Nui.NoteLine expr="rent = 1200" result="1,200" />
      <Nui.NoteLine expr="rent + 300" result="£1,500.00" />
    </Nui.Note>
  ),
  ChangedFoldedNote: () => (
    <Nui.Note
      title="Monthly costs"
      width={320}
      variant="solve"
      collapsed
      activity
      summary="£1,500.00"
    >
      <Nui.NoteLine expr="rent = 1200" result="1,200" />
    </Nui.Note>
  ),
  TableBlock: () => (
    <Nui.TableBlock
      title="Trip costs"
      width={400}
      columns={["Item", "Cost"]}
      rows={[["Flights", "840"], ["Ryokan", "1,200"]]}
      footer={["Total: 2,040"]}
    />
  ),
  Sticky: () => <Nui.Sticky width={220}>Ask about the rail pass</Nui.Sticky>,
  Frame: () => <Nui.Frame title="Week one" width={480} height={240} />,
  PromptBox: () => <Nui.PromptBox quickAdd={["note", "sticky", "frame"]} onSubmit={nothing} />,
  OnboardingStep: () => (
    <Nui.OnboardingStep
      step={1}
      steps={4}
      media={<Nui.Logo variant="stacked" size={120} />}
      description="An infinite canvas where every note calculates."
      // The kit draws its primary first, so the app hands the two over the other way round, each
      // with its variant named, and Get started is the last of the row (#1281).
      primary={{ label: "Open an existing vault", variant: "outline" }}
      secondary={{ label: "Get started", variant: "default" }}
    />
  ),
  LaunchScreen: () => <Nui.LaunchScreen status="Opening My vault" />,
};

/**
 * The texts each part's story checks are on the page.
 */
const SHOWN: Readonly<Record<string, readonly string[]>> = {
  Button: ["New project", "Cancel", "Export board"],
  Input: ["Name"],
  Checkbox: ["Remember for this agent"],
  RadioGroup: ["Reopen my last vault", "Show the vault launcher"],
  OptionCardGroup: ["System", "Light", "Dark"],
  CopyField: ["http://127.0.0.1:47321/mcp"],
  PathText: ["My vault"],
  PropertyRow: ["Version", "0.3.0"],
  Section: ["Health"],
  Notice: ["Can't open this vault"],
  Banner: ["Try again"],
  Toast: ["Exported Trip budget to Documents", "Undo"],
  EmptyState: ["Start your first project"],
  Dialog: ["This folder isn't a Notorious vault", "Create a vault here"],
  Sheet: ["What's new in 0.12.0", "Got it"],
  Menu: ["Add note", "Export board"],
  List: ["000004.chg", "Cut short before its last change"],
  VaultRow: ["My vault", "Archive 2025"],
  AgentRow: ["Research agent"],
  ModelRow: ["Claude Sonnet", "Local model"],
  ModelForm: ["OpenRouter", "Add model"],
  BoardCard: ["Trip budget", "Itinerary"],
  BoardSwitcherList: ["Trip budget", "Itinerary"],
  IconPicker: [],
  Logo: [],
  AppMark: [],
  Icon: [],
  Avatar: [],
  AgentCursor: ["Research agent"],
  Toolbar: [],
  Minimap: [],
  Note: ["Budget", "Flights", "840"],
  FoldedNote: ["Monthly costs", "£1,500.00"],
  ChangedFoldedNote: ["Monthly costs", "£1,500.00"],
  // The kit splits a footer "label: value" into two parts, so the label and the value read apart.
  TableBlock: ["Trip costs", "Ryokan", "Total", "2,040"],
  Sticky: ["Ask about the rail pass"],
  Frame: ["Week one"],
  PromptBox: [],
  OnboardingStep: ["Get started"],
  LaunchScreen: ["Opening My vault"],
};

/**
 * The parts drawn in the files beside this one, by name.
 */
const MORE_PARTS: Readonly<Record<string, KitPart>> = {
  ...FORM_PARTS,
  ...BOARD_PARTS,
  ...CHROME_PARTS,
};

/**
 * What the part named `name` draws, wherever it is drawn, or undefined for a name no file draws.
 */
function drawingOf(name: string): (() => ReactNode) | undefined {
  return Object.hasOwn(PARTS, name) ? PARTS[name] : MORE_PARTS[name]?.draw;
}

/**
 * The texts the story of the part named `name` checks are on the page.
 */
function shownBy(name: string): readonly string[] {
  return Object.hasOwn(SHOWN, name) ? SHOWN[name] ?? [] : MORE_PARTS[name]?.shown ?? [];
}

/**
 * Draws a part in the app's root, under headings that name it.
 */
function KitStory(props: KitArgs): ReactNode {
  const draw = Object.hasOwn(MORE_PARTS, props.part) || Object.hasOwn(PARTS, props.part)
    ? drawingOf(props.part)
    : undefined;
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 24 }}>
      <h1 className="sr-only">Kit</h1>
      <h2 className="sr-only">{props.part}</h2>
      {draw === undefined ? <p>No part named {props.part}</p> : draw()}
    </div>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<KitArgs> = {
  title: "Kit/Parts",
  render: (args) => <KitStory {...args} />,
  args: { part: "Button" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story of one part whose play function checks the page shows its texts, then runs `act`.
 */
function part(
  name: string,
  act?: (root: HTMLElement) => void | Promise<void>,
): Story<KitArgs> {
  return {
    name,
    args: { part: name },
    play: async (context: PlayContext<KitArgs>) => {
      // A story named for a part no file draws fails, rather than passing on an empty page.
      expectTrue(drawingOf(name) !== undefined, `there is a drawing of ${name}`);
      // Dialogs, menus and sheets draw in a layer outside the story's element.
      const page = context.canvasElement.ownerDocument.body;
      for (const text of shownBy(name)) {
        expectTrue((page.textContent ?? "").includes(text), `${name} shows "${text}"`);
      }
      await act?.(context.canvasElement);
      await MORE_PARTS[name]?.act?.(context.canvasElement);
    },
  };
}

export const CaptionButtons = part("CaptionButtons");
export const Button = part("Button", press('button[data-variant="default"]', "Button pressed"));
export const Input = part("Input");
export const Checkbox = part("Checkbox", press("button, [role='checkbox']", "Checked"));
export const RadioGroup = part(
  "RadioGroup",
  press("[role='radio'][value='launcher'], [value='launcher']", "Chose launcher"),
);
export const OptionCardGroup = part("OptionCardGroup");
export const CopyField = part("CopyField");
export const PathText = part("PathText");
export const PropertyRow = part("PropertyRow");
export const Section = part("Section");
export const Notice = part("Notice");
export const Banner = part("Banner");
export const Toast = part("Toast");
export const EmptyState = part("EmptyState");
export const Dialog = part("Dialog");
export const Sheet = part("Sheet");
export const Menu = part("Menu", menuGeometry);
export const List = part("List");
export const VaultRow = part("VaultRow");
export const AgentRow = part("AgentRow");
export const ModelRow = part("ModelRow");
export const ModelForm = part("ModelForm");
export const BoardCard = part("BoardCard");
export const BoardSwitcherList = part("BoardSwitcherList");
export const IconPicker = part("IconPicker");
export const Logo = part("Logo");
export const AppMark = part("AppMark");
export const Icon = part("Icon");
export const Avatar = part("Avatar");
export const AgentCursor = part("AgentCursor");
export const Toolbar = part("Toolbar");
export const Minimap = part("Minimap");
export const Note = part("Note");
export const FoldedNote = part("FoldedNote");
export const ChangedFoldedNote = part(
  "ChangedFoldedNote",
  (root) =>
    expectTrue(
      root.querySelector("[aria-label='Changed since you looked']") !== null,
      "the folded note shows its activity dot",
    ),
);
export const TableBlock = part("TableBlock");
export const Sticky = part("Sticky");
export const Frame = part("Frame");
export const PromptBox = part("PromptBox");
export const OnboardingStep = part("OnboardingStep");
export const LaunchScreen = part("LaunchScreen");

// The parts drawn in kitFormParts.tsx, kitBoardParts.tsx and kitChromeParts.tsx (#1378).
export const ActivityEntry = part("ActivityEntry");
export const AskBar = part("AskBar");
export const ChatMessage = part("ChatMessage");
export const Badge = part("Badge");
export const CardGrid = part("CardGrid");
export const ContextToolbar = part("ContextToolbar");
export const Field = part("Field");
export const FilterChip = part("FilterChip");
export const Highlight = part("Highlight");
export const HistoryGraph = part("HistoryGraph");
export const InlineText = part("InlineText");
export const Kbd = part("Kbd");
export const LinkCard = part("LinkCard");
export const ListRow = part("ListRow");
export const NoteHeading = part("NoteHeading");
export const NoteLine = part("NoteLine");
export const NoteText = part("NoteText");
export const Page = part("Page");
export const Popover = part("Popover");
export const ProgressBar = part("ProgressBar");
export const SegmentedControl = part("SegmentedControl");
export const Select = part("Select");
export const SearchTrigger = part("SearchTrigger");
export const SidePanel = part("SidePanel");
export const Sidebar = part("Sidebar");
export const SidebarGroup = part("SidebarGroup");
export const SidebarItem = part("SidebarItem");
export const Surface = part("Surface");
export const Switch = part("Switch");
export const Tabs = part("Tabs");
export const TextBlock = part("TextBlock");
export const Textarea = part("Textarea");
export const TitleBar = part("TitleBar");
export const ToolFlyout = part("ToolFlyout");
export const ToolRail = part("ToolRail");
export const ToolbarButton = part("ToolbarButton");
export const ToolbarSeparator = part("ToolbarSeparator");
export const Tooltip = part("Tooltip");
export const WorkingIcon = part("WorkingIcon");
export const ZoomControl = part("ZoomControl");
