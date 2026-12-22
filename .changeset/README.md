# Changesets

Every change that a release note should mention adds one Markdown file here, named for the change
(`vault-chunk-files.md`, say):

```markdown
---
type: added
---

Boards are stored as write-once chunk files in the vault.
```

`type` is one of `added`, `changed`, `fixed`, `removed` or `security`. The description is one or two
plain sentences in the house voice (American English, no hype). `deno task release <version>` folds
every changeset into `CHANGELOG.md` and deletes it.
