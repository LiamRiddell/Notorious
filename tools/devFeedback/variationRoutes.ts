/**
 * @module
 * The requests of design mode (ADR-0639), behind the same host, origin and token checks as every
 * other request:
 *
 * - `GET /items/<id>/variations` answers the thread's variations: their words, the kit tokens and
 *   props each uses, and the stylesheet built for each scope. The sheet is built here from the
 *   stored rules judged against the kit again, so nothing a file holds is served unchecked.
 * - `POST /items/<id>/variations/pick` with `{ "variation": "<scope>" }`, the variation's own id as
 *   the thread served it, records the owner's pick and adds the
 *   reply the dev loop turns into a normal thread run, so Done and Revert work on it.
 * - `POST /items/<id>/variations/revise` with `{ "index": 2, "note": "calmer" }` (and the `round` it
 *   starts from, the newest when left out) asks for a new round made from one variation, or from
 *   the original with index 0, and says so on the thread for the loop to answer. Rounds are kept.
 * - `GET /items/<id>/variations?round=1` reads an earlier round again.
 * - `POST /items/<id>/variations/discard` ends design mode for the thread and dismisses it.
 *
 * Nothing here writes source: only the dev loop's thread run does, and only after a pick.
 */
import { checkJson, object, text } from "@notorious/validation";
import { ArgumentError, ConflictError, NotFoundError } from "@notorious/validation/errors";
import type { FeedbackStore } from "./store.ts";
import type { VariationStore } from "./variationStore.ts";
import { canvasKindOf } from "./canvasKinds.ts";
import { variationSetOf } from "./variationFold.ts";
import { isScopeValue, VARIATION_LIMITS, type VariationKit } from "./variations.ts";
import { type VariationSet } from "./variationSet.ts";

/**
 * What the routes need of the server around them.
 */
export interface VariationRouteParts {
  readonly store: FeedbackStore;
  readonly variations: VariationStore;
  /**
   * The kit the variations are judged against.
   */
  readonly kit: () => Promise<VariationKit>;
  readonly refresh: () => Promise<void>;
  readonly json: (request: Request, body: unknown, status: number) => Response;
  /**
   * Reads a request's body as capped text.
   */
  readonly body: (request: Request) => Promise<string>;
}

const pickBody = object({
  variation: text({ min: 10, max: 80 }),
});

const reviseBody = object({
  variation: text({ min: 10, max: 80 }),
  note: text({ min: 1, max: VARIATION_LIMITS.note }),
});

/**
 * The end of each thread's line of waiting requests, so a pick, a discard or a second pick of the
 * same thread runs after the one before it has finished and sees what it recorded.
 */
const lines = new Map<string, Promise<void>>();

/**
 * Runs `work` once every earlier piece of work for thread `id` has finished. The line only ever
 * resolves, so one failing request never holds up the next.
 */
async function exclusive<Result>(id: string, work: () => Promise<Result>): Promise<Result> {
  const earlier = lines.get(id) ?? Promise.resolve();
  let release: () => void = () => {};
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = earlier.then(() => mine);
  lines.set(id, tail);
  await earlier;
  try {
    return await work();
  } finally {
    release();
    if (lines.get(id) === tail) lines.delete(id);
  }
}

/**
 * Answers a request for design mode, or null when the request is none of its routes.
 */
export async function routeVariations(
  request: Request,
  url: URL,
  parts: VariationRouteParts,
): Promise<Response | null> {
  const found = /^\/items\/([^/]+)\/variations(?:\/(pick|revise|discard))?$/.exec(url.pathname);
  if (found === null) return null;
  const id = found[1] ?? "";
  const action = found[2];
  const view = await parts.store.get(id);
  if (view.capture?.design === undefined) {
    throw new NotFoundError({ message: "this thread is not a design request" });
  }
  if (action === undefined) {
    if (request.method !== "GET") return parts.json(request, { error: "not found" }, 404);
    const asked = Number(url.searchParams.get("round") ?? "");
    const round = Number.isInteger(asked) && asked > 0 ? asked : undefined;
    return parts.json(request, await readSet(parts, id, round), 200);
  }
  if (request.method !== "POST") return parts.json(request, { error: "not found" }, 404);
  if (action === "pick") await exclusive(id, () => pick(request, parts, id));
  else if (action === "revise") await exclusive(id, () => revise(request, parts, id));
  else await exclusive(id, () => discard(parts, id));
  await parts.refresh();
  return parts.json(request, { id }, 200);
}

/**
 * The thread's variations as the page reads them. A thread with no event yet is generating.
 */
async function readSet(
  parts: VariationRouteParts,
  id: string,
  round?: number,
): Promise<VariationSet> {
  const folded = await parts.variations.fold(id);
  // A block drawn on the canvas is judged by its own tokens, as the loop judged it.
  const { capture } = await parts.store.get(id);
  const canvasKind = capture === undefined ? undefined : canvasKindOf(capture);
  const kit = await parts.kit();
  const set = variationSetOf(
    id,
    folded,
    canvasKind === undefined ? kit : { ...kit, canvasKind },
    round,
  );
  return set.phase === "none" ? { ...set, phase: "generating" } : set;
}

/**
 * Reads the round and the place out of a variation's id, answering null when the id is not this
 * thread's own scope value.
 */
function scopePlace(id: string, scope: string): { round: number; place: number } | null {
  const found = /^fb-[0-9a-z]{6,12}-[0-9a-f]{6}-r([0-9]{1,3})-v([0-9]{1,2})$/.exec(scope);
  if (!isScopeValue(scope) || !scope.startsWith(`${id}-r`) || found === null) return null;
  return { round: Number(found[1]), place: Number(found[2]) };
}

/**
 * Records a pick of one of the current round's variations, named by its own id, and says so on the
 * thread, which the loop answers with a thread run. Only a ready round can be picked, only a
 * variation the thread served, and only once: a second pick finds the first recorded and is
 * refused. The id, not a position, names the variation, so one the checks left out cannot shift the
 * choice onto another.
 */
async function pick(request: Request, parts: VariationRouteParts, id: string): Promise<void> {
  const body = checkJson(pickBody, (await parts.body(request)) || "{}", "body");
  if (!body.ok) {
    throw new ArgumentError({ message: `${body.problem.path}: ${body.problem.message}` });
  }
  const scope = body.value.variation;
  // The id names its round too, so a pick from an earlier round needs nothing more.
  const named = scopePlace(id, scope);
  const set = await readSet(parts, id, named?.round);
  if (set.phase !== "ready") {
    throw new ConflictError({ message: "there is no round of variations to pick from now" });
  }
  const chosen = set.variations.find((one) => one.scope === scope);
  if (named === null || chosen === undefined || named.place < 1) {
    throw new ArgumentError({ message: "this round has no such variation" });
  }
  await parts.variations.append(id, { kind: "pick", round: set.round, index: named.place });
  await parts.store.addToThread(
    id,
    "replied",
    "owner",
    `Pick variation ${chosen.label}: ${chosen.title}`.slice(0, 200),
  );
}

/**
 * Records a revise: a note on one variation (or the original) of a ready round, which the loop
 * answers with a new round. The rounds before it are kept. Only a ready round can be revised, and
 * the thread may hold at most `VARIATION_LIMITS.rounds` rounds.
 */
async function revise(request: Request, parts: VariationRouteParts, id: string): Promise<void> {
  const body = checkJson(reviseBody, (await parts.body(request)) || "{}", "body");
  if (!body.ok) {
    throw new ArgumentError({ message: `${body.problem.path}: ${body.problem.message}` });
  }
  // The id names its round and its place (0 is the original), as for a pick.
  const named = scopePlace(id, body.value.variation);
  const set = await readSet(parts, id, named?.round);
  if (set.phase !== "ready") {
    throw new ConflictError({ message: "there is no round of variations to revise now" });
  }
  if ((set.arriving ?? 0) > 0) {
    throw new ConflictError({
      message: "rows are still on the way; revise when they are all in",
    });
  }
  if (set.latest >= VARIATION_LIMITS.rounds) {
    throw new ConflictError({ message: "this thread holds the most rounds it can; pick one" });
  }
  const { note } = body.value;
  const index = named?.place ?? -1;
  const base = index < 1
    ? undefined
    : set.variations.find((one) => one.scope === body.value.variation);
  if (named === null || named.round !== set.round || (index > 0 && base === undefined)) {
    throw new ArgumentError({ message: "this round has no such variation" });
  }
  await parts.variations.append(id, { kind: "revise", round: set.round, index, note });
  const from = base === undefined ? "the original" : base.label;
  await parts.store.addToThread(
    id,
    "replied",
    "owner",
    `Revise from ${from}: ${note}`.slice(0, 600),
  );
}

/**
 * Ends design mode for the thread: the preview is taken away and the thread is set aside.
 */
async function discard(parts: VariationRouteParts, id: string): Promise<void> {
  await parts.variations.append(id, { kind: "discard" });
  const view = await parts.store.get(id);
  if (view.status !== "dismissed") await parts.store.dismiss(id, "owner", "Design discarded");
}
