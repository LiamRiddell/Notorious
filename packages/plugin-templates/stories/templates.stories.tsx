/**
 * @module
 * The templates plugin's dialogs (#228, ADR-0232, ADR-0242), in both themes: Save as template on
 * four blocks and on a name pasted with a hidden character, the Templates list with the vault's
 * own and with none yet, and both in the two pseudo-languages (#1057, ADR-0272): the accented and
 * longer one shows what clips when a language runs a third longer, and the mirrored one is
 * written right to left. Every Templates row holds its words (#1184). Story files import only
 * their own package and the harness (tools/boundaries.ts, ADR-0020).
 */
import type { ReactNode } from "react";
import { accent } from "@notorious/i18n";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { dialogBodyShowsMore } from "../../../storybook/harness/dialogScrollPlays.ts";
import { templatesDialogFits } from "../../../storybook/harness/templatesFitPlays.ts";
import {
  dragsATemplateOntoTheBoard,
  enterOnTheCardPlaces,
  escapeFliesTheGhostBack,
  reducedMotionHasNoFlight,
} from "../../../storybook/harness/templatesDragPlays.ts";
import { TemplatesDragStory } from "../../../storybook/harness/templatesDragStory.tsx";
import { BridgeError } from "@notorious/app/plugin";
import { TemplateDialog } from "../src/templateDialog.tsx";
import { type TemplateActions, TemplatesDialog } from "../src/templatesDialog.tsx";

/**
 * Which dialog a story draws.
 */
interface TemplatesArgs {
  readonly screen:
    | "save-template"
    | "save-template-hidden"
    | "templates"
    | "templates-empty"
    | "language-template"
    | "language-templates"
    | "template-drag";
}

const nothing = () => {};

/**
 * The vault's templates in the Templates stories: by name, one with a picture.
 */
const STORY_TEMPLATES = [
  {
    id: "retro",
    name: "Retro",
    description: "Went well, to change, actions",
    blocks: 7,
    preview: `${"a".repeat(64)}.png`,
  },
  { id: "standup", name: "Stand-up", description: "", blocks: 3 },
  { id: "week", name: "Weekly plan", description: "A frame for each day", blocks: 12 },
];

/**
 * A picture one pixel square, as a PNG, for a template's preview.
 */
const STORY_PIXEL = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

/**
 * The Templates stories' actions: every picture is one pixel, and the rest do nothing.
 */
const STORY_TEMPLATE_ACTIONS: TemplateActions = {
  preview: () => Promise.resolve(STORY_PIXEL),
  place: nothing,
  rename: () => Promise.resolve(),
  remove: () => Promise.resolve(),
  copy: () => Promise.resolve(),
};

/**
 * The vault's own templates in the language stories: one with a description, one without.
 */
const LANGUAGE_TEMPLATES = [
  { id: "retro", name: "Retro", description: "Went well, to change, actions", blocks: 7 },
  { id: "standup", name: "Stand-up", description: "", blocks: 3 },
];

/**
 * The language stories' actions: no template has a picture, and the rest do nothing.
 */
const LANGUAGE_ACTIONS: TemplateActions = {
  ...STORY_TEMPLATE_ACTIONS,
  preview: () => Promise.reject(new BridgeError("no picture")),
};

/**
 * A template name pasted with a zero-width space in it.
 */
const HIDDEN_NAME = "Weekly​plan";

/**
 * One of the dialogs, in the app's own frame.
 */
function TemplatesStory(props: TemplatesArgs): ReactNode {
  if (props.screen === "template-drag") return <TemplatesDragStory />;
  // The language stories draw the dialog alone, as the other dialogs' language stories do.
  if (props.screen.startsWith("language-")) return dialogOf(props.screen);
  return (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      {dialogOf(props.screen)}
    </div>
  );
}

/**
 * The dialog `screen` names.
 */
function dialogOf(screen: TemplatesArgs["screen"]): ReactNode {
  switch (screen) {
    case "save-template":
      // Four blocks selected, the frame's title filled in as the name (#228).
      return (
        <TemplateDialog
          name="Weekly plan"
          blocks={4}
          onSave={() => Promise.resolve()}
          onClose={nothing}
        />
      );
    case "save-template-hidden":
      // A name pasted with a hidden character: Save waits, and the field says why.
      return (
        <TemplateDialog
          name={HIDDEN_NAME}
          blocks={1}
          onSave={() => Promise.resolve()}
          onClose={nothing}
        />
      );
    case "templates":
      // Three templates, one with a picture, one saying what it is for (#228).
      return (
        <TemplatesDialog
          templates={STORY_TEMPLATES}
          actions={STORY_TEMPLATE_ACTIONS}
          onClose={nothing}
        />
      );
    case "language-template":
      return (
        <TemplateDialog
          name="Trip budget"
          blocks={4}
          onSave={() => Promise.resolve()}
          onClose={nothing}
        />
      );
    case "language-templates":
      return (
        <TemplatesDialog
          templates={LANGUAGE_TEMPLATES}
          actions={LANGUAGE_ACTIONS}
          onClose={nothing}
        />
      );
    default:
      return <TemplatesDialog templates={[]} actions={STORY_TEMPLATE_ACTIONS} onClose={nothing} />;
  }
}

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<TemplatesArgs> = {
  title: "Board/Templates",
  render: (args) => <TemplatesStory {...args} />,
  args: { screen: "templates" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story of `screen` whose play function checks the page shows every one of `texts`, then runs
 * `more`.
 */
function shows(
  screen: TemplatesArgs["screen"],
  name: string,
  texts: readonly string[],
  more: () => Promise<void> = () => Promise.resolve(),
): Story<TemplatesArgs> {
  return {
    name,
    args: { screen },
    play: async () => {
      // Dialogs draw in a layer outside the story's element, so the whole page is read.
      const page = document.body.textContent ?? "";
      for (const text of texts) expectTrue(page.includes(text), `${name} shows "${text}"`);
      await more();
    },
  };
}

/**
 * Waits, up to three seconds, until the page shows `text`: the language is applied once the
 * story has drawn, and the words follow.
 */
async function waitForText(canvas: HTMLElement, text: string): Promise<void> {
  const page = canvas.ownerDocument.body;
  for (let tries = 0; tries < 60; tries += 1) {
    if ((page.textContent ?? "").includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, `the page shows "${text}"`);
}

/**
 * A story of a dialog in a language: the page shows the language's words and writes in its
 * direction.
 */
function inLanguage(
  screen: TemplatesArgs["screen"],
  language: "en-XA" | "ar-XB",
  words: readonly string[],
  fits: () => Promise<void> = () => Promise.resolve(),
): Story<TemplatesArgs> {
  return {
    args: { screen },
    globals: { language },
    play: async (context: PlayContext<TemplatesArgs>) => {
      for (const text of words) await waitForText(context.canvasElement, accent(text));
      const dir = context.canvasElement.ownerDocument.documentElement.dir;
      expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
      await fits();
    },
  };
}

export const Templates = shows("templates", "Templates", [
  "Templates",
  "Built in",
  "Brainstorm",
  "Retrospective",
  "Kanban",
  "Flowchart starter",
  "Mind map starter",
  "Copy to My templates",
  "My templates",
  "Retro",
  "Went well, to change, actions",
  "Stand-up",
  "3 blocks",
  "Weekly plan",
  "Place",
  "Rename",
  "Delete",
], async () => {
  await dialogBodyShowsMore("Templates");
  await templatesDialogFits();
});
export const TemplatesEmpty = shows("templates-empty", "Templates, none of your own yet", [
  "Built in",
  "Kanban",
  "None yet. Select blocks, then choose Save as template from their menu.",
], templatesDialogFits);
export const SaveTemplate = shows("save-template", "Save as template", [
  "Save as template",
  "Every board in this vault can place these 4 blocks again.",
  "Name",
  "Description",
  "Save",
]);
export const SaveTemplateHiddenName = shows(
  "save-template-hidden",
  "Save as template, a name with a hidden character",
  ["The name has characters that do not show", "1 block"],
);

/**
 * The English words each language story waits for, accented: the Save as template dialog's title
 * and Name, and three of the Templates rows' actions.
 */
const TEMPLATE_WORDS = ["Save as template", "Name"] as const;
const TEMPLATES_WORDS = ["Place", "Copy to My templates", "Rename"] as const;

export const SaveAsTemplateAccentedAndLonger = inLanguage(
  "language-template",
  "en-XA",
  TEMPLATE_WORDS,
);
export const TemplatesAccentedAndLonger = inLanguage(
  "language-templates",
  "en-XA",
  TEMPLATES_WORDS,
  templatesDialogFits,
);
/**
 * Templates in a window of 800 by 600 (#3146, pitfall P9). Its picture is compared, its
 * baselines taken twice in both themes and looked at.
 */
export const TemplatesSmallWindow: Story<TemplatesArgs> = {
  ...Templates,
  name: "Templates, window 800 by 600",
  parameters: { screenSize: "small" },
};

/**
 * Templates in a 1200 by 900 window at 200 percent zoom (#3146). Compared like the one above.
 */
export const TemplatesZoomed: Story<TemplatesArgs> = {
  ...Templates,
  name: "Templates, window zoom 200 percent",
  parameters: { screenSize: "zoomed" },
};

/**
 * A template card dragged out of the dialog onto a board (#3431, design specification 4.22): the
 * dialog steps aside, the template's frame hangs from the pointer at the board's zoom, and letting
 * go places a copy with its top start where it was let go.
 */
export const DragTemplateOntoTheBoard: Story<TemplatesArgs> = {
  name: "Drag a template onto the board",
  args: { screen: "template-drag" },
  play: dragsATemplateOntoTheBoard,
};

/**
 * Escape mid-drag flies the ghost back to the card, brings the dialog back and places nothing.
 */
export const EscapeFliesTheTemplateBack: Story<TemplatesArgs> = {
  name: "Escape flies the template back",
  args: { screen: "template-drag" },
  play: escapeFliesTheGhostBack,
};

/**
 * Under reduced motion the ghost goes at once with no flight back.
 */
export const ReducedMotionTemplateDrag: Story<TemplatesArgs> = {
  name: "Reduced motion: no flight back",
  args: { screen: "template-drag" },
  play: reducedMotionHasNoFlight,
};

/**
 * The keyboard route: focus reaches the card and Enter places a copy in the middle of the view,
 * the command a drop runs with no point.
 */
export const EnterPlacesTheTemplate: Story<TemplatesArgs> = {
  name: "Enter on a card places it",
  args: { screen: "template-drag" },
  play: enterOnTheCardPlaces,
};
