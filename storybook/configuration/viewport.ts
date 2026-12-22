/**
 * @module
 * The size every story is drawn at in a test run, as one of Storybook's viewports. Storybook's
 * Vitest plugin sets the page's viewport before each story to the viewport its `viewport`
 * global names, or to 1200 by 900 when it names none. Vitest opens each page at the viewport
 * its project names, so when the two differ every story file resized the page twice: once when
 * its frame opened and once when its first story ran. At a device pixel ratio other than 1, a
 * resize in a browser that has opened many story files can wait minutes for the renderer, and
 * the stories at 1.5x and 2x timed out in a full run while they passed alone (#1403). The run
 * opens its pages at STORY_VIEWPORT and names it in the stories' globals, so Storybook asks for
 * the size the page already has and nothing is resized after the page opens.
 */

/**
 * The size the stories are drawn at in a test run, in CSS pixels: Storybook's own default, the
 * size every story has been written and checked at. The screenshots are taken at 1280 by 800
 * (screenshots.ts), a page of their own.
 */
export const STORY_VIEWPORT = Object.freeze({ width: 1200, height: 900 });

/**
 * The key of STORY_VIEWPORT among Storybook's viewports.
 */
export const STORY_VIEWPORT_KEY = "storyTests";

/**
 * Storybook 10.6.1's own viewports (`MINIMAL_VIEWPORTS` in `storybook/viewport`), written out
 * here because nothing outside Storybook's install may import it. The toolbar's viewport menu
 * shows only the `viewport` parameter's options when it names any, so they are listed again
 * beside STORY_VIEWPORT to keep the menu as it was.
 */
export const STORYBOOK_VIEWPORTS = Object.freeze({
  mobile1: { name: "Small mobile", styles: { height: "568px", width: "320px" }, type: "mobile" },
  mobile2: { name: "Large mobile", styles: { height: "896px", width: "414px" }, type: "mobile" },
  tablet: { name: "Tablet", styles: { height: "1112px", width: "834px" }, type: "tablet" },
  desktop: { name: "Desktop", styles: { height: "1024px", width: "1280px" }, type: "desktop" },
});

/**
 * STORY_VIEWPORT in the shape of Storybook's `viewport` parameter, listed in the toolbar's
 * viewport menu after Storybook's own sizes.
 */
export const STORY_VIEWPORT_PARAMETER = Object.freeze({
  options: {
    ...STORYBOOK_VIEWPORTS,
    [STORY_VIEWPORT_KEY]: {
      name: "Story tests",
      styles: {
        width: `${STORY_VIEWPORT.width}px`,
        height: `${STORY_VIEWPORT.height}px`,
      },
      type: "desktop",
    },
  },
});

/**
 * The `viewport` global that picks STORY_VIEWPORT, in Storybook's own shape.
 */
export const STORY_VIEWPORT_GLOBAL = Object.freeze({
  value: STORY_VIEWPORT_KEY,
  isRotated: false,
});
