/**
 * @module
 * Reads a Chromium CPU profile (the developer tools protocol's `Profiler.stop` answer) into the
 * functions that spent the most time themselves, so a probe can say where a gesture's frames
 * went (the zoom frame cost of a board of 1,000 blocks, #1730). It reads only what the profile
 * holds, tolerates a profile with missing or hostile fields, and answers nothing for one it cannot
 * read.
 */

/**
 * One function and the milliseconds the profile spent in it, not in what it called.
 */
export interface SelfTime {
  readonly name: string;
  readonly where: string;
  readonly milliseconds: number;
}

/**
 * The most functions a summary names.
 */
export const MOST_FUNCTIONS = 30;

/**
 * Whether `value` is a record with the properties of a profile's node and sample lists.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * A profile node's call frame, as a name and a place (the script and its line), or a name alone.
 */
function frameOf(
  node: unknown,
): { readonly name: string; readonly where: string } | null {
  if (!isRecord(node)) return null;
  const frame = node["callFrame"];
  if (!isRecord(frame)) return null;
  const name = typeof frame["functionName"] === "string" && frame["functionName"] !== ""
    ? frame["functionName"]
    : "(anonymous)";
  const url = typeof frame["url"] === "string" ? frame["url"].split("/").at(-1) ?? "" : "";
  const line = typeof frame["lineNumber"] === "number" ? frame["lineNumber"] : -1;
  return { name, where: url === "" ? "" : `${url}:${line}` };
}

/**
 * The functions of `profile` that spent the most time themselves, most first, at most `most`; an
 * empty list for a profile that is no profile. Samples that name no node, and times that are not
 * numbers above zero, count for nothing.
 */
export function selfTimes(
  profile: unknown,
  most = MOST_FUNCTIONS,
): readonly SelfTime[] {
  if (!isRecord(profile)) return [];
  const { nodes, samples, timeDeltas } = profile;
  if (
    !Array.isArray(nodes) || !Array.isArray(samples) ||
    !Array.isArray(timeDeltas)
  ) return [];
  // Each node by its id with its call frame; a node that is no node is skipped.
  const byId = new Map<
    unknown,
    { readonly name: string; readonly where: string }
  >();
  for (const node of nodes) {
    const frame = frameOf(node);
    if (frame !== null && isRecord(node)) byId.set(node["id"], frame);
  }
  // Each sample belongs to a node and lasts its time delta: added to that function's total.
  const spent = new Map<
    string,
    { name: string; where: string; micro: number }
  >();
  for (const [at, id] of samples.entries()) {
    const delta = timeDeltas[at];
    const frame = byId.get(id);
    if (frame === undefined || typeof delta !== "number" || !(delta > 0)) {
      continue;
    }
    const key = `${frame.name} ${frame.where}`;
    const held = spent.get(key);
    if (held === undefined) spent.set(key, { ...frame, micro: delta });
    else held.micro += delta;
  }
  const limit = Number.isFinite(most) && most > 0 ? Math.floor(most) : MOST_FUNCTIONS;
  return [...spent.values()]
    .sort((one, other) => other.micro - one.micro)
    .slice(0, limit)
    .map(({ name, where, micro }) => ({
      name,
      where,
      milliseconds: Math.round(micro / 10) / 100,
    }));
}

/**
 * Where a function was called from: the chain of callers above it, and the milliseconds it spent
 * itself under each chain.
 */
export interface CallerChain {
  readonly chain: readonly string[];
  readonly milliseconds: number;
}

/**
 * The chains of callers, `depth` frames up, under which function `name` spent the most time
 * itself, most first, at most `most` of them, each frame as its name and place. An empty list for a
 * profile that is no profile, a name no sample is in, or a depth that is no whole number above 0.
 */
export function callersOf(
  profile: unknown,
  name: string,
  depth = 4,
  most = 8,
): readonly CallerChain[] {
  if (!isRecord(profile) || !Number.isInteger(depth) || depth < 1) return [];
  const { nodes, samples, timeDeltas } = profile;
  if (!Array.isArray(nodes) || !Array.isArray(samples) || !Array.isArray(timeDeltas)) return [];
  const parentOf = new Map<unknown, unknown>();
  const frames = new Map<unknown, string>();
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    const frame = frameOf(node);
    if (frame !== null) frames.set(node["id"], `${frame.name} ${frame.where}`.trim());
    const children = node["children"];
    if (Array.isArray(children)) { for (const child of children) parentOf.set(child, node["id"]); }
  }
  const spent = new Map<string, number>();
  for (const [at, id] of samples.entries()) {
    const delta = timeDeltas[at];
    if (frameNameOf(frames.get(id)) !== name || typeof delta !== "number" || !(delta > 0)) continue;
    const chain: string[] = [];
    // The ids are followed up the tree at most `depth` frames, and never in a loop.
    for (let up = parentOf.get(id), seen = 0; up !== undefined && seen < depth; seen++) {
      chain.push(frames.get(up) ?? "(unknown)");
      up = parentOf.get(up);
    }
    const key = chain.join(" < ");
    spent.set(key, (spent.get(key) ?? 0) + delta);
  }
  const limit = Number.isFinite(most) && most > 0 ? Math.floor(most) : 8;
  return [...spent.entries()]
    .sort((one, other) => other[1] - one[1])
    .slice(0, limit)
    .map(([key, micro]) => ({
      chain: key === "" ? [] : key.split(" < "),
      milliseconds: Math.round(micro / 10) / 100,
    }));
}

/**
 * The function name at the start of a frame's "name place" text, or "" for none.
 */
function frameNameOf(text: string | undefined): string {
  return text === undefined ? "" : text.split(" ")[0] ?? "";
}
