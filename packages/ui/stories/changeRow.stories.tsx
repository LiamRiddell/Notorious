/**
 * @module
 * The change row part (`Nui.ChangeRow`, #4328) in every state it has, in light and dark: at rest,
 * selected, held, with the keyboard, with an Undo that says why it cannot be used, with one under
 * way and put back, at the width of the narrowest panel and of the board's side panel, and with
 * motion reduced. The UI check's pointer walk (docs/architecture/ui-check.md) tries each of these
 * rows under a real pointer.
 * Stories named as a sentence are the ticket's scenarios of the same name. Story files import only
 * their own package and the harness (ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { mark, marked, nothing } from "./kitPlay.ts";
import { ringDrawn } from "./kitRing.ts";

/**
 * An agent and a person who changed things.
 */
const RESEARCH = { name: "Research", tone: "violet", icon: "bot" } as const;
const SAM = { name: "Sam Okafor", tone: "green" } as const;

/**
 * The reason of the row whose Undo cannot be used.
 */
const REASON = "Sam changed this block since";

/**
 * The props of a story: which scene it draws.
 */
interface SceneArgs {
  readonly scene: "states" | "one" | "putBack" | "unavailable" | "live" | "panel";
}

/**
 * The room a list has in the board's side panel.
 */
const PANEL_LIST_WIDTH = "calc(var(--inspector-width) - 2 * var(--panel-padding))";

/**
 * The rows of the panel scene, in words that fit the room a list has there and words that do not.
 */
const WRITER_OF_20 = "Margaret Wainwrights";
const WRITER_OF_44 = "Alexandria Konstantinopoulou of Thessaloniki";
const LONG_DID = "Hat den Namen geändert und verschoben";
const NAME_OF_300 = "Ask the hotel whether the late arrival costs extra, and ".repeat(6).slice(
  0,
  300,
);

/**
 * The row of the ticket's first scenario.
 */
function BookFlights(): ReactNode {
  return (
    <Nui.ChangeRow
      name="Book flights"
      writer={RESEARCH}
      did="Changed"
      time="02:14"
      undo={{ label: "Undo", onClick: () => mark("undone") }}
      onClick={() => mark("chosen")}
    />
  );
}

/**
 * A row for each state, as a list draws them.
 */
function EveryState(): ReactNode {
  const undo = { label: "Undo", onClick: nothing };
  return (
    <>
      <BookFlights />
      <Nui.ChangeRow
        name="Hotel near the station"
        writer={SAM}
        did="Moved"
        time="09:40"
        undo={undo}
        selected
        onClick={nothing}
      />
      <Nui.ChangeRow
        name="Pack the chargers"
        writer={RESEARCH}
        did="Changed"
        time="02:16"
        undo={{ ...undo, unavailable: REASON }}
        onClick={nothing}
      />
      <Nui.ChangeRow
        name="Compare rail passes"
        writer={RESEARCH}
        did="Added"
        time="02:18"
        undo={{ ...undo, busy: true }}
        onClick={nothing}
      />
      <Nui.ChangeRow
        name="Museum tickets"
        writer={RESEARCH}
        did="Removed"
        time="02:21"
        putBack="Put back"
        onClick={nothing}
      />
      <Nui.ChangeRow
        name="Ask the hotel whether the late arrival on Friday night costs anything extra"
        writer={{ name: "Alexandria Konstantinopoulou", tone: "amber" }}
        did="Changed"
        time="11:05"
        undo={undo}
        onClick={nothing}
      />
    </>
  );
}

/**
 * Rows as wide as the board's side panel gives them, with the shortest and the longest words.
 */
function PanelRows(): ReactNode {
  const row = {
    name: "Book flights",
    writer: SAM,
    did: "Moved",
    time: "09:40",
    undo: { label: "Undo", onClick: nothing },
    onClick: nothing,
  };
  return (
    <>
      <Nui.ChangeRow {...row} writer={{ name: WRITER_OF_20, tone: "green" }} />
      <Nui.ChangeRow {...row} writer={{ name: WRITER_OF_44, tone: "amber" }} />
      <Nui.ChangeRow {...row} did={LONG_DID} />
      <Nui.ChangeRow {...row} name={NAME_OF_300} />
      <Nui.ChangeRow {...row} undo={{ ...row.undo, label: "Diese Änderung rückgängig machen" }} />
      <Nui.ChangeRow {...row} undo={undefined} putBack="Put back" />
      <Nui.ChangeRow {...row} undo={{ ...row.undo, busy: true }} />
    </>
  );
}

/**
 * A row whose undo is under way once pressed, and which is put back when the scene is told so.
 */
function LiveRow(): ReactNode {
  const [step, setStep] = useState<"rest" | "busy" | "back">("rest");
  return (
    <div data-layout-shift-ok="the row gains the line Put back when its undo is done">
      <Nui.Button variant="ghost" onClick={() => setStep("back")}>Finish the undo</Nui.Button>
      <Nui.Button variant="ghost" onClick={() => setStep("rest")}>Start over</Nui.Button>
      <Nui.ChangeRow
        name="Book flights"
        writer={RESEARCH}
        did="Changed"
        time="02:14"
        undo={{ label: "Undo", onClick: () => setStep("busy"), busy: step === "busy" }}
        putBack={step === "back" ? "Put back" : undefined}
        onClick={nothing}
      />
    </div>
  );
}

/**
 * The scene `scene` names.
 */
function Scene({ scene }: SceneArgs): ReactNode {
  if (scene === "states") return <EveryState />;
  if (scene === "one") return <BookFlights />;
  if (scene === "panel") return <PanelRows />;
  if (scene === "live") return <LiveRow />;
  const state = scene === "putBack"
    ? { putBack: "Put back" }
    : { undo: { label: "Undo", unavailable: REASON, onClick: () => mark("undone") } };
  return (
    <Nui.ChangeRow
      name="Book flights"
      writer={RESEARCH}
      did="Changed"
      time="02:14"
      onClick={nothing}
      {...state}
    />
  );
}

const meta: StoryMeta<SceneArgs> = {
  title: "Kit/Change row",
  render: (args) => (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Change row</h1>
      <div
        style={{
          width: args.scene === "panel" ? PANEL_LIST_WIDTH : "var(--sidebar-width)",
          background: "var(--card)",
        }}
      >
        <Scene {...args} />
      </div>
    </div>
  ),
  args: { scene: "one" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The rows' own buttons, in order.
 */
function rowButtons(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(".nui-list-row__hit")];
}

/**
 * The first row's own button.
 */
function rowButton(root: HTMLElement): HTMLElement {
  return expectDefined(rowButtons(root)[0], "a row");
}

/**
 * The button that reads `label`.
 */
function buttonNamed(root: HTMLElement, label: string): HTMLElement {
  return expectDefined(
    [...root.querySelectorAll<HTMLElement>(".nui-button")]
      .find((button) => button.textContent?.trim() === label),
    `the button ${label}`,
  );
}

/**
 * The words of `element` as they are read out, one space between them.
 */
function wordsOf(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * What `element` is described by, as a screen reader says it.
 */
function descriptionOf(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "").split(" ")
    .map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
}

/**
 * Presses `key` on the part that has the keyboard, and what the browser does with it on a button.
 */
function press(key: string): void {
  const target = document.activeElement;
  target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  if (key === "Enter" && target instanceof HTMLElement) target.click();
}

/**
 * Whether `element` is drawn inside `row` from side to side.
 */
function isInside(element: Element, row: Element): boolean {
  const one = element.getBoundingClientRect();
  const other = row.getBoundingClientRect();
  return one.left >= other.left - 1 && one.right <= other.right + 1 && one.width > 0;
}

/**
 * The part of `row` with the class `name`.
 */
function partOf(row: HTMLElement, name: string): HTMLElement {
  return expectDefined(row.querySelector<HTMLElement>(`.${name}`) ?? undefined, `the ${name}`);
}

/**
 * Whether the box of `element` cuts its words.
 */
function isCut(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight;
}

/**
 * Who, what and when of `row` stand on one line inside it, when is whole, and Undo covers none of
 * them.
 */
function checkFacts(row: HTMLElement): void {
  const middle = (name: string) => {
    const { top, bottom } = partOf(row, name).getBoundingClientRect();
    return (top + bottom) / 2;
  };
  const time = partOf(row, "nui-change-row__time");
  expectTrue(isInside(time, row), "the time is inside the row");
  expectTrue(time.scrollWidth <= time.clientWidth + 1, "the time is whole");
  for (const other of ["nui-change-row__writer", "nui-change-row__did"]) {
    const apart = Math.abs(middle(other) - middle("nui-change-row__time"));
    expectTrue(apart <= 2, `the time is on the line of the ${other}`);
  }
  const facts = partOf(row, "nui-change-row__facts").getBoundingClientRect();
  for (const button of row.querySelectorAll(".nui-button")) {
    expectTrue(isInside(button, row), "its Undo is inside the row");
    expectTrue(button.getBoundingClientRect().bottom <= facts.top + 0.5, "Undo is above the facts");
  }
}

/**
 * Every state at the width of the narrowest panel: nothing leaves its row, the time is never cut,
 * and the states differ in words and marks.
 */
async function checkStates(root: HTMLElement): Promise<void> {
  const rows = [...root.querySelectorAll<HTMLElement>(".nui-list-row")];
  expectEqual(rows.length, 6, "the rows");
  for (const row of rows) checkFacts(row);
  const reason = expectDefined(
    root.querySelector<HTMLElement>(".nui-list-row__status-text") ?? undefined,
    "the reason",
  );
  expectTrue(reason.scrollHeight <= reason.clientHeight + 1, "the reason is whole");
  const [, selected, , busy, back] = rowButtons(root);
  expectEqual(selected?.getAttribute("aria-current"), "true", "the selected row");
  const working = rows[3]?.querySelector<HTMLElement>(".nui-button");
  expectEqual(working?.getAttribute("aria-busy"), "true", "the busy Undo");
  expectTrue(busy !== undefined, "the busy row can still be chosen");
  await waitUntil(
    () => working !== null && working !== undefined && opacityIn(working) > 0.99,
    "the busy Undo to show with no pointer near",
  );
  expectTrue(wordsOf(expectDefined(back, "the row put back")).endsWith("Put back"), "it says so");
}

/**
 * The opacity `element` is drawn at, with that of the parts it is in.
 */
function opacityIn(element: Element): number {
  let opacity = 1;
  for (let part: Element | null = element; part !== null; part = part.parentElement) {
    if (part.classList.contains("nui-list-row")) break;
    opacity *= Number(getComputedStyle(part).opacity);
  }
  return opacity;
}

export const States: Story<SceneArgs> = {
  name: "Every state, at the narrowest panel's width",
  args: { scene: "states" },
  play: async (context: PlayContext<SceneArgs>) => {
    await checkStates(context.canvasElement);
    expectEqual(rowButtons(context.canvasElement).length, 6, "every row is a button");
  },
};

/**
 * In the board's side panel a name of 20 characters is whole; what is longer is cut, never the
 * time, and the tooltip says it whole.
 */
export const InThePanel: Story<SceneArgs> = {
  name: "As wide as the side panel's list, short and long words",
  args: { scene: "panel" },
  play: async (context: PlayContext<SceneArgs>) => {
    const rows = [...context.canvasElement.querySelectorAll<HTMLElement>(".nui-list-row")];
    expectEqual(rows.length, 7, "the rows");
    for (const row of rows) checkFacts(row);
    const cutPart = (row: HTMLElement) =>
      ["name", "writer", "did"].filter((part) => isCut(partOf(row, `nui-change-row__${part}`)));
    expectEqual(
      rows.map((row) => cutPart(row).join(" ")).join(","),
      ",writer,did,name,,,",
      "what each row cuts",
    );
    const tips = [undefined, WRITER_OF_44, LONG_DID, NAME_OF_300];
    for (const [at, tip] of tips.entries()) {
      const button = expectDefined(rowButtons(context.canvasElement)[at], "a row");
      await waitUntil(() => button.dataset["tip"] === tip, `the tooltip of row ${at + 1}`);
    }
  },
};

export const ReducedMotion: Story<SceneArgs> = {
  name: "Every state, reduced motion",
  args: { scene: "states" },
  play: (context: PlayContext<SceneArgs>) =>
    withReducedMotion(() => checkStates(context.canvasElement)),
};

/**
 * The row fills while it is held, by the pointer or by a key, and not at rest.
 */
export const Pressed: Story<SceneArgs> = {
  name: "Pressed",
  play: async (context: PlayContext<SceneArgs>) => {
    const button = rowButton(context.canvasElement);
    const row = expectDefined(button.closest<HTMLElement>(".nui-list-row") ?? undefined, "the row");
    const rest = getComputedStyle(row).backgroundColor;
    const held = [row, button];
    for (const part of held) part.setAttribute("data-key-press", "true");
    try {
      await waitUntil(
        () => getComputedStyle(row).backgroundColor !== rest,
        "the row to take its pressed fill",
      );
    } finally {
      for (const part of held) part.removeAttribute("data-key-press");
    }
    button.click();
    expectTrue(marked(document, "chosen"), "the press chooses the row");
    expectTrue(!marked(document, "undone"), "and undoes nothing");
  },
};

/**
 * The row and its Undo are two stops. The keyboard shows Undo, stays on it while the undo is under
 * way, and goes to the row when Undo leaves; when it was elsewhere, it stays there.
 */
export const Keyboard: Story<SceneArgs> = {
  name: "Keyboard: it stays on the row through an undo",
  args: { scene: "live" },
  play: async (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const row = rowButton(root);
    const undo = buttonNamed(root, "Undo");
    expectTrue(row.tabIndex >= 0 && undo.tabIndex >= 0, "both are in the keyboard's order");
    row.focus({ focusVisible: true });
    await waitUntil(() => opacityIn(undo) > 0.99, "Undo to show when the row has the keyboard");
    undo.focus({ focusVisible: true });
    press("Enter");
    await waitUntil(
      () => buttonNamed(root, "Undo").getAttribute("aria-busy") === "true",
      "the undo to be under way",
    );
    expectTrue(document.activeElement === buttonNamed(root, "Undo"), "Undo keeps the keyboard");
    buttonNamed(root, "Finish the undo").click();
    await waitUntil(() => wordsOf(rowButton(root)).endsWith("Put back"), "the row to be put back");
    expectTrue(document.activeElement === rowButton(root), "the row has the keyboard");

    buttonNamed(root, "Start over").click();
    await waitUntil(() => !wordsOf(rowButton(root)).endsWith("Put back"), "the row to start over");
    const finish = buttonNamed(root, "Finish the undo");
    finish.focus();
    finish.click();
    await waitUntil(() => wordsOf(rowButton(root)).endsWith("Put back"), "it to be put back again");
    expectTrue(document.activeElement === finish, "the keyboard is not taken from elsewhere");
  },
};

/**
 * The keyboard's ring goes round the whole row.
 */
export const Focus: Story<SceneArgs> = {
  name: "Focus",
  play: async (context: PlayContext<SceneArgs>) => {
    const button = rowButton(context.canvasElement);
    button.focus({ focusVisible: true });
    const probe = document.createElement("span");
    probe.style.background = "var(--ring)";
    context.canvasElement.append(probe);
    const ring = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const layers = () =>
      getComputedStyle(button, "::after").boxShadow.split(/,(?![^(]*\))/).map((one) => one.trim());
    await waitUntil(() => ringDrawn(layers(), ring, false), "the row's one outer ring");
  },
};

export const SaysWhoWhatWhen: Story<SceneArgs> = {
  name: "A row says who changed what and when",
  play: (context: PlayContext<SceneArgs>) => {
    const buttons = rowButtons(context.canvasElement);
    expectEqual(buttons.length, 1, "one row");
    const row = rowButton(context.canvasElement);
    expectEqual(wordsOf(row), "Book flights Research Changed 02:14", "what one row reads as");
    for (const part of row.querySelectorAll<HTMLElement>("[class*='nui-change-row__']")) {
      expectTrue(part.getBoundingClientRect().width > 0, `${part.className} is seen`);
    }
    return Promise.resolve();
  },
};

export const SaysPutBack: Story<SceneArgs> = {
  name: "A row that was put back says so without color",
  args: { scene: "putBack" },
  play: (context: PlayContext<SceneArgs>) => {
    const row = rowButton(context.canvasElement);
    expectTrue(wordsOf(row).endsWith("Put back"), "the row's own words say Put back");
    const back = expectDefined(
      row.querySelector<HTMLElement>(".nui-change-row__back") ?? undefined,
      "the words",
    );
    expectTrue(back.querySelector("svg") !== null, "an icon stands beside them");
    expectTrue(back.getBoundingClientRect().height > 0, "they are seen");
    expectEqual(context.canvasElement.querySelectorAll(".nui-button").length, 0, "no Undo");
    return Promise.resolve();
  },
};

export const SaysWhy: Story<SceneArgs> = {
  name: "A row with no action says why",
  args: { scene: "unavailable" },
  play: async (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const undo = buttonNamed(root, "Undo");
    undo.focus({ focusVisible: true });
    expectTrue(document.activeElement === undo, "the keyboard can land on Undo");
    expectEqual(descriptionOf(undo), `Book flights ${REASON}`, "what Undo is described by");
    await waitUntil(() => opacityIn(undo) > 0, "Undo to show");
    press("Enter");
    expectTrue(!marked(document, "undone"), "its press does nothing");
    const written = expectDefined(
      root.querySelector<HTMLElement>(".nui-list-row__status") ?? undefined,
      "the written reason",
    );
    expectEqual(wordsOf(written), REASON, "the reason is on the row for the pointer too");
  },
};
