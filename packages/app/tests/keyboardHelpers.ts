/**
 * @module
 * Pressing keys on a recording board in the keyboard tests: a press goes through the app's own
 * dispatcher (`dispatchKey`), key map, scope rules and command runner, exactly as a key on the
 * page does, with the focus on the board.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import type { KeyPlatform } from "@notorious/commands";
import { boardShortcuts } from "../src/keyboard/boardKeys.ts";
import { type KeyPress, readPress } from "../src/keyboard/keyPress.ts";
import { dispatchKey } from "../src/keyboard/shortcutDispatcher.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { type PortState, type RecordingPort, recordingPort } from "./recordingPort.ts";

/**
 * A key press with no modifiers unless given.
 */
export const keyPress = (key: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...modifiers,
});

/**
 * A board to press keys on: its recording port, and `press`, which answers what the dispatcher
 * said ("handled" or "ignored").
 */
export interface KeyBoard extends RecordingPort {
  /**
   * Presses a key, read from what the page would hand over as an event, whatever its fields.
   */
  press(key: unknown, modifiers?: object): string;
  /**
   * Whether "Single-key shortcuts" is on (it is unless a test turns it off).
   */
  singleKeys: boolean;
}

/**
 * A board that starts from `start`, on `platform`.
 */
export function keyBoard(start: PortState = {}, platform: KeyPlatform = "windows"): KeyBoard {
  const recording = recordingPort(start);
  const commands = new PageCommands(recording.port);
  const board: KeyBoard = {
    ...recording,
    singleKeys: true,
    press: (key, modifiers = {}) =>
      dispatchKey(readPress({ ...keyPress(""), key, ...modifiers }), null, host),
  };
  const host = {
    ...boardShortcuts(recording.port, commands, {
      singleKeys: () => board.singleKeys,
      say: (message: BoardMessage) => void recording.log.push(`say ${messageText(message)}`),
    }),
    platform,
  };
  return board;
}
