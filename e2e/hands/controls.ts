/**
 * @module
 * What a person of a `@window` scenario does to a control and sees it draw (#4181, ADR-0692): the
 * pointer over it, the button held on it, the keyboard's focus on it, and the labels of a dialog's
 * footer. The readings are those `deno task board:check` takes, so the two never disagree.
 */
import { join } from "@std/path";
import { IOError } from "@notorious/validation/errors";
import {
  type ControlLook,
  type ControlName,
  type ControlPlace,
  footerFault,
  footerLabels,
  heldFault,
  hoverFault,
  letGoAway,
  opensExportDialog,
  pointAt,
  reachControl,
  settledLook,
} from "../../tools/boardChecks/controlStates.ts";
import type { MediaPage } from "../../tools/launchMedia/playwrightLoader.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * What a person does to the app's controls, and what is wrong with how they answer.
 */
export interface Controls {
  /**
   * Brings the control called `name` on screen, with the pointer away from it.
   */
  reaches(name: ControlName): Promise<void>;
  /**
   * Moves the pointer over the control.
   */
  pointsAt(): Promise<void>;
  /**
   * Holds the button on the control.
   */
  holds(): Promise<void>;
  /**
   * What is wrong with how the control answered the pointer or the button, whichever came last,
   * or null when it changed.
   */
  answerFault(): Promise<string | null>;
  /**
   * Puts the interactive parts of the kit states story on screen and answers their names.
   */
  showsKitParts(): Promise<string[]>;
  /**
   * Goes to each of those parts in turn with Tab and the arrow keys.
   */
  focusesKitParts(): Promise<void>;
  /**
   * What is wrong with each of those parts: the keys do not reach it, or its ring is not the one
   * ring. Empty when every part was reached and drew it.
   */
  ringFaults(): Promise<string[]>;
  /**
   * Opens a dialog with two buttons.
   */
  opensDialog(): Promise<void>;
  /**
   * What is wrong with the labels of the dialog's buttons, or null when they are of one type.
   */
  footerFault(): Promise<string | null>;
}

/**
 * How long a part's ring is given to stop changing, in milliseconds.
 */
const SETTLED_MS = 15_000;

/**
 * How far apart two readings of a ring are taken, in milliseconds.
 */
const READING_MS = 50;

/**
 * The most times one key is pressed on the way to a control. The parts are small, so a control
 * further away than this is one the keys do not reach.
 */
const MOST_PRESSES = 6;

/**
 * The ways to a control by keyboard: Tab from stop to stop, or Tab to a group that is one stop and an
 * arrow key along it. The group need not be the first stop: an icon picker has its tones and its
 * search before its icons.
 */
const KEY_WALKS: readonly (readonly string[])[] = [
  pressed("Tab"),
  ...pressed("Tab").flatMap((_, stop) =>
    ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].map((arrow) => [
      ...pressed("Tab").slice(0, stop + 1),
      ...pressed(arrow),
    ])
  ),
];

/**
 * `key` pressed the most times.
 */
function pressed(key: string): string[] {
  return Array<string>(MOST_PRESSES).fill(key);
}

/**
 * The script of `kitPartsPage.tsx` for the browser, built from the code as it is now. Throws
 * `IOError` when it does not build.
 */
async function kitPartsScript(): Promise<string> {
  const { success, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "bundle",
      "--platform=browser",
      "--format=iife",
      join(import.meta.dirname ?? ".", "kitPartsPage.tsx"),
    ],
    cwd: join(import.meta.dirname ?? ".", "..", ".."),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const said = new TextDecoder();
  if (success) return said.decode(stdout);
  const why = said.decode(stderr).trim().slice(-400);
  throw new IOError({ message: `The kit's parts did not build: ${why}` });
}

/**
 * What is wrong with the ring of the focused part `name` once it has stopped changing, or "" when it
 * is the one ring. It is read only while no fade runs, and counts once two readings in a row agree,
 * right or wrong. An animation with no end, such as a spinner's, is no fade and is not waited for. A
 * ring that never stops is a fault of its own, by the part's name.
 */
export async function settledRingFault(
  page: Pick<MediaPage, "evaluate" | "waitForTimeout">,
  name: string,
): Promise<string> {
  const read = "document.getAnimations().some((one) => one.playState === 'running' && " +
    "one.effect?.getComputedTiming().endTime !== Infinity) ? null : " +
    `notoriousKitParts.ringFault(${JSON.stringify(name)})`;
  let last: string | null = null;
  for (let waited = 0; waited < SETTLED_MS; waited += READING_MS) {
    const now = await page.evaluate<string | null>(read);
    if (now !== null && now === last) return now;
    last = now;
    await page.waitForTimeout(READING_MS);
  }
  return `${name} never stopped changing its ring`;
}

/**
 * The controls of the app's real page, used with the pointer and the keyboard.
 */
export class PageControls implements Controls {
  readonly #scenario: HandsPlace;
  #place: ControlPlace | null = null;
  #rest: ControlLook | null = null;
  #hover: ControlLook | null = null;
  #held: ControlLook | null = null;
  #parts: string[] = [];
  #ringFaults: string[] | null = null;

  /**
   * The controls of the app in the scenario at `place`.
   */
  constructor(place: HandsPlace) {
    this.#scenario = place;
  }

  /**
   * The page of the window open now. Throws `scenario.step.needs-window` in a run with none.
   */
  get #page(): MediaPage {
    return this.#scenario.window().page;
  }

  /**
   * Where the control is. Throws when none was brought on screen.
   */
  #here(): ControlPlace {
    if (this.#place !== null) return this.#place;
    throw new ScenarioError("scenario.invalid", "No control was brought on screen");
  }

  async reaches(name: ControlName): Promise<void> {
    this.#place = await reachControl(this.#page, name);
    this.#rest = await settledLook(this.#page, this.#place);
  }

  async pointsAt(): Promise<void> {
    await pointAt(this.#page, this.#here());
    this.#hover = await settledLook(this.#page, this.#here());
  }

  async holds(): Promise<void> {
    await this.#page.mouse.down();
    this.#held = await settledLook(this.#page, this.#here());
    await letGoAway(this.#page);
  }

  answerFault(): Promise<string | null> {
    if (this.#rest === null || this.#hover === null) {
      throw new ScenarioError("scenario.invalid", "The pointer was not over a control");
    }
    return Promise.resolve(
      this.#held === null
        ? hoverFault(this.#rest, this.#hover)
        : heldFault(this.#hover, this.#held),
    );
  }

  async showsKitParts(): Promise<string[]> {
    await this.#page.evaluate(await kitPartsScript());
    this.#parts = (await this.#page.evaluate<string>("notoriousKitParts.names.join(' ')"))
      .split(" ").filter((name) => name !== "");
    return this.#parts;
  }

  async focusesKitParts(): Promise<void> {
    const faults: string[] = [];
    for (const name of this.#parts) {
      const missed = await this.#walksTo(name);
      if (missed !== null) {
        faults.push(missed);
        continue;
      }
      const fault = await settledRingFault(this.#page, name);
      if (fault !== "") faults.push(fault);
    }
    this.#ringFaults = faults;
  }

  /**
   * Presses keys until the control of the part `name` has the focus. Answers why it has not when no
   * walk gets there, or null.
   */
  async #walksTo(name: string): Promise<string | null> {
    const part = JSON.stringify(name);
    for (const walk of KEY_WALKS) {
      if (!await this.#page.evaluate<boolean>(`notoriousKitParts.show(${part})`)) {
        return `${name} is not drawn`;
      }
      for (const key of walk) {
        await this.#page.keyboard.press(key);
        if (await this.#page.evaluate<boolean>(`notoriousKitParts.reached(${part})`)) return null;
      }
    }
    return `${name} is not reached by Tab or the arrow keys`;
  }

  ringFaults(): Promise<string[]> {
    if (this.#ringFaults !== null) return Promise.resolve(this.#ringFaults);
    throw new ScenarioError("scenario.invalid", "No part took the focus");
  }

  async opensDialog(): Promise<void> {
    await opensExportDialog(this.#page);
  }

  async footerFault(): Promise<string | null> {
    return footerFault(await footerLabels(this.#page));
  }
}
