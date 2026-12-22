/**
 * @module
 * The harness's brand colors (#221): the vault's list kept here in memory, as the core keeps it
 * in the vault's tree, so the board's style popovers show, add, rename and remove brand colors
 * as the app's do. Each change makes a new list and tells whoever listens; a name or color the
 * vault would refuse is refused here too, and the harness says so.
 */
import { BRAND_COLOR_NAME, type BrandColor, MAX_BRAND_COLORS, MY_COLOR } from "@notorious/protocol";
import { is } from "@notorious/validation";
import type { BrandPort } from "../../packages/app/src/boardStyles.ts";

/**
 * The harness vault's brand colors, in their order.
 */
let colors: readonly BrandColor[] = Object.freeze([]);

/**
 * Who hears the list change.
 */
const listeners = new Set<() => void>();

/**
 * The next id a color added here takes.
 */
let next = 0;

/**
 * Puts `list` in place and tells every listener.
 */
function keep(list: readonly BrandColor[]): void {
  colors = Object.freeze([...list]);
  for (const listener of listeners) listener();
}

/**
 * Sets the harness vault's brand colors, as a story starts with them; an empty list by default.
 */
export function seedBrandColors(list: readonly BrandColor[] = []): void {
  keep(list);
}

/**
 * The harness vault's brand colors now.
 */
export function harnessBrandColors(): readonly BrandColor[] {
  return colors;
}

/**
 * The brand port the harness's style popovers use; `say` reports a refusal.
 */
export function harnessBrandPort(say: (message: string) => void): BrandPort {
  return {
    colors: () => colors,
    add: (name, hex) => {
      if (!is(BRAND_COLOR_NAME, name) || !is(MY_COLOR, hex)) {
        say("Not a brand color");
      } else if (colors.length >= MAX_BRAND_COLORS) {
        say("A vault keeps 50 brand colors at most");
      } else keep([...colors, { id: `brand-${++next}`, name, hex }]);
    },
    rename: (id, name) => {
      if (!is(BRAND_COLOR_NAME, name)) say("Not a brand color name");
      else keep(colors.map((color) => color.id === id ? { ...color, name } : color));
    },
    remove: (id) => keep(colors.filter((color) => color.id !== id)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
