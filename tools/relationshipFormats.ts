/**
 * @module
 *
 * The relationship format measurement (#1262): how many tokens an agent spends to read a board's
 * relationships as the JSON `board.block.read` answered before relationship reads, as Mermaid
 * flowchart text and as a compact custom form, on synthetic boards of 100, 1,000 and 10,000
 * blocks; and, since #1274, the text `board.graph.read` itself answers for the whole board at its
 * largest budget (`read`), which is how CHARACTERS_PER_TOKEN, the budget's estimate, is measured.
 * It also writes the 1,000-block board in each format, with twelve relationship questions and
 * their answers, for scoring a model's comprehension of each form.
 *
 * Run it with
 *
 *     deno run -A --no-lock tools/relationshipFormats.ts [--out <folder>]
 *
 * Tokens are counted with Anthropic's count_tokens API when ANTHROPIC_API_KEY is set, and
 * otherwise with the npm package @anthropic-ai/tokenizer. The tokenizer, and the Mermaid parser
 * the Mermaid text is checked with, are loaded only when the measurement runs, so neither is a
 * dependency of the workspace.
 *
 * ```mermaid
 * flowchart LR
 *   SIZES["100, 1,000, 10,000 blocks"] --> BOARD["generateRelationshipBoard"]
 *   BOARD --> JSON["json: board.block.read"]
 *   BOARD --> GRAPH["readGraph"] --> MERMAID["writeMermaid"]
 *   GRAPH --> COMPACT["writeCompact"]
 *   BOARD --> READ["read: board.graph.read, whole board"]
 *   READ --> COUNT
 *   JSON --> COUNT["count tokens"]
 *   MERMAID --> COUNT
 *   COMPACT --> COUNT
 *   GRAPH --> QUESTIONS["relationshipQuestions"]
 * ```
 */
import { join } from "@std/path";
import { graphQuery } from "@notorious/commands";
import { RelationshipKeeper } from "@notorious/model";
import { MAX_RELATIONSHIP_BUDGET } from "@notorious/protocol";
import {
  BOARD_SIZES,
  generateRelationshipBoard,
  type SyntheticBoard,
} from "./relationshipBoards.ts";
import { writeCompact } from "./relationshipCompact.ts";
import { readGraph } from "./relationshipGraph.ts";
import { writeMermaid } from "./relationshipMermaid.ts";
import { mermaidParser } from "./relationshipMermaidParser.ts";
import { relationshipQuestions } from "./relationshipQuestions.ts";
import { printError, printLine } from "./terminal.ts";
import { FormatError, IOError, NotFoundError } from "@notorious/validation/errors";

/**
 * The npm package tokens are counted with when no API key is set.
 */
export const TOKENIZER_PACKAGE = "npm:@anthropic-ai/tokenizer@0.0.4";

/**
 * The model the count_tokens API counts for.
 */
const COUNTING_MODEL = "claude-sonnet-4-5";

/**
 * One board written in each format.
 */
export interface FormattedBoard {
  readonly json: string;
  readonly mermaid: string;
  readonly compact: string;
  /**
   * What `board.graph.read` answers for the whole board at the largest budget, its ids left out.
   */
  readonly read: string;
}

/**
 * The formats measured, in the order they are reported.
 */
export const FORMATS = Object.freeze(["json", "mermaid", "compact", "read"] as const);

/**
 * Writes `board` in each format: the JSON text the MCP gateway sends for `board.block.read`, and
 * the Mermaid and compact forms of its relationships.
 */
export function formatBoard(board: SyntheticBoard): FormattedBoard {
  const graph = readGraph(board.reply);
  const keeper = new RelationshipKeeper(board.reply.board, board.board);
  return {
    json: JSON.stringify(board.answer),
    mermaid: writeMermaid(graph),
    compact: writeCompact(graph),
    read: keeper.read({
      ...graphQuery({ ids: "none" }),
      budget: MAX_RELATIONSHIP_BUDGET,
    }).text,
  };
}

/**
 * Counts the tokens of a text.
 */
export type TokenCounter = (text: string) => Promise<number>;

/**
 * A counter that asks Anthropic's count_tokens API, with `key` sent only in its header.
 */
function apiCounter(key: string): TokenCounter {
  return async (text) => {
    const response = await fetch("https://api.anthropic.com/v1/messages/count_tokens", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: COUNTING_MODEL, messages: [{ role: "user", content: text }] }),
    });
    const body: unknown = await response.json();
    const tokens: unknown = Reflect.get(Object(body), "input_tokens");
    if (!response.ok || typeof tokens !== "number") {
      throw new IOError({ message: `count_tokens answered ${response.status}` });
    }
    return tokens;
  };
}

/**
 * A counter that runs the npm tokenizer, loaded when first asked.
 */
async function packageCounter(): Promise<TokenCounter> {
  const loaded: unknown = await import(TOKENIZER_PACKAGE);
  const count: unknown = Reflect.get(Object(loaded), "countTokens");
  if (typeof count !== "function") {
    throw new NotFoundError({ message: "the tokenizer has no countTokens" });
  }
  return (text) => {
    const tokens: unknown = Reflect.apply(count, undefined, [text]);
    if (typeof tokens !== "number") {
      throw new FormatError({ message: "the tokenizer answered no number" });
    }
    return Promise.resolve(tokens);
  };
}

/**
 * The counter to use and its name: the API when a key is set, the npm tokenizer otherwise.
 */
export async function tokenCounter(): Promise<{ readonly name: string; count: TokenCounter }> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (key !== undefined && key !== "") {
    return { name: `count_tokens API (${COUNTING_MODEL})`, count: apiCounter(key) };
  }
  return { name: TOKENIZER_PACKAGE, count: await packageCounter() };
}

/**
 * One row of the measurement: a format at a size, with its characters and tokens.
 */
export interface MeasuredFormat {
  readonly blocks: number;
  readonly connectors: number;
  readonly format: keyof FormattedBoard;
  readonly characters: number;
  readonly tokens: number;
}

/**
 * Measures every format at every size in `sizes`.
 */
export async function measure(
  count: TokenCounter,
  sizes: readonly number[] = BOARD_SIZES,
): Promise<MeasuredFormat[]> {
  const rows: MeasuredFormat[] = [];
  for (const blocks of sizes) {
    const board = generateRelationshipBoard(blocks);
    const formatted = formatBoard(board);
    for (const format of FORMATS) {
      const text = formatted[format];
      const tokens = await count(text);
      rows.push({
        blocks,
        connectors: board.reply.connectors.length,
        format,
        characters: text.length,
        tokens,
      });
    }
  }
  return rows;
}

/**
 * Writes the 1,000-block board in each format, the questions and, in its own file, their answers
 * into `folder`.
 */
export async function writeSpike(folder: string): Promise<void> {
  await Deno.mkdir(folder, { recursive: true });
  const board = generateRelationshipBoard(1_000);
  const formatted = formatBoard(board);
  const answered = relationshipQuestions(readGraph(board.reply));
  await Deno.writeTextFile(join(folder, "json.txt"), formatted.json);
  await Deno.writeTextFile(join(folder, "mermaid.mmd"), formatted.mermaid);
  await Deno.writeTextFile(join(folder, "compact.txt"), formatted.compact);
  await Deno.writeTextFile(join(folder, "read.mmd"), formatted.read);
  const questions = answered.map(({ id, question }) => ({ id, question }));
  const answers = answered.map(({ id, answer }) => ({ id, answer }));
  await Deno.writeTextFile(
    join(folder, "questions.json"),
    `${JSON.stringify(questions, null, 2)}\n`,
  );
  await Deno.writeTextFile(join(folder, "answers.json"), `${JSON.stringify(answers, null, 2)}\n`);
}

/**
 * Runs the measurement: checks the Mermaid text of every size with the real parser, prints the
 * token counts and, with `--out <folder>`, writes the 1,000-block files there.
 */
async function main(): Promise<number> {
  const at = Deno.args.indexOf("--out");
  const folder = at === -1 ? undefined : Deno.args[at + 1];
  if (at !== -1 && folder === undefined) {
    printError("usage: relationshipFormats.ts [--out <folder>]");
    return 2;
  }
  // Every size's Mermaid text must parse before any count is worth reporting.
  const parse = await mermaidParser();
  for (const blocks of BOARD_SIZES) {
    const parsed = await parse(formatBoard(generateRelationshipBoard(blocks)).mermaid);
    printLine(
      `mermaid at ${blocks} blocks parses as ${parsed.type}: ${parsed.vertices.length} nodes, ` +
        `${parsed.edges.length} edges, ${parsed.subgraphs.length} subgraphs`,
    );
  }
  const counter = await tokenCounter();
  printLine(`tokens counted with ${counter.name}`);
  for (const row of await measure(counter.count)) {
    const ratio = (row.characters / Math.max(1, row.tokens)).toFixed(2);
    printLine(
      `${row.blocks} blocks, ${row.connectors} connectors, ${row.format}: ` +
        `${row.characters} characters, ${row.tokens} tokens, ${ratio} characters a token`,
    );
  }
  if (folder !== undefined) {
    await writeSpike(folder);
    printLine(`wrote the 1,000-block files to ${folder}`);
  }
  return 0;
}

if (import.meta.main) Deno.exit(await main());
