/**
 * @module
 * This device's preferences as the Core API carries them: every preference's choices, the default
 * first, their names in the order the settings page lists them, and the schema of the settings
 * the app state holds (docs/product/app-flows.md, S-SETTINGS).
 */
import type { InferReadonly } from "@notorious/validation";
import { object, oneOf } from "@notorious/validation";

/**
 * Every preference's choices, the default first (docs/product/app-flows.md, S-SETTINGS).
 */
export const PREFERENCE_CHOICES = Object.freeze(
  {
    /**
     * On launch: reopen the last vault, or show the vault launcher.
     */
    launch: ["last", "launcher"],
    /**
     * The theme: follow Windows, or always light or dark.
     */
    theme: ["system", "light", "dark"],
    /**
     * Closing the last window: keep running in the tray, or quit (ADR-0036).
     */
    close: ["tray", "quit"],
    /**
     * Single-key shortcuts: keys without Ctrl or Alt run board shortcuts, or not, for screen
     * readers and other assistive technology, as the reference whiteboard's Accessibility setting
     * does (ADR-0051).
     */
    singleKeys: ["on", "off"],
    /**
     * Exchange rates: fetch the day's rates so Solve notes can convert money, or never reach
     * the network for them (ADR-0073). Off until the person turns it on.
     */
    exchangeRates: ["off", "on"],
    /**
     * The minimap over the board's bottom end: shown, or hidden until M or its toggle shows it
     * again (#133).
     */
    minimap: ["shown", "hidden"],
    /**
     * Mouse or trackpad: how the wheel moves the board, read from each burst of events, or
     * every wheel read as a mouse's or as a touchpad's (Preferences in the board menu, #148).
     */
    navigation: ["auto", "mouse", "trackpad"],
    /**
     * The scroll wheel: it pans the board (the default, as the reference whiteboard's does and a
     * touchpad's two fingers always do), or a mouse wheel zooms the board and Shift with it pans
     * sideways (design specification 4.18.7, #2664).
     */
    wheel: ["pans", "zooms"],
    /**
     * Collaborators' cursors on the board: shown, or hidden on this device (#148).
     */
    cursors: ["shown", "hidden"],
    /**
     * Align objects: moved, resized and drawn blocks line up with the others, with guides, or
     * not (#148).
     */
    alignment: ["on", "off"],
    /**
     * Whether another person bringing this one to their view (#184) moves this person's view:
     * followed, or left alone.
     */
    bringing: ["follow", "ignore"],
    /**
     * The selection's context toolbar: shown on every selection, or only once the keyboard goes
     * to it (Ctrl+Enter), the right-click menu offering the same rows meanwhile (#101).
     */
    toolbar: ["always", "keyboard"],
    /**
     * The board's grid: dots, lines, or none (#149); G switches between none and the last
     * style shown.
     */
    grid: ["dots", "lines", "none"],
    /**
     * Check spelling: the browser's spell checker underlines misspelled words in the text being
     * edited, or never (#212).
     */
    spelling: ["on", "off"],
    /**
     * Connect blocks brought close: releasing a dragged block runs `board.block.connect_near`
     * for it, joining it to the nearest block within reach, or leaves blocks as they were
     * dropped (#508). Off until the person turns it on.
     */
    proximity: ["off", "on"],
    /**
     * Smart drawing: a pen stroke that is clearly a shape, a line between blocks or a scribble
     * over blocks becomes that on release (`board.stroke.recognize`, #168), or every stroke stays
     * a drawing. Off until the person turns it on.
     */
    smartDrawing: ["off", "on"],
    /**
     * Link previews: the core fetches the title and thumbnail a YouTube, Vimeo or Loom video
     * link shows on its card, from the provider's public oEmbed address (#182, ADR-0268), or
     * never reaches the network for them. Off until the person turns it on.
     */
    linkPreviews: ["off", "on"],
    /**
     * Check for updates: at most once a day the core asks GitHub which version of Notorious was
     * published last, and says when it is newer than this one (#1203, ADR-0313), or never
     * reaches the network for it. On until the person turns it off.
     */
    updates: ["on", "off"],
    /**
     * The language of the app's words, dates and numbers: `auto` follows the system's
     * languages, or one of the languages the app ships (#1057, ADR-0272). English is the only
     * one so far; each language added is one more choice here and one catalog file. A stored
     * value that is not a choice reads as English. Exports never follow it.
     */
    language: ["auto", "en"],
    /**
     * Reduce motion: follow the system's setting, or always reduce motion in Notorious, or never
     * (design specification 5.4, ADR-0412). Read by the page's motion policy, so every surface's
     * next motion follows it without a reload.
     */
    motion: ["system", "on", "off"],
    /**
     * More contrast: off follows the system's more contrast setting (the page already does), on
     * steps the page's borders, muted text and focus rings up in both themes whatever the system
     * says (design specification 4.20.1, #2964).
     */
    contrast: ["off", "on"],
    /**
     * Precise selection: off, a marquee takes a block it touches (or holds whole, for a frame);
     * on, every marquee takes a block only when at least 90 percent of it is inside, the rule of
     * the long press's precise marquee (ADR-0103), without the long press (#2965).
     */
    precise: ["off", "on"],
  } as const,
);

/**
 * Every preference's name, in the order the settings page lists them.
 */
export const PREFERENCE_NAMES = [
  "launch",
  "theme",
  "close",
  "singleKeys",
  "exchangeRates",
  "minimap",
  "navigation",
  "wheel",
  "cursors",
  "alignment",
  "bringing",
  "toolbar",
  "grid",
  "spelling",
  "proximity",
  "smartDrawing",
  "linkPreviews",
  "updates",
  "language",
  "motion",
  "contrast",
  "precise",
] as const;

/**
 * This device's settings: what launch opens, the theme, what closing the last
 * window does, whether single keys run board shortcuts, whether exchange rates are fetched,
 * whether the minimap shows, how the wheel is read, whether collaborators' cursors show,
 * whether blocks line up with each other, whether being brought to someone's view is followed, how the
 * grid is drawn, whether spelling is checked while text is edited, whether a dragged block is
 * joined to the block it is dropped near, whether the app checks for updates, the language and
 * whether motion is reduced, whether the page steps its contrast up and whether a marquee takes
 * only what it covers.
 */
export const PREFERENCES = object({
  launch: oneOf(PREFERENCE_CHOICES.launch),
  theme: oneOf(PREFERENCE_CHOICES.theme),
  close: oneOf(PREFERENCE_CHOICES.close),
  singleKeys: oneOf(PREFERENCE_CHOICES.singleKeys),
  exchangeRates: oneOf(PREFERENCE_CHOICES.exchangeRates),
  minimap: oneOf(PREFERENCE_CHOICES.minimap),
  navigation: oneOf(PREFERENCE_CHOICES.navigation),
  wheel: oneOf(PREFERENCE_CHOICES.wheel),
  cursors: oneOf(PREFERENCE_CHOICES.cursors),
  alignment: oneOf(PREFERENCE_CHOICES.alignment),
  bringing: oneOf(PREFERENCE_CHOICES.bringing),
  toolbar: oneOf(PREFERENCE_CHOICES.toolbar),
  grid: oneOf(PREFERENCE_CHOICES.grid),
  spelling: oneOf(PREFERENCE_CHOICES.spelling),
  proximity: oneOf(PREFERENCE_CHOICES.proximity),
  smartDrawing: oneOf(PREFERENCE_CHOICES.smartDrawing),
  linkPreviews: oneOf(PREFERENCE_CHOICES.linkPreviews),
  updates: oneOf(PREFERENCE_CHOICES.updates),
  language: oneOf(PREFERENCE_CHOICES.language),
  motion: oneOf(PREFERENCE_CHOICES.motion),
  contrast: oneOf(PREFERENCE_CHOICES.contrast),
  precise: oneOf(PREFERENCE_CHOICES.precise),
});

/**
 * This device's settings, typed from `PREFERENCES`.
 */
export type PreferencesView = InferReadonly<typeof PREFERENCES>;
