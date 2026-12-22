/**
 * @module
 * Where the keyboard goes as Settings comes and goes (ADR-0574). Settings takes the navigation
 * panel's place, so the control a person pressed (the panel's Settings row, Ctrl+, from the canvas,
 * the File menu) is gone or behind the screen when Settings draws: the keyboard goes to the section
 * shown in Settings' sidebar, unless it is already inside Settings. When Settings is left (Back,
 * Escape, the mark) and the screen that replaces it has not taken the keyboard, it goes to the
 * Notorious mark, which opens the navigation panel, so it is never left on nothing.
 *
 * The decisions are plain functions over a small scene so they are tested without a page;
 * `sceneOf` reads the real one.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["Settings draws"] --> INSIDE{"Focus inside Settings?"}
 *   INSIDE -->|"yes"| KEEP["Leave it"]
 *   INSIDE -->|"no"| SECTION{"A section is shown?"}
 *   SECTION -->|"yes"| TOSECTION["Focus the section"]
 *   SECTION -->|"no"| TOFIRST["Focus the first control"]
 *   LEAVE["Settings is left"] --> TAKEN{"Does anything have focus?"}
 *   TAKEN -->|"yes"| KEPT["Leave it"]
 *   TAKEN -->|"no"| MARK["Focus the mark"]
 * ```
 */

/**
 * Something that can take the keyboard.
 */
export interface Focusable {
  focus(): void;
}

/**
 * What Settings' focus decisions read.
 */
export interface SettingsFocusScene {
  /**
   * Whether the keyboard is on the page's body, which is where it falls when its element is removed.
   */
  readonly onBody: boolean;
  /**
   * Whether the keyboard is inside Settings' page.
   */
  readonly insideSettings: boolean;
  /**
   * The section shown, as a control in the sidebar.
   */
  readonly section: Focusable | null;
  /**
   * The first control in Settings' sidebar.
   */
  readonly firstControl: Focusable | null;
  /**
   * The Notorious mark.
   */
  readonly mark: Focusable | null;
}

/**
 * What a decision did.
 */
export type FocusMove = "section" | "first" | "mark" | "kept" | "none";

/**
 * Moves the keyboard into Settings as it draws: to the section shown, else the first control,
 * unless it is already inside Settings. Answers where it went.
 */
export function takeFocusForSettings(scene: SettingsFocusScene): FocusMove {
  if (scene.insideSettings) return "kept";
  const target = scene.section ?? scene.firstControl;
  if (target === null) return "none";
  target.focus();
  return scene.section === null ? "first" : "section";
}

/**
 * Gives the keyboard to the mark once Settings is left, when nothing has taken it: a screen that
 * took it (the board's canvas, Home's page) keeps it. Answers where it went.
 */
export function restoreFocusAfterSettings(scene: SettingsFocusScene): FocusMove {
  if (!scene.onBody) return "kept";
  if (scene.mark === null) return "none";
  scene.mark.focus();
  return "mark";
}

/**
 * The scene the page is in now.
 */
export function sceneOf(page: Document): SettingsFocusScene {
  const sidebar = page.getElementById("settings-sidebar");
  const workspace = sidebar?.parentElement ?? null;
  const active = page.activeElement;
  const control = (selector: string) => sidebar?.querySelector<HTMLElement>(selector) ?? null;
  return {
    onBody: active === null || active === page.body,
    insideSettings: active !== null && workspace?.contains(active) === true,
    section: control("[data-state='active']"),
    firstControl: control("button"),
    mark: page.getElementById("titlebar-menu"),
  };
}
