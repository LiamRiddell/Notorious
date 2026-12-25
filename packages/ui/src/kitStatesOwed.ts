/**
 * @module
 *
 * The kit classes that lack a state, each with why (#4181, ADR-0692). The `control-states` rule
 * fails on a class that lacks a hover or a held rule and is not here, and on a reason here the
 * sheet no longer needs.
 */

/**
 * Why a class lacks a state.
 */
export type OwedReason =
  | { readonly kind: "field" | "owed"; readonly reason: string }
  | { readonly kind: "answered-by"; readonly by: string; readonly reason: string };

/**
 * The reasons by class: `press` for a hover or a held rule it lacks, `focus` for a focus story.
 */
export type OwedStates = ReadonlyMap<
  string,
  { readonly press?: OwedReason; readonly focus?: OwedReason }
>;

/**
 * Every class that lacks a state today. The list only shrinks: a new part draws its states.
 */
export const OWED_STATES: OwedStates = new Map([
  ["nui-activity-entry", {
    press: {
      kind: "owed",
      reason: "An entry that opens its block fills under the pointer and not when held.",
    },
    focus: {
      kind: "owed",
      reason: "An entry that opens its block takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-avatar-stack", {
    press: {
      kind: "owed",
      reason: "A stack that opens the people list fills under the pointer and not when held.",
    },
    focus: {
      kind: "owed",
      reason: "A stack that opens the people list takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-banner__toggle", {
    press: { kind: "answered-by", by: "nui-button", reason: "The toggle is a kit button." },
    focus: { kind: "answered-by", by: "nui-button", reason: "The toggle is a kit button." },
  }],
  ["nui-board-bar__part", {
    press: {
      kind: "answered-by",
      by: "nui-button",
      reason: "Each part of the path is a kit button.",
    },
    focus: { kind: "answered-by", by: "nui-button", reason: "Each part is a ghost kit button." },
  }],
  ["nui-board-card", {
    focus: {
      kind: "owed",
      reason: "The link inside takes the keyboard and the card shows it. No focus story yet.",
    },
  }],
  ["nui-board-switcher-list__action", {
    press: {
      kind: "answered-by",
      by: "nui-board-switcher-list__row",
      reason: "The same element is a row of the list.",
    },
    focus: { kind: "owed", reason: "A footer action takes the keyboard. No focus story yet." },
  }],
  ["nui-board-switcher-list__item", {
    press: {
      kind: "answered-by",
      by: "nui-board-switcher-list__row",
      reason: "The row inside it takes the press.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-board-switcher-list__row",
      reason: "It wraps the row, which is highlighted.",
    },
  }],
  ["nui-board-switcher-list__row", {
    focus: {
      kind: "owed",
      reason:
        "The highlighted row's fill stands for focus, which stays in the field. No focus story yet.",
    },
  }],
  ["nui-board-switcher-list__row-more", {
    press: {
      kind: "owed",
      reason: "The row's menu button fills under the pointer and not when held.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-board-switcher-list__row",
      reason: "It is for the pointer alone. The keyboard opens the same menu from the row.",
    },
  }],
  ["nui-breadcrumb__link", {
    focus: { kind: "owed", reason: "A step of the path takes the keyboard. No focus story yet." },
  }],
  ["nui-card", {
    press: {
      kind: "owed",
      reason: "A card that opens something lifts under the pointer and not when held.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-card__hit",
      reason: "The button that covers the card takes the keyboard.",
    },
  }],
  ["nui-card__hit", {
    press: {
      kind: "answered-by",
      by: "nui-card",
      reason: "It covers the card, which draws the states.",
    },
    focus: {
      kind: "owed",
      reason: "The button that covers the card takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-checkbox__box", {
    press: {
      kind: "owed",
      reason: "The box changes its edge under the pointer and nothing when held.",
    },
  }],
  ["nui-checkbox__label", {
    press: {
      kind: "answered-by",
      by: "nui-checkbox__box",
      reason: "A press on the label is a press on the box.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-checkbox__box",
      reason: "The box takes the keyboard, not its label.",
    },
  }],
  ["nui-comment-pin", {
    focus: { kind: "owed", reason: "A pin on the canvas takes the keyboard. No focus story yet." },
  }],
  ["nui-context-toolbar__field", {
    press: {
      kind: "field",
      reason: "A press puts the caret in it, and the focused field is the answer.",
    },
    focus: { kind: "owed", reason: "The toolbar's field takes the keyboard. No focus story yet." },
  }],
  ["nui-context-toolbar__step", {
    press: { kind: "owed", reason: "The size steppers fill under the pointer and not when held." },
    focus: { kind: "owed", reason: "The font size buttons take the keyboard. No focus story yet." },
  }],
  ["nui-filter-chip__main", {
    press: { kind: "owed", reason: "The chip fills under the pointer and not when held." },
    focus: { kind: "owed", reason: "The chip's name takes the keyboard. No focus story yet." },
  }],
  ["nui-filter-chip__remove", {
    press: {
      kind: "owed",
      reason: "The chip's remove button fills under the pointer and not when held.",
    },
    focus: {
      kind: "owed",
      reason: "The chip's remove button takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-history-graph__row", {
    press: { kind: "owed", reason: "A version's row fills under the pointer and not when held." },
    focus: {
      kind: "owed",
      reason:
        "The active row's fill stands for focus, which stays on the list. No focus story yet.",
    },
  }],
  ["nui-input", {
    press: {
      kind: "field",
      reason: "A press puts the caret in it, and the focused field is the answer.",
    },
  }],
  ["nui-item", {
    press: {
      kind: "owed",
      reason:
        "A block on the board shows its corner buttons under the pointer and nothing when held.",
    },
    focus: {
      kind: "owed",
      reason:
        "A block is reached with the canvas's own keys and drawn selected. No focus story yet.",
    },
  }],
  ["nui-link-card__link", {
    press: {
      kind: "owed",
      reason: "The card's link is underlined under the pointer and unchanged when held.",
    },
    focus: { kind: "owed", reason: "The card's link takes the keyboard. No focus story yet." },
  }],
  ["nui-list-row", {
    focus: {
      kind: "answered-by",
      by: "nui-list-row__hit",
      reason: "The button or link that covers the row takes the keyboard.",
    },
  }],
  ["nui-list-row__hit", {
    press: {
      kind: "answered-by",
      by: "nui-list-row",
      reason: "It covers the row, which draws the states.",
    },
    focus: {
      kind: "owed",
      reason: "The button or link that covers the row takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-menu__item", {
    focus: {
      kind: "owed",
      reason:
        "The highlighted row's fill stands for focus, never a ring (2.1.11). No focus story yet.",
    },
  }],
  ["nui-note-check", {
    press: { kind: "owed", reason: "A note's check box has the pointing hand alone." },
    focus: {
      kind: "owed",
      reason: "A note's check box is a control of its own. No focus story yet.",
    },
  }],
  ["nui-note-line__tip", {
    press: {
      kind: "owed",
      reason: "It shows the whole message under the pointer, and a press does nothing.",
    },
    focus: {
      kind: "owed",
      reason: "The tip shows its message to the keyboard. No focus story yet.",
    },
  }],
  ["nui-option-card", {
    press: { kind: "owed", reason: "The card lifts under the pointer and not when held." },
    focus: {
      kind: "answered-by",
      by: "nui-option-card__control",
      reason: "The control that covers the card takes the keyboard.",
    },
  }],
  ["nui-option-card__control", {
    press: {
      kind: "answered-by",
      by: "nui-option-card",
      reason: "It covers the card, which draws the states.",
    },
    focus: {
      kind: "owed",
      reason: "The control that covers the card takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-page__title-button", {
    focus: {
      kind: "owed",
      reason: "The page's name takes the keyboard to be renamed. No focus story yet.",
    },
  }],
  ["nui-prompt-box__quick", {
    press: { kind: "answered-by", by: "nui-button", reason: "It wraps a kit button." },
    focus: { kind: "answered-by", by: "nui-button", reason: "It wraps a kit button." },
  }],
  ["nui-prompt-box__switch", {
    press: { kind: "owed", reason: "The mode switch fills under the pointer and not when held." },
    focus: { kind: "owed", reason: "The mode switch takes the keyboard. No focus story yet." },
  }],
  ["nui-radio-group__label", {
    press: {
      kind: "answered-by",
      by: "nui-radio-group__radio",
      reason: "A press on the label is a press on the circle.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-radio-group__radio",
      reason: "The circle takes the keyboard, not its label.",
    },
  }],
  ["nui-radio-group__radio", {
    focus: { kind: "owed", reason: "The circle takes the keyboard. No focus story yet." },
  }],
  ["nui-replay-timeline__marker", {
    press: { kind: "owed", reason: "A marker on the timeline has the pointing hand alone." },
    focus: { kind: "owed", reason: "A marker takes the keyboard. No focus story yet." },
  }],
  ["nui-replay-timeline__track", {
    press: { kind: "owed", reason: "The timeline's track has the pointing hand alone." },
    focus: {
      kind: "owed",
      reason: "The track takes the keyboard as a slider. No focus story yet.",
    },
  }],
  ["nui-search-trigger", {
    focus: { kind: "owed", reason: "The search button takes the keyboard. No focus story yet." },
  }],
  ["nui-section__toggle", {
    press: {
      kind: "owed",
      reason: "The heading darkens its chevron under the pointer and nothing when held.",
    },
    focus: {
      kind: "owed",
      reason: "The heading that folds its section takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-select__option", {
    focus: {
      kind: "owed",
      reason:
        "The highlighted option's fill stands for focus, never a ring (2.1.11). No focus story yet.",
    },
  }],
  ["nui-side-panel__handle", {
    press: {
      kind: "owed",
      reason: "The panel's edge shows a line under the pointer, the same one while dragged.",
    },
    focus: {
      kind: "owed",
      reason: "The panel's edge takes the keyboard to be resized. No focus story yet.",
    },
  }],
  ["nui-sidebar-item__main", {
    press: {
      kind: "answered-by",
      by: "nui-sidebar-item",
      reason: "It covers the row, which draws the states.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-sidebar-item",
      reason: "It covers the row, whose ring the story reads.",
    },
  }],
  ["nui-slider", {
    press: { kind: "owed", reason: "The slider has the pointing hand alone." },
    focus: { kind: "owed", reason: "The slider takes the keyboard. No focus story yet." },
  }],
  ["nui-sticky", {
    press: {
      kind: "owed",
      reason: "A sticky answers as every block does, and nothing shows when held.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-item",
      reason: "A sticky is a block, and is reached as every block is.",
    },
  }],
  ["nui-style-popover__add", {
    press: { kind: "owed", reason: "The add button fills under the pointer and not when held." },
    focus: { kind: "owed", reason: "The add button takes the keyboard. No focus story yet." },
  }],
  ["nui-style-popover__line", {
    press: { kind: "owed", reason: "A line style fills under the pointer and not when held." },
    focus: { kind: "owed", reason: "A line style takes the keyboard. No focus story yet." },
  }],
  ["nui-style-popover__link", {
    press: { kind: "owed", reason: "The link changes under the pointer and not when held." },
    focus: { kind: "owed", reason: "The link takes the keyboard. No focus story yet." },
  }],
  ["nui-style-popover__swatch", {
    focus: { kind: "owed", reason: "A swatch takes the keyboard. No focus story yet." },
  }],
  ["nui-switch", {
    press: { kind: "owed", reason: "The switch has the pointing hand alone." },
  }],
  ["nui-text-check", {
    press: { kind: "owed", reason: "A list's check box has the pointing hand alone." },
    focus: {
      kind: "owed",
      reason: "A list's check box is a control of its own. No focus story yet.",
    },
  }],
  ["nui-textarea", {
    press: {
      kind: "field",
      reason: "A press puts the caret in it, and the focused field is the answer.",
    },
  }],
  ["nui-title-bar__button", {
    focus: { kind: "owed", reason: "A button of the bar takes the keyboard. No focus story yet." },
  }],
  ["nui-title-bar__switcher", {
    press: { kind: "owed", reason: "The board's name fills under the pointer and not when held." },
    focus: { kind: "owed", reason: "The board's name takes the keyboard. No focus story yet." },
  }],
  ["nui-title-bar__tab", {
    focus: { kind: "owed", reason: "A tab of the bar takes the keyboard. No focus story yet." },
  }],
  ["nui-title-bar__tab-close", {
    press: {
      kind: "owed",
      reason: "The tab's close button fills under the pointer and not when held.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-title-bar__tab",
      reason: "It is for the pointer alone. The keyboard closes the tab itself.",
    },
  }],
  ["nui-tool-flyout__swatch-cell", {
    focus: {
      kind: "owed",
      reason: "A swatch of the flyout takes the keyboard. No focus story yet.",
    },
  }],
  ["nui-tool-rail__ask", {
    focus: { kind: "owed", reason: "The agent's button takes the keyboard. No focus story yet." },
  }],
  ["nui-tools-row", {
    press: {
      kind: "answered-by",
      by: "nui-tools-row__pick",
      reason: "The button inside it takes the press.",
    },
    focus: {
      kind: "answered-by",
      by: "nui-tools-row__pick",
      reason: "The button inside the row takes the keyboard.",
    },
  }],
  ["nui-tools-row__grip", {
    focus: {
      kind: "owed",
      reason: "The grip takes the keyboard to move the row. No focus story yet.",
    },
  }],
  ["nui-tools-row__pick", {
    press: {
      kind: "answered-by",
      by: "nui-tools-row",
      reason: "The row around it fills under the pointer.",
    },
    focus: {
      kind: "owed",
      reason: "The button inside the row takes the keyboard. No focus story yet.",
    },
  }],
]);
