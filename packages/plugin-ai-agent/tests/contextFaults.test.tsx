/**
 * @module
 * Fault injection for the composer's context (agent chat step 5, ADR-0319): a board part that
 * throws while the chat reads its blocks, a vault that is gone, and a board that vanishes leave the
 * composer drawn with its field and the chips that are still true, and hand the failure to the
 * watchdog. Nothing here may blank the composer.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore, useBoardStore } from "@notorious/app/plugin";
import { registerChatBoard } from "../src/chatBoards.ts";
import { deriveContext } from "../src/chatContext.ts";
import { INITIAL_CONTEXT } from "../src/chatContextState.ts";
import { KNOWN_KINDS, readContextInput } from "../src/chatContextSource.ts";
import { Composer } from "../src/composer.tsx";

const NOTHING = () => {};

/**
 * The composer for what the window reads now.
 */
function drawn(): string {
  const input = readContextInput();
  const derived = deriveContext(input, INITIAL_CONTEXT, KNOWN_KINDS);
  return renderToStaticMarkup(
    <Composer
      bar={false}
      compact={false}
      draft="half a thought"
      onDraft={NOTHING}
      onFocusField={NOTHING}
      onSend={NOTHING}
      onStop={NOTHING}
      busy={false}
      refusal={null}
      derived={derived}
      input={input}
      chips={derived.chips}
      onRun={NOTHING}
      onRefresh={NOTHING}
    />,
  );
}

Deno.test("a board part that throws leaves the composer up with its draft, and the watchdog hears of it", () => {
  const heard: unknown[] = [];
  const listen = (event: Event) => {
    event.preventDefault();
    heard.push(event);
  };
  globalThis.addEventListener("error", listen);
  const before = {
    app: useAppStore.getState().app,
    board: useAppStore.getState().board,
    selection: useBoardStore.getState().selection,
  };
  try {
    useAppStore.setState({
      app: {
        vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\Vaults\V" },
        entries: [
          { id: "2@1", kind: "board", name: "Lisbon", parent: null, index: 0, documentId: "b-one" },
        ],
        recent: [],
        defaultLocation: "C:\Vaults",
        person: "Sam",
        agentEndpoint: null,
        version: "0.3.0",
      },
      board: {
        id: "2@1",
        kind: "board",
        name: "Lisbon",
        parent: null,
        index: 0,
        documentId: "b-one",
      },
    });
    useBoardStore.setState({ selection: ["a", "b"] });
    const leave = registerChatBoard({
      board: () => "b-one",
      blocks: () => {
        throw new Error("the board part broke");
      },
    });
    try {
      const html = drawn();
      assertStringIncludes(html, "half a thought");
      assertStringIncludes(html, "<textarea");
      assertEquals(heard.length >= 1, true);
    } finally {
      leave();
    }
    // The board is gone altogether: the vault's chip is left, and the composer still draws.
    useAppStore.setState({ board: null });
    assertStringIncludes(drawn(), "half a thought");
    // No vault either: no chips, and still a field.
    useAppStore.setState({ app: null });
    const html = drawn();
    assert(html.includes("<textarea"));
  } finally {
    globalThis.removeEventListener("error", listen);
    useAppStore.setState({ app: before.app, board: before.board });
    useBoardStore.setState({ selection: before.selection });
  }
});
