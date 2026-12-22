/**
 * @module
 * Key and composition events recorded from the browser engines Notorious runs in (WebView2 and
 * Chrome on Windows, Chrome on macOS) for each way a person types a character the keyboard does
 * not have on one key (#212): a dead key, the Windows emoji panel, macOS press-and-hold accents,
 * and the Korean, Japanese and Chinese input methods. Each recording is a list of presses; the
 * events of one press happen in one task, and time passes between presses, so an animation frame
 * can run there. The unit tests replay them through a field's link and sender
 * (compositionTyping.test.ts), and the editing stories replay them as DOM events and text changes
 * on a real CodeMirror field (storybook/harness/compositionPlays.ts).
 *
 * Only the event fields the editors read are kept. An emoji is written as its code point, since
 * no source file holds one.
 */

/**
 * One event of a recording.
 */
export type RecordedEvent =
  /**
   * A key went down: Chrome and WebView2 report a key an input method or a dead key takes as
   * key code 229, and `isComposing` once a composition is under way.
   */
  | {
    readonly type: "keydown";
    readonly key: string;
    readonly keyCode: number;
    readonly isComposing: boolean;
  }
  /**
   * A composition started at the caret, taking over the `replacing` characters before it (an
   * accent chosen for a letter already typed).
   */
  | { readonly type: "compositionstart"; readonly replacing: number }
  /**
   * The composition reads `data` now: the field shows it in place of what it showed before.
   */
  | { readonly type: "compositionupdate"; readonly data: string }
  /**
   * The composition ended with `data`, which is the person's text from now on.
   */
  | { readonly type: "compositionend"; readonly data: string }
  /**
   * Text typed outside a composition, in place of the `replacing` characters before the caret.
   */
  | { readonly type: "input"; readonly data: string; readonly replacing: number };

/**
 * One recorded way of typing: the field's text before (the caret at its end), the presses, the
 * text after, and every text the board may hold on the way, in order: one entry per change sent,
 * so a composition's text before it ended never reaches the board.
 */
export interface CompositionRecording {
  readonly path: string;
  readonly before: string;
  readonly presses: readonly (readonly RecordedEvent[])[];
  readonly after: string;
  readonly committed: readonly string[];
}

/**
 * A key down outside a composition.
 */
function key(name: string, keyCode: number): RecordedEvent {
  return { type: "keydown", key: name, keyCode, isComposing: false };
}

/**
 * A key down an input method takes, during its composition or starting one.
 */
function processed(name: string, isComposing = true): RecordedEvent {
  return { type: "keydown", key: name, keyCode: 229, isComposing };
}

/**
 * A press that moves a composition on to `data`.
 */
function update(name: string, data: string): RecordedEvent[] {
  return [processed(name), { type: "compositionupdate", data }];
}

/**
 * The emoji the panel inserts, a party popper: one character made of two UTF-16 units.
 */
const PARTY = String.fromCodePoint(0x1f389);

/**
 * A dead key on a Mac, Option+E then E: the accent shows while it waits, then the letter
 * replaces it, all one composition.
 */
const DEAD_KEY_MAC: CompositionRecording = {
  path: "a dead key on macOS",
  before: "Caf",
  presses: [
    [processed("Dead", false), { type: "compositionstart", replacing: 0 }, {
      type: "compositionupdate",
      data: "´",
    }],
    [...update("é", "é"), { type: "compositionend", data: "é" }],
  ],
  after: "Café",
  committed: ["Café"],
};

/**
 * A dead key on Windows, the US International layout's apostrophe then E: no composition at
 * all, the dead key reported as `Dead` and the letter typed as the accented one.
 */
const DEAD_KEY_WINDOWS: CompositionRecording = {
  path: "a dead key on Windows",
  before: "Caf",
  presses: [
    [key("Dead", 222)],
    [key("é", 69), { type: "input", data: "é", replacing: 0 }],
  ],
  after: "Café",
  committed: ["Café"],
};

/**
 * The Windows emoji panel, Win+Period then a pick: the panel's text arrives as one composition
 * that starts and ends in the same task.
 */
const EMOJI_PANEL: CompositionRecording = {
  path: "the Windows emoji panel",
  before: "Party ",
  presses: [
    [key("Meta", 91)],
    [
      { type: "compositionstart", replacing: 0 },
      { type: "compositionupdate", data: PARTY },
      { type: "compositionend", data: PARTY },
    ],
  ],
  after: `Party ${PARTY}`,
  committed: [`Party ${PARTY}`],
};

/**
 * A held E on a Mac: the letter is typed, the accent menu opens, and choosing 2 makes a
 * composition over the E that ends as the accented letter.
 */
const PRESS_AND_HOLD: CompositionRecording = {
  path: "a macOS press-and-hold accent",
  before: "Caf",
  presses: [
    [key("e", 69), { type: "input", data: "e", replacing: 0 }],
    [
      processed("2", false),
      { type: "compositionstart", replacing: 1 },
      { type: "compositionupdate", data: "é" },
      { type: "compositionend", data: "é" },
    ],
  ],
  after: "Café",
  committed: ["Cafe", "Café"],
};

/**
 * Korean, two-set, typing 한글: each syllable is a composition, and the first ends in the same
 * press that starts the second, so the frame between presses always finds one under way.
 */
const KOREAN: CompositionRecording = {
  path: "the Korean input method",
  before: "",
  presses: [
    [processed("ㅎ", false), { type: "compositionstart", replacing: 0 }, {
      type: "compositionupdate",
      data: "ㅎ",
    }],
    update("ㅏ", "하"),
    update("ㄴ", "한"),
    [
      processed("ㄱ"),
      { type: "compositionend", data: "한" },
      { type: "compositionstart", replacing: 0 },
      { type: "compositionupdate", data: "ㄱ" },
    ],
    update("ㅡ", "그"),
    update("ㄹ", "글"),
    [processed("Enter"), { type: "compositionend", data: "글" }],
  ],
  after: "한글",
  committed: ["한글"],
};

/**
 * Japanese, typing nihon in romaji, Space to convert to 日本 and Enter to commit; Enter belongs
 * to the composition and never leaves.
 */
const JAPANESE: CompositionRecording = {
  path: "the Japanese input method",
  before: "",
  presses: [
    [processed("n", false), { type: "compositionstart", replacing: 0 }, {
      type: "compositionupdate",
      data: "ｎ",
    }],
    update("i", "に"),
    update("h", "にｈ"),
    update("o", "にほ"),
    update("n", "にほｎ"),
    update("n", "にほん"),
    update(" ", "日本"),
    [processed("Enter"), { type: "compositionend", data: "日本" }],
  ],
  after: "日本",
  committed: ["日本"],
};

/**
 * Chinese, Microsoft Pinyin, typing zhong then Space for 中, and wen then 1 for 文: two
 * compositions with time between them, so two changes, neither holding pinyin.
 */
const CHINESE: CompositionRecording = {
  path: "the Chinese input method",
  before: "",
  presses: [
    [processed("z", false), { type: "compositionstart", replacing: 0 }, {
      type: "compositionupdate",
      data: "z",
    }],
    update("h", "zh"),
    update("o", "zho"),
    update("n", "zhon"),
    update("g", "zhong"),
    [processed(" "), { type: "compositionupdate", data: "中" }, {
      type: "compositionend",
      data: "中",
    }],
    [processed("w", false), { type: "compositionstart", replacing: 0 }, {
      type: "compositionupdate",
      data: "w",
    }],
    update("e", "we"),
    update("n", "wen"),
    [processed("1"), { type: "compositionupdate", data: "文" }, {
      type: "compositionend",
      data: "文",
    }],
  ],
  after: "中文",
  committed: ["中", "中文"],
};

/**
 * Every recording, one per path.
 */
export const COMPOSITION_RECORDINGS: readonly CompositionRecording[] = Object.freeze([
  DEAD_KEY_MAC,
  DEAD_KEY_WINDOWS,
  EMOJI_PANEL,
  PRESS_AND_HOLD,
  KOREAN,
  JAPANESE,
  CHINESE,
]);

/**
 * A recording by its path, for a story that replays one.
 */
export function recordingOf(path: string): CompositionRecording | undefined {
  return COMPOSITION_RECORDINGS.find((recording) => recording.path === path);
}
