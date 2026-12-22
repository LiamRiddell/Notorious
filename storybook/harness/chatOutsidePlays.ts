/// <reference lib="dom" />
/**
 * @module
 * The checks of the chat's stories outside a board (agent chat step 7, docs/features/agent-chat.md
 * sections 2.2 and 8): the docked chat on the vault's home, a project's home and Settings, each with
 * the honest empty state of its screen, the chips that belong to it (the project and the vault, the
 * vault alone, never Settings itself), and a conversation that is asked and answered with no board
 * on screen. Each play reads only what a person or a screen reader meets: the page's elements and
 * their words.
 */
import { expectEqual, expectTrue } from "./assertions.ts";
import { field, settledIn, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * The ids of the chips in the composer's row, in order.
 */
function chipIds(context: Context): string[] {
  return [...context.canvasElement.querySelectorAll<HTMLElement>("[data-context-chip]")]
    .map((chip) => chip.getAttribute("data-context-chip") ?? "");
}

/**
 * Which empty state is drawn, or null when the conversation has replaced it.
 */
function emptyState(context: Context): string | null {
  return context.canvasElement.querySelector("[data-chat-empty-state]")
    ?.getAttribute("data-chat-empty-state") ?? null;
}

/**
 * The words of the empty state.
 */
function emptyWords(context: Context): string {
  return context.canvasElement.querySelector("[data-chat-empty-state]")?.textContent ?? "";
}

/**
 * The docked chat on a screen with no board: its empty state is `state`, says `words`, and its chips
 * are exactly `chips`; the field asks about `asks`.
 */
export async function dockedWithNoBoard(
  context: Context,
  state: string,
  words: string,
  chips: readonly string[],
  asks: string,
): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is drawn");
  expectEqual(emptyState(context), state, "the empty state names the screen");
  expectTrue(emptyWords(context).includes(words), `the empty state says "${words}"`);
  expectTrue(
    !/not ready yet/i.test(emptyWords(context)),
    "nothing is promised that is not built",
  );
  expectTrue(await until(() => chipIds(context).join() === chips.join()), `chips ${chips}`);
  const placeholder = field(context)?.getAttribute("placeholder") ?? "";
  expectTrue(placeholder.includes(asks), `the field asks about ${asks}, not "${placeholder}"`);
  expectEqual(
    context.canvasElement.querySelectorAll("[data-chat-pill='float']").length,
    0,
    "a screen with no canvas never floats",
  );
}

/**
 * A question asked on a screen with no board is sent and answered: the person's line names the
 * chips it went with, the reply lands as one line and the keyboard stays in the field.
 */
export async function asksWithNoBoard(
  context: Context,
  chip: string,
): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is drawn");
  chatStore.setDraft("What is in here?");
  const input = field(context);
  input?.focus();
  expectTrue(await until(() => input?.value === "What is in here?"), "the field shows the draft");
  input?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  const lines = (kind: string) =>
    context.canvasElement.querySelectorAll(`[data-chat-line='${kind}']`);
  expectTrue(await until(() => lines("person").length === 1), "the person's line is there");
  const marker = lines("person")[0]?.querySelector("[data-chat-context-line]")?.textContent ?? "";
  expectTrue(marker.includes(chip), `the line names its context: ${chip}, not "${marker}"`);
  expectTrue(await until(() => lines("agent").length === 1), "the reply lands as one line");
  expectEqual(context.canvasElement.ownerDocument.activeElement, input, "the keyboard stays");
  expectEqual(emptyState(context), null, "the conversation replaces the empty state");
}

/**
 * A core that cannot answer on a screen with no board ends the turn with one calm line and leaves
 * the chat free to ask again.
 */
export async function refusalIsCalmWithNoBoard(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is drawn");
  chatStore.setDraft("Hello");
  field(context)?.focus();
  expectTrue(await until(() => field(context)?.value === "Hello"), "the field shows the draft");
  field(context)?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  expectTrue(
    await until(() =>
      context.canvasElement.querySelectorAll("[data-chat-line='error']").length === 1
    ),
    "one calm line says what happened",
  );
  expectEqual(
    context.canvasElement.querySelector("[data-chat-send]")?.getAttribute("data-chat-send"),
    "send",
    "Send is back",
  );
}

/**
 * With no model set up the docked chat on a screen with no board says so first, and where to add
 * one, and the field is read only.
 */
export async function noModelOnAScreenWithNoBoard(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "the column is drawn");
  expectEqual(emptyState(context), "noModel", "the model comes first on every screen");
  expectTrue(emptyWords(context).includes("Add one in Settings, Agents"), "and where to add it");
  expectEqual(field(context)?.readOnly, true, "the field is read only");
}
