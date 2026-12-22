/**
 * @module
 * The kit's reduced motion forms, under the motion policy's mark on the root (design
 * specification 5.4, ADR-0412). The kit's build writes each form under the system's
 * `prefers-reduced-motion`, so the app's own Reduce motion setting would not reach it; these are
 * the same forms under `:root[data-reduced-motion]`, which the policy sets while motion is
 * reduced, whether by the setting or by the system. They leave this sheet when a synced build
 * writes its forms under the root's mark. The first form leaves a dialog and a sheet out (a
 * recorded kit patch, #1713): they fade under reduced motion, which `DIALOG_MOTION_CSS` draws.
 */

/**
 * Every reduced form the kit's build writes, as `[selector, declarations]`, in its order.
 */
export const KIT_REDUCED_FORMS: readonly (readonly [string, string])[] = Object.freeze([
  [
    "[data-slot]:not(.nui-dialog):not(.nui-sheet)",
    "transition: none !important; animation: none !important;",
  ],
  [".nui-breathe", "animation: none !important; opacity: 1;"],
  [".nui-button__loader", "animation: none;"],
  [".nui-progress-bar__fill", "transition: none;"],
  [
    '.nui-progress-bar[data-state="indeterminate"] .nui-progress-bar__fill',
    "animation: none; transform: none;",
  ],
  [".nui-progress-bar__value.nui-progress-bar__still", "display: block;"],
  [".nui-progress-bar__text[data-still-only]", "display: flex;"],
  [".nui-step-dots__dot", "transition: none;"],
  [".nui-page__title-button", "transition: none;"],
  [".nui-board-switcher-list__row", "transition: none;"],
  [".nui-side-panel__handle::after", "transition: none;"],
  ['.nui-activity-entry[data-clickable="true"]', "transition: none;"],
  [".nui-history-graph__row", "transition: none;"],
  ['.nui-prompt-box[data-leaving="true"]', "animation: none; opacity: 0;"],
]);

/**
 * The kit's reduced forms under the root's mark.
 */
export const REDUCED_MOTION_CSS: string = KIT_REDUCED_FORMS.map(([selector, declarations]) =>
  `:root[data-reduced-motion] ${selector} { ${declarations} }`
).join("\n");
