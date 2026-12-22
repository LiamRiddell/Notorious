/**
 * @module
 * Opening a link (#226, ADR-0119): `dialog.open` asks Windows to open a web or email address in
 * its default program and answers whether it did; anything else, a block link and `javascript:`
 * included, is refused before Windows is asked, and a worker that cannot open links says so.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type DialogPost, handleDialogMessage, readOpenUrl } from "../module.ts";
import { ownField } from "@notorious/validation";

/**
 * Sends one message to a worker that records what it was asked to open.
 */
function send(
  data: unknown,
  open: ((url: string) => boolean) | null = () => true,
): { replies: DialogPost[]; opened: string[] } {
  const replies: DialogPost[] = [];
  const opened: string[] = [];
  handleDialogMessage(data, (reply) => replies.push(reply), {
    choose: () => null,
    show: () => false,
    ...(open === null ? {} : {
      open: (url: string) => {
        opened.push(url);
        return open(url);
      },
    }),
  });
  return { replies, opened };
}

Deno.test("dialog.open opens a web or email address and says whether Windows did", () => {
  const sent = send({ type: "dialog.open", id: 1, url: "https://example.com/" });
  assertEquals(sent.opened, ["https://example.com/"]);
  assertEquals(ownField(sent.replies[0], "value"), { shown: true });
  const mail = send({ type: "dialog.open", id: 2, url: "mailto:sam@example.com" }, () => false);
  assertEquals(ownField(mail.replies[0], "value"), { shown: false });
  assertEquals(readOpenUrl({ url: "https://example.com/" }), "https://example.com/");
});

Deno.test("hostile: anything but a web or email address never reaches Windows", () => {
  for (
    const url of [
      "javascript:alert(1)",
      "file:///C:/Windows/system32/calc.exe",
      "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1",
      "https://example.com",
      "C:\Windows\notepad.exe",
      "https://exa\u200Bmple.com/",
      "x".repeat(10_000),
      "",
      42,
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const sent = send({ type: "dialog.open", id: 3, url });
    assertEquals(sent.opened, [], String(url).slice(0, 40));
    assertEquals(ownField(sent.replies[0], "type"), "error", String(url).slice(0, 40));
  }
  // A worker that cannot open links refuses by name.
  const none = send({ type: "dialog.open", id: 4, url: "https://example.com/" }, null);
  assertEquals(ownField(none.replies[0], "type"), "error");
});
