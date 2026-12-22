/**
 * @module
 * How the Export dialog behaves as it runs and as it is left (#1735, ADR-0319, ADR-0321), in both
 * themes: Escape closes it and gives the keyboard back to the control that opened it; Escape during
 * an export that cannot be stopped (the diagram drawings) closes the dialog and leaves the export to
 * finish; an export that fails after the dialog was closed is told where the done line would have
 * been, in the danger tone; a cancel that crossed the bridge says the neutral line and clears when
 * a choice changes; a failure clears the same way; a width kept from a picture does not leak into a
 * PDF. Each play drives the keyboard and the real buttons, not the components' functions.
 */
import { type ReactNode, useRef, useState } from "react";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { drivesSelect } from "../../../storybook/harness/selectPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { BridgeError } from "../src/bridge.ts";
import { ExportDialog, type ExportOutcome } from "../src/exportDialog.tsx";
import { SaveChooserContext } from "../src/folderField.tsx";

/**
 * What a story plays: how its export ends and which format the dialog opens on.
 */
interface RunArgs {
  readonly run:
    | "focus"
    | "diagrams"
    | "failsAfterClose"
    | "canceled"
    | "failsThenChanges"
    | "list"
    | "frames";
}

const DOCUMENTS = "C:\\Users\\Sam\\Documents";
const NAME = "Trip budget";
const FINISHED: ExportOutcome = { folder: DOCUMENTS, written: [] };

/**
 * A press of Escape where the keyboard is, as a person's is.
 */
function escape(page: Document): void {
  const target = page.activeElement ?? page.body;
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * The button on the page whose text is `label`, once it has arrived.
 */
async function buttonNamed(
  page: Document,
  label: string,
): Promise<HTMLButtonElement> {
  let found: HTMLButtonElement | undefined;
  await waitUntil(() => {
    found = [...page.querySelectorAll<HTMLButtonElement>("button")].find((
      button,
    ) => button.textContent?.trim() === label);
    return found !== undefined;
  }, `the ${label} button`);
  if (found === undefined) throw new Error(`no ${label} button`);
  return found;
}

/**
 * How the export of a story ends: never, or with a refusal after a moment.
 */
function exportFor(run: RunArgs["run"]): () => Promise<ExportOutcome> {
  if (run === "failsAfterClose" || run === "failsThenChanges") {
    return () =>
      new Promise((_done, reject) =>
        setTimeout(
          () => reject(new BridgeError("RAW core words", EXPORT_PROBLEMS.noSpace)),
          run === "failsAfterClose" ? 400 : 60,
        )
      );
  }
  if (run === "canceled") {
    return () =>
      Promise.reject(
        new BridgeError("The export was canceled", EXPORT_PROBLEMS.canceled),
      );
  }
  return run === "focus" ? () => Promise.resolve(FINISHED) : () => new Promise(() => {});
}

/**
 * The board's page with the control that opens the dialog, and the line the dialog's failure after
 * it closed is told on.
 */
function Harness(props: RunArgs): ReactNode {
  const [open, setOpen] = useState(false);
  const [told, setTold] = useState("");
  const opener = useRef<HTMLButtonElement | null>(null);
  const diagrams = props.run === "diagrams";
  const listed = props.run === "list";
  const format = diagrams ? "svg" : props.run === "failsAfterClose" ? "markdown" : "png";
  return (
    <div className="nui-app nui-root h-screen bg-background p-6">
      <button
        ref={opener}
        type="button"
        onClick={() => setOpen(true)}
        data-opener=""
      >
        Export this board
      </button>
      <p role="status" data-told="">{told}</p>
      {!open ? null : (
        <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
          <ExportDialog
            name={NAME}
            folder={DOCUMENTS}
            oneFile={!diagrams && props.run !== "failsAfterClose"}
            picture={{
              selected: 0,
              bounds: () => ({ x: 0, y: 0, w: 1_104, h: 564 }),
              ...(props.run === "frames"
                ? {
                  frames: [{ id: "f1", name: "Itinerary" }, {
                    id: "f2",
                    name: "Budget",
                  }],
                }
                : {}),
            }}
            diagrams={diagrams ? 2 : 0}
            vaultBackup={listed}
            {...(listed ? {} : { initialFormat: format })}
            onExport={exportFor(props.run)}
            onCancel={() => Promise.resolve(false)}
            onDone={() => setOpen(false)}
            onFailed={setTold}
            onClose={() => setOpen(false)}
          />
        </SaveChooserContext.Provider>
      )}
    </div>
  );
}

const meta: StoryMeta<RunArgs> = {
  title: "App/Export runs",
  render: (args) => <Harness {...args} />,
  args: { run: "focus" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Opens the dialog with the keyboard on the opener, as a person who pressed it would have it.
 */
async function openFromKeyboard(page: Document): Promise<HTMLButtonElement> {
  const opener = page.querySelector<HTMLButtonElement>("[data-opener]");
  if (opener === null) throw new Error("the page has its opener");
  opener.focus();
  opener.click();
  await buttonNamed(page, "Export");
  return opener;
}

export const EscapeGivesFocusBack: Story<RunArgs> = {
  name: "Escape closes the dialog and gives the keyboard back to what opened it",
  args: { run: "focus" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const opener = await openFromKeyboard(page);
    expectTrue(
      page.querySelector("[role='dialog']") !== null,
      "the dialog is open",
    );
    escape(page);
    await waitUntil(
      () => page.querySelector("[role='dialog']") === null,
      "the dialog closes",
    );
    await waitUntil(
      () => page.activeElement === opener,
      "the keyboard is back on the opener",
    );
    expectEqual(
      page.activeElement,
      opener,
      "focus returned to the control that opened Export",
    );
  },
};

export const DiagramDrawingsCannotBeStopped: Story<RunArgs> = {
  name: "Escape during a diagram export that cannot be stopped closes the dialog",
  args: { run: "diagrams" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    (await buttonNamed(page, "Export")).click();
    await waitUntil(
      () =>
        (page.body.textContent ?? "").includes(
          "carries on and says when it is done",
        ),
      "the note says the export carries on when closed, not that Cancel stops it",
    );
    expectTrue(
      !(page.body.textContent ?? "").includes("Cancel stops the export"),
      "no promise of a stop that cannot be kept",
    );
    escape(page);
    await waitUntil(
      () => page.querySelector("[role='dialog']") === null,
      "Escape closes the dialog and leaves the export to finish",
    );
  },
};

export const FailureAfterCloseIsTold: Story<RunArgs> = {
  name: "An export that fails after its dialog closed is told in words, not lost",
  args: { run: "failsAfterClose" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    (await buttonNamed(page, "Export")).click();
    escape(page);
    await waitUntil(
      () => page.querySelector("[role='dialog']") === null,
      "the dialog closes",
    );
    await waitUntil(
      () => (page.querySelector("[data-told]")?.textContent ?? "") !== "",
      "the failure is told on the page after the dialog is gone",
    );
    const told = page.querySelector("[data-told]")?.textContent ?? "";
    expectTrue(
      told.includes("Your work is safe."),
      "the work is said to be safe first",
    );
    expectTrue(
      told.includes("does not have room"),
      "the reason is in the catalog's words",
    );
    expectTrue(
      !told.includes("RAW"),
      "the core's English message is not shown",
    );
  },
};

export const CancelThroughTheBridge: Story<RunArgs> = {
  name: "A cancel that crossed the bridge says the neutral line, and a choice clears it",
  args: { run: "canceled" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    (await buttonNamed(page, "Export")).click();
    await waitUntil(
      () =>
        (page.body.textContent ?? "").includes(
          "Export canceled. Nothing was written.",
        ),
      "the dialog says nothing was written",
    );
    expectTrue(
      page.querySelector("[role='alert']") === null,
      "a cancel is no failure",
    );
    // Another scale is another export: the line goes and the size comes back.
    const four = [...page.querySelectorAll<HTMLElement>("[role='radio']")].find(
      (one) => one.textContent?.trim() === "4x",
    );
    expectTrue(four !== undefined, "the scale offers 4x");
    four?.click();
    await waitUntil(
      () => !(page.body.textContent ?? "").includes("Export canceled."),
      "a changed choice clears the canceled line",
    );
    expectTrue(
      (page.body.textContent ?? "").includes("pixels"),
      "the size is told again",
    );
  },
};

export const FailureClearsOnAChoice: Story<RunArgs> = {
  name: "A failure is a danger alert, and a changed choice clears it",
  args: { run: "failsThenChanges" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    (await buttonNamed(page, "Export")).click();
    await waitUntil(
      () => page.querySelector("[data-export-failure]") !== null,
      "the failure shows",
    );
    const alert = page.querySelector("[role='alert']");
    expectTrue(alert !== null, "it is an alert");
    expectTrue(
      (alert?.textContent ?? "").includes(
        "Your work is safe. The export did not finish.",
      ),
      "the work is said to be safe first",
    );
    const three = [...page.querySelectorAll<HTMLElement>("[role='radio']")]
      .find((one) => one.textContent?.trim() === "3x");
    three?.click();
    await waitUntil(
      () => page.querySelector("[data-export-failure]") === null,
      "the choice clears it",
    );
  },
};

export const WidthDoesNotLeakIntoAPdf: Story<RunArgs> = {
  name: "A width chosen for a picture is not kept when the format becomes a PDF",
  args: { run: "focus" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    const radios = () => [...page.querySelectorAll<HTMLElement>("[role='radio']")];
    radios().find((one) => one.textContent?.trim() === "Width")?.click();
    await waitUntil(
      () => page.querySelector("input[aria-label='Width in pixels']") !== null,
      "Width shows its field",
    );
    radios().find((one) => one.textContent?.trim() === "PDF")?.click();
    await waitUntil(
      () =>
        radios().find((one) => one.textContent?.trim() === "2x")?.getAttribute(
          "aria-checked",
        ) ===
          "true",
      "the PDF's scale shows 2x chosen, not a Width it has no control for",
    );
    expectTrue(
      page.querySelector("input[aria-label='Width in pixels']") === null,
      "the width field is gone",
    );
  },
};

export const FormatListOpens: Story<RunArgs> = {
  name: "The Format list opens by a press and by the keyboard, and chooses Picture",
  args: { run: "list" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    const trigger = () =>
      page.querySelector<HTMLButtonElement>(
        '[role="combobox"][aria-label="Format"]',
      );
    await waitUntil(
      () => trigger() !== null,
      "the Format list is a combobox for six formats",
    );
    await drivesSelect(page, "Format", "Picture", "[role='dialog']");
    await waitUntil(
      () =>
        [...page.querySelectorAll("[role='radio']")].some((one) =>
          one.textContent?.trim() === "SVG"
        ),
      "Picture's file types show: PNG, JPG and SVG",
    );
    // The list's value is the format chosen, and it stays after a moment: nothing resets it.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expectTrue(
      trigger()?.textContent?.includes("Picture") === true,
      `the Format list shows Picture, not "${trigger()?.textContent ?? ""}"`,
    );
  },
};

export const FrameListOpens: Story<RunArgs> = {
  name: "The frame list opens by a press and by the keyboard, and chooses a frame",
  args: { run: "frames" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    const area = () =>
      [...page.querySelectorAll<HTMLElement>("[role='radio']")].find((one) =>
        one.textContent?.trim() === "A frame"
      );
    await waitUntil(() => area() !== undefined, "Area offers A frame");
    area()?.click();
    await drivesSelect(page, "Frame", "Budget", "[role='dialog']");
    await waitUntil(
      () =>
        page.querySelector("[role='combobox'][aria-label='Frame']")?.textContent
          ?.includes(
            "Budget",
          ) === true,
      "the chosen frame shown as the value",
    );
  },
};
