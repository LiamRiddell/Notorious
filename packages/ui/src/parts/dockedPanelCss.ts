/**
 * @module
 * The style of the docked panel part (`dockedPanel.tsx`), every value a kit token. A made part's
 * style sits in the kit amendments sheet (`KIT_AMENDMENTS_CSS`), the one place a rule the kit's
 * build lacks is kept (ADR-0410, ADR-0686).
 */

/**
 * The docked panels' one shell (design specification §4.7, #1711): at the end edge
 * `chrome-inset` in, from under the people bar (`chrome-inset` + `control-xl` + `chrome-gap`), on
 * the floating material at `radius-island`; the header `control-xl` 48 with the title
 * `space-4` from the start and the controls `space-1` apart ending `space-2` from the end; the
 * views `space-4` inline and `space-2` below; row lists `space-2` inline. It slides in from its
 * edge over `duration-base` on `ease-in-out-sharp` and leaves over `duration-swap` on
 * `ease-exit`; one taking another's place cross fades with `blur-swap` over `duration-swap`.
 * Under reduced motion it fades in over `duration-fast` and is gone at once.
 */
export const DOCKED_PANEL_CSS: string = [
  ":root .nui-docked-panel { position: absolute; z-index: var(--z-panel); inset-inline-end: var(--chrome-inset); top: calc(var(--chrome-inset) + var(--control-xl) + var(--chrome-gap)); display: flex; flex-direction: column; pointer-events: auto; }",
  ":root [data-board-side-panel] > .nui-side-panel { flex: 1; min-height: 0; border-radius: var(--radius-island); }",
  ":root .nui-docked-panel__shell { display: flex; flex: 1; min-height: 0; flex-direction: column; overflow: hidden; border-radius: var(--radius-island); }",
  ":root .nui-docked-panel__header { display: flex; flex: none; align-items: center; gap: var(--space-1); height: var(--control-xl); padding-inline: var(--space-4) var(--space-2); }",
  ":root .nui-docked-panel__title { display: flex; flex: 1; min-width: 0; align-items: center; gap: var(--space-2); margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
  ":root .nui-docked-panel__views { flex: none; padding: 0 var(--space-4) var(--space-2); }",
  ":root .nui-docked-panel__body { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: var(--space-2); padding: 0 var(--space-2) var(--space-2); }",
  "@keyframes nui-docked-panel-enter { from { opacity: 0; transform: translateX(calc(100% + var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-leave { to { opacity: 0; transform: translateX(calc(100% + var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-enter-rtl { from { opacity: 0; transform: translateX(calc(-100% - var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-leave-rtl { to { opacity: 0; transform: translateX(calc(-100% - var(--chrome-inset))); } }",
  "@keyframes nui-docked-panel-swap { from { opacity: 0; filter: blur(var(--blur-swap)); } }",
  "@media (prefers-reduced-motion: no-preference) {",
  '  :root .nui-docked-panel[data-enter="slide"] { animation: nui-docked-panel-enter var(--duration-base) var(--ease-in-out-sharp) both; }',
  '  :root .nui-docked-panel[data-enter="swap"] .nui-docked-panel__shell > * { animation: nui-docked-panel-swap var(--duration-swap) var(--ease-standard) both; }',
  "  :root .nui-docked-panel[data-menu-closing] { animation: nui-docked-panel-leave var(--duration-swap) var(--ease-exit) both; }",
  '  :root .nui-docked-panel[data-enter="slide"]:dir(rtl) { animation-name: nui-docked-panel-enter-rtl; }',
  "  :root .nui-docked-panel[data-menu-closing]:dir(rtl) { animation-name: nui-docked-panel-leave-rtl; }",
  "}",
  "@media (prefers-reduced-motion: reduce) {",
  '  :root .nui-docked-panel[data-enter="slide"] { animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }',
  "}",
].join("\n");
