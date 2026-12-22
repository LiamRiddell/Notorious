/**
 * @module
 * The light and dark themes in Storybook, applied the way the app's page applies them: the
 * page's style sheet holds both themes' tokens (`tokensCss({ followSystem: true })`), and a
 * `data-theme` attribute on the root element picks one over the system's choice. The toolbar's
 * Theme switch sets that attribute, and the board harness redraws the canvas in the new colors
 * when it changes, as the app does when the system's theme changes.
 */

/**
 * The themes, light first, as `@notorious/ui` names them.
 */
export const STORY_THEMES = Object.freeze(["light", "dark"] as const);

/**
 * A theme's name.
 */
export type StoryTheme = (typeof STORY_THEMES)[number];

/**
 * The global the toolbar's switch sets, in Storybook's own shape: its toolbar entry and the
 * value every story starts with.
 */
export const THEME_GLOBAL = Object.freeze({
  globalTypes: {
    theme: {
      description: "The app's color theme",
      toolbar: {
        title: "Theme",
        icon: "mirror",
        items: [
          { value: "light", title: "Light", icon: "sun" },
          { value: "dark", title: "Dark", icon: "moon" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
});

/**
 * The theme a global's value names; anything that is not a theme's name is light.
 */
export function themeOf(value: unknown): StoryTheme {
  return value === "dark" ? "dark" : "light";
}

/**
 * The element whose attribute picks the theme: the page's root, or a stand-in in tests.
 */
export interface ThemedRoot {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

/**
 * Applies a theme to the root element and answers it; the attribute is written only when it
 * changes, so watchers of the attribute see one change per switch.
 */
export function applyTheme(root: ThemedRoot, value: unknown): StoryTheme {
  const theme = themeOf(value);
  if (root.getAttribute("data-theme") !== theme) {
    root.setAttribute("data-theme", theme);
  }
  return theme;
}
