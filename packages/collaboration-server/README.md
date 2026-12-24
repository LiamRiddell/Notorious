# @notorious/collaboration-server

Board actors, locks, presence, threads and the activity log, run in board workers; and the history
worker, which replays a board's history from its own copy.

May depend on: `@notorious/protocol`, `@notorious/model`, `@notorious/vault`, `@notorious/commands`
(see engineering.md).

## What is here

- `src/boardActor.ts`, with `src/actorState.ts` and `src/actorChanges.ts`: one board's actor:
  commands in order, the writer's budget, batches once per frame, reads from committed state.
- `src/locks.ts`: the lock table: editing and held locks, frames covering their contents,
  all-or-nothing requests, agent leases.
- `src/applyOperations.ts`, with `src/pendingBoard.ts` and `src/operationBlocks.ts`: a command's
  edits checked against the board and applied all or none, answering the edits that undo them.
- `src/run.ts`: a `run` of registered commands planned into one change.
- `src/history.ts`: each writer's undo and redo on a board.
- `src/server.ts`: sessions (hello first, subscribe before acting) routed to actors.
- `src/client.ts`: a client that keeps a replica of each board it subscribes to.
- `src/worker.ts`: the board worker that hosts the server.
- `src/contentActor.ts`: the content actor, the one writer of a content document (ADR-0406).
- `src/contentDocuments.ts`, `src/contentMessages.ts`, `src/contentWorker.ts`: the content worker,
  one actor per document id and the edit tokens that let a board's writer edit it (ADR-0436).
- `src/replayTracks.ts`, `src/replayIndex.ts`: a board's history as plain data, per block, text and
  connector (ADR-0040).
- `src/replaySession.ts`: a playhead over the index: frames, compare.
- `src/replayHost.ts`, `src/replayWorker.ts`: the history worker's sessions, and the worker.
- `src/replayClient.ts`: the core's side of the history worker.
- `src/commitMessage.ts`: who made a change and why, read from its commit message.

The protocol is in collaboration-protocol.md; the measurements in ADR-0014.
`deno task benchmark:collaboration` times fifteen writers in real time;
`deno task benchmark:history` scrubs a 10,000-block board's history while an agent writes to it, and
times the agent's writes too.
