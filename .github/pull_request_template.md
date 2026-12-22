## What changes

Before:

After:

## Decision

Leave this out unless the change is a design decision: the context, the choice, the alternatives and
what it costs.

## Docs

Which pages in `docs/` this changes. If `packages/` changed and `docs/` did not, say why.

## Tests

- Unit tests for each function added or changed:
- Adversarial tests (security, and the paths real people take):

## Checklist

- [ ] `deno task verify` passes
- [ ] A UI change: what `deno task ui:check` reported, and each non-blocking finding answered
- [ ] A changeset in `.changeset/`
- [ ] A "Decision" section above for any new or reversed decision
      ([decisions.md](../docs/contributing/decisions.md))
