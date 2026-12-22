# @notorious/solve-engine

Solve Engine in our own pool of workers, working out every note (ADR-0017), and later the datasets
for data connectors.

May depend on: `@notorious/protocol`, `@notorious/model` (see engineering.md).

## What is here

- `src/pool.ts`: the pool the core uses: note affinity, newest text wins, workers on first use.
- `src/worker.ts` and `src/solveMessages.ts`: a Solve worker and its messages.
- `src/evaluate.ts`: working out one note's lines with the engine, which never reaches the network.
- `src/exchangeRates.ts`: the exchange rates the core keeps and hands to every worker, their schema
  and age (ADR-0073).
- `src/rateBook.ts`: a worker's rates, put where the engine's conversion reads them.
- `src/ratesWorker.ts` and `src/ratesFetch.ts`: the rates worker the shell host starts for one
  fetch, fenced to the one rates host.

The core imports the main entry (the pool) only; the engine is imported by the workers through
`@notorious/solve-engine/engine`.
