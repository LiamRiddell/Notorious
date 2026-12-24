/**
 * Board messages carry their kind from the place that sends them: plain text is neutral and is
 * announced politely, a failure is danger with its alert icon and is announced at once.
 */
import "#every-plugin-model";
import "#sticky-page";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardToast } from "../src/boardScreen/boardScreenChrome.tsx";
import { failure, messageText, messageTone } from "../src/boardMessage.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { addFromKeyboard } from "../src/keyboardAdd.ts";

const QUIET = { notice: null, refusal: null, undo: 0, onUndo: () => {} };

Deno.test("board message: plain text is neutral and a failure is danger, words unchanged", () => {
  assertEquals(messageTone("Sticky note added"), "neutral");
  assertEquals(messageTone(failure("The link could not be copied")), "danger");
  assertEquals(messageText("Sticky note added"), "Sticky note added");
  assertEquals(
    messageText(failure("The link could not be copied")),
    "The link could not be copied",
  );
});

Deno.test("board message: the kind is not guessed from the words, however hostile", () => {
  for (const words of ["Could not save", "", "constructor", "<b>failed</b>", "failure"]) {
    assertEquals(messageTone(words), "neutral", words);
    assertEquals(messageTone(failure(words)), "danger", words);
  }
});

Deno.test("board store: say keeps the tone, defaults to neutral and clears with null", () => {
  const { say } = useBoardStore.getState();
  say("Copied");
  assertEquals(useBoardStore.getState().messageTone, "neutral");
  say(failure("Could not copy"));
  assertEquals(useBoardStore.getState().message, "Could not copy");
  assertEquals(useBoardStore.getState().messageTone, "danger");
  say("Copied again");
  assertEquals(useBoardStore.getState().messageTone, "neutral");
  say(null);
  assertEquals(useBoardStore.getState().message, null);
  assertEquals(useBoardStore.getState().messageTone, "neutral");
});

Deno.test("board toast: neutral is a polite status with no alert icon, a failure is an alert, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const plain = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardToast {...QUIET} message="Sticky note added" messageTone="neutral" />
      </div>,
    );
    assertStringIncludes(plain, 'data-tone="neutral"');
    assertStringIncludes(plain, 'role="status"');
    assert(!plain.includes('role="alert"'));
    const failed = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardToast {...QUIET} message="The link could not be copied" messageTone="danger" />
      </div>,
    );
    assertStringIncludes(failed, 'data-tone="danger"');
    assertStringIncludes(failed, 'role="alert"');
    assert(failed.length > plain.length, "the failure draws its alert icon");
  }
});

Deno.test("board toast: with no tone given the message is neutral", () => {
  const html = renderToStaticMarkup(<BoardToast {...QUIET} message="Done" />);
  assertStringIncludes(html, 'data-tone="neutral"');
});

Deno.test("keyboard add: 'Sticky note added' is sent as plain, neutral text", () => {
  const said: unknown[] = [];
  addFromKeyboard({
    tool: "sticky",
    selection: [],
    connectorSelection: [],
    addBlock: () => {},
    say: (message) => void said.push(message),
  });
  assertEquals(said.length, 1);
  assertEquals(typeof said[0], "string");
});

Deno.test("board message: a failure shortens a home folder as the log does, on every system (#3933)", () => {
  for (
    const [words, shortened] of [
      [
        "Could not save C:\\Users\\Sam Lee\\Notes\\a.chg: access denied",
        "Could not save ~\\Notes\\a.chg: access denied",
      ],
      ["Could not save c:/USERS/Sam Lee\\Notes/a.chg", "Could not save ~\\Notes/a.chg"],
      ["Could not save /Users/Mary Ann/Notes/a.chg", "Could not save ~/Notes/a.chg"],
      ["Could not save /home/sam/Notes/a.chg", "Could not save ~/Notes/a.chg"],
      ["The folder C:\\Users\\sam does not exist", "The folder ~ does not exist"],
      ["Could not save /srv/home/x", "Could not save /srv/home/x"],
    ] as const
  ) {
    assertEquals(messageText(failure(words)), shortened);
  }
});

Deno.test("board message: a failure never names the person's home folder", () => {
  const windows = failure("Could not save C:\\Users\\Sam Lee\\Documents\\vault: access denied");
  assertEquals(messageText(windows), "Could not save ~\\Documents\\vault: access denied");
  assertEquals(`${windows}`, "Could not save ~\\Documents\\vault: access denied");
  assertEquals(messageText(failure("No room at /Users/sam/vault")), "No room at ~/vault");
  assertEquals(messageText(failure("No room at /home/sam/vault")), "No room at ~/vault");
  // Words with no home folder, and a folder that only looks like one, are left alone.
  assertEquals(
    messageText(failure("The link could not be copied")),
    "The link could not be copied",
  );
  assertEquals(messageText(failure("/srv/home/x and /opt/app")), "/srv/home/x and /opt/app");
  assertEquals(messageText(failure("")), "");
});
