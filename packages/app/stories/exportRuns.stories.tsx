/**
 * @module
 * How the Export dialog behaves as it runs and as it is left (#1735, ADR-0319, ADR-0321), in both
 * themes: Escape closes it and gives the keyboard back to the control that opened it; Escape during
 * an export that cannot be stopped (the diagram drawings) closes the dialog and leaves the export to
 * finish; an export that fails after the dialog was closed is told where the done line would have
 * been, in the danger tone; a cancel that crossed the bridge says the neutral line and clears when
 * a choice changes; a failure clears the same way; a width kept from a picture does not leak into a
 * PDF; while the core has its folder window open the dialog says it waits for the folder, and goes
 * back when the window closes (#4047); a list that opens leaves the dialog where it is, and the File
 * row stays in the dialog's foot in a window too short for the whole dialog (#4048). Each play drives the
 * keyboard and the real buttons, not the components' functions.
 */
import { type ReactNode, useRef, useState } from "react";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { typeInto } from "../../../storybook/harness/canvasControlsPlays.ts";
import { drivesSelect } from "../../../storybook/harness/selectPlays.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { BridgeError } from "../src/bridge.ts";
import { ExportDialog, type ExportOutcome, type ExportRequest } from "../src/exportDialog.tsx";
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
    | "frames"
    | "waiting"
    | "steady"
    | "short"
    | "typedEnding";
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
function exportFor(
  run: RunArgs["run"],
  asked: (fileName: string | null) => void,
): (request: ExportRequest) => Promise<ExportOutcome> {
  if (run === "typedEnding") {
    // The file name the export was asked for is kept on the page for the play to read; the export
    // itself never finishes, so the dialog stays as a person sees it while it runs.
    return (request) => {
      asked(request.fileName);
      return new Promise(() => {});
    };
  }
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
  const [asked, setAsked] = useState("");
  // What the core last said of its folder window (`folder.waiting`); a story flips it by hand.
  const [waiting, setWaiting] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const diagrams = props.run === "diagrams";
  const listed = props.run === "list" || props.run === "steady" || props.run === "short";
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
      <p className="sr-only" data-asked="">{asked}</p>
      {props.run !== "waiting" ? null : (
        <button
          type="button"
          data-folder-window=""
          aria-pressed={waiting}
          onClick={() => setWaiting((now) => !now)}
        >
          Folder window
        </button>
      )}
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
            {...(props.run === "list" ? {} : { initialFormat: format })}
            waiting={waiting}
            onExport={exportFor(props.run, (fileName) => setAsked(fileName ?? ""))}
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

/**
 * The words on the page with nothing taken out, to ask what the dialog says.
 */
function pageWords(page: Document): string {
  return page.body.textContent ?? "";
}

/**
 * Flips the story's folder window, as the core's `folder.waiting` event does.
 */
function flipFolderWindow(page: Document): void {
  const control = page.querySelector<HTMLButtonElement>("[data-folder-window]");
  if (control === null) throw new Error("the story has its folder window control");
  control.click();
}

export const WaitsForTheFolder: Story<RunArgs> = {
  name: "While the folder window is open the dialog says it waits, and goes back when it closes",
  args: { run: "waiting" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    // A window open for something else, with no export running, says nothing here.
    flipFolderWindow(page);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expectTrue(
      !pageWords(page).includes("Waiting for you"),
      "no export is running, so the dialog does not claim to wait",
    );
    flipFolderWindow(page);
    (await buttonNamed(page, "Export")).click();
    await waitUntil(
      () => pageWords(page).includes("Painting the picture"),
      "an export past its first moment names its step",
    );
    // The core opens the window: the words say what is waited for, and where to look.
    flipFolderWindow(page);
    await waitUntil(
      () => pageWords(page).includes("Waiting for you to choose the folder"),
      "the dialog says it waits for the folder",
    );
    expectTrue(
      pageWords(page).includes("look behind Notorious"),
      "the note says where the window may be",
    );
    expectTrue(
      !pageWords(page).includes("Painting the picture"),
      "nothing is said to be painting while the folder is awaited",
    );
    // The window closes, whichever way: the dialog goes back to what it said.
    flipFolderWindow(page);
    await waitUntil(
      () =>
        !pageWords(page).includes("Waiting for you") &&
        pageWords(page).includes("Painting the picture"),
      "the words go back when the window closes",
    );
    expectTrue(
      pageWords(page).includes("Cancel stops the export and writes nothing."),
      "the stop note comes back",
    );
    // Open again and leave it there, which is the picture.
    flipFolderWindow(page);
    await waitUntil(
      () => pageWords(page).includes("Waiting for you to choose the folder"),
      "the dialog waits again",
    );
    await noteIsClearOfTheFade(page);
  },
};

/**
 * Waits until the note's last line is wholly in view, above the shadow the dialog's body draws at
 * its foot (12 pixels, drawn only while there is more below), and not only above the buttons: the
 * line that says where to look is the one that matters, so it must not be half under the shadow.
 */
async function noteIsClearOfTheFade(page: Document): Promise<void> {
  const note = [...page.querySelectorAll("p")].find((one) =>
    one.textContent?.includes("look behind Notorious") === true
  );
  const body = note?.closest(".nui-dialog__body");
  if (note === undefined || body === null || body === undefined) throw new Error("no note");
  // The shadow shows only while there is more below; at the end of the scroll there is none.
  const atTheEnd = () => body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
  await waitUntil(
    () =>
      (note.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom - 12 ||
        atTheEnd()) &&
      note.getBoundingClientRect().top >= body.getBoundingClientRect().top,
    "the note is wholly in view, clear of the shadow at the body's foot",
  );
}

export const WaitsForTheFolderInAShortWindow: Story<RunArgs> = {
  name: "In a short window the bar with its words and the note are brought wholly into view",
  args: { run: "waiting" },
  parameters: { layout: "fullscreen", screenSize: "small" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    // The dialog's own enter has finished, as it has by the time an export waits for a folder.
    await new Promise((resolve) => setTimeout(resolve, 700));
    (await buttonNamed(page, "Export")).click();
    await waitUntil(
      () => pageWords(page).includes("Painting the picture"),
      "an export past its first moment names its step",
    );
    flipFolderWindow(page);
    await waitUntil(
      () => pageWords(page).includes("Waiting for you to choose the folder"),
      "the dialog says it waits for the folder",
    );
    await noteIsClearOfTheFade(page);
    // The words that say what is waited for are on the bar, in view with the note under it.
    const bar = [...page.querySelectorAll("[role='progressbar']")].find((one) => one !== undefined);
    const body = bar?.closest(".nui-dialog__body");
    expectTrue(
      bar !== undefined && body !== null && body !== undefined &&
        bar.getBoundingClientRect().top >= body.getBoundingClientRect().top &&
        bar.parentElement?.textContent?.includes("Waiting for you to choose the folder") === true,
      "the bar's words are in view with the note",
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

export const TypedEndingFollowsTheFormat: Story<RunArgs> = {
  name: "A typed ending follows the chosen format, and the File row shows the name that is written",
  args: { run: "typedEnding" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    const field = () => {
      const found = page.querySelector<HTMLInputElement>("#export-file");
      if (found === null) throw new Error("the File row is there");
      return found;
    };
    const radio = (label: string) =>
      [...page.querySelectorAll<HTMLElement>("[role='radio']")].find((one) =>
        one.textContent?.trim() === label
      );
    const leave = () => {
      field().focus();
      field().blur();
    };
    // PNG is chosen. A name typed with another file's ending takes the chosen one when the row is left.
    typeInto(field(), `${DOCUMENTS}\\Checkout service.svg`);
    leave();
    await waitUntil(
      () => field().value === `${DOCUMENTS}\\Checkout service.png`,
      "leaving the row puts the PNG ending on the typed name",
    );
    // Choosing SVG sets the ending of what was typed, and any other dot in a name is left alone.
    typeInto(field(), `${DOCUMENTS}\\v1.2 plan`);
    radio("SVG")?.click();
    await waitUntil(
      () => field().value === `${DOCUMENTS}\\v1.2 plan.svg`,
      "choosing SVG ends the name in .svg and keeps its other dot",
    );
    // A name that is only an ending takes the board's name.
    typeInto(field(), `${DOCUMENTS}\\.png`);
    leave();
    await waitUntil(
      () => field().value === `${DOCUMENTS}\\${NAME}.svg`,
      "a name that is only an ending becomes the board's name",
    );
    // Pressing Export without leaving the row writes the name the row then shows.
    typeInto(field(), "C:\\Exports\\Checkout service.png");
    (await buttonNamed(page, "Export")).click();
    await waitUntil(
      () => page.querySelector("[data-asked]")?.textContent === "Checkout service.svg",
      "the export is asked for Checkout service.svg",
    );
    expectEqual(
      field().value,
      "C:\\Exports\\Checkout service.svg",
      "the row shows the name that is written",
    );
  },
};

/**
 * The dialog's panel and its scrolling body.
 */
function panelOf(page: Document): { panel: DOMRect; body: HTMLElement } {
  const panel = page.querySelector<HTMLElement>("[role='dialog']");
  const body = panel?.querySelector<HTMLElement>(".nui-dialog__body") ?? null;
  if (panel === null || body === null) throw new Error("the dialog is open");
  return { panel: panel.getBoundingClientRect(), body };
}

/**
 * Waits for the dialog to finish arriving: its enter motion scales it, so its rectangle is read only
 * once it has been the same for a few frames.
 */
async function arrived(page: Document): Promise<void> {
  let same = 0;
  let last = "";
  await waitUntil(() => {
    const { panel } = panelOf(page);
    const now = `${panel.top},${panel.height},${panel.width}`;
    same = now === last ? same + 1 : 0;
    last = now;
    return same >= 6;
  }, "the dialog has arrived");
}

/**
 * Opens the Format list by a press and answers once its rows are drawn.
 */
async function openFormatList(page: Document): Promise<void> {
  page.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Format"]')?.click();
  await waitUntil(() => page.querySelector("[role='listbox']") !== null, "the Format list opens");
  // The list is drawn over the form, and a layout it causes settles within a frame or two.
  await new Promise((resolve) => setTimeout(resolve, 150));
}

export const FormatListLeavesTheDialogAlone: Story<RunArgs> = {
  name:
    "Opening the Format list does not move or resize the dialog, and closing it changes nothing",
  args: { run: "steady" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    await waitUntil(
      () => page.querySelector('[role="combobox"][aria-label="Format"]') !== null,
      "the Format list",
    );
    await arrived(page);
    const before = panelOf(page);
    await openFormatList(page);
    const open = panelOf(page);
    expectEqual(open.panel.top, before.panel.top, "the dialog keeps its top");
    expectEqual(open.panel.height, before.panel.height, "the dialog keeps its height");
    expectTrue(
      page.querySelector("[role='listbox']")?.getBoundingClientRect().bottom !== undefined &&
        (page.querySelector("[role='listbox']")?.getBoundingClientRect().bottom ?? 0) <=
          open.panel.bottom,
      "the list is drawn inside the dialog, whole",
    );
    escape(page);
    await waitUntil(() => page.querySelector("[role='listbox']") === null, "Escape closes it");
    const after = panelOf(page);
    expectEqual(after.panel.top, before.panel.top, "the dialog is where it was");
    expectEqual(after.panel.height, before.panel.height, "and as tall as it was");
    expectEqual(after.body.scrollTop, 0, "the form is scrolled as it was");
  },
};

export const FileRowStaysInAShortWindow: Story<RunArgs> = {
  name:
    "In a window too short for the dialog the File row stays in its foot, and a list leaves the scroll as it was",
  args: { run: "short" },
  parameters: { layout: "fullscreen", screenSize: "small" },
  play: async (context: PlayContext<RunArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await openFromKeyboard(page);
    await waitUntil(
      () => page.querySelector("[data-export-destination]") !== null,
      "the File row",
    );
    await arrived(page);
    const { panel, body } = panelOf(page);
    // The story asks for a window 600 high. A page that draws it taller (the test page's own
    // minimum height did, #4008) would make the dialog fit, so that is said plainly first.
    expectTrue(
      page.body.getBoundingClientRect().height <= 600,
      "the story's window is as short as it asked for, not as tall as the test window",
    );
    expectTrue(
      body.scrollHeight > body.clientHeight,
      "the window is too short for the whole dialog, so the body scrolls",
    );
    // The row is in the dialog's fixed foot: below the scrolling body, inside the panel, and where
    // it is whether the body is at the top or the foot, so nothing scrolls under it.
    const row = () => page.querySelector("[data-export-destination]")?.getBoundingClientRect();
    const view = body.getBoundingClientRect();
    const placed = row();
    expectTrue(
      placed !== undefined && placed.top >= view.bottom - 1 && placed.bottom <= panel.bottom + 1,
      "the File row is in the foot, under the body and inside the dialog",
    );
    body.scrollTop = body.scrollHeight;
    expectEqual(row()?.top, placed?.top, "the File row stays put with the body at the foot");
    body.scrollTop = 0;
    // A list opens inside the dialog without moving it, and the scroll goes back when it closes.
    const top = panel.top;
    await openFormatList(page);
    expectEqual(panelOf(page).panel.top, top, "the dialog keeps its place");
    expectEqual(panelOf(page).panel.height, panel.height, "and its height");
    escape(page);
    await waitUntil(() => page.querySelector("[role='listbox']") === null, "Escape closes it");
    expectEqual(panelOf(page).body.scrollTop, 0, "the form is scrolled back to the Format row");
  },
};
