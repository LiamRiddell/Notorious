/**
 * @module
 * @notorious/solve-engine/engine: working out notes with Solve Engine itself, for the Solve
 * workers and the tests. Kept apart from the main entry so the core, which only runs the pool,
 * never loads the engine.
 */
export {
  evaluateNote,
  makeEngine,
  MAX_NOTE_TEXT,
  MAX_RESULT_TEXT,
  type NoteLine,
  type NoteWorkedOut,
  offlineMessage,
  type ParsedNoteLine,
  parseNote,
  ratesNote,
  shownLines,
  shownText,
} from "./src/evaluate.ts";
export {
  addAmounts,
  AMOUNTS_PER_SUM,
  buildsOnNames,
  noteTotal,
  readsOtherLines,
  totalAmounts,
} from "./src/noteTotal.ts";
export { PRIME_EVERY_MS, RateBook } from "./src/rateBook.ts";
export {
  cacheSlot,
  caretOf,
  definedName,
  kindOf,
  NoteLanguage,
  offered,
  readableDetail,
  readableTokens,
  TOKEN_CACHE_LINES,
  wordStart,
} from "./src/noteLanguage.ts";
export {
  EngineCache,
  handleSolveMessage,
  MAX_ENGINES,
  type SolveReply,
} from "./src/solveMessages.ts";
