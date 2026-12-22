# @notorious/model

Block types, the board schema on Loro and file-format migrations. This is the only package that
imports `loro-crdt`; everything else reads and writes documents through what it exports.

- `CrdtDocument`: one CRDT document (a board or the vault tree), with import, export, the canonical
  snapshot that compaction writes (for a thinned document, rebuilt on the snapshot it started from),
  the thinned snapshot that keeps history only after a cut, and what a chunk builds on, which holds
  a cut back (ADR-0064).
- `Board`: blocks (notes, stickies, frames), their text, position, size, nesting and connectors.
  Every input is checked; a refused edit throws a `BoardError` naming the problem. A spatial index
  answers which blocks a rectangle overlaps and which frame holds a point, and keeps the stacking
  order: each block's and connector's key `z` in its band. A block may be locked in place
  (`setLocked`, `lockOf`, `lockedBlocks`), and `lockRefusal` says which edits that lock refuses
  (ADR-0071).
- `@notorious/model/blocks`, with no Loro: the kinds' definitions, and the stacking order the page
  shares with the board: the keys (`keyBetween`, `placeRun`), the bands and draw order
  (`StackOrder`, `drawOrder`) and the arrange rules (`planArrange`) (ADR-0070).
- `@notorious/model/fragment`, with no Loro: the board fragment a copy travels as, read whole before
  a paste, and the edits that add one under new ids (ADR-0066).
- `@notorious/model/limits`, with no Loro: `MAX_TEXT` and `textLimitOf`, the most text a block
  holds, which the page reads to plan a replacement the board will accept.
- `VaultTree`: projects and boards, their names, order and nesting, as a movable tree.
- `readSchema`, `migrateBoard`: the board's schema version and the migrations between versions,
  which run as ordinary CRDT edits.
- `generateBoard`: realistic boards of any size from a seed, for tests and benchmarks.
- `BoardHistoryReader`: a board's history replayed forwards a change at a time, reporting what each
  change did to each block and connector as plain data, for the history worker's replay index
  (ADR-0040). `historySpans` lists the same changes in the same order without replaying them, for
  choosing a cut.

The formats and the reasons behind them are in vault-format.md and ADR-0007.

May depend on: `@notorious/protocol` (see engineering.md).
