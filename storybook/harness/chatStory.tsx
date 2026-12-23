/// <reference lib="dom" />
/**
 * @module
 * The agent chat in the window as the app lays it out (agent chat step 4): the app's own title bar
 * with the chat's button, the navigation dock with its end strip, the screen (a board, Home or
 * Settings) and the real chat layer over it, in the window layers' own boundary. The board is the
 * small harness board, or the 10,000 block board at 50% for the performance probe. The chat docks
 * beside a board through the board's end strip, run over the harness's scene as the page runs it
 * (`boardEndStrip.ts`), and the story publishes `globalThis.notoriousEndStrip` so the probe
 * (storybook/scripts/endStripProbe.ts) docks and undocks the real chat while the board pans.
 * Nothing here draws the chat itself: every pixel of it is the plugin's.
 */
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { check, type Schema } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import { BridgeError } from "../../packages/app/src/bridge.ts";
import { NO_AGENT_KEYS } from "../../packages/app/src/agentKeyActions.ts";
import { NavigationDock } from "../../packages/app/src/navigationDock.tsx";
import { deviceStorage } from "../../packages/app/src/deviceStorage.ts";
import { keptOpenText, PANEL_KEY } from "../../packages/app/src/navigationPanelModel.ts";
import { useNavStore } from "../../packages/app/src/navStore.ts";
import {
  titleBarItemsView,
  type WindowLayerEntry,
  WindowLayersView,
} from "../../packages/app/src/plugins/pluginWindowLayers.tsx";
import type { WindowLayerProps } from "../../packages/app/src/plugins/pagePlugin.ts";
import { RegionBoundary } from "../../packages/app/src/regionBoundary.tsx";
import { SettingsScreen } from "../../packages/app/src/settingsScreen.tsx";
import { useScreenFrame, useScreenFrameStore } from "../../packages/app/src/screenFrame.ts";
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { useHomeProject } from "../../packages/app/src/homeProject.ts";
import { AppTitleBar } from "../../packages/app/src/titleBar.tsx";
import type { AppSnapshot } from "../../packages/app/src/types.ts";
import { VaultHome } from "../../packages/app/src/vaultHome/vaultHome.tsx";
import { PAGE_PLUGINS } from "../../packages/app/src/pagePlugins.ts";
import { useWindowDockRoom } from "../../packages/app/src/windowDock.ts";
import { registerChatBoard } from "../../packages/plugin-ai-agent/src/chatBoards.ts";
import type { ContextBlock } from "../../packages/plugin-ai-agent/src/chatContext.ts";
import { ChatButton } from "../../packages/plugin-ai-agent/src/chatButton.tsx";
import { ChatLayer } from "../../packages/plugin-ai-agent/src/chatLayer.tsx";
import { runChatCommand } from "../../packages/plugin-ai-agent/src/chatRun.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import type { CoreRoute } from "../../packages/plugin-ai-agent/src/chatLive.ts";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { BoardHarness, HARNESS_BOARD } from "./boardHarness/boardHarness.tsx";
import { menuCore, type MenuStart, menuState } from "./modelMenuFixtures.ts";
import { BoardStory } from "./boardStory.tsx";
import { makeControl } from "./endStripStory.tsx";
import { MAX_GENERATED_BLOCKS, smallBoard } from "./fixtures/baseBoards.ts";

/**
 * What a chat story draws.
 */
export interface ChatStoryArgs {
  readonly screen: "board" | "home" | "settings";
  /**
   * The shape the chat is in when the story starts; the screen's resting shape when absent.
   */
  readonly start?: "bar" | "floating" | "docked" | "full_screen";
  /**
   * `large` is the 10,000 block board at 50%, which the performance probe docks the chat beside;
   * `toolbar` is the same board zoomed in with the context toolbar, which its placement is read on.
   */
  readonly size?: "small" | "large" | "toolbar";
  /**
   * Whether a model is set up, which the bar's words read; true when absent.
   */
  readonly ready?: boolean;
  /**
   * Whether the layer carries a fault a play can trigger with `globalThis.notoriousBreakChat()`.
   */
  readonly fault?: boolean;
  /**
   * Text in the composer when the story starts, as a draft kept.
   */
  readonly draft?: string;
  /**
   * The ids of the small board's blocks that are selected when the story starts, which the
   * composer's chips follow once the selection settles.
   */
  readonly selection?: readonly string[];
  /**
   * `custom` is a window that draws its own frame, as the app does on Windows: the shell's binding
   * answers that the page draws the caption buttons, so a docked column leaves them floated at the
   * window's end above it (ADR-0631). Left out, the window has its native frame and no buttons.
   */
  readonly frame?: "custom";
  /**
   * How the stand-in core answers a question (the story's model, which no server stands behind):
   * a reply after a beat (the default), a reply that never comes until Stop, a model that cannot be
   * reached, a model the core does not know, a reply of many lines, or a reply that streams in
   * pieces with a step in the middle on the run's topic (step 8).
   */
  readonly script?: ChatScript;
  /**
   * Home and Settings with the open vault in the app's state (agent chat step 7), so the chips and
   * the empty state read the vault as they do in the app. `project` is the project Home's sidebar
   * selects; none is the vault's own home. Left out, the screen has no vault, as the stories before
   * step 7 drew it.
   */
  readonly vault?: { readonly project: boolean };
  /**
   * The chat with its model chip and menu (agent chat step 12d): the agent starts set to a model,
   * with none, or turned off, over two providers; a stand-in core answers the menu's commands.
   */
  readonly menu?: MenuStart;
}

/**
 * How the stand-in core answers `app.agent.run`.
 */
export type ChatScript =
  | "answers"
  | "slow"
  | "unreachable"
  | "refused"
  | "long"
  | "cut"
  | "streams"
  | "steps"
  | "stepsSlow"
  | "approval"
  | "approvalPartly"
  | "approvalUnavailable";

/**
 * The one model the stories set up.
 */
const MODEL = {
  id: "01JB8Q00000000000000000MD1",
  provider: "local",
  model: "llama3.2:3b",
  endpoint: "http://127.0.0.1:11434/v1",
  keyed: false,
} as const;

/**
 * The reply the stories show.
 */
const REPLY = "Two notes and a sticky are selected. The notes are the budget and the days of the " +
  "trip, and the sticky is a packing reminder. I can group them in a frame or turn the notes " +
  "into a checklist, whichever you like.";

/**
 * The reply on a screen with no board: what the agent can read there, and where a change is made.
 */
const VAULT_REPLY =
  "Your vault holds one project, Trips, with its board Lisbon, and Roadmap sits " +
  "outside any project. I can read them, but to change a board, open it and ask there.";

/**
 * The reply the length limit cut, and the one that goes on from it.
 */
const CUT_REPLY = "Two notes and a sticky are selected. The notes are the budget and the days of";
const CONTINUED_REPLY = "the trip, and the sticky is a packing reminder.";

/**
 * A reply of many paragraphs, which the log scrolls.
 */
const LONG_REPLY = Array.from(
  { length: 14 },
  (_, index) => `Paragraph ${index + 1}: the plan for day ${index + 1} keeps the mornings free.`,
).join("\n\n");

/**
 * The stand-in core: `app.agent.run` is answered as `script` says, and `app.agent.run.stop` ends
 * a reply that is waiting, as the real core ends a run the person stopped.
 */
function standInCore(script: ChatScript, reply: string): CoreRoute {
  let release: (() => void) | null = null;
  // The listener of the run's topic the page followed, which the streaming script speaks to.
  let hear:
    | ((event: { readonly name: string; readonly data: unknown }) => void)
    | null = null;
  const answer = (ok: boolean, text: string, code: string | null) => ({
    answer: { ok, text, thread: null, code },
  });
  // How many questions a script that cuts its first reply has been asked.
  let asked = 0;
  // The card of an approval script waits for the person's answer to arrive, or for Stop.
  let cardAnswered: ((answer: "once" | "chat" | "deny" | "stop") => void) | null = null;
  const approving = script === "approval" || script === "approvalPartly" ||
    script === "approvalUnavailable";
  return {
    follow: (_topic, listener) => {
      hear = listener;
      return Promise.resolve(() => void (hear = null));
    },
    command: async <Answer,>(
      name: string,
      input: Readonly<Record<string, unknown>>,
      schema: Schema<Answer>,
    ): Promise<Answer> => {
      if (name === "app.agent.run.stop") {
        const stopped = release !== null || cardAnswered !== null;
        release?.();
        cardAnswered?.("stop");
        return read(schema, { stopped: stopped ? 1 : 0 });
      }
      if (name === "app.agent.run.answer") {
        const given = input["answer"];
        if (cardAnswered === null || (given !== "once" && given !== "chat" && given !== "deny")) {
          throw new BridgeError("No approval is waiting under that id");
        }
        cardAnswered(given);
        return read(schema, { answered: true });
      }
      if (name === "app.device.keep") {
        // New chat tells the core to forget the chat it left (ADR-0670); the story keeps nothing.
        return read(schema, { kept: true });
      }
      if (name === "app.agent.turn.undo" || name === "app.agent.turn.redo") {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (script === "approvalUnavailable") {
          throw new BridgeError("The core does not know that turn");
        }
        const kept = name === "app.agent.turn.undo" && script === "approvalPartly" ? 2 : 0;
        return read(schema, { done: true, blocks: 3, kept, nothing: false, refused: null });
      }
      if (approving) {
        // A chat set to edit automatically asks nothing: the run goes on as if allowed.
        const verdict = await streamApproval(
          String(input["run"]),
          (event) => hear?.(event),
          (answered) => cardAnswered = answered,
          input["ask"] === false,
        );
        cardAnswered = null;
        if (verdict === "stop") return read(schema, answer(false, "Stopped.", null));
        if (verdict === "deny") return read(schema, answer(true, DENIED_REPLY, null));
        return read(schema, {
          answer: {
            ...answer(true, reply, null).answer,
            changes: {
              turn: "turn-story-1",
              board: String(input["board"] ?? HARNESS_BOARD),
              blocks: 3,
              steps: 1,
            },
          },
        });
      }
      if (script === "refused") {
        throw new BridgeError("That model is not added.");
      }
      if (script === "unreachable") {
        return read(schema, answer(false, "x", "model.unreachable"));
      }
      if (script === "slow") {
        await new Promise<void>((resolve) => release = resolve);
        release = null;
        return read(schema, answer(false, "Stopped.", null));
      }
      if (script === "stepsSlow") {
        // Stop is taken from the first beat on, so the hold is set before any step is told.
        const held = new Promise<void>((resolve) => release = resolve);
        await streamSteps(
          String(input["run"]),
          reply,
          (event) => hear?.(event),
          true,
        );
        await held;
        release = null;
        return read(schema, answer(false, "Stopped.", null));
      }
      if (script === "steps") {
        await streamSteps(
          String(input["run"]),
          reply,
          (event) => hear?.(event),
          false,
        );
      } else if (script === "streams") {
        await streamReply(
          String(input["run"]),
          reply,
          (event) => hear?.(event),
        );
      } else await new Promise((resolve) => setTimeout(resolve, 350));
      if (script === "cut") {
        // The first reply is cut at the model's length limit; the one that goes on is whole.
        asked += 1;
        return read(
          schema,
          asked === 1
            ? { answer: { ...answer(true, CUT_REPLY, null).answer, cut: true } }
            : answer(true, CONTINUED_REPLY, null),
        );
      }
      return read(
        schema,
        answer(true, script === "long" ? LONG_REPLY : reply, null),
      );
    },
  };
}

/**
 * Speaks the reply to the run's topic as the core does: the words in four pieces, a step begun and
 * ended between the second and the third, each a beat apart.
 */
async function streamReply(
  run: string,
  reply: string,
  say: (event: { readonly name: string; readonly data: unknown }) => void,
): Promise<void> {
  const beat = () => new Promise((resolve) => setTimeout(resolve, 220));
  let at = 0;
  const head = () => ({ run, version: RUN_PROGRESS_VERSION, at: ++at });
  const quarter = Math.ceil(reply.length / 4);
  for (let piece = 0; piece < 4; piece++) {
    await beat();
    if (piece === 2) {
      say({
        name: "run.step.start",
        data: { ...head(), step: "c1", name: "board.block.add", count: 1 },
      });
      await beat();
      say({
        name: "run.step.end",
        data: { ...head(), step: "c1", outcome: "done", sentence: "" },
      });
    }
    say({
      name: "run.text",
      data: {
        ...head(),
        text: reply.slice(piece * quarter, (piece + 1) * quarter),
      },
    });
  }
  await beat();
}

/**
 * What the agent says after the person did not allow its change.
 */
const DENIED_REPLY = "I did not change anything, since you did not allow it.";

/**
 * Speaks a run that is held for the person's approval to the run's topic as the core does (agent chat
 * step 10): a step begun and told what it is about, the card waiting, and then, as the person
 * answers (or presses Stop), the card's new state and the step's end. `listen` hands the page's
 * answer to whoever waits for it; answers what the person chose.
 */
async function streamApproval(
  run: string,
  say: (event: { readonly name: string; readonly data: unknown }) => void,
  listen: (answered: (answer: "once" | "chat" | "deny" | "stop") => void) => void,
  automatic: boolean,
): Promise<"once" | "chat" | "deny" | "stop"> {
  const beat = () => new Promise((resolve) => setTimeout(resolve, 200));
  let at = 0;
  const head = () => ({ run, version: RUN_PROGRESS_VERSION, at: ++at });
  const card = (status: string) =>
    say({
      name: "run.approval",
      data: { ...head(), request: "request-story-1", status, steps: ["c1"] },
    });
  await beat();
  say({ name: "run.text", data: { ...head(), text: "Moving the notes first. " } });
  await beat();
  say({ name: "run.step.start", data: { ...head(), step: "c1", name: "call_tool", count: 1 } });
  say({
    name: "run.step.touch",
    data: {
      ...head(),
      step: "c1",
      tool: "board_block_move",
      title: "Move a block",
      ids: MOVED,
      total: MOVED.length,
      label: "",
      kind: "",
    },
  });
  if (!automatic) card("waiting");
  const verdict = automatic
    ? "once"
    : await new Promise<"once" | "chat" | "deny" | "stop">((resolve) => listen(resolve));
  await beat();
  if (verdict === "stop") {
    card("expired");
    say({ name: "run.step.end", data: { ...head(), step: "c1", outcome: "closed", sentence: "" } });
    return verdict;
  }
  if (!automatic) {
    card(verdict === "deny" ? "denied" : verdict === "chat" ? "allowedChat" : "allowed");
  }
  await beat();
  say({
    name: "run.step.end",
    data: verdict === "deny"
      ? {
        ...head(),
        step: "c1",
        outcome: "refused",
        sentence: "The agent was refused board_block_move: the person did not allow this change.",
      }
      : { ...head(), step: "c1", outcome: "done", sentence: "" },
  });
  await beat();
  return verdict;
}

/**
 * The blocks the stepped run's first step moves: two notes and a sticky of the small board.
 */
const MOVED = ["note-budget", "note-days", "sticky-pack"];

/**
 * Speaks a run with steps to the run's topic as the core does (agent chat step 9): words, a move of
 * three blocks that is done, a removal of a block that is gone by the time anyone looks, and a
 * refused step with the core's sentence; `hold` stops after the second step has begun and been
 * told what it is about, so a play can press Stop with a step open.
 */
async function streamSteps(
  run: string,
  reply: string,
  say: (event: { readonly name: string; readonly data: unknown }) => void,
  hold: boolean,
): Promise<void> {
  const beat = () => new Promise((resolve) => setTimeout(resolve, 260));
  let at = 0;
  const head = () => ({ run, version: RUN_PROGRESS_VERSION, at: ++at });
  const start = (step: string) =>
    say({
      name: "run.step.start",
      data: { ...head(), step, name: "call_tool", count: 1 },
    });
  const touch = (
    step: string,
    tool: string,
    title: string,
    ids: readonly string[],
  ) =>
    say({
      name: "run.step.touch",
      data: {
        ...head(),
        step,
        tool,
        title,
        ids,
        total: ids.length,
        label: "",
        kind: "",
      },
    });
  const end = (step: string, outcome: string, sentence = "") =>
    say({ name: "run.step.end", data: { ...head(), step, outcome, sentence } });
  await beat();
  say({
    name: "run.text",
    data: { ...head(), text: "Moving the notes first. " },
  });
  await beat();
  start("c1");
  touch("c1", "board_block_move", "Move a block", MOVED);
  await beat();
  end("c1", "done");
  await beat();
  start("c2");
  touch("c2", "board_block_remove", "Remove a block", ["removed-block"]);
  await beat();
  if (hold) return;
  end("c2", "done");
  start("c3");
  await beat();
  end("c3", "refused", "That board is locked, so nothing was changed.");
  say({ name: "run.text", data: { ...head(), text: reply } });
  await beat();
}

/**
 * `value` read against `schema`, as the page's bridge reads the core's answer.
 */
function read<Answer>(schema: Schema<Answer>, value: unknown): Answer {
  const checked = check(schema, value);
  if (!checked.ok) {
    throw new BridgeError("the stand-in core answered something unreadable");
  }
  return checked.value;
}

/**
 * The small board's blocks as the chat's context reads them, which a play can replace to take a
 * block away as another person deleting it does (`globalThis.notoriousChatBlocks`).
 */
let boardBlocks: readonly ContextBlock[] = [];

const NOTHING = () => {};

const APP: AppSnapshot = {
  vault: {
    // A valid id: the alphabet of ids has no L, so the app the model menu is answered with reads back.
    id: "01JB8Q00000000000000000VT1",
    name: "My vault",
    path: "C:\\Vaults\\My vault",
  },
  entries: [
    {
      id: "1@1",
      kind: "project",
      name: "Trips",
      parent: null,
      index: 0,
      documentId: null,
    },
    {
      id: "2@1",
      kind: "board",
      name: "Lisbon",
      parent: "1@1",
      index: 0,
      documentId: HARNESS_BOARD,
    },
    {
      id: "3@1",
      kind: "board",
      name: "Roadmap",
      parent: null,
      index: 1,
      documentId: "01JB8Q00000000000000000BD2",
    },
  ],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
  models: [MODEL],
};

/**
 * The app's state for a story with no menu of its own: one that is not ready has no model set up,
 * which is what the empty state it shows is about.
 */
function appOf(args: ChatStoryArgs): AppSnapshot {
  return args.ready === false ? { ...APP, models: [] } : APP;
}

/**
 * The window's chat made ready for the story before its first draw: nothing remembered from the
 * story before, the screen's kind told, the shape the story starts in, the model and the draft.
 */
function prepare(args: ChatStoryArgs): true {
  PAGE_PLUGINS.set("aiAgent", true);
  deviceStorage()?.setItem(PANEL_KEY, keptOpenText(false));
  useNavStore.setState({ recent: [], docked: false });
  useBoardStore.setState({
    agentsReady: args.ready !== false,
    // A story that names no selection leaves the board's own alone, as the stories before it did.
    ...(args.selection === undefined ? {} : { selection: args.selection }),
  });
  // Only the small board has a vault and a board in the app's state; Home and Settings have
  // neither, and the 10,000 block stories run the app's own composition and keep all of its state.
  if (args.size !== "large" && args.size !== "toolbar") {
    // The blocks the chips read, which a play can replace to delete one as another person would.
    boardBlocks = smallBoard().blocks.map(({ id, kind, x, y, w, h }) => ({
      id,
      kind,
      x,
      y,
      w,
      h,
    }));
    useAppStore.setState(
      args.screen === "board"
        ? {
          app: args.menu === undefined ? appOf(args) : { ...APP, ...menuState(args.menu) },
          board: APP.entries[1] ?? null,
          settings: null,
        }
        : args.vault === undefined
        ? { app: null, board: null, settings: null }
        : {
          app: appOf(args),
          board: null,
          settings: args.screen === "settings" ? "general" : null,
        },
    );
    useHomeProject.setState({
      vault: APP.vault?.id ?? null,
      chosen: args.vault?.project === true ? "1@1" : null,
    });
  }
  chatStore.reset();
  const answering = standInCore(
    args.script ?? "answers",
    args.vault === undefined ? REPLY : VAULT_REPLY,
  );
  const core = args.menu === undefined ? answering : menuCore(answering, args.menu);
  chatStore.useCore(() => core);
  chatStore.setScreen(args.screen === "board" ? "board" : "plain");
  if (args.start !== undefined) {
    runChatCommand("app.chat.open", { shape: args.start });
  }
  if (args.draft !== undefined) chatStore.setDraft(args.draft);
  return true;
}

/**
 * The chat layer, with a fault a play can trigger: the layer throws as it draws, as a layer with a
 * bug does, so its boundary's card and the strip it gives back can be played.
 */
function FaultyChatLayer(props: WindowLayerProps): ReactNode {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    Reflect.set(globalThis, "notoriousBreakChat", () => setBroken(true));
    return () => void Reflect.deleteProperty(globalThis, "notoriousBreakChat");
  }, []);
  if (broken) {
    throw new InvalidOperationError({
      message: "The chat layer broke on purpose.",
      part: "page",
    });
  }
  return <ChatLayer {...props} />;
}

/**
 * Registers the story's board as one the chat can dock beside, once the board has drawn, and
 * publishes the control the performance probe runs: it docks and undocks the real chat through the
 * commands a person's keys run, and reads the renderer's resizes and the width the layout holds.
 */
function useBoardHost(
  screen: ChatStoryArgs["screen"],
  withChips: boolean,
): void {
  useEffect(() => {
    if (screen !== "board") return;
    let leave: (() => void) | null = null;
    let control: ReturnType<typeof makeControl> = null;
    let stopped = false;
    const wait = setInterval(() => {
      const made = makeControl();
      const frame = useScreenFrameStore.getState().frame;
      if (stopped || leave !== null || made === null || frame === null) return;
      clearInterval(wait);
      control = made;
      // The board's id is the one its frame names, so the chips find their board by it.
      const own = useScreenFrameStore.getState().frame?.board ?? HARNESS_BOARD;
      const entry = APP.entries[1];
      // Only the small board has chips: the 10,000 block stories run the app's own composition,
      // whose state a story must not set (it hid the toolbar the probe reads).
      if (withChips && entry !== undefined) {
        // The tree names the board by the same id, so its name is found for the card and the summary.
        // The app the story set (the model menu's stories add providers and agents to it) is kept.
        const kept = useAppStore.getState().app ?? APP;
        useAppStore.setState({
          board: { ...entry, documentId: own },
          app: {
            ...kept,
            entries: kept.entries.map((each) =>
              each.id === entry.id ? { ...each, documentId: own } : each
            ),
          },
        });
        Reflect.set(
          globalThis,
          "notoriousChatBlocks",
          (next: readonly ContextBlock[]) => {
            boardBlocks = next;
          },
        );
        // A recording selects blocks the way a click does, which the chips follow once it settles.
        Reflect.set(globalThis, "notoriousSelect", (ids: readonly string[]) => {
          useBoardStore.setState({ selection: ids });
          return true;
        });
      }
      leave = registerChatBoard({
        // Followed as the frame changes, as it was before the chips: a board id fixed here went stale.
        board: () => useScreenFrameStore.getState().frame?.board ?? "",
        ...(withChips ? { blocks: () => boardBlocks, ...standInBoardCalls() } : {}),
        reserveEnd: (width, options) => made.dock(width, options?.animate !== false),
        releaseEnd: (options) => made.undock(options?.animate !== false),
      });
      // The probe presses the chat's buttons by their commands, as a key does.
      Reflect.set(
        globalThis,
        "notoriousChatCommand",
        (name: string, input: unknown) => {
          runChatCommand(name, input);
          return true;
        },
      );
      Reflect.set(globalThis, "notoriousEndStrip", {
        dock: (width: number) => {
          runChatCommand("app.chat.resize", { width });
          runChatCommand("app.chat.open", { shape: "docked" });
          return true;
        },
        undock: () => {
          runChatCommand("app.chat.close", {});
          return true;
        },
        resizes: () => made.resizes(),
        held: () => made.held(),
      });
    }, 50);
    return () => {
      stopped = true;
      clearInterval(wait);
      leave?.();
      // As a board closing does: whatever the strip has not finished is let go.
      control?.close();
      void Reflect.deleteProperty(globalThis, "notoriousEndStrip");
      void Reflect.deleteProperty(globalThis, "notoriousChatCommand");
      void Reflect.deleteProperty(globalThis, "notoriousChatBlocks");
      void Reflect.deleteProperty(globalThis, "notoriousSelect");
      void Reflect.deleteProperty(globalThis, "notoriousHaloLog");
      void Reflect.deleteProperty(globalThis, "notoriousCommandLog");
    };
  }, [screen]);
}

/**
 * What the small board does for a step's Show and a hovered row (agent chat step 9): the ring the
 * halo draws, the selection and the commands run, kept where a play reads them
 * (`notoriousHaloLog`, `notoriousCommandLog`).
 */
function standInBoardCalls() {
  const halos: string[][] = [];
  const commands: string[] = [];
  Reflect.set(globalThis, "notoriousHaloLog", halos);
  Reflect.set(globalThis, "notoriousCommandLog", commands);
  return {
    halo: (ids: readonly string[]) => {
      halos.push([...ids]);
      return true;
    },
    blockText: (id: string) =>
      boardBlocks.some((each) => each.id === id) ? { title: id, text: "" } : undefined,
    // The board's own selection, as its other parts set it; logged first so a play reads the order.
    select: (ids: readonly string[]) => {
      commands.push("board.select");
      useBoardStore.setState({ selection: [...ids] });
    },
    command: (command: string) => void commands.push(command),
    say: (words: string) => void commands.push(`say:${words}`),
  };
}

/**
 * Stands in for the page's shortcut dispatcher on a board, which the harness does not run: it binds
 * Ctrl+J to `app.chat.toggle` as the registry's key does in the app (`chatCommands.test.ts` holds the
 * binding), so a story and a recording can press the key. A press already handled is left alone, as
 * the dispatcher leaves it, so the layer's own key on a screen with no board is not run twice.
 */
function useStandInDispatcher(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const main = (event.ctrlKey || event.metaKey) && !event.altKey &&
        !event.shiftKey;
      if (!main || event.key.toLowerCase() !== "j") return;
      event.preventDefault();
      runChatCommand("app.chat.toggle", {});
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, []);
}

/**
 * The screen under the chat.
 */
function ScreenUnder(
  props: {
    readonly screen: ChatStoryArgs["screen"];
    readonly size: "small" | "large" | "toolbar";
  },
): ReactNode {
  const board = useMemo(() => smallBoard(), []);
  if (props.screen === "settings") {
    return (
      <SettingsScreen
        app={APP}
        section="general"
        actions={{
          setPreference: NOTHING,
          agentKeys: NO_AGENT_KEYS,
          forgetVault: NOTHING,
          setRetention: () => Promise.resolve(),
          choose: NOTHING,
          back: NOTHING,
        }}
      />
    );
  }
  if (props.screen === "home") {
    return (
      <VaultHome
        app={APP}
        actions={{
          createProject: () => Promise.resolve(null),
          trySample: () => Promise.resolve(null),
          createBoard: () => Promise.resolve(),
          rename: () => Promise.resolve(),
          remove: () => Promise.resolve(null),
          restore: () => Promise.resolve(),
          openBoard: NOTHING,
          closeVault: NOTHING,
        }}
      />
    );
  }
  if (props.size === "large") {
    return (
      <BoardStory
        fixture="generated"
        count={MAX_GENERATED_BLOCKS}
        zoom={0.5}
        batched
      />
    );
  }
  if (props.size === "toolbar") {
    return (
      <BoardStory
        fixture="generated"
        count={MAX_GENERATED_BLOCKS}
        zoom={0}
        batched
        contextUi
      />
    );
  }
  return <BoardHarness board={board} label="Trip planning" chrome contextUi />;
}

/**
 * The shell's binding for a window that draws its own frame (`frame: "custom"`), put in before the
 * title bar asks for the frame and taken out when the story ends, so no other story inherits it.
 */
function useWindowBinding(custom: boolean): void {
  useState(() => {
    if (!custom) return true;
    const answer = { chrome: "custom", maximized: false, active: true, frameTop: 0 };
    Reflect.set(globalThis, "bindings", { notoriousWindow: () => Promise.resolve(answer) });
    return true;
  });
  useEffect(() => {
    if (!custom) return undefined;
    return () => void Reflect.deleteProperty(globalThis, "bindings");
  }, [custom]);
}

/**
 * The window: the title bar with the chat's button, the screen beside the end strip, and the chat's
 * layer over both.
 */
export function ChatStory(args: ChatStoryArgs): ReactNode {
  useState(() => prepare(args));
  useWindowBinding(args.frame === "custom");
  useBoardHost(args.screen, args.size !== "large" && args.size !== "toolbar");
  useStandInDispatcher();
  const frame = useScreenFrame();
  const room = useWindowDockRoom();
  // The big board stories run the app's own composition: its dock draws the plugins' layers and
  // the title bar draws their buttons, so the harness adds neither.
  const composed = args.size === "large" || args.size === "toolbar";
  const entries = useMemo<readonly WindowLayerEntry[]>(() =>
    composed ? [] : [{
      key: "plugin.aiAgent.window.0",
      plugin: "aiAgent",
      Layer: args.fault === true ? FaultyChatLayer : ChatLayer,
    }], [args.fault, composed]);
  const items = useMemo(
    () =>
      composed ? undefined : titleBarItemsView([{
        key: "plugin.aiAgent.titlebar.0",
        plugin: "aiAgent",
        Item: ChatButton,
      }]),
    [composed],
  );
  // As the window's host does, tell the boards a layer is drawn so they publish their frame.
  useEffect(() => {
    useScreenFrameStore.getState().want(true);
    return () => useScreenFrameStore.getState().want(false);
  }, []);
  return (
    <div className="nui-app nui-root" style={{ height: "var(--story-height, 100vh)" }}>
      <AppTitleBar vault actions={{ search: NOTHING }} items={items} />
      <NavigationDock
        enabled={composed}
        settingsShown={false}
        onMainMenu={NOTHING}
        onBoardMenu={NOTHING}
      >
        <RegionBoundary key={args.screen} region="screen">
          <ScreenUnder screen={args.screen} size={args.size ?? "small"} />
        </RegionBoundary>
      </NavigationDock>
      <WindowLayersView entries={entries} frame={frame} room={room} />
    </div>
  );
}
