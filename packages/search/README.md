# @notorious/search

The search index, ranking and typo tolerance (ADR-0145), the search worker that serves it
(ADR-0146), and the index saved on disk a board at a time (ADR-0154).

- `words.ts` splits text into normalized words.
- `termDictionary.ts` holds every word sorted, for word starts and typos.
- `searchIndex.ts` is the index: blocks in, ranked results out.
- `boardText.ts` decides what a block or connector reads as.
- `segment.ts` writes and reads a board's saved entries, with the version they were read at.
- `segmentStore.ts` keeps those files in the search index folder, one per board.
- `sealedSegmentStore.ts` seals them for an encrypted vault, under the key derived for device
  caches, and opens them again, in the worker's memory.
- `searchHost.ts` keeps the index in the worker and answers the `search.*` requests.
- `searchClient.ts` is the core's side of the worker.
- `worker.ts` is the worker itself.

May depend on: `@notorious/protocol`, `@notorious/model`, `@notorious/storage` (see engineering.md).
