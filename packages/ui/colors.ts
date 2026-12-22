/**
 * @module
 * @notorious/ui/colors: the style popover every color control on the board opens, in the reference
 * whiteboard's shape (#202, ADR-0076), and its parts, made of the kit's own parts and classes. Kept
 * apart from
 * `@notorious/ui/react`, whose components wrap the shadcn base, so a page that draws only the kit
 * never loads that base.
 */
export {
  BoardStylePopover,
  type BoardStylePopoverProps,
  nearestStop,
  STYLE_PARTS,
  type StyleChoice,
  type StylePart,
  thicknessStops,
} from "./src/react/boardStylePopover.tsx";
export {
  brandNameProblem,
  BrandPart,
  type BrandPartProps,
  type BrandSwatch,
  brandSwatches,
  MAX_BRAND_NAME,
  MAX_BRAND_SWATCHES,
} from "./src/react/styleBrand.tsx";
export {
  COLOR_MODELS,
  type ColorModel,
  ColorPicker,
  type ColorPickerProps,
  readFields,
  spectrumAt,
  spectrumKey,
} from "./src/react/colorPicker.tsx";
export {
  hexToRgb,
  type Hsb,
  hsbToRgb,
  type Hsl,
  hslToRgb,
  parseChannel,
  type Rgb,
  rgbToHex,
  rgbToHsb,
  rgbToHsl,
} from "./src/colorSpace.ts";
export {
  LineStyles,
  opacityPercent,
  readThickness,
  sliderAccepts,
  STROKE_STYLES,
  type StrokeStyle,
  StyleSlider,
  type StyleSliderProps,
  THICKNESS_PRESETS,
  THICKNESS_RANGE,
  ThicknessPresets,
  type ThicknessPresetsProps,
  wholeThickness,
} from "./src/react/styleLines.tsx";
export {
  AddColorButton,
  type RevealFrame,
  revealScrollTop,
  STYLE_SWATCH_COLUMNS,
  SWATCH_RING_REACH,
  SWATCH_ROWS_KEPT,
  swatchFill,
  SwatchGrid,
  type SwatchGridProps,
  type SwatchPalette,
  SwatchScroll,
  swatchScrollFloor,
  type SwatchScrollProps,
} from "./src/react/styleSwatches.tsx";
