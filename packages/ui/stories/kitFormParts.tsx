/**
 * @module
 * The `Kit/Parts` drawings of the fields, choices, rows and small marks the app's screens and
 * panels draw (#1378): each with the props the app gives it at a real moment, the texts its
 * story checks, and the press that must reach its handler. kit.stories.tsx makes a story of
 * each.
 */
import { Nui } from "../kit.ts";
import { type KitPart, mark, nothing, present, press, pressText } from "./kitPlay.ts";

/**
 * The fields and choices of the settings, export and template screens, by part name.
 */
const FIELD_PARTS: Readonly<Record<string, KitPart>> = {
  Field: {
    draw: () => (
      <Nui.Field label="Model name" description="As the provider names it." error="Name a model">
        <Nui.Input defaultValue="" aria-label="Model name" />
      </Nui.Field>
    ),
    shown: ["Model name", "As the provider names it.", "Name a model"],
  },
  Textarea: {
    draw: () => (
      <Nui.Textarea
        rows={3}
        defaultValue="A harbor at dusk, three boats tied up"
        placeholder="Describe the image for people who can't see it"
        maxLength={1000}
        aria-label="Alt text"
        onChange={() => mark("Typed")}
      />
    ),
    shown: [],
    act: present("textarea[aria-label='Alt text']", "the alt text field"),
  },
  Select: {
    draw: () => (
      <Nui.Select
        size="sm"
        label="Category"
        value="Shapes"
        options={["Shapes", "Flowchart", "Arrows"]}
        onClick={() => mark("Select opened")}
        onValueChange={nothing}
      />
    ),
    shown: ["Shapes"],
    act: press("button", "Select opened"),
  },
  Switch: {
    draw: () => (
      <Nui.Field label="Reduce motion" description="Panels and the board move without easing.">
        <Nui.Switch
          checked={false}
          onCheckedChange={() =>
            mark("Switched")}
        >
          Reduce motion
        </Nui.Switch>
      </Nui.Field>
    ),
    shown: ["Reduce motion"],
    act: press("[role='switch']", "Switched"),
  },
  SegmentedControl: {
    draw: () => (
      <Nui.SegmentedControl
        size="sm"
        label="Show"
        items={[
          { label: "Everyone", value: "everyone" },
          { label: "People", value: "people" },
          { label: "Agents", value: "agents" },
        ]}
        value="everyone"
        onValueChange={(value) => mark(`Showing ${value}`)}
      />
    ),
    shown: ["Everyone", "People", "Agents"],
    act: pressText("button, [role='radio'], [role='tab']", "Agents", "Showing agents"),
  },
  Tabs: {
    draw: () => (
      <Nui.Tabs
        items={["Basics", "Tools", "Selection", "View"]}
        value="Basics"
        onValueChange={(value) => mark(`Tab ${value}`)}
        label="Shortcut categories"
        platform="windows"
      />
    ),
    shown: ["Basics", "Tools", "Selection", "View"],
    act: pressText("[role='tab']", "Tools", "Tab Tools"),
  },
};

/**
 * The small marks: key caps, a state badge, progress and the working mark.
 */
const MARK_PARTS: Readonly<Record<string, KitPart>> = {
  Kbd: {
    draw: () => (
      <p className="m-0">
        <Nui.Kbd>←</Nui.Kbd> <Nui.Kbd>→</Nui.Kbd> move between columns{" "}
        <Nui.Kbd size="sm">Esc</Nui.Kbd>
      </p>
    ),
    shown: ["move between columns", "Esc"],
  },
  Badge: {
    draw: () => (
      <span className="flex gap-2">
        <Nui.Badge tone="signal" size="sm">Open</Nui.Badge>
        <Nui.Badge tone="neutral" size="sm">Accepted</Nui.Badge>
      </span>
    ),
    shown: ["Open", "Accepted"],
  },
  ProgressBar: {
    draw: () => (
      <Nui.ProgressBar
        label="Exporting Trip budget"
        value={12}
        max={40}
        valueText="12 of 40 files"
      />
    ),
    shown: ["Exporting Trip budget"],
    act: present("[role='progressbar']", "a progress bar"),
  },
  WorkingIcon: {
    draw: () => <Nui.WorkingIcon size="md" label="Research agent is working" />,
    shown: [],
    act: present("[aria-label='Research agent is working']", "the working mark, named"),
  },
};

/**
 * The containers and rows the panels and dialogs are made of.
 */
const LAYOUT_PARTS: Readonly<Record<string, KitPart>> = {
  Surface: {
    draw: () => (
      <Nui.Surface variant="popover" padding="3" as="section" aria-label="Comment thread">
        <p className="m-0">Should we book the rail pass before March?</p>
      </Nui.Surface>
    ),
    shown: ["Should we book the rail pass before March?"],
    act: present("section[aria-label='Comment thread']", "a named section"),
  },
  CardGrid: {
    draw: () => (
      <Nui.CardGrid label="Starting points" columns={3}>
        <Nui.BoardCard className="w-full" variant="starter" starter="blank" title="Blank board" />
        <Nui.BoardCard className="w-full" variant="starter" starter="budget" title="Budget" />
        <Nui.BoardCard className="w-full" variant="starter" starter="plan" title="Plan" />
      </Nui.CardGrid>
    ),
    shown: ["Blank board", "Budget", "Plan"],
  },
  ListRow: {
    draw: () => (
      <Nui.List label="Models">
        <Nui.ListRow
          title="llama3.2"
          description="Ollama, on this computer"
          icon="assistant"
          actions={["Remove"]}
          onAction={(value) => mark(`Row ${value}`)}
        />
        <Nui.ListRow size="sm" title="Undo" kbd="Ctrl Z" />
      </Nui.List>
    ),
    shown: ["llama3.2", "Ollama, on this computer", "Undo"],
    act: pressText("button", "Remove", "Row Remove"),
  },
  FilterChip: {
    draw: () => (
      <Nui.FilterChip
        label="Sort"
        value="Last opened"
        icon="star"
        onClick={() => mark("Filter opened")}
        onRemove={() => mark("Filter removed")}
      />
    ),
    shown: ["Sort", "Last opened"],
  },
  InlineText: {
    draw: () => (
      <Nui.InlineText
        value="Itinerary"
        editing
        label="Board name"
        placeholder="Unnamed board"
        maxLength={200}
        onCommit={(value) => mark(`Renamed ${value}`)}
        onCancel={nothing}
      />
    ),
    shown: [],
    act: present("[aria-label='Board name']", "the name being edited"),
  },
  Popover: {
    draw: () => (
      <Nui.Popover
        open
        label="Alt text"
        anchor={{ left: 40, top: 40, right: 140, bottom: 72 }}
        placement="bottom-start"
        width={320}
        onClose={nothing}
      >
        <p className="m-0">Describe the image for people who can't see it.</p>
      </Nui.Popover>
    ),
    shown: ["Describe the image for people who can't see it."],
  },
  Tooltip: {
    draw: () => <Nui.Tooltip label="Sticky note" side="right" kbd="N" />,
    shown: ["Sticky note"],
  },
};

/**
 * Every part this file draws, by name.
 */
export const FORM_PARTS: Readonly<Record<string, KitPart>> = {
  ...FIELD_PARTS,
  ...MARK_PARTS,
  ...LAYOUT_PARTS,
};
