/**
 * @module
 * The hands of a scenario about an agent that asks what others changed since a point (#4348): it
 * calls the tool `vault_board_changed_list`, as an agent's app does, and keeps the point and the
 * page it was given.
 */
import { assertEquals } from "@std/assert";
import { CHANGED_LIST_ANSWER } from "@notorious/commands";
import type { BoardPoint, ChangedPage } from "@notorious/protocol";
import type { AgentAnswer } from "../runner/agent.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";

/**
 * The tool that lists what others changed on a board.
 */
const LIST_TOOL = "vault_board_changed_list";

/**
 * Reads the page out of a tool's `answer`. An agent's app may read the answer's data or only its
 * text, so both must say the same.
 */
function pageOf(answer: AgentAnswer): ChangedPage {
  if (answer.refused) {
    throw new ScenarioError("scenario.step.failed", `The agent was refused: ${answer.text}`);
  }
  const { structuredContent, content } = JSON.parse(answer.text);
  const { value } = CHANGED_LIST_ANSWER.read(structuredContent, "answer");
  assertEquals(JSON.parse(content[0].text), structuredContent, "the text and the data differ");
  return value;
}

/**
 * One agent's point, and what it was told changed since.
 */
export class ChangedSince {
  readonly #place: HandsPlace;
  #point: BoardPoint | null = null;

  /**
   * Makes the hands of the scenario at `place`, with no point kept.
   */
  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * The point the agent keeps from its last listing.
   */
  get point(): BoardPoint {
    if (this.#point === null) {
      throw new ScenarioError("scenario.invalid", "The agent has kept no point yet");
    }
    return this.#point;
  }

  /**
   * What the agent was told last. Throws `scenario.step.failed` when it was refused.
   */
  get page(): ChangedPage {
    return pageOf(this.#place.world.agentAnswer);
  }

  /**
   * The agent lists `board` without a point, and keeps the point it is given.
   */
  async keepsPoint(board: string): Promise<void> {
    this.#point = pageOf(await this.#place.world.agentAsks(LIST_TOOL, { board })).point;
  }

  /**
   * The agent lists what others changed on `board` since `point`.
   */
  async lists(board: string, point: BoardPoint = this.point): Promise<void> {
    await this.#place.world.agentAsks(LIST_TOOL, { board, point });
  }

  /**
   * The agent lists `board` with no point to list from, as it does the first time.
   */
  async looksAt(board: string): Promise<AgentAnswer> {
    return await this.#place.world.agentAsks(LIST_TOOL, { board });
  }
}
