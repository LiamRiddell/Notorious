import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type DialogPost, handleDialogMessage, MAX_START_FOLDER, readShowPath } from "../module.ts";
import { ownField } from "@notorious/validation";

/**
 * Sends one message to a worker that records what it was asked to show, and answers what was
 * posted and asked.
 */
function send(
  data: unknown,
  show: (path: string) => boolean = () => true,
): { replies: DialogPost[]; shown: string[] } {
  const replies: DialogPost[] = [];
  const shown: string[] = [];
  handleDialogMessage(data, (reply) => replies.push(reply), {
    choose: () => null,
    show: (path) => {
      shown.push(path);
      return show(path);
    },
  });
  return { replies, shown };
}

Deno.test("dialog.show opens Explorer on an absolute path and says whether it was found", () => {
  const sent = send({ type: "dialog.show", id: 2, path: "C:\\Vaults\\My vault" });
  assertEquals(sent.shown, ["C:\\Vaults\\My vault"]);
  assertEquals(sent.replies, [{ type: "dialog.reply", id: 2, value: { shown: true } }]);
  const gone = send({ type: "dialog.show", id: 3, path: "D:/Gone" }, () => false);
  assertEquals(ownField(gone.replies[0], "value"), { shown: false });
  assertEquals(send({ type: "dialog.show", id: 4, path: "\\\\server\\share\\vault" }).shown, [
    "\\\\server\\share\\vault",
  ]);
});

Deno.test("dialog.show refuses anything that is not a plain absolute path, before Windows", () => {
  // Relative and rooted paths, control characters, wildcards, oversize text and non-text.
  const paths: unknown[] = [
    "",
    "relative\\folder",
    "..\\..\\Windows",
    "\\Windows",
    "C:",
    "C:\\a\0b",
    "C:\\a\nb",
    "C:\\*",
    "C:\\a?b",
    'C:\\"quoted"',
    "C:\\a<b>",
    "C:\\a|b",
    "C".repeat(MAX_START_FOLDER + 1),
    3,
    null,
    { toString: () => "C:\\" },
    ...PROTOTYPE_WORDS,
  ];
  for (const path of paths) {
    const sent = send({ type: "dialog.show", id: 1, path });
    assertEquals(sent.shown, [], String(path).slice(0, 40));
    assertEquals(sent.replies[0]?.type, "error");
  }
  assertEquals(send({ type: "dialog.show", path: "C:\\" }).replies[0]?.type, "error");
});

Deno.test("a worker that only chooses folders never shows anything", () => {
  const replies: DialogPost[] = [];
  handleDialogMessage(
    { type: "dialog.show", id: 9, path: "C:\\" },
    (reply) => replies.push(reply),
    () => null,
  );
  assertEquals(ownField(replies[0], "value"), { shown: false });
});

Deno.test("a failure in Explorer is answered as an error naming it, never thrown", () => {
  const sent = send({ type: "dialog.show", id: 5, path: "C:\\" }, () => {
    throw new Error("opening File Explorer failed");
  });
  assertEquals(sent.replies[0]?.type, "error");
  assertEquals(ownField(sent.replies[0], "message"), "opening File Explorer failed");
});

Deno.test("readShowPath reads the path alone", () => {
  assertEquals(
    readShowPath({ path: "E:\\Exports\\Japan trip 2027" }),
    "E:\\Exports\\Japan trip 2027",
  );
});
