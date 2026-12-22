/**
 * @module
 * The dialogs, the agents' screens and the command palette moved to the message catalog
 * (#1057, ADR-0272, ADR-0275), drawn in the two pseudo-languages: the accented and longer one
 * shows what clips when a language runs a third longer, and the mirrored one is written right to
 * left. Each runs in light and dark like every story, with the accessibility check. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { accent } from "@notorious/i18n";
import { useMemo } from "react";
import { AgentApproval } from "../src/agentApproval.tsx";
import { PaletteDialog } from "../src/commandPaletteView.tsx";
import { ExportDialog } from "../src/exportDialog.tsx";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { useTranslate } from "../src/language.ts";
import { appPaletteSource } from "../src/paletteSources.ts";

/**
 * Which dialog a story draws.
 */
interface DialogArgs {
  readonly screen: "export" | "agent" | "palette";
}

const NOTHING = () => {};

/**
 * One of the dialogs.
 */
function DialogStory(args: DialogArgs) {
  // The palette's rows are built from the catalog, so they are built again when the language is applied.
  const translate = useTranslate();
  const source = useMemo(() => appPaletteSource(true, NOTHING, "windows"), [translate]);
  switch (args.screen) {
    case "export":
      return (
        <ExportDialog
          name="Trip budget"
          folder="C:\\Users\\Ayo\\Documents"
          initialFormat="pdf"
          picture={{ selected: 3 }}
          onExport={() => Promise.resolve({ written: [], folder: "C:\\Users\\Ayo\\Documents" })}
          onDone={NOTHING}
          onClose={NOTHING}
        />
      );
    case "agent":
      return (
        <AgentApproval
          request={{ id: "r1", name: "Research agent", status: "waiting" }}
          place={{ vault: "My vault", board: null, project: null }}
          onAnswer={NOTHING}
        />
      );
    default:
      return <PaletteDialog source={source} />;
  }
}

const meta: StoryMeta<DialogArgs> = {
  title: "App/Languages/Dialogs",
  render: (args) => <DialogStory {...args} />,
  args: { screen: "export" },
  parameters: { layout: "fullscreen" },
};

export default meta;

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
  screen: DialogArgs["screen"],
  language: "en-XA" | "ar-XB",
  words: readonly MessageId[],
  fits: () => Promise<void> = () => Promise.resolve(),
): Story<DialogArgs> {
  return {
    args: { screen },
    globals: { language },
    play: async (context: PlayContext<DialogArgs>) => {
      for (const id of words) await waitForText(context.canvasElement, accent(ENGLISH[id]));
      const dir = context.canvasElement.ownerDocument.documentElement.dir;
      expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
      await fits();
    },
  };
}

const EXPORT_WORDS = [
  "exportDialog.description",
  "exportDialog.area",
  "exportDialog.look.themeScreen",
] as const;
const AGENT_WORDS = ["agentApproval.allow", "agentApproval.reach.vault"] as const;
const PALETTE_WORDS = ["palette.settings", "palette.settingsHelp"] as const;

export const ExportAccentedAndLonger = inLanguage("export", "en-XA", EXPORT_WORDS);
export const AgentApprovalAccentedAndLonger = inLanguage("agent", "en-XA", AGENT_WORDS);
export const PaletteAccentedAndLonger = inLanguage("palette", "en-XA", PALETTE_WORDS);
