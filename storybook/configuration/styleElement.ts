/**
 * @module
 * Style sheet text made safe to put inside a `<style>` element in Storybook's preview head
 * (main.ts). The page's sheet is ours, but it holds the kit's and Tailwind's rules and the
 * kit's typefaces, so any text in it that would close the element early is escaped.
 */

/**
 * The sheet with every closing style tag, in any letter case (`</style`, `</STYLE`), written
 * with an escaped slash, which CSS reads as the same characters and HTML never reads as a tag.
 */
export function insideStyleElement(css: string): string {
  if (typeof css !== "string") return "";
  return css.replace(/<\/(style)/gi, "<\\/$1");
}
