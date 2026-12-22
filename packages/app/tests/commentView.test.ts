/**
 * @module
 * How a person sees comments on their device (#209): whether the pins are drawn and whether
 * resolved threads are shown, kept in the page's storage. Hostile: corrupt, oversized and
 * wrongly typed values, prototype words, and a storage that throws.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import {
  COMMENT_VIEW_DEFAULT,
  COMMENT_VIEW_KEY,
  readCommentView,
  writeCommentView,
} from "../src/commentView.ts";
import type { DeviceStorage } from "../src/deviceStorage.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A page storage held in a map.
 */
function memory(): DeviceStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

Deno.test("comment view: pins shown and resolved hidden until chosen, then kept", () => {
  const storage = memory();
  assertEquals(readCommentView(storage), { shown: true, resolved: false });
  assertEquals(readCommentView(null), COMMENT_VIEW_DEFAULT);
  writeCommentView({ shown: false, resolved: true }, storage);
  assertEquals(readCommentView(storage), { shown: false, resolved: true });
  writeCommentView({ shown: true, resolved: false }, storage);
  assertEquals(storage.values.get(COMMENT_VIEW_KEY), '{"shown":true,"resolved":false}');
});

Deno.test("comment view: a field left out is its default, an unknown one reads as none", () => {
  const storage = memory();
  storage.setItem(COMMENT_VIEW_KEY, '{"resolved":true}');
  assertEquals(readCommentView(storage), { shown: true, resolved: true });
  // A field this build does not know reads as the defaults, never as half a view.
  storage.setItem(COMMENT_VIEW_KEY, '{"shown":false,"sort":"oldest"}');
  assertEquals(readCommentView(storage), COMMENT_VIEW_DEFAULT);
});

Deno.test("comment view: hostile: corrupt, oversized, wrong types and prototype words", async () => {
  const storage = memory();
  for (
    const raw of [
      "not json",
      "",
      "null",
      "[]",
      '"shown"',
      '{"shown":"yes"}',
      '{"shown":1,"resolved":0}',
      `{"shown":false,"pad":"${"x".repeat(400)}"}`,
    ]
  ) {
    storage.setItem(COMMENT_VIEW_KEY, raw);
    assertEquals(readCommentView(storage), COMMENT_VIEW_DEFAULT, raw);
  }
  storage.setItem(COMMENT_VIEW_KEY, '{"__proto__":{"polluted":true},"shown":false}');
  await expectPrototypeUntouched(() => readCommentView(storage));
});

Deno.test("comment view: a storage that throws loses the choice and nothing else", () => {
  const broken: DeviceStorage = {
    getItem: () => {
      throw new DOMException("denied", "SecurityError");
    },
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  assertEquals(readCommentView(broken), COMMENT_VIEW_DEFAULT);
  writeCommentView({ shown: false, resolved: true }, broken);
  // Text that is not JSON reads as the default too.
  const garbled: DeviceStorage = { getItem: () => "{not json", setItem: () => {} };
  assertEquals(readCommentView(garbled), COMMENT_VIEW_DEFAULT);
});

Deno.test("comment view: a storage that fails for a reason that is not a refusal is thrown on", () => {
  const buggy: DeviceStorage = {
    getItem: () => {
      throw new TypeError("a bug in the page");
    },
    setItem: () => {
      throw new RangeError("a bug in the page");
    },
  };
  assertThrows(() => readCommentView(buggy), TypeError);
  assertThrows(() => writeCommentView({ shown: true, resolved: false }, buggy), RangeError);
});

Deno.test("commands: the Comment tool shows hidden pins, and another tool leaves them", () => {
  // Picking the Comment tool with the pins hidden shows them first (#209).
  const hidden = recordingPort({ commentsShown: false });
  new PageCommands(hidden.port).run("app.tool.set", { tool: "comment" });
  assertEquals(hidden.log, ["comments shown", "tool comment"]);
  // Another tool leaves the pins as they are, and shown pins are not shown again.
  const other = recordingPort({ commentsShown: false });
  new PageCommands(other.port).run("app.tool.set", { tool: "sticky" });
  assertEquals(other.log, ["tool sticky"]);
  const shown = recordingPort({ commentsShown: true });
  new PageCommands(shown.port).run("app.tool.set", { tool: "comment" });
  assertEquals(shown.log, ["tool comment"]);
});
