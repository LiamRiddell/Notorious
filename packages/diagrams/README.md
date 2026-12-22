# @notorious/diagrams

The diagram-rendering interface and its one adapter (a request, ADR-0334). The page asks a
`DiagramRenderer` for a diagram's drawing: SVG text with its size, or the problem with the source
and the line it is on. diagrams.md describes how a Mermaid block is drawn, checked, shown and
exported.

May depend on, as `tools/boundaries.ts` and engineering.md allow:

- `@notorious/validation`, for its errors and for reading fields of what a library throws.
- `mermaid`, which only this package imports, from `src/mermaidAdapter.ts`, with `import()` the
  first time a diagram is drawn.

## What is here

- `module.ts`, the interface: `DiagramRenderer`, what it answers (`DiagramOutcome`), and the check
  every drawing passes before it is shown (`drawnSvgProblem`: no script, no event handler, no
  embedded page and no outside address) with its natural size (`drawnSize`, `sizedSvg`).
- `mermaid.ts`, the adapter: `MermaidRenderer` draws one diagram at a time with Mermaid's strictest
  settings, which a diagram's front matter cannot loosen, and reads Mermaid's refusals into a
  message and a line (`mermaidProblem`).

Mermaid needs a page to lay text out, so the adapter runs only in the page; its tests stand a fake
library in its place, and the Storybook stories of the Mermaid block draw real diagrams.
