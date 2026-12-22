/**
 * @module
 * Bindings for the isolate's tests: no vault and no gateway. Each call is checked the way the
 * gateway checks a tool call (the command is registered and offered to the scope, the board is
 * in the scope, a write needs a writer, and the input reads through the command's real schema),
 * recorded, and answered from a small in-memory board.
 */
import { type CommandRegistry, createRegistry } from "@notorious/commands";
import type { BindingAnswer, Bindings } from "../module.ts";

/**
 * The board the tests' agent may use, and one outside its scope.
 */
export const BOARD = "01JD3Z8Q4M5N6P7R8S9T0V1W2X";

/**
 * A board outside the tests' agent's scope.
 */
export const OTHER_BOARD = "01JD3Z8Q4M5N6P7R8S9T0V1W2Y";

/**
 * The scope the bindings hold a run to.
 */
export interface FakeScope {
  readonly boards: readonly string[];
  readonly readOnly: boolean;
}

/**
 * A writer on BOARD alone.
 */
export const WRITER: FakeScope = { boards: [BOARD], readOnly: false };

/**
 * The shared commands, which a board of the tests answers to unless it is given a registry with a
 * plugin's too.
 */
const SHARED_REGISTRY = createRegistry();

/**
 * A refusal, as the gateway answers one.
 */
function refuse(code: string, message: string): BindingAnswer {
  return { ok: false, error: { code, message } };
}

/**
 * Whether a value is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * An in-memory board and the bindings over it.
 */
export class FakeBoard {
  readonly blocks = new Map<string, Record<string, unknown>>();
  readonly calls: { readonly name: string; readonly input: unknown }[] = [];

  /**
   * A board whose commands are those of `registry`: the shared ones when left out.
   */
  constructor(private readonly registry: CommandRegistry = SHARED_REGISTRY) {}

  /**
   * Bindings under `scope`, read every call, so a scope changed mid-run holds at once.
   */
  bindings(scope: () => FakeScope = () => WRITER): Bindings {
    return (name, input) => {
      this.calls.push({ name, input });
      return Promise.resolve(this.#call(scope(), name, input));
    };
  }

  #call(scope: FakeScope, name: string, input: unknown): BindingAnswer {
    if (name === "board.list") {
      return { ok: true, value: scope.boards.map((id) => ({ id, name: "Ideas" })) };
    }
    const command = this.registry.get(name);
    // A command the key is not offered reads as one that does not exist.
    if (command === undefined || command.kind === "app" || command.kind === "view") {
      return refuse("missing", "no command of that name is open to you");
    }
    if (!isRecord(input)) return refuse("invalid", "the input is an object");
    const { board, ...rest } = input;
    if (typeof board !== "string" || !scope.boards.includes(board)) {
      return refuse("not_allowed", "that board is outside your scope");
    }
    if (command.effect === "write" && scope.readOnly) {
      return refuse("not_allowed", "you may only read");
    }
    try {
      command.input.read(rest, "arguments");
    } catch (error) {
      return refuse("invalid", error instanceof Error ? error.message : "the input does not read");
    }
    return this.#apply(name, rest);
  }

  #apply(name: string, input: Record<string, unknown>): BindingAnswer {
    if (name === "board.block.read") {
      // Every block, or the ones named, in the order named, as the board answers a read.
      const ids = input["ids"];
      const blocks = Array.isArray(ids)
        ? ids.flatMap((id) => this.blocks.get(String(id)) ?? [])
        : [...this.blocks.values()];
      return { ok: true, value: { blocks } };
    }
    if (name === "board.block.move") {
      const moved = this.blocks.get(String(input["id"]));
      if (moved !== undefined) {
        this.blocks.set(String(input["id"]), { ...moved, x: input["x"], y: input["y"] });
      }
      return { ok: true, value: { seq: null } };
    }
    const block = input["block"];
    if (name === "board.block.add" && isRecord(block)) {
      this.blocks.set(String(block["id"]), block);
      return { ok: true, value: { seq: null, created: [String(block["id"])] } };
    }
    return { ok: true, value: { seq: null } };
  }
}

/**
 * A sticky's input for `board.block.add`, as script text.
 */
export function sticky(id: string, extra = ""): string {
  return `{ block: { id: "${id}", kind: "sticky", x: 0, y: 0, w: 200, h: 200${extra} } }`;
}
