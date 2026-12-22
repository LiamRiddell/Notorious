import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import {
  DIALOG_REPLY,
  type DialogPost,
  type FolderRequest,
  handleDialogMessage,
  MAX_DIALOG_TITLE,
  MAX_START_FOLDER,
  readFolderRequest,
  readOpenUrl,
  readSaveRequest,
  readShowPath,
} from "../module.ts";
import { check, ownField } from "@notorious/validation";

/**
 * Sends one message and answers whether it was taken, what was posted and what was asked of
 * the dialog.
 */
function send(
  data: unknown,
  choose: (request: FolderRequest) => string | null = () => "C:\\Users\\you\\Notes",
): { taken: boolean; replies: DialogPost[]; asked: FolderRequest[] } {
  const replies: DialogPost[] = [];
  const asked: FolderRequest[] = [];
  const taken = handleDialogMessage(
    data,
    (reply) => replies.push(reply),
    (request) => {
      asked.push(request);
      return choose(request);
    },
  );
  return { taken, replies, asked };
}

Deno.test("dialog.folder shows the dialog and answers the chosen folder", () => {
  const sent = send({ type: "dialog.folder", id: 7, title: "Choose a folder", startIn: "C:\\" });
  assertEquals(sent.taken, true);
  assertEquals(sent.asked, [{ title: "Choose a folder", startIn: "C:\\" }]);
  assertEquals(sent.replies, [{
    type: "dialog.reply",
    id: 7,
    value: { folder: "C:\\Users\\you\\Notes" },
  }]);
});

Deno.test("a canceled dialog answers null, and an empty start folder means Windows' own", () => {
  const sent = send({ type: "dialog.folder", id: 1, title: "Choose", startIn: "" }, () => null);
  assertEquals(sent.asked[0]?.startIn, null);
  assertEquals(ownField(sent.replies[0], "value"), { folder: null });
});

Deno.test("other messages are left for the protocol", () => {
  for (
    const data of [null, 3, "dialog.folder", { type: "ping", id: 1 }, { type: "export.write" }]
  ) {
    assertEquals(send(data).taken, false);
  }
});

Deno.test("a malformed request is refused before the dialog is shown", () => {
  const hostile: unknown[] = [
    { type: "dialog.folder", title: "Choose", startIn: null },
    { type: "dialog.folder", id: -1, title: "Choose", startIn: null },
    { type: "dialog.folder", id: 1.5, title: "Choose", startIn: null },
    { type: "dialog.folder", id: 1, title: "", startIn: null },
    { type: "dialog.folder", id: 1, title: "   ", startIn: null },
    { type: "dialog.folder", id: 1, title: "x".repeat(MAX_DIALOG_TITLE + 1), startIn: null },
    { type: "dialog.folder", id: 1, title: { toString: () => "x" }, startIn: null },
    { type: "dialog.folder", id: 1, title: "Choose", startIn: 3 },
    { type: "dialog.folder", id: 1, title: "Choose", startIn: "C:\\\0evil" },
    { type: "dialog.folder", id: 1, title: "Choose", startIn: "C".repeat(MAX_START_FOLDER + 1) },
    { type: "dialog.folder", id: 1, title: "Choose" },
  ];
  for (const data of hostile) {
    const sent = send(data);
    assertEquals(sent.taken, true);
    assertEquals(sent.asked, [], JSON.stringify(data).slice(0, 80));
    assertEquals(sent.replies[0]?.type, "error");
  }
});

Deno.test("a dialog that fails answers an error naming why, never throws", () => {
  const sent = send({ type: "dialog.folder", id: 4, title: "Choose", startIn: null }, () => {
    throw new Error("the folder dialog is not available here");
  });
  assertEquals(sent.replies[0]?.type, "error");
  assertEquals(String(ownField(sent.replies[0], "message")).includes("not available"), true);
});

Deno.test("readFolderRequest keeps prototype names as plain text", () => {
  assertEquals(readFolderRequest({ title: "__proto__", startIn: "constructor" }), {
    title: "__proto__",
    startIn: "constructor",
  });
});

Deno.test("readFolderRequest names the field at fault", () => {
  assertEquals(
    readFolderRequest({ title: " ", startIn: null }),
    `dialog.folder.title: must be text of 1 to ${MAX_DIALOG_TITLE} characters`,
  );
  assertEquals(
    readFolderRequest({ title: "Choose", startIn: "C:\\a\0b" }),
    "dialog.folder.startIn: is not a path",
  );
  assertEquals(readFolderRequest(null), "dialog.folder: must be an object");
  // Edge: a title of exactly the longest length is read.
  const longest = "x".repeat(MAX_DIALOG_TITLE);
  assertEquals(readFolderRequest({ title: longest, startIn: null }), {
    title: longest,
    startIn: null,
  });
});

Deno.test("DIALOG_REPLY reads every answer the worker posts, and nothing else", () => {
  const replies: DialogPost[] = [];
  handleDialogMessage(
    { type: "dialog.folder", id: 1, title: "Choose", startIn: null },
    (reply) => replies.push(reply),
    () => "C:\\Notes",
  );
  handleDialogMessage(
    { type: "dialog.show", id: 2, path: "C:\\" },
    (reply) => replies.push(reply),
    {
      choose: () => null,
      show: () => true,
    },
  );
  for (const reply of replies) assertEquals(check(DIALOG_REPLY, reply).ok, true);
  const hostile: unknown[] = [
    { type: "dialog.reply", id: 1, value: { folder: 7 } },
    { type: "dialog.reply", id: 1, value: { shown: "yes" } },
    { type: "dialog.reply", id: -1, value: { shown: true } },
    { type: "dialog.reply", id: 1, value: { folder: null }, extra: 1 },
    JSON.parse('{"type":"dialog.reply","id":1,"value":{"shown":true},"__proto__":{}}'),
  ];
  for (const value of hostile) assertEquals(check(DIALOG_REPLY, value).ok, false);
});

const SAVE = {
  type: "dialog.save",
  id: 4,
  title: "Export Trip budget",
  startIn: "D:/Exports",
  fileName: "Trip budget.canvas",
  extension: "canvas",
  typeName: "JSON Canvas",
};

Deno.test("dialog.save: a well-formed request is read and shown, and its file comes back", () => {
  assertEquals(readSaveRequest(SAVE), {
    title: "Export Trip budget",
    startIn: "D:/Exports",
    fileName: "Trip budget.canvas",
    extension: "canvas",
    typeName: "JSON Canvas",
  });
  // An empty start folder is Windows' own choice.
  assertEquals(readSaveRequest({ ...SAVE, startIn: "" }), {
    title: "Export Trip budget",
    startIn: null,
    fileName: "Trip budget.canvas",
    extension: "canvas",
    typeName: "JSON Canvas",
  });
  const replies: unknown[] = [];
  const asked: unknown[] = [];
  handleDialogMessage(SAVE, (reply) => replies.push(reply), {
    choose: () => null,
    show: () => false,
    save: (request) => (asked.push(request), "D:/Exports/Trip budget.canvas"),
  });
  assertEquals(asked.length, 1);
  assertEquals(replies, [{
    type: "dialog.reply",
    id: 4,
    value: { file: "D:/Exports/Trip budget.canvas" },
  }]);
});

Deno.test("dialog.save: hostile fields are refused before Windows is asked", () => {
  // Names that climb out or hold a folder, control characters, overlong text, a bad extension,
  // a blank title, a null in the folder, a wrong type and an inherited field: none reaches Windows.
  const bad: Record<string, unknown>[] = [
    { ...SAVE, fileName: "../../Windows/win.ini" },
    { ...SAVE, fileName: "a/b.canvas" },
    { ...SAVE, fileName: "trailing." },
    { ...SAVE, fileName: `bell${String.fromCodePoint(7)}.canvas` },
    { ...SAVE, fileName: "x".repeat(201) },
    { ...SAVE, extension: "exe;rm" },
    { ...SAVE, extension: "" },
    { ...SAVE, title: "   " },
    { ...SAVE, startIn: `C:/${String.fromCodePoint(0)}` },
    { ...SAVE, typeName: 3 },
    { ...SAVE, __proto__: { polluted: true } },
  ];
  for (const message of bad) {
    let shown = 0;
    const replies: unknown[] = [];
    handleDialogMessage(message, (reply) => replies.push(reply), {
      choose: () => null,
      show: () => false,
      save: () => (shown++, "C:/x.canvas"),
    });
    assertEquals(shown, 0, JSON.stringify(message).slice(0, 60));
    assertStringIncludes(JSON.stringify(replies[0]), '"type":"error"');
  }
});

Deno.test("dialog.save: a worker that only chooses folders refuses it honestly", () => {
  const replies: unknown[] = [];
  handleDialogMessage(SAVE, (reply) => replies.push(reply), () => null);
  assertStringIncludes(JSON.stringify(replies[0]), '"type":"error"');
});

Deno.test("a refused request keeps its wire: invalid_message with the field's words, no error", () => {
  const { replies } = send({ type: "dialog.folder", id: 4, title: "", startIn: null });
  assertEquals(replies.length, 1);
  const reply = replies[0];
  assertEquals(Reflect.get(Object(reply), "code"), "invalid_message");
  assertStringIncludes(String(Reflect.get(Object(reply), "message")), "title");
  // The typed error stays on the worker's side; the core reads the same reply it always did.
  assertEquals(Object.hasOwn(Object(reply), "error"), false);
});

Deno.test("readShowPath and readOpenUrl refuse a malformed request with an ArgumentError", () => {
  for (const message of [null, {}, { path: "" }, { path: "relative\file.md" }, "__proto__"]) {
    const error = assertThrows(() => readShowPath(message), ArgumentError);
    assertEquals([error.code, error.part], ["argument.invalid", "shell"]);
  }
  for (const message of [null, { url: "notorious://board/x" }, { url: "javascript:alert(1)" }]) {
    assertThrows(() => readOpenUrl(message), ArgumentError);
  }
});

Deno.test("dialog.open on a worker that opens no links is refused as unsupported, on the same wire", () => {
  const replies: DialogPost[] = [];
  handleDialogMessage({ type: "dialog.open", id: 9, url: "https://example.com/" }, (reply) => {
    replies.push(reply);
  }, { choose: () => null, show: () => false });
  assertEquals(Reflect.get(Object(replies[0]), "code"), "invalid_message");
  assertEquals(Reflect.get(Object(replies[0]), "message"), "this worker does not open links");
});
