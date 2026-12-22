/**
 * @module
 * The motion demo and the swap stack (design philosophy, "Show what a choice does"), two parts the
 * kit's build does not carry yet. A motion demo is a small stage that plays what a setting does on a
 * handful of blocks, in a loop: `pan` slides the blocks up and down, `zoom` grows and shrinks them
 * about the stage's middle. A swap stack holds the words and demos of a choice one over the other and
 * shows the chosen one, which slides in from the side the choice sits on, the way the segmented
 * control's thumb slides, over `duration-swap` on `ease-standard`. Both sides are read in the page's
 * direction. Under reduced motion, the policy's mark on the
 * root, nothing loops and nothing slides: a demo is drawn still at the middle of its motion and the
 * chosen layer replaces the other in one frame. Under forced colors the blocks keep their edges in
 * the system's text color. The loop is two `duration-breath`, one breath out and one back, on
 * `ease-breath`; no token of its own, since it is the working mark's own rhythm.
 *
 * ```mermaid
 * flowchart LR
 *   CHOICE["A choice: Pan or Zoom"] --> STACK["SwapStack: the layer of the choice"]
 *   STACK --> DEMO["MotionDemo: loops while its layer is chosen"]
 *   STACK --> WORDS["Words: one plain sentence"]
 *   REDUCED["Reduced motion"] -->|"still"| DEMO
 * ```
 */

/**
 * The demo stage's height: two `space-16`, so it holds a board of three rows of `space-10` blocks
 * with a little of each cut by the edge, which is what shows a pan.
 */
export const MOTION_DEMO_HEIGHT = "calc(var(--space-16) * 2)";

/**
 * The tone of the block at each place of the demo, in reading order: a spread of the kit's tones so
 * the blocks tell one another apart while they move.
 */
export const MOTION_DEMO_TONES: readonly string[] = Object.freeze([
  "blue",
  "green",
  "signal",
  "neutral",
  "signal",
  "blue",
  "green",
  "neutral",
  "blue",
]);

/**
 * The demo's rules: the stage, its board of blocks, the wheel's chip and the two loops.
 */
export const MOTION_DEMO_CSS: string = [
  "@keyframes nui-motion-demo-pan { from { transform: translateY(var(--space-4)); } to { transform: translateY(calc(var(--space-4) * -1)); } }",
  "@keyframes nui-motion-demo-zoom { from { transform: scale(0.8); } to { transform: scale(1.4); } }",
  `:root .nui-motion-demo { position: relative; overflow: hidden; inline-size: 100%; block-size: ${MOTION_DEMO_HEIGHT}; border-radius: var(--radius-lg); background: var(--canvas); box-shadow: inset 0 0 0 1px var(--border); pointer-events: none; user-select: none; }`,
  ":root .nui-motion-demo__board { position: absolute; inset: 0; margin: auto; inline-size: max-content; block-size: max-content; display: grid; grid-template-columns: repeat(3, var(--space-10)); grid-auto-rows: var(--space-10); gap: var(--space-3); }",
  ":root .nui-motion-demo__block { border-radius: var(--radius-md); }",
  ...["blue", "green", "signal", "neutral"].map((tone) =>
    `:root .nui-motion-demo__block[data-tone="${tone}"] { background: var(--tone-${tone}-bg); box-shadow: inset 0 0 0 1px var(--tone-${tone}-border); }`
  ),
  ':root .nui-motion-demo[data-motion="pan"] .nui-motion-demo__board { transform: translateY(calc(var(--space-2) * -1)); }',
  ':root .nui-motion-demo[data-motion="zoom"] .nui-motion-demo__board { transform: scale(1.15); }',
  ":root .nui-motion-demo__chip { position: absolute; inset-block-start: var(--space-2); inset-inline-end: var(--space-2); display: grid; place-items: center; inline-size: var(--control-sm); block-size: var(--control-sm); border-radius: var(--radius-full); background: var(--card); color: var(--foreground); box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--glass-border); }",
  ":root .nui-motion-demo__pointer { position: absolute; inset: 0; margin: auto; display: grid; place-items: center; inline-size: var(--space-6); block-size: var(--space-6); color: var(--foreground); }",
  ':root .nui-motion-demo:not([data-motion="zoom"]) .nui-motion-demo__pointer { display: none; }',
  ":root:not([data-reduced-motion]) .nui-motion-demo[data-playing] .nui-motion-demo__board { animation-duration: calc(var(--duration-breath) * 2); animation-timing-function: var(--ease-breath); animation-iteration-count: infinite; animation-direction: alternate; }",
  ':root:not([data-reduced-motion]) .nui-motion-demo[data-playing][data-motion="pan"] .nui-motion-demo__board { animation-name: nui-motion-demo-pan; }',
  ':root:not([data-reduced-motion]) .nui-motion-demo[data-playing][data-motion="zoom"] .nui-motion-demo__board { animation-name: nui-motion-demo-zoom; }',
  "@media (forced-colors: active) {",
  "  :root .nui-motion-demo, :root .nui-motion-demo__chip { forced-color-adjust: none; background: Canvas; box-shadow: inset 0 0 0 1px CanvasText; color: CanvasText; }",
  "  :root .nui-motion-demo__block { background: Canvas; box-shadow: inset 0 0 0 1px CanvasText; }",
  "}",
].join("\n");

/**
 * How far a layer of the swap stack slides, one `space-4`, and the side each leaves towards: the
 * first layer sits at the start and the second at the end, as the control's items do.
 */
export const SWAP_STACK_CSS: string = [
  ":root .nui-swap-stack { display: grid; min-inline-size: 0; }",
  ":root .nui-swap-stack__layer { grid-area: 1 / 1; min-inline-size: 0; transition: opacity var(--duration-swap) var(--ease-standard), transform var(--duration-swap) var(--ease-standard), visibility var(--duration-swap) var(--ease-standard); }",
  ':root .nui-swap-stack__layer[data-active="false"] { opacity: 0; visibility: hidden; }',
  ':root .nui-swap-stack__layer[data-active="false"][data-side="start"] { transform: translateX(calc(var(--space-4) * -1)); }',
  ':root .nui-swap-stack__layer[data-active="false"][data-side="end"] { transform: translateX(var(--space-4)); }',
  ":root[data-reduced-motion] .nui-swap-stack__layer { transition: none; transform: none; }",
].join("\n");
