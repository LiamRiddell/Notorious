/**
 * @module
 * @notorious/ui. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/ui";

export {
  BRAND_COLORS,
  BrandError,
  CLOVER,
  MARK_MAX_PX,
  MARK_MIN_PX,
  markSvg,
  SMALL_CUT_BELOW_PX,
  usesSmallCut,
} from "./src/brand.ts";
export type { MarkColor, MarkOptions } from "./src/brand.ts";
export {
  BOARD_BACKGROUND_KEYS,
  BOARD_BACKGROUND_LABELS,
  BOARD_BACKGROUNDS,
  type BoardBackgroundKey,
  type BoardGround,
  boardGround,
  isBoardBackgroundKey,
} from "./src/boardBackground.ts";
export {
  BOARD_PALETTE,
  BOARD_PALETTE_NAMES,
  boardColorToken,
  boardInkToken,
  boardPaletteCss,
  HIGHLIGHT_PALETTE_NAMES,
  STICKY_PALETTE_NAMES,
  type StickyPaletteName,
} from "./src/boardPalette.ts";
export { NOTE_EDITOR_ERROR_CSS } from "./src/kitNoteEditorError.ts";
export { NOTE_FACE_CSS, NOTE_PROSE_FONT_TOKEN } from "./src/kitNoteFace.ts";
export {
  STICKY_EDGE,
  STICKY_PAPER,
  stickyPaperEdgeToken,
  stickyPaperInkToken,
  stickyPaperToken,
} from "./src/stickyPaper.ts";
export {
  gridMove,
  isCustomColor,
  isPaletteName,
  MAX_HEX_INPUT,
  MAX_MY_COLORS,
  MAX_RECENT_COLORS,
  parseHexInput,
  rememberColor,
  SWATCHES_PER_ROW,
  swatchLabel,
} from "./src/colorChoice.ts";
export type {
  BoardPaletteCssOptions,
  BoardPaletteName,
  PaletteSwatch,
} from "./src/boardPalette.ts";
export { densityCss, ICON_SIZES, RADIUS, SIZE, SPACING, STROKE, TYPE } from "./src/density.ts";
export type { IconSizeName, TypeName, TypeStyle } from "./src/density.ts";
export {
  hasIcon,
  ICON_BOX,
  ICON_LINE,
  ICON_LINE_SHARE,
  ICON_MAX_PX,
  ICON_MIN_PX,
  IconError,
  iconLineWidth,
  iconNames,
  iconNudge,
  iconPath,
  iconSet,
  iconSize,
  iconSvg,
  iconViewBox,
} from "./src/icons.ts";
export type { IconOptions, IconSet } from "./src/icons.ts";
export { ICON_SOURCE } from "./src/iconMap.ts";
export {
  SKELETON_BAR,
  SKELETON_GAP,
  SKELETON_LINE,
  SKELETON_MOST_BARS,
  SKELETON_ROW,
  SKELETON_SHAPES,
  type SkeletonBar,
  skeletonBars,
  type SkeletonRequest,
  type SkeletonShape,
} from "./src/skeleton.ts";
export {
  MAX_PIXEL_RATIO,
  MAX_SNAP_COORDINATE,
  pixelRatio,
  PixelSnapError,
  snapPointToDevicePixels,
  snapToDevicePixels,
} from "./src/pixelSnap.ts";
export { AREA_DIM_CLASS, AREA_DIM_COLORS, AREA_DIM_SPREAD, areaDimCss } from "./src/areaDim.ts";
export type { AreaDimCssOptions, AreaDimToken } from "./src/areaDim.ts";
export {
  BOARD_ITEM_EDGE,
  BOARD_TEXT_SELECTION,
  FLYOUT_CURRENT_LABEL,
  SELECTION_COLORS,
  SELECTION_SCOPE,
  SELECTION_TOOLS,
  selectionCss,
} from "./src/selection.ts";
export type { SelectionCssOptions, SelectionToken } from "./src/selection.ts";
export { canvasTypeCss, CARD_BLOCK_ATTRIBUTE } from "./src/canvasType.ts";
export {
  DIALOG_SCROLL_CUE_CSS,
  fitPanel,
  FLYOUT_SCROLL_CUE_CSS,
  MENU_CSS,
  MENU_HEIGHT_CSS,
  MENU_MARGIN,
  MENU_SCROLL_CUE_CSS,
  MIN_PANEL_WIDTH,
  moreRows,
  panelLift,
  placementHeight,
  scrollsOnItsOwn,
  shiftIntoWindow,
  tabStopOf,
} from "./src/menuFit.ts";
export type { MenuRowState, MoreRows, PanelFit, PanelGeometry, PanelPlace } from "./src/menuFit.ts";
export { BREATH_CSS } from "./src/kitBreath.ts";
export {
  CASCADE_STEPS,
  CHROME_TYPE_CSS,
  FLOATING_RADIUS_CSS,
  FLYOUT_CSS,
  FLYOUT_MOTION_CSS,
  FORCED_COLORS_CSS,
  ISLAND_CSS,
  ISLAND_DETAILS_CSS,
  ISLAND_PRESS_CSS,
  KIT_AMENDMENTS_CSS,
  MENU_GEOMETRY_CSS,
  MENU_MOTION_CSS,
  SEGMENTED_THUMB_CSS,
  SWATCH_HOVER_CSS,
  TITLE_STRIP_CSS,
  TOOLTIP_CSS,
  UNAVAILABLE_TOOL_CSS,
  VISUAL_PASS_CSS,
} from "./src/kitAmendments.ts";
export { NAVIGATION_PANEL_CSS } from "./src/kitNavigation.ts";
export { KEY_PRESS_ATTRIBUTE, markKeyPresses, PRESSABLE_SELECTOR } from "./src/keyPress.ts";
export type { PressableElement } from "./src/keyPress.ts";
export { color, isColor, ThemeError, THEMES, tokensCss } from "./src/theme.ts";
export type { ColorName, ThemeName, TokensCssOptions } from "./src/theme.ts";
export {
  BLUR_TOKENS,
  RADIUS_TOKENS,
  SPACING_TOKENS,
  STROKE_TOKENS,
  TOKENS_SOURCE,
  Z_TOKENS,
} from "./src/tokens.ts";
export { SIZE_TOKENS } from "./src/sizeTokens.ts";
export {
  DURATION,
  DURATION_TOKENS,
  EASING,
  EASING_TOKENS,
  LINE_TOKENS,
  OPACITY,
  OPACITY_TOKENS,
  SCALE,
  SCALE_TOKENS,
} from "./src/motionTokens.ts";
export { COLOR_TOKENS, SHADOW_TOKENS } from "./src/colorTokens.ts";
export { FONT_FAMILIES, TYPE_TOKENS } from "./src/typeTokens.ts";
export {
  TITLE_BAR_ACTIONS,
  TITLE_BAR_BINDING,
  TITLE_BAR_CSS,
  TITLE_BAR_READY_EVENT,
  TITLE_BAR_SCRIPT,
  TITLE_BAR_SCRIPT_SHA256,
  titleBarHtml,
  type TitleBarOptions,
} from "./src/titleBar.ts";
export {
  hearDismissals,
  PAGE_CLOCK,
  PAGE_GROUP,
  TOOLTIP_DELAY_MS,
  TOOLTIP_GRACE_MS,
  type TooltipClock,
  TooltipController,
  TooltipGroup,
} from "./src/tooltipController.ts";
