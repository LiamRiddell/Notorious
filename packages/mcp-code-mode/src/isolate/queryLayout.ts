/**
 * @module
 * The typed query and layout layer of the prelude (ADR-0413, #1773): `board.query` and the
 * `board.layout` helpers, written over existing commands and nothing else. A script that reads
 * `board.block.read` and filters it by hand, or works out a grid's positions and moves each block,
 * says the same in one call; every call here is one binding call of its own (`board.block.read`,
 * `board.block.layout`, `board.block.move`), so scope, locks, the call count and the run's one
 * transaction hold exactly as they do for a script that made the calls itself.
 *
 * - `board.query({ kind, fill, frame, text, limit })` answers frozen handles, each with the
 *   block's id, kind, place, size, title, text, frame, fill and lock. A filter it does not know,
 *   or a value of the wrong type, is refused by name, with the filters it has.
 * - `board.layout.grid(items, { columns })` and `board.layout.tree(items, { direction })` run
 *   `board.block.layout` with the engine of that name; `board.layout.stack(items, { direction,
 *   gap })` places the blocks one after another, from the first block's top left corner, with
 *   `board.block.move`.
 *
 * The source is plain text the prelude includes inside its closure, where `invoke` and
 * `NotoriousError` are in hand. It never builds an object from a script's keys: a handle is made
 * field by field, so a prototype name in a script's input is only a name.
 *
 * ```mermaid
 * flowchart LR
 *   QUERY["board.query(filter)"] -->|"board.block.read"| FILTER["filter, then freeze handles"]
 *   GRID["layout.grid / tree"] -->|"board.block.layout"| RUN["the run's one change"]
 *   STACK["layout.stack"] -->|"board.block.read, board.block.move"| RUN
 * ```
 */

/**
 * The most blocks one query answers, which `board.block.read` answers at most.
 */
export const MAX_QUERY_RESULTS = 5_000;

/**
 * The prelude's query and layout source. It declares `queryOf(board)` and `layoutOf(board)`.
 */
export const QUERY_LAYOUT_SOURCE = String.raw`
  const invalid = (message) => new NotoriousError({ code: "invalid", message });
  const FILTERS = ["kind", "fill", "frame", "text", "limit"];
  const handleOf = (block) => {
    const style = block.style !== null && typeof block.style === "object" ? block.style : {};
    return Object.freeze({
      id: block.id,
      kind: block.kind,
      x: block.x,
      y: block.y,
      w: block.w,
      h: block.h,
      title: typeof block.title === "string" ? block.title : "",
      text: typeof block.text === "string" ? block.text : "",
      frame: typeof block.parent === "string" ? block.parent : null,
      fill: typeof style.fill === "string" ? style.fill : null,
      locked: block.locked === true,
    });
  };
  const filterOf = (filter) => {
    if (filter === undefined || filter === null) {
      return { kinds: null, fill: undefined, frame: undefined, text: undefined, limit: ${MAX_QUERY_RESULTS} };
    }
    if (typeof filter !== "object" || Array.isArray(filter)) {
      throw invalid("board.query takes an object such as { kind: \"sticky\" }, with " + FILTERS.join(", "));
    }
    for (const key of Object.keys(filter)) {
      if (!FILTERS.includes(key)) {
        throw invalid("board.query has no filter named " + String(key).slice(0, 40) + "; it has " + FILTERS.join(", "));
      }
    }
    const kinds = filter.kind === undefined ? null : (Array.isArray(filter.kind) ? filter.kind : [filter.kind]);
    if (kinds !== null && (kinds.length > 40 || kinds.some((kind) => typeof kind !== "string"))) {
      throw invalid("kind is a block kind or a list of them, such as \"sticky\" or [\"sticky\", \"note\"]");
    }
    for (const key of ["fill", "text"]) {
      if (filter[key] !== undefined && typeof filter[key] !== "string") throw invalid(key + " is text");
    }
    if (filter.frame !== undefined && filter.frame !== null && typeof filter.frame !== "string") {
      throw invalid("frame is a frame's id, or null for blocks on no frame");
    }
    const limit = filter.limit === undefined ? ${MAX_QUERY_RESULTS} : filter.limit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > ${MAX_QUERY_RESULTS}) {
      throw invalid("limit is a whole number from 1 to ${MAX_QUERY_RESULTS}");
    }
    return { kinds, fill: filter.fill, frame: filter.frame, text: filter.text, limit };
  };
  const matches = (block, wanted) => {
    if (wanted.kinds !== null && !wanted.kinds.includes(block.kind)) return false;
    const style = block.style !== null && typeof block.style === "object" ? block.style : {};
    if (wanted.fill !== undefined && style.fill !== wanted.fill) return false;
    if (wanted.frame !== undefined) {
      const parent = typeof block.parent === "string" ? block.parent : null;
      if (parent !== wanted.frame) return false;
    }
    if (wanted.text !== undefined) {
      const needle = wanted.text.toLowerCase();
      const words = (typeof block.title === "string" ? block.title : "") + "\n" + (typeof block.text === "string" ? block.text : "");
      if (!words.toLowerCase().includes(needle)) return false;
    }
    return true;
  };
  const queryOf = (board) => async (filter) => {
    const wanted = filterOf(filter);
    const answer = await invoke("board.block.read", { board });
    const found = [];
    for (const block of answer.blocks) {
      if (found.length >= wanted.limit) break;
      if (matches(block, wanted)) found.push(handleOf(block));
    }
    return found;
  };
  const idsOf = (items, least) => {
    if (!Array.isArray(items) || items.length > ${MAX_QUERY_RESULTS}) {
      throw invalid("layout takes a list of blocks, the handles board.query answers or their ids");
    }
    const ids = items.map((item) => {
      const id = typeof item === "string" ? item : item !== null && typeof item === "object" ? item.id : undefined;
      if (typeof id !== "string") throw invalid("each block is a handle from board.query or an id");
      return id;
    });
    if (new Set(ids).size !== ids.length) throw invalid("a block is named once in a layout");
    if (ids.length < least) throw invalid("a layout needs " + least + " or more blocks");
    return ids;
  };
  const optionsOf = (options, names) => {
    if (options === undefined || options === null) return {};
    if (typeof options !== "object" || Array.isArray(options)) throw invalid("the options are an object with " + names.join(", "));
    for (const key of Object.keys(options)) {
      if (!names.includes(key)) throw invalid("this layout has no option named " + String(key).slice(0, 40) + "; it has " + names.join(", "));
    }
    return options;
  };
  const stack = async (board, items, given) => {
    const options = optionsOf(given, ["direction", "gap"]);
    const direction = options.direction === undefined ? "column" : options.direction;
    if (direction !== "row" && direction !== "column") throw invalid("direction is \"row\" or \"column\"");
    const gap = options.gap === undefined ? 40 : options.gap;
    if (typeof gap !== "number" || !Number.isFinite(gap) || gap < 0 || gap > 10000) throw invalid("gap is a number from 0 to 10000");
    const ids = idsOf(items, 1);
    const answer = await invoke("board.block.read", { board, ids });
    const byId = new Map(answer.blocks.map((block) => [block.id, block]));
    let cursor = null;
    let last = { seq: null };
    for (const id of ids) {
      const block = byId.get(id);
      if (block === undefined) throw new NotoriousError({ code: "missing", message: "the board has no block " + String(id).slice(0, 40) });
      if (cursor === null) cursor = { x: block.x, y: block.y };
      if (block.x !== cursor.x || block.y !== cursor.y) last = await invoke("board.block.move", { board, id, x: cursor.x, y: cursor.y });
      if (direction === "row") cursor = { x: cursor.x + block.w + gap, y: cursor.y };
      else cursor = { x: cursor.x, y: cursor.y + block.h + gap };
    }
    return last;
  };
  const layoutOf = (board) => Object.freeze({
    grid: (items, given) => {
      const options = optionsOf(given, ["columns"]);
      const ids = idsOf(items, 2);
      return invoke("board.block.layout", Object.assign({ board, ids, engine: "grid" }, options.columns === undefined ? {} : { columns: options.columns }));
    },
    stack: (items, given) => stack(board, items, given),
    tree: (items, given) => {
      const options = optionsOf(given, ["direction"]);
      const ids = idsOf(items, 2);
      return invoke("board.block.layout", Object.assign({ board, ids, engine: "tree" }, options.direction === undefined ? {} : { direction: options.direction }));
    },
  });
`;
