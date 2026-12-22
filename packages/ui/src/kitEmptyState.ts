/**
 * @module
 * The empty state's cascade (design specification §4.12, #1718), which the kit's build does not
 * carry yet: on first paint a kit `EmptyState`'s icon (or its media), title, description and
 * action rise `space-2` and fade in, each over `duration-entrance` on `ease-out-strong`, one
 * `duration-stagger` after the one before. Under reduced motion, whether by the app's setting or
 * by the system (the policy's mark on the root, ADR-0412), they appear together with no
 * animation. Nothing moves the empty state's box: the rise is a transform.
 *
 * ```mermaid
 * flowchart LR
 *   ICON["Icon, at 0"] --> TITLE["Title, one stagger"]
 *   TITLE --> DESCRIPTION["Description, two"]
 *   DESCRIPTION --> ACTION["Action, three"]
 *   ACTION --> EXTRA["Anything under it, four"]
 * ```
 */

/**
 * The parts of an empty state in the order they cascade in.
 */
export const EMPTY_STATE_CASCADE: readonly string[] = Object.freeze([
  ":is(.nui-empty-state__icon, .nui-empty-state__media)",
  ".nui-empty-state__title",
  ".nui-empty-state__description",
  ".nui-empty-state__action",
  ".nui-empty-state__extra",
]);

/**
 * The delay of the part at `step` in the cascade: a whole number of `duration-stagger`.
 */
export function cascadeDelay(step: number): string {
  const whole = Number.isFinite(step) ? Math.max(0, Math.floor(step)) : 0;
  return whole === 0 ? "0s" : `calc(var(--duration-stagger) * ${whole})`;
}

/**
 * The cascade's sheet: the one rise, and each part's delay, only while motion is not reduced.
 */
export const EMPTY_STATE_CSS: string = [
  "@keyframes nui-empty-state-rise { from { opacity: 0; transform: translateY(var(--space-2)); } }",
  ...EMPTY_STATE_CASCADE.map((part, step) =>
    `:root:not([data-reduced-motion]) .nui-empty-state ${part} { ` +
    "animation: nui-empty-state-rise var(--duration-entrance) var(--ease-out-strong) both; " +
    `animation-delay: ${cascadeDelay(step)}; }`
  ),
].join("\n");
