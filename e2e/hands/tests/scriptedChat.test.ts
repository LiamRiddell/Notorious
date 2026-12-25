/**
 * The chat whose model answers what a scenario says (#4286). A real turn runs here without a page,
 * so what the page's own verbs press is proved by the scenario that uses them.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { eventually } from "#test-kit";
import { ScenarioError } from "../../runner/gherkin.ts";
import type { HandsPlace } from "../../runner/hands.ts";
import { World } from "../../runner/world.ts";
import { ScriptedChat } from "../scriptedChat.ts";

/**
 * Asks the built-in agent on the scenario's board, its changes needing nobody's leave.
 */
class Asking {
  constructor(private readonly place: HandsPlace) {}

  async answerTo(question: string): Promise<{ ok: boolean; text: string }> {
    const { board } = this.place.world;
    const answer = await this.place.core().askAgent({ question, board, ids: [], ask: false });
    return { ok: answer.ok, text: answer.text };
  }
}

Deno.test("scripted chat: a turn runs the change it was given once, and only says Done after it", async () => {
  const world = await World.start();
  try {
    const chat = world.hands(ScriptedChat);
    const asking = world.hands(Asking);
    await chat.isSetUp();
    await world.makeBoard("Trip");
    const block = (text: string) => ({ kind: "sticky", x: 0, y: 0, w: 200, h: 200, text });
    const texts = async () => (await world.boardNow()).blocks.map((one) => one.text);

    // Nothing was scripted, so nothing changes.
    assertEquals(await asking.answerTo("Hello"), { ok: true, text: "Done." });
    assertEquals(await texts(), []);

    chat.willRun("board.block.add", { block: { id: world.newBlockId(), ...block("Pack") } });
    assertEquals(await asking.answerTo("Add a sticky"), { ok: true, text: "Done." });
    await eventually(async () => (await texts()).length === 1, "the sticky landing");
    assertEquals(await texts(), ["Pack"]);

    // The script is used up, so a second question runs nothing again.
    assertEquals(await asking.answerTo("And again"), { ok: true, text: "Done." });
    assertEquals(await texts(), ["Pack"]);
  } finally {
    await world.close();
  }
});

Deno.test("scripted chat: a change scripted before there is a board is refused", async () => {
  const world = await World.start();
  try {
    const chat = world.hands(ScriptedChat);
    await assertRejects(
      () => Promise.resolve().then(() => chat.willRun("board.block.remove", { id: "x" })),
      ScenarioError,
      "no board yet",
    );
    await assertRejects(() => chat.asksAndAllows("Delete it"), ScenarioError);
    await assertRejects(() => chat.undoesTurn(), ScenarioError);
  } finally {
    await world.close();
  }
});
