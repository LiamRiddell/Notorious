/**
 * @module
 * The chat's drawn parts, rendered on the server with nothing around them (agent chat step 4): the
 * title bar's button and its states, the pill groups of each shape and their names, the composer
 * frame and its not-ready words, the resize edge's value attributes, the keys the chat's host reads,
 * the words said for each change of shape, and the layer itself on a screen with no board, closed,
 * where it draws a host that is not shown and nothing a person or a screen reader meets.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertMatch, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { SPACING } from "@notorious/ui";
import { buttonDescription, ChatButtonView } from "../src/chatButton.tsx";
import { Composer, isPlainEnter } from "../src/composer.tsx";
import { board, derive, input } from "./contextFixtures.ts";
import { chatKeyCommand, ChatLayer, shapeWords } from "../src/chatLayer.tsx";
import {
  holdToastClear,
  isNarrow,
  pageIsRightToLeft,
  TOAST_CLEAR,
  toastClear,
  type ToastStackHost,
} from "../src/chatLayerHooks.ts";
import { ChatContent, emptyWords } from "../src/chatPanel.tsx";
import { translate } from "../src/aiAgentWords.ts";
import type { ScreenKind } from "../src/chatContextSource.ts";
import { EMPTY_SESSION } from "../src/chatSession.ts";
import { layoutPills, PillGroups } from "../src/pillGroups.tsx";
import { RESIZE_STEP, ResizeEdge, widthAfterDrag, widthAfterKey } from "../src/dockedColumn.tsx";
import { DOCK_WIDTH_DEFAULT, DOCK_WIDTH_MAX, DOCK_WIDTH_MIN } from "../src/chatStore.ts";
import {
  backplateStyle,
  composerSlotStyle,
  contentStyle,
  hostStyle,
} from "../src/chatHostStyle.ts";
import { CHAT_SHAPES } from "../src/chatShape.ts";
import { chatStore } from "../src/chatStore.ts";
import { chatWindow } from "../src/chatLayerHooks.ts";

const NOTHING = () => {};

/**
 * The composer's props that hold the context, with nothing selected.
 */
function context() {
  const open = board([]);
  const derived = derive(open);
  return { derived, input: input(open), chips: derived.chips, onRun: NOTHING, onRefresh: NOTHING };
}

Deno.test("the title bar button: named, pressed when the chat is open, and marked by what waits", () => {
  const closed = renderToStaticMarkup(
    <ChatButtonView open={false} working={false} waiting="none" onPress={NOTHING} />,
  );
  assertStringIncludes(closed, 'aria-label="Agent chat"');
  assertStringIncludes(closed, "data-chat-button");
  assertStringIncludes(closed, 'aria-pressed="false"');
  assertFalse(closed.includes("data-chat-dot"));
  const open = renderToStaticMarkup(
    <ChatButtonView open working={false} waiting="reply" onPress={NOTHING} />,
  );
  assertStringIncludes(open, 'aria-pressed="true"');
  assertFalse(open.includes("data-chat-dot"), "an open chat shows what waits itself");
  const waiting = renderToStaticMarkup(
    <ChatButtonView open={false} working={false} waiting="approval" onPress={NOTHING} />,
  );
  assertStringIncludes(waiting, "data-chat-dot");
  assertStringIncludes(waiting, "Waiting for you");
  const working = renderToStaticMarkup(
    <ChatButtonView open={false} working waiting="none" onPress={NOTHING} />,
  );
  assertStringIncludes(working, "The board agent is working");
  assertStringIncludes(working, "data-chat-working");
});

Deno.test("the button's description: waiting wins over working, and an open chat has none", () => {
  const words = (id: string) => id;
  assertEquals(
    buttonDescription(words, { open: false, working: true, waiting: "reply" }),
    "agentChat.titleButton.waiting",
  );
  assertEquals(
    buttonDescription(words, { open: false, working: true, waiting: "none" }),
    "agentChat.titleButton.working",
  );
  assertEquals(buttonDescription(words, { open: true, working: true, waiting: "approval" }), null);
  assertEquals(buttonDescription(words, { open: false, working: false, waiting: "none" }), null);
});

Deno.test("pills: the panel docks, goes full screen or collapses; the column floats on a board, goes full screen or closes; full screen exits or closes", () => {
  const names = (
    shape: Parameters<typeof layoutPills>[0],
    screen: "board" | "plain",
    narrow = false,
  ) => layoutPills(shape, screen, narrow).map((pill) => pill.command);
  assertEquals(names("floating", "board"), [
    "app.chat.dock",
    "app.chat.full_screen",
    "app.chat.collapse",
  ]);
  assertEquals(names("floating", "board", true), ["app.chat.full_screen", "app.chat.collapse"]);
  assertEquals(names("docked", "board"), [
    "app.chat.float",
    "app.chat.full_screen",
    "app.chat.close",
  ]);
  assertEquals(names("docked", "plain"), ["app.chat.full_screen", "app.chat.close"]);
  assertEquals(names("fullScreen", "board"), ["app.chat.full_screen", "app.chat.close"]);
  assertEquals(names("bar", "board"), []);
  assertEquals(names("closed", "plain"), []);
});

Deno.test("pills: each button's name is its tooltip's words, and each press is a registered command", () => {
  const html = renderToStaticMarkup(
    <PillGroups
      shape="floating"
      screen="board"
      narrow={false}
      canStartAgain={false}
      onRun={NOTHING}
    />,
  );
  for (const name of ["Dock to the side", "Full screen", "Collapse"]) {
    assertStringIncludes(html, `aria-label="${name}"`);
  }
  assertStringIncludes(html, 'aria-label="Chat layout"');
  // New chat is its own group, named for its tip, and unavailable while nothing is said.
  assertStringIncludes(html, 'aria-label="Chat"');
  assertStringIncludes(html, 'data-chat-pill="new-chat"');
  assertMatch(html, /<button[^>]*aria-label="New chat"[^>]*disabled/);
  const available = renderToStaticMarkup(
    <PillGroups shape="floating" screen="board" narrow={false} canStartAgain onRun={NOTHING} />,
  );
  assertEquals(/<button[^>]*aria-label="New chat"[^>]*disabled/.test(available), false);
  assertEquals(
    renderToStaticMarkup(
      <PillGroups
        shape="bar"
        screen="board"
        narrow={false}
        canStartAgain
        onRun={NOTHING}
      />,
    ),
    "",
  );
});

Deno.test("the composer frame: one textarea named for assistive technology, with the shortcut in key caps", () => {
  const html = renderToStaticMarkup(
    <Composer
      bar
      compact={false}
      draft="half"
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      {...context()}
    />,
  );
  assertStringIncludes(html, 'aria-label="Ask the board agent"');
  assertStringIncludes(html, 'aria-keyshortcuts="Control+J"');
  assertStringIncludes(html, ">half</textarea>");
  assertStringIncludes(html, "data-bar-shadow");
});

Deno.test("the composer frame with no model set up says so and is read only", () => {
  const html = renderToStaticMarkup(
    <Composer
      bar
      compact={false}
      draft=""
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      {...context()}
    />,
  );
  assertStringIncludes(html, "Set up the built-in agent to start");
  assertStringIncludes(html, "readOnly");
});

Deno.test("the composer frame hides its key caps when it is compact", () => {
  const compact = renderToStaticMarkup(
    <Composer
      bar
      compact
      draft=""
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      {...context()}
    />,
  );
  assertFalse(compact.includes("nui-kbd"));
});

Deno.test("script shaped text in a draft is drawn as text, never as markup", () => {
  const draft = "</textarea><script>alert(1)</script><img src=x onerror=alert(1)>";
  const html = renderToStaticMarkup(
    <Composer
      bar={false}
      compact={false}
      draft={draft}
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      {...context()}
    />,
  );
  assertFalse(html.includes("<script>"));
  assertFalse(html.includes("<img"));
  assertStringIncludes(html, "&lt;script&gt;");
});

Deno.test("Enter in the field is the send key, and Shift+Enter and an input method's Enter are left alone", () => {
  const press = (key: string, shiftKey: boolean, isComposing: boolean) =>
    isPlainEnter({ key, shiftKey, nativeEvent: { isComposing } });
  assert(press("Enter", false, false));
  assertFalse(press("Enter", true, false));
  assertFalse(press("Enter", false, true));
  assertFalse(press("a", false, false));
});

Deno.test("the empty state says what is true: a model on a board, the vault's home, a project, Settings, or no model", () => {
  const say = (ready: boolean, screen: ScreenKind) =>
    renderToStaticMarkup(<ChatContent session={EMPTY_SESSION} ready={ready} screen={screen} />);
  const ready = say(true, "board");
  assertStringIncludes(ready, "What shall we work on?");
  assertStringIncludes(ready, "Ask about this board");
  assertStringIncludes(ready, 'data-chat-empty-state="ready"');
  assertFalse(ready.includes("coming release"), "nothing is promised that is not built");
  const noModel = say(false, "board");
  assertStringIncludes(noModel, "No model is set up yet. Add one in Settings, Agents");
  assertStringIncludes(noModel, 'data-chat-empty-state="noModel"');
  // Screens with no board say what the agent can do there, and that a change is made on a board.
  const vault = say(true, "vault");
  assertStringIncludes(vault, "Ask about your boards");
  assertStringIncludes(vault, "To change a board, open it and ask there");
  assertStringIncludes(vault, 'data-chat-empty-state="vault"');
  const project = say(true, "project");
  assertStringIncludes(project, "Ask about this project");
  assertStringIncludes(project, 'data-chat-empty-state="project"');
  const settings = say(true, "settings");
  assertStringIncludes(settings, "It does not see Settings");
  assertStringIncludes(settings, 'data-chat-empty-state="settings"');
  assertFalse(vault.includes("not ready yet"), "nothing is promised that is not built");
  // The model missing comes first on every screen, since nothing else works without it.
  for (const screen of ["board", "vault", "project", "settings"] as const) {
    assertStringIncludes(say(false, screen), 'data-chat-empty-state="noModel"');
    assertEquals(emptyWords(true, screen), screen === "board" ? "ready" : screen);
  }
});

Deno.test("models added in Settings but none chosen say to choose one, not to add one", () => {
  for (const screen of ["board", "vault", "project", "settings"] as const) {
    assertEquals(emptyWords(false, screen, true), "chooseModel");
    assertEquals(emptyWords(false, screen, false), "noModel");
    assertEquals(emptyWords(true, screen, true), emptyWords(true, screen));
  }
  const words = translate("agentChat.empty.chooseModel", {});
  assertStringIncludes(words, "Choose a model");
  assertFalse(/add one/i.test(words), "a model is already added");
});

Deno.test("the keys the chat's host reads: Escape leaves, Ctrl+Shift+Enter toggles full screen, the rest is left alone", () => {
  const base = {
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
  };
  assertEquals(chatKeyCommand({ ...base, key: "Escape" }), "app.chat.leave");
  assertEquals(
    chatKeyCommand({ ...base, key: "Enter", ctrlKey: true, shiftKey: true }),
    "app.chat.full_screen",
  );
  assertEquals(
    chatKeyCommand({ ...base, key: "Enter", metaKey: true, shiftKey: true }),
    "app.chat.full_screen",
  );
  assertEquals(chatKeyCommand({ ...base, key: "Enter", ctrlKey: true }), null);
  assertEquals(
    chatKeyCommand({ ...base, key: "Enter", ctrlKey: true, shiftKey: true, altKey: true }),
    null,
    "AltGr is Ctrl+Alt",
  );
  assertEquals(chatKeyCommand({ ...base, key: "Escape", defaultPrevented: true }), null);
  assertEquals(chatKeyCommand({ ...base, key: "Escape", isComposing: true }), null);
  assertEquals(chatKeyCommand({ ...base, key: "j", ctrlKey: true }), null);
});

Deno.test("the words said for a change of shape", () => {
  assertEquals(shapeWords("bar", "floating"), "agentChat.shape.floating");
  assertEquals(shapeWords("floating", "docked"), "agentChat.shape.docked");
  assertEquals(shapeWords("docked", "fullScreen"), "agentChat.shape.fullScreen");
  assertEquals(shapeWords("floating", "bar"), "agentChat.shape.collapsed");
  assertEquals(shapeWords("docked", "closed"), "agentChat.shape.closed");
  assertEquals(shapeWords("closed", "bar"), null, "a board arriving says nothing");
  assertEquals(shapeWords("bar", "closed"), "agentChat.shape.closed");
});

Deno.test("the resize edge: arrows step space-8 toward and away from the board, Home and End go to the ends, a mirrored language flips", () => {
  assertEquals(widthAfterKey("ArrowLeft", 400, false), 400 + RESIZE_STEP);
  assertEquals(widthAfterKey("ArrowRight", 400, false), 400 - RESIZE_STEP);
  assertEquals(widthAfterKey("ArrowRight", 400, true), 400 + RESIZE_STEP);
  assertEquals(widthAfterKey("ArrowLeft", 400, true), 400 - RESIZE_STEP);
  assertEquals(widthAfterKey("Home", 400, false), DOCK_WIDTH_MIN);
  assertEquals(widthAfterKey("End", 400, false), DOCK_WIDTH_MAX);
  assertEquals(widthAfterKey("ArrowLeft", DOCK_WIDTH_MAX, false), DOCK_WIDTH_MAX);
  assertEquals(widthAfterKey("ArrowRight", DOCK_WIDTH_MIN, false), DOCK_WIDTH_MIN);
  assertEquals(widthAfterKey("a", 400, false), null);
  assertEquals(RESIZE_STEP, SPACING["space-8"]);
});

Deno.test("the resize edge: a drag toward the board widens, away narrows, never past the range", () => {
  assertEquals(widthAfterDrag(400, -50, false), 450);
  assertEquals(widthAfterDrag(400, 50, false), 350 < DOCK_WIDTH_MIN ? DOCK_WIDTH_MIN : 350);
  assertEquals(widthAfterDrag(400, 50, true), 450);
  assertEquals(widthAfterDrag(400, -10_000, false), DOCK_WIDTH_MAX);
  assertEquals(widthAfterDrag(400, 10_000, false), DOCK_WIDTH_MIN);
});

Deno.test("the resize edge is a separator with its value attributes and a name", () => {
  const html = renderToStaticMarkup(
    <ResizeEdge width={DOCK_WIDTH_DEFAULT} rtl={false} onResize={NOTHING} onReset={NOTHING} />,
  );
  assertStringIncludes(html, 'role="separator"');
  assertStringIncludes(html, 'aria-orientation="vertical"');
  assertStringIncludes(html, `aria-valuenow="${DOCK_WIDTH_DEFAULT}"`);
  assertStringIncludes(html, `aria-valuemin="${DOCK_WIDTH_MIN}"`);
  assertStringIncludes(html, `aria-valuemax="${DOCK_WIDTH_MAX}"`);
  assertStringIncludes(html, 'aria-label="Resize the chat"');
});

Deno.test("the host styles hold only tokens and the placement's numbers: no raw color, no raw length", () => {
  const rect = { x: 10, y: 20, w: 300, h: 400 };
  const raw = /#[0-9a-f]{3,8}\b|\b\d+(\.\d+)?(px|rem|em)\b|rgba?\(/i;
  for (const shape of CHAT_SHAPES) {
    const styles = [
      backplateStyle(shape),
      composerSlotStyle(shape),
      contentStyle(shape),
      hostStyle(shape, rect, true),
    ];
    for (const style of styles) {
      for (const [name, value] of Object.entries(style)) {
        if (typeof value !== "string") continue;
        assertFalse(raw.test(value), `${shape} ${name}: ${value}`);
      }
    }
  }
});

Deno.test("a host with no rectangle or not shown is not displayed, and the bar holds the composer at its width", () => {
  assertEquals(hostStyle("bar", null, true).display, "none");
  assertEquals(hostStyle("bar", { x: 0, y: 0, w: 1, h: 1 }, false).display, "none");
  assertEquals(hostStyle("closed", { x: 0, y: 0, w: 1, h: 1 }, true).display, "flex");
});

Deno.test("narrow is below bp-narrow, the window is read under the title bar, and a server is not right to left", () => {
  assert(isNarrow(759));
  assertFalse(isNarrow(760));
  assertEquals(chatWindow({ width: 900, height: 700 }).titleBar, 40);
  assertFalse(pageIsRightToLeft());
});

Deno.test("the layer on a screen with no board, closed, draws a host nothing can reach and no skip link", () => {
  const html = renderToStaticMarkup(
    <ChatLayer frame={null} dock={{ reserve: () => 0, release: NOTHING }} room={560} />,
  );
  assertStringIncludes(html, 'data-region="chat"');
  // The window's own Escape leaves a control inside a docked panel to the panel (#2636), so a pill
  // or the title button in the chat can hand Escape to the chat.
  assertStringIncludes(html, 'data-docked-panel="chat"');
  assertStringIncludes(html, "display:none");
  assertStringIncludes(html, 'data-visible="false"');
  assertStringIncludes(html, 'aria-hidden="true"');
  assertFalse(html.includes("data-skip-to-chat"));
  assertStringIncludes(html, 'role="status"');
});

Deno.test("the toast stack rises to rest above the bar or the panel, and not at all when the chat is not at the foot", () => {
  const rect = { x: 300, y: 700, w: 680, h: 60 };
  // The toasts rest chrome-gap above the chat's top, counted from the window's foot.
  const clear = toastClear(rect, 800);
  assertEquals(clear, 800 - 700 + SPACING["chrome-gap"]);
  assert(clear > 0);
  assertEquals(toastClear(null, 800), 0);
  // A chat below the window, a window of no height and a number that is not one clear nothing.
  assertEquals(toastClear({ x: 0, y: 900, w: 1, h: 1 }, 800), 0);
  assertEquals(toastClear(rect, Number.NaN), 0);
  assertEquals(toastClear({ ...rect, y: Number.NEGATIVE_INFINITY }, 800), 0);
});

/**
 * A stack that records what is written on its style.
 */
function recordingStack(): {
  readonly stack: ToastStackHost;
  readonly values: Map<string, string>;
} {
  const values = new Map<string, string>();
  const stack: ToastStackHost = {
    style: {
      setProperty: (name, value) => void values.set(name, value),
      removeProperty: (name) => void values.delete(name),
    },
  };
  return { stack, values };
}

Deno.test("the toast clear is written on the stack when it is there, and taken off when it lets go (#3169)", () => {
  const { stack, values } = recordingStack();
  const release = holdToastClear(116, () => stack, () => () => {});
  assertEquals(values.get(TOAST_CLEAR), "116px");
  release();
  assertEquals(values.size, 0);
  // Letting go twice is as letting go once.
  release();
  assertEquals(values.size, 0);
});

Deno.test("the toast clear waits for a stack made later, writes it once it is there, and watches until released", () => {
  const { stack, values } = recordingStack();
  let present: ToastStackHost | null = null;
  let changed: () => void = () => {};
  let watching = 0;
  const release = holdToastClear(80, () => present, (onChange) => {
    watching += 1;
    changed = onChange;
    return () => void (watching -= 1);
  });
  assertEquals(values.size, 0);
  assertEquals(watching, 1);
  // An element comes that is not the stack: still nothing written, and still watching.
  changed();
  assertEquals(values.size, 0);
  present = stack;
  changed();
  assertEquals(values.get(TOAST_CLEAR), "80px");
  assertEquals(watching, 1);
  release();
  assertEquals(watching, 0);
  assertEquals(values.size, 0);
});

Deno.test("a stack removed and made again gets the clear, and the old one is let go (fault injection, #3169)", () => {
  const first = recordingStack();
  const second = recordingStack();
  let present: ToastStackHost | null = first.stack;
  let changed: () => void = () => {};
  const release = holdToastClear(64, () => present, (onChange) => {
    changed = onChange;
    return () => {};
  });
  assertEquals(first.values.get(TOAST_CLEAR), "64px");
  // The page is reset: the stack goes, then a new one is made.
  present = null;
  changed();
  present = second.stack;
  changed();
  assertEquals(second.values.get(TOAST_CLEAR), "64px");
  assertEquals(first.values.size, 0);
  // The same stack found again writes nothing more.
  let writes = 0;
  const counted: ToastStackHost = {
    style: {
      setProperty: () => void (writes += 1),
      removeProperty: () => {},
    },
  };
  present = counted;
  changed();
  changed();
  assertEquals(writes, 1);
  release();
  assertEquals(second.values.size, 0);
});

Deno.test("the toast clear of a chat not at the foot, or of a number that is no height, writes and watches nothing", () => {
  for (const clear of [0, -5, Number.NaN, Number.NEGATIVE_INFINITY]) {
    const { stack, values } = recordingStack();
    let watched = false;
    const release = holdToastClear(clear, () => stack, () => {
      watched = true;
      return () => {};
    });
    assertEquals(values.size, 0);
    assertFalse(watched);
    release();
  }
});

Deno.test("a stack that is never made costs nothing: nothing is written and the watch is stopped on release", () => {
  const { values } = recordingStack();
  let stopped = false;
  const release = holdToastClear(90, () => null, () => () => void (stopped = true));
  assertEquals(values.size, 0);
  release();
  assert(stopped);
  assertEquals(values.size, 0);
});

/**
 * The layer's markup for a docked chat on a screen with no board, in a window that grants `room`.
 */
function dockedMarkup(room: number): string {
  chatStore.reset();
  chatStore.apply({ kind: "screen", screen: "plain" });
  chatStore.apply({ kind: "open", shape: "docked" });
  try {
    return renderToStaticMarkup(
      <ChatLayer frame={null} dock={{ reserve: () => 0, release: NOTHING }} room={room} />,
    );
  } finally {
    chatStore.reset();
  }
}

Deno.test("the docked layer draws no wider than the room: room 0 draws nothing, a cut room cuts the column and its edge (#3512)", () => {
  const none = dockedMarkup(0);
  assertStringIncludes(none, ";width:0;");
  assertFalse(none.includes(`;width:${DOCK_WIDTH_DEFAULT}px;`));
  assertStringIncludes(none, 'aria-valuenow="0"');
  const cut = dockedMarkup(294);
  assertStringIncludes(cut, ";width:294px;");
  assertStringIncludes(cut, 'aria-valuenow="294"');
  const roomy = dockedMarkup(560);
  assertStringIncludes(roomy, `;width:${DOCK_WIDTH_DEFAULT}px;`);
  // A room that is no number draws no column, as no room does.
  assertStringIncludes(dockedMarkup(Number.NaN), ";width:0;");
});
