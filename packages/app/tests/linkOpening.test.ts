/**
 * @module
 * Opening a link and what is said when it cannot be opened (ADR-0676): a press never ends in
 * silence. The core's answer that the system declined, or a refusal because the host has no
 * library to ask, is told in plain words with Copy address; a failure of the page's own is not
 * dressed as that. Hostile: addresses that are shaped like commands, oversized, or prototype
 * words are only text to copy.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BridgeError } from "../src/bridge.ts";
import { type ClipboardWriter } from "../src/clipboardText.ts";
import { translate } from "../src/language.ts";
import {
  copyAddress,
  copyAddressAction,
  MAX_SPELLED_ADDRESS,
  openAddress,
  sayUnopenedLink,
  sayUpdateRefusal,
  spelledAddress,
  unopenedWords,
} from "../src/linkOpening.ts";
import { useNavStore } from "../src/navStore.ts";
import { check, type Schema } from "@notorious/validation";

/**
 * A bridge whose `app.link.open` replies `reply` as the core would, read through the schema the
 * caller gives, or throws it when it is an error, recording the addresses it was asked to open.
 */
function bridgeAnswering(reply: unknown) {
  const asked: string[] = [];
  const bridge = {
    command: <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ): Promise<Answer> => {
      assertEquals(command, "app.link.open");
      asked.push(String(input["href"]));
      if (reply instanceof Error) return Promise.reject(reply);
      const read = check(answer, reply);
      if (!read.ok) {
        return Promise.reject(new BridgeError("the core answered with something unreadable"));
      }
      return Promise.resolve(read.value);
    },
  };
  return { bridge, asked };
}

/**
 * A clipboard that takes the text and keeps it, or refuses it as a webview denying access does.
 */
function clipboard(refusing = false): { writer: ClipboardWriter; kept: string[] } {
  const kept: string[] = [];
  const writer: ClipboardWriter = {
    writeText: (text) =>
      refusing
        ? Promise.reject(new DOMException("denied", "NotAllowedError"))
        : Promise.resolve().then(() => void kept.push(text)),
  };
  return { writer, kept };
}

Deno.test("openAddress: opened is true, and the system declining is false", async () => {
  const opened = bridgeAnswering({ shown: true });
  assertEquals(await openAddress(opened.bridge, "https://example.com/"), true);
  assertEquals(opened.asked, ["https://example.com/"]);
  assertEquals(await openAddress(bridgeAnswering({ shown: false }).bridge, "mailto:a@b.co"), false);
});

Deno.test("openAddress: a core that refuses or does not answer is false, never a throw", async () => {
  for (
    const failure of [
      new BridgeError("links can't be opened from here"),
      new BridgeError("the core did not answer", undefined, { cause: new Error("gone") }),
      // An answer that does not read is the core's failure too.
      { shown: "yes" },
      {},
      null,
    ]
  ) {
    assertEquals(await openAddress(bridgeAnswering(failure).bridge, "https://a.co/"), false);
  }
});

Deno.test("openAddress: a failure of the page's own is thrown on, to its watchdog", async () => {
  const bug = new TypeError("a bug");
  let thrown: unknown = null;
  try {
    await openAddress(bridgeAnswering(bug).bridge, "https://a.co/");
  } catch (error) {
    thrown = error;
  }
  assertEquals(thrown, bug);
});

Deno.test("spelledAddress: a short address whole, a long one cut with an ellipsis", () => {
  assertEquals(spelledAddress("https://a.co/"), "https://a.co/");
  const long = `https://example.com/${"a".repeat(500)}`;
  const cut = spelledAddress(long);
  assertEquals([...cut].length, MAX_SPELLED_ADDRESS + 1);
  assert(cut.endsWith("\u2026"));
  // Characters outside the basic plane are never cut in half.
  const astral = `https://a.co/${"\u{1F600}".repeat(200)}`;
  assertFalse(spelledAddress(astral).includes("\uFFFD"));
  for (const word of PROTOTYPE_WORDS) assertEquals(spelledAddress(word), word);
});

Deno.test("copyAddress: copied says so, and a refused clipboard gives the address itself", async () => {
  const taking = clipboard();
  assertEquals(
    await copyAddress("https://a.co/?x=1", taking.writer),
    translate("link.addressCopied"),
  );
  assertEquals(taking.kept, ["https://a.co/?x=1"]);
  const refusing = clipboard(true);
  const told = await copyAddress("https://a.co/?x=1", refusing.writer);
  assertStringIncludes(told, "https://a.co/?x=1");
  assertFalse(told.includes(translate("link.addressCopied")));
  // No clipboard at all, as a page with no access: the same, never a throw.
  assertStringIncludes(await copyAddress("https://a.co/", undefined), "https://a.co/");
});

Deno.test("hostile: an address shaped like a command is only text to copy, whole", async () => {
  const taking = clipboard();
  for (
    const address of [
      "https://example.com/a?x=1&y=2;z=$(touch%20/tmp/pwned)%27q%22`id`|cat%3Ex",
      "https://example.com/<script>alert(1)</script>",
      "https://example.com/%00",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(await copyAddress(address, taking.writer), translate("link.addressCopied"));
    assertEquals(taking.kept.at(-1), address);
  }
});

Deno.test("sayUnopenedLink: plain words with Copy address, and pressing it copies and says so", () => {
  useNavStore.getState().setNotice(null);
  sayUnopenedLink("https://example.com/");
  const state = useNavStore.getState();
  assertEquals(state.notice, unopenedWords());
  assertEquals(state.noticeAction?.label, "Copy address");
  // The words say what could not be done and what can be, without a code or a path.
  assertStringIncludes(unopenedWords(), "copy its address");
  state.setNotice(null);
  assertEquals(useNavStore.getState().noticeAction, null, "the action goes with the notice");
});

Deno.test("copyAddressAction: the one action copies the address and hands what to say on", async () => {
  const told: string[] = [];
  const taking = clipboard();
  const action = copyAddressAction("https://example.com/a", (words) => told.push(words));
  assertEquals(action.label, translate("link.copyAddress"));
  // The action writes to the page's own clipboard, which a test run has none of: the address is
  // spelled out instead, so a person is never left without it.
  action.run();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(taking.kept, []);
  assertEquals(told.length, 1);
  assert(
    told[0] === translate("link.addressCopied") || told[0]?.includes("https://example.com/a"),
    told[0],
  );
});

Deno.test("sayUpdateRefusal: a release page the core could not open is told with its address", () => {
  const page = "https://github.com/LiamRiddell/Notorious/releases/tag/v0.36.0";
  useNavStore.getState().setNotice(null);
  sayUpdateRefusal(new BridgeError("The release page could not be opened"), page);
  assertEquals(useNavStore.getState().notice, unopenedWords());
  assertEquals(useNavStore.getState().noticeAction?.label, "Copy address");
});

Deno.test("sayUpdateRefusal: anything else is the refusal's own words, with no address offered", () => {
  const page = "https://github.com/LiamRiddell/Notorious/releases/tag/v0.36.0";
  const unanswered = new BridgeError("the core did not answer", undefined, {
    cause: new Error("gone"),
  });
  for (
    const [error, given] of [
      [unanswered, page],
      [new BridgeError("There is no update to install"), undefined],
      [new BridgeError("There is no update to install"), ""],
      [new Error("a bug"), page],
      ["a string", page],
      [null, page],
    ] as const
  ) {
    useNavStore.getState().setNotice(null);
    sayUpdateRefusal(error, given);
    const state = useNavStore.getState();
    assertEquals(state.noticeAction, null);
    assertFalse(state.notice === unopenedWords(), String(error));
    assert(state.notice !== null && state.notice !== "");
  }
  useNavStore.getState().setNotice(null);
});
