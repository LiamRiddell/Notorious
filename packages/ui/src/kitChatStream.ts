/**
 * @module
 * The agent chat's two signs that words are coming (agent chat step 9, docs/features/agent-chat.md
 * section 7.5), which the kit's build does not carry yet. The streaming caret is a bar the width of
 * an emphasized line, a line of text high, at the end of the words so far, breathing between full
 * opacity and `opacity-caret-rest` over one `duration-breath` on ease-in-out. The thinking shimmer
 * is a band of `foreground` that crosses the `muted-foreground` text of "Thinking" once a
 * `duration-breath`, drawn as a gradient behind the text, on `ease-constant`. The fold chevron turns a quarter turn
 * over `duration-fast` on `ease-standard` (the turn and its mirror in a right to left language are
 * geometry, not design values). All stand still under reduced
 * motion, whether by the app's setting or by the system (the policy's mark on the root, ADR-0412),
 * and in forced colors the text is the system's own and the caret a `CanvasText` bar. Neither moves
 * a box: the caret is always there while words stream and only its opacity changes, and the shimmer
 * changes a background position.
 *
 * ```mermaid
 * flowchart LR
 *   WORDS["Words are streaming"] --> CARET["nui-streaming-caret: opacity 1 to opacity-caret-rest"]
 *   NONE["No words yet"] --> SHIMMER["nui-thinking-shimmer: a band crosses the text"]
 *   CARET -->|"the reply is whole"| LEAVE["data-leaving: opacity to 0, duration-fast"]
 * ```
 */

/**
 * The caret and the shimmer's sheet.
 */
export const CHAT_STREAM_CSS: string = [
  "@keyframes nui-caret-breath { 50% { opacity: var(--opacity-caret-rest); } }",
  "@keyframes nui-thinking-shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }",
  ":root .nui-streaming-caret { display: inline-block; inline-size: var(--stroke-emphasis); block-size: 1em; margin-inline-start: var(--space-0-5); vertical-align: text-bottom; background: currentColor; animation: nui-caret-breath var(--duration-breath) var(--ease-breath) infinite; }",
  ':root .nui-streaming-caret[data-leaving="true"] { animation: none; opacity: 0; transition: opacity var(--duration-fast) var(--ease-exit); }',
  ":root .nui-thinking-shimmer { color: transparent; background-image: linear-gradient(90deg, var(--muted-foreground) 0%, var(--foreground) 50%, var(--muted-foreground) 100%); background-size: 200% 100%; background-clip: text; -webkit-background-clip: text; animation: nui-thinking-shimmer var(--duration-breath) var(--ease-constant) infinite; }",
  ":root .nui-fold-chevron { display: inline-flex; transition: transform var(--duration-fast) var(--ease-standard); }",
  ':root .nui-fold-chevron[data-open="true"] { transform: rotate(90deg); }',
  ':root .nui-fold-chevron:dir(rtl):not([data-open="true"]) { transform: scaleX(-1); }',
  ":root[data-reduced-motion] .nui-fold-chevron { transition: none; }",
  ":root[data-reduced-motion] :is(.nui-streaming-caret, .nui-thinking-shimmer) { animation: none; }",
  ":root[data-reduced-motion] .nui-thinking-shimmer { background-position: 50% 0; }",
  "@media (forced-colors: active) {",
  "  :root .nui-thinking-shimmer { color: CanvasText; background: none; animation: none; }",
  "  :root .nui-streaming-caret { forced-color-adjust: none; background: CanvasText; }",
  "}",
].join("\n");
