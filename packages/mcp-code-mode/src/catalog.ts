/**
 * @module
 * The API catalog one agent session sees in Code Mode (ADR-0413): the short preamble that is
 * always loaded, the namespace index, a ranked search over the commands it may call, and the
 * declarations of just the commands it asks for.
 *
 * The catalog is built from the commands the session is offered (its scope, read-only or not, its
 * groups and the plugins that are on), so search and describe never show a command the key cannot
 * run, and a name outside them is answered in the same words as one that does not exist. Search
 * reuses `SearchIndex` (word starts, typo tolerance, ranking): each command is one entry, its
 * name's words, title and search words as the title, its description and parameter names as the
 * text.
 */
import type { Command } from "@notorious/commands";
import { SearchIndex } from "@notorious/search/index";
import { callOf, scriptSchema } from "./apiPaths.ts";
import {
  byName,
  declarationsFor,
  describeCommands,
  type DescribeWriters,
  describeWriters,
  safeName,
} from "./declarations.ts";
import { preambleOf } from "./preamble.ts";
import { isSchemaNode } from "./schemaTypes.ts";

/**
 * Words a query carries that name no command.
 */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "the",
  "into",
  "in",
  "on",
  "of",
  "to",
  "for",
  "with",
  "by",
  "and",
  "or",
  "from",
  "my",
  "each",
  "all",
  "every",
  "some",
  "it",
  "them",
  "this",
  "that",
]);

/**
 * The longest query read, in characters; the rest is left out.
 */
export const MAX_QUERY = 200;

/**
 * The most words of a query read.
 */
export const MAX_QUERY_WORDS = 12;

/**
 * The most results a search answers, and the most names one describe reads.
 */
export const MAX_RESULTS = 50;

/**
 * One ranked search result: the command, how a script calls it, its title and effect.
 */
export interface ApiHit {
  readonly name: string;
  readonly call: string;
  readonly summary: string;
  readonly effect: "read" | "write";
  readonly score: number;
}

/**
 * The namespace of a command: the first two parts of its name.
 */
function namespaceOf(name: string): string {
  return name.split(".").slice(0, 2).join(".");
}

/**
 * The names of a command's input fields.
 */
export function parametersOf(command: Command): string[] {
  const properties = scriptSchema(command)["properties"];
  return isSchemaNode(properties) ? Object.keys(properties) : [];
}

/**
 * The words of a query that can name a command: lowercase, without filler, at most
 * MAX_QUERY_WORDS of them.
 */
function queryWords(query: string): string[] {
  return query.slice(0, MAX_QUERY).toLowerCase().split(/\s+/)
    .filter((word) => word.length > 0 && !STOP_WORDS.has(word)).slice(0, MAX_QUERY_WORDS);
}

/**
 * The catalog over the commands one session is offered.
 */
export class ApiCatalog {
  readonly #commands: ReadonlyMap<string, Command>;
  readonly #index = new SearchIndex();
  #writers: DescribeWriters | null = null;

  /**
   * A catalog of `offered`, the commands the session may call, whatever order they come in.
   */
  constructor(offered: readonly Command[]) {
    const sorted = byName(offered);
    this.#commands = new Map(sorted.map((command) => [command.name, command]));
    for (const command of sorted) {
      this.#index.set({
        id: command.name,
        board: namespaceOf(command.name),
        kind: command.kind,
        title: `${command.name.replaceAll(/[._]/g, " ")} ${command.title} ` +
          (command.searchWords ?? []).join(" "),
        text: `${command.description} ${parametersOf(command).join(" ")}`,
      });
    }
  }

  /**
   * How many commands the catalog holds.
   */
  get size(): number {
    return this.#commands.size;
  }

  /**
   * Whether the session may call the command named `name`.
   */
  has(name: string): boolean {
    return this.#commands.has(name);
  }

  /**
   * The commands by namespace, with how many each holds: the most first, then by name.
   */
  namespaces(): Array<{ readonly namespace: string; readonly count: number }> {
    const counts = new Map<string, number>();
    for (const name of this.#commands.keys()) {
      const namespace = namespaceOf(name);
      counts.set(namespace, (counts.get(namespace) ?? 0) + 1);
    }
    return [...counts].map(([namespace, count]) => ({ namespace, count }))
      .sort((left, right) =>
        right.count - left.count || (left.namespace < right.namespace ? -1 : 1)
      );
  }

  /**
   * The commands best matching `query`, each with a one-line summary, at most `limit`. A
   * namespace query such as `board.table.*` lists that namespace.
   */
  search(query: string, limit = 8): ApiHit[] {
    const most = Math.max(1, Math.min(MAX_RESULTS, Math.floor(limit) || 1));
    const trimmed = query.trim().slice(0, MAX_QUERY);
    if (trimmed.endsWith(".*")) return this.#namespace(trimmed.slice(0, -2), most);
    const scores = this.#scores(queryWords(trimmed));
    return [...scores].sort((left, right) => right[1] - left[1] || (left[0] < right[0] ? -1 : 1))
      .slice(0, most).flatMap(([name, score]) => {
        const command = this.#commands.get(name);
        return command === undefined ? [] : [this.#hit(command, score)];
      });
  }

  /**
   * Each command's score for the words: each word's matches counted by how rare the word is,
   * the whole query's matches counted twice, and a command whose own name holds a rare query
   * word lifted, since that word is what it is about.
   */
  #scores(words: readonly string[]): Map<string, number> {
    const scores = new Map<string, number>();
    const rarities = new Map<string, number>();
    const add = (text: string, weight: number) => {
      const answer = this.#index.search(text, { limit: MAX_RESULTS });
      const rarity = Math.log((this.#commands.size + 1) / (answer.total + 1));
      rarities.set(text, rarity);
      const best = answer.hits[0]?.score || 1;
      for (const hit of answer.hits) {
        scores.set(hit.id, (scores.get(hit.id) ?? 0) + (hit.score / best) * rarity * weight);
      }
    };
    for (const word of words) add(word, 1);
    if (words.length > 1) add(words.join(" "), 2);
    for (const [name, score] of scores) {
      const parts = new Set(name.split(/[._]/));
      const boost = words.filter((word) => parts.has(word) || parts.has(word.replace(/s$/, "")))
        .reduce((sum, word) => sum + (rarities.get(word) ?? 0), 0);
      scores.set(name, score * (1 + boost));
    }
    return scores;
  }

  #namespace(prefix: string, limit: number): ApiHit[] {
    return [...this.#commands.values()].filter((command) => command.name.startsWith(`${prefix}.`))
      .slice(0, limit).map((command) => this.#hit(command, 0));
  }

  #hit(command: Command, score: number): ApiHit {
    return {
      name: command.name,
      call: `${callOf(command)}({ ${parametersOf(command).join(", ")} })`,
      summary: command.title,
      effect: command.effect,
      score: Math.round(score * 100) / 100,
    };
  }

  /**
   * The declarations of the commands named and of any named types asked for (a name starting
   * with a capital, such as `Shape`). A name the session is not offered is answered as unknown,
   * never as refused, so describe never tells that a command exists outside the key's scope.
   */
  describe(names: readonly string[]): string {
    const asked = names.slice(0, MAX_RESULTS).filter((name) => typeof name === "string");
    const commands = asked.flatMap((name) => {
      const command = this.#commands.get(name);
      return command === undefined ? [] : [command];
    });
    const types = asked.filter((name) => /^[A-Z]/.test(name));
    // The writers name every type the way the declaration file does, made once per catalog.
    this.#writers ??= describeWriters([...this.#commands.values()]);
    const missing = asked.filter((name) => !/^[A-Z]/.test(name) && !this.#commands.has(name))
      .map((name) => `// ${safeName(name)}: no command of that name is open to you\n`);
    return `${describeCommands(commands, types, this.#writers)}${missing.join("")}`;
  }

  /**
   * The whole declaration file for the session, for a client that would rather load all of it.
   */
  declarations(): string {
    return declarationsFor([...this.#commands.values()]);
  }

  /**
   * The always-loaded preamble: the same bytes for the same commands, whoever asks.
   */
  preamble(): string {
    // The describe example is the one a script often needs, else the first command by name, so it
    // is always a command this session may describe.
    const example = this.has("board.frame.wrap")
      ? "board.frame.wrap"
      : ([...this.#commands.keys()].sort()[0] ?? null);
    return preambleOf(
      this.#commands.size,
      this.namespaces(),
      this.has("board.block.layout"),
      example,
      this.has("board.export.files"),
    );
  }
}
