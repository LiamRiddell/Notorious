/**
 * @module
 * The reports an open board makes of the person at it (ADR-0719): opened once, input at most every
 * 30 s however much there is, left once, nothing while the plugin is off, nothing after it closed,
 * and a core that refuses or is gone leaves the board as it was.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { type BoardPartHost, type BoardSnapshot, BridgeError } from "@notorious/app/plugin";
import { HISTORY_PAGE } from "../src/historyPage.ts";
import { LOOK_SEND_MS, LookKeeper } from "../src/lookKeeper.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const INPUTS = ["pointermove", "pointerdown", "wheel", "keydown"];

/**
 * A window that counts who listens to it.
 */
class CountedWindow extends EventTarget {
  listening = 0;

  override addEventListener(...given: Parameters<EventTarget["addEventListener"]>): void {
    this.listening++;
    super.addEventListener(...given);
  }

  override removeEventListener(...given: Parameters<EventTarget["removeEventListener"]>): void {
    this.listening--;
    super.removeEventListener(...given);
  }
}

/**
 * One open board whose reports are written down, on a window and a clock the test moves.
 */
class OpenBoard {
  readonly sent: string[] = [];
  readonly window = new CountedWindow();
  now = 1_000_000;
  on = true;
  answer: () => Promise<unknown> = () => Promise.resolve({ since: null });
  readonly keeper = new LookKeeper(
    { board: () => BOARD, request: requestTo((sign) => this.sent.push(sign), () => this.answer()) },
    { window: this.window, now: () => this.now, isOn: () => this.on },
  );

  does(...names: string[]): void {
    for (const name of names) this.window.dispatchEvent(new Event(name));
  }
}

/**
 * A board's way to the core that only takes the look command, for this board.
 */
function requestTo(
  heard: (sign: string) => void,
  answer: () => Promise<unknown>,
): NonNullable<BoardPartHost["request"]> {
  return async (command, input, schema) => {
    assertEquals([command, input["board"]], ["app.history.look", BOARD]);
    heard(String(input["sign"]));
    const read = check(schema, await answer());
    if (!read.ok) throw new BridgeError(read.problem.message);
    return read.value;
  };
}

Deno.test("look keeper: a loaded board is reported as opened once, however often it loads again", () => {
  const board = new OpenBoard();
  assertEquals(board.sent, [], "nothing before the board is there to see");
  board.does(...INPUTS);
  assertEquals(board.sent, [], "input on a board still loading is no look at it");
  board.keeper.loaded();
  board.keeper.loaded();
  assertEquals(board.sent, ["open"]);
  board.keeper.close();
});

Deno.test("look keeper: a thousand pointer moves within 30 s send nothing, and the next one after does", () => {
  const board = new OpenBoard();
  board.keeper.loaded();
  for (let move = 0; move < 1_000; move++) board.does("pointermove");
  board.now += LOOK_SEND_MS - 1;
  board.does(...INPUTS);
  assertEquals(board.sent, ["open"]);
  board.now += 1;
  board.does(...INPUTS);
  assertEquals(board.sent, ["open", "input"], "one report, whatever else is used at that moment");
  board.keeper.close();
});

for (const name of INPUTS) {
  Deno.test(`look keeper: ${name} anywhere in the window is a sign of a person`, () => {
    const board = new OpenBoard();
    board.keeper.loaded();
    board.now += LOOK_SEND_MS;
    board.does(name);
    assertEquals(board.sent, ["open", "input"]);
    board.keeper.close();
  });
}

Deno.test("look keeper: a clock set back makes the next input due", () => {
  const board = new OpenBoard();
  board.keeper.loaded();
  board.now -= 3_600_000;
  board.does("keydown");
  board.does("keydown");
  assertEquals(board.sent, ["open", "input"]);
  board.keeper.close();
});

Deno.test("look keeper: leaving is reported once, and a closed board hears nothing more", () => {
  const board = new OpenBoard();
  board.keeper.loaded();
  board.does("pagehide");
  board.keeper.close();
  assertEquals(board.sent, ["open", "leave"]);
  assertEquals(board.window.listening, 0, "every listener is gone");
  board.now += LOOK_SEND_MS;
  board.does(...INPUTS, "pagehide");
  assertEquals(board.sent, ["open", "leave"]);
});

Deno.test("look keeper: a page that comes back after it went reports the person again", () => {
  const board = new OpenBoard();
  board.keeper.loaded();
  board.does("pagehide");
  board.now += LOOK_SEND_MS;
  board.does("pointermove");
  board.keeper.close();
  assertEquals(board.sent, ["open", "leave", "input", "leave"]);
});

Deno.test("look keeper: a board closed before it loaded was never looked at", () => {
  const board = new OpenBoard();
  board.keeper.close();
  assertEquals(board.sent, []);
  assertEquals(board.window.listening, 0);
});

Deno.test("look keeper: with the plugin off nothing is sent, and turned on the next input is", () => {
  const board = new OpenBoard();
  board.on = false;
  board.keeper.loaded();
  board.now += LOOK_SEND_MS;
  board.does("pointermove", "pagehide");
  assertEquals(board.sent, []);
  board.on = true;
  board.now += LOOK_SEND_MS;
  board.does("pointermove");
  board.on = false;
  board.keeper.close();
  assertEquals(board.sent, ["input"]);
});

Deno.test("look keeper: a core that refuses or is gone costs nothing, and the next input tries again", async () => {
  const board = new OpenBoard();
  board.answer = () => Promise.reject(new BridgeError("the core is gone"));
  board.keeper.loaded();
  await settled();
  board.now += LOOK_SEND_MS;
  board.does("pointermove");
  await settled();
  assertEquals(board.sent, ["open", "input"]);
  board.keeper.close();
  await settled();
});

/**
 * A board with nothing on it, as the core sends it.
 */
const EMPTY_BOARD: BoardSnapshot = {
  board: BOARD,
  seq: 1,
  blocks: [],
  connectors: [],
  locks: [],
  presence: [],
  session: "s1",
  results: [],
};

Deno.test("look keeper: the part the history page makes hears the app's own window", () => {
  const sent: string[] = [];
  // Only the board and the request matter here; the rest is what a board with nothing on it says.
  const host: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => BOARD,
    blocks: () => [],
    selection: () => [],
    say: () => {},
    call: () => new Promise<never>(() => {}),
    request: requestTo((sign) => sent.push(sign), () => Promise.resolve({ since: null })),
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  };
  // The part listens to this process's own global, as it does to the window in the app.
  const part = HISTORY_PAGE.boardPart?.(host);
  assert(part !== undefined, "the history page has a board part");
  part.loaded?.(EMPTY_BOARD);
  globalThis.dispatchEvent(new Event("pagehide"));
  assertEquals(sent, ["open", "leave"]);
  part.close();
  assertEquals(sent, ["open", "leave"], "a page that went has nothing more to report");
});

/**
 * Lets every answer already on its way arrive.
 */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
