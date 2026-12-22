/**
 * @module
 * Stories for the kit's React components: each component in each of its states. Storybook draws
 * each in both themes with its play function and the accessibility check (`Kit/React`,
 * packages/ui/stories/react.stories.tsx), and the unit tests render them to markup
 * (packages/ui/tests/react.test.tsx, ADR-0016 addendum of 2026-11-02).
 */
import type { ReactNode } from "react";
import {
  Button,
  ContextMenu,
  Icon,
  IconButton,
  Panel,
  TextField,
  Toast,
  Toolbar,
} from "./components.tsx";
import {
  ContentSwap,
  Placeholder,
  PLACEHOLDER_STATES,
  type PlaceholderState,
  Skeleton,
} from "./contentParts.tsx";
import { SKELETON_SHAPES } from "../skeleton.ts";

/**
 * One story: a component in one state.
 */
export interface Story {
  readonly name: string;
  readonly render: () => ReactNode;
}

/**
 * Does nothing; stories are rendered, not clicked.
 */
const idle = () => {};

/**
 * Example words of each read state, as the app's catalog words them (ADR-0403 for Unreleased).
 */
const PLACEHOLDER_WORDS: Readonly<Record<PlaceholderState, readonly [string, string]>> = {
  arriving: ["Arriving from another device", "This table shows here as soon as it arrives"],
  trashed: ["This table is in the trash", "Restore it to show it here again"],
  unreadable: ["This table cannot be read", "It is kept as it is; nothing was changed"],
  pluginOff: ["Tables is turned off", "Turn on Tables in Labs to show this table"],
  unreleased: [
    "Coming in a later release: Tables",
    "This table comes from a feature that is not released yet. It is kept as it is",
  ],
  newer: ["Made in a newer version", "Update Notorious to show this block"],
  updateRequired: [
    "Update Notorious to work with Tables",
    "This table was made by a newer version. It is kept as it is",
  ],
};

/**
 * The action each read state's story offers, where the state offers one.
 */
const PLACEHOLDER_ACTIONS: Readonly<Record<PlaceholderState, string>> = {
  arriving: "Open Labs",
  trashed: "Restore",
  unreadable: "Try again",
  pluginOff: "Open Labs",
  unreleased: "Open Labs",
  newer: "Open Labs",
  updateRequired: "Update",
};

/**
 * The content loading parts' stories (ADR-0434): each skeleton shape, a swap waiting and done,
 * and each read state's placeholder, every one in a 320 by 200 box.
 */
const CONTENT_STORIES: readonly Story[] = [
  ...SKELETON_SHAPES.map((shape) => ({
    name: `Skeleton, ${shape}`,
    render: () => <Skeleton shape={shape} width={320} height={200} count={12} />,
  })),
  {
    name: "Content swap, waiting",
    render: () => (
      <ContentSwap
        ready={false}
        width={320}
        height={200}
        skeleton={<Skeleton shape="lines" width={320} height={200} count={6} />}
      />
    ),
  },
  {
    name: "Content swap, ready",
    render: () => (
      <ContentSwap
        ready
        width={320}
        height={200}
        skeleton={<Skeleton shape="lines" width={320} height={200} count={6} />}
      >
        <Panel label="Trip budget">Flights, hotel and food for four days</Panel>
      </ContentSwap>
    ),
  },
  ...PLACEHOLDER_STATES.map((state) => ({
    name: `Placeholder, ${state}`,
    render: () => (
      <Placeholder
        state={state}
        title={PLACEHOLDER_WORDS[state][0]}
        description={PLACEHOLDER_WORDS[state][1]}
        width={320}
        height={200}
        action={{ label: PLACEHOLDER_ACTIONS[state], run: idle }}
      />
    ),
  })),
];

/**
 * The icons the rule's sheets draw: line glyphs and glyphs that fill.
 */
const ICON_SAMPLES = ["search", "star", "sticky-note", "chevron-down", "trash-2", "bell"] as const;

/**
 * One row of the sizes sheet: its name and pixels, then the samples drawn at that size.
 */
function IconSizeRow(
  props: { readonly size: string; readonly children: ReactNode },
): ReactNode {
  return (
    <div className="flex items-center gap-4" data-icon-row={props.size.split(" ")[0]}>
      <span className="w-16 text-small text-muted-foreground">{props.size}</span>
      {props.children}
    </div>
  );
}

/**
 * Every icon size on its own row, in the one weight, so a size that is off reads at once. Each
 * size is written out, as the rule asks of every icon.
 */
function IconSizesSheet(): ReactNode {
  return (
    <div className="flex flex-col gap-3 text-foreground">
      <IconSizeRow size="xs 14">
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="xs" />)}
      </IconSizeRow>
      <IconSizeRow size="sm 16">
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="sm" />)}
      </IconSizeRow>
      <IconSizeRow size="md 18">
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="md" />)}
      </IconSizeRow>
      <IconSizeRow size="lg 20">
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="lg" />)}
      </IconSizeRow>
      <IconSizeRow size="xl 24">
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="xl" />)}
      </IconSizeRow>
    </div>
  );
}

/**
 * The same icons at rest (regular) and selected (fill), and the glyphs made only of lines, whose
 * selected form stays the regular drawing in the selection color.
 */
function IconWeightsSheet(): ReactNode {
  const lines = ["plus", "bold", "link", "check"] as const;
  return (
    <div className="flex flex-col gap-3 text-foreground">
      <div className="flex items-center gap-4" data-icon-row="rest">
        <span className="w-24 text-small text-muted-foreground">Regular at rest</span>
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="xl" />)}
      </div>
      <div className="flex items-center gap-4 text-signal" data-icon-row="selected">
        <span className="w-24 text-small text-muted-foreground">Fill, selected</span>
        {ICON_SAMPLES.map((name) => <Icon key={name} name={name} size="xl" filled />)}
      </div>
      <div className="flex items-center gap-4 text-signal" data-icon-row="lines">
        <span className="w-24 text-small text-muted-foreground">Lines only</span>
        {lines.map((name) => <Icon key={name} name={name} size="xl" filled />)}
      </div>
    </div>
  );
}

/**
 * Every story, by component.
 */
export const STORIES: readonly Story[] = [
  { name: "Icon", render: () => <Icon name="note" size="md" label="Note" /> },
  { name: "Icon, every size", render: () => <IconSizesSheet /> },
  { name: "Icon, rest and selected", render: () => <IconWeightsSheet /> },
  { name: "Button, primary", render: () => <Button variant="primary">Create vault</Button> },
  { name: "Button, secondary with icon", render: () => <Button icon="add">New board</Button> },
  { name: "Button, ghost", render: () => <Button variant="ghost">Cancel</Button> },
  { name: "Button, danger", render: () => <Button variant="danger">Delete</Button> },
  { name: "Button, disabled", render: () => <Button disabled>Saving</Button> },
  { name: "Icon button", render: () => <IconButton icon="undo-2" label="Undo" /> },
  { name: "Icon button, pressed", render: () => <IconButton icon="note" label="Note" pressed /> },
  {
    name: "Text field with hint",
    render: () => (
      <TextField
        label="Location"
        value="C:\Users\Sam\Documents\Notorious"
        onChange={idle}
        hint="The vault is made inside this folder"
      />
    ),
  },
  {
    name: "Text field with error",
    render: () => (
      <TextField label="Name" value="a/b" onChange={idle} error="A vault name has no slashes" />
    ),
  },
  { name: "Panel", render: () => <Panel label="Board">Trip budget</Panel> },
  {
    name: "Toolbar",
    render: () => (
      <Toolbar label="Tools" orientation="vertical">
        <IconButton icon="mouse-pointer-2" label="Select" pressed />
        <IconButton icon="note" label="Note" />
      </Toolbar>
    ),
  },
  {
    name: "Context menu",
    render: () => (
      <ContextMenu
        x={10}
        y={10}
        onClose={idle}
        items={[
          { label: "Undo", icon: "undo-2", shortcut: "Ctrl+Z", run: idle },
          { label: "Delete", icon: "trash-2", danger: true, run: idle },
        ]}
      />
    ),
  },
  { name: "Toast", render: () => <Toast>Board created</Toast> },
  {
    name: "Toast, danger",
    render: () => <Toast tone="danger">The vault could not be saved</Toast>,
  },
  ...CONTENT_STORIES,
];
