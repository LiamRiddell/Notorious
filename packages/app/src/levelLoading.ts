/**
 * @module
 * The zoom level's name while the board has not arrived (#3372): its number is a skeleton, so the
 * button must not be read as a percent. `holdLevelLoading` gives the button a name that says it
 * is loading, marks it `aria-disabled` and takes the tooltip's percent away, and answers the
 * function that puts back what was there.
 */

/**
 * The part of an element this reads and writes, so a test can hand it a plain object.
 */
export interface LevelElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelectorAll(selector: string): Iterable<LevelElement>;
}

/**
 * Names `button` `label` and marks it disabled, drops the `title` of it and of its parts (the
 * tooltip's percent), and answers the function that restores each attribute it changed.
 */
export function holdLevelLoading(button: LevelElement, label: string): () => void {
  const kept: Array<[LevelElement, string, string | null]> = [];
  const hold = (element: LevelElement, name: string, value: string | null) => {
    kept.push([element, name, element.getAttribute(name)]);
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  };
  hold(button, "aria-label", label);
  hold(button, "aria-disabled", "true");
  hold(button, "title", null);
  for (const part of button.querySelectorAll("[title]")) hold(part, "title", null);
  return () => {
    for (const [element, name, value] of kept.toReversed()) {
      if (value === null) element.removeAttribute(name);
      else element.setAttribute(name, value);
    }
  };
}
