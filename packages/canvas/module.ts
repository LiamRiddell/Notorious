/**
 * @module
 * @notorious/canvas: the board drawn on the GPU with PixiJS, its camera, its spatial index and
 * its gestures. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/canvas";

export type { BlockKind, ConnectorPath } from "@notorious/model/blocks";
export {
  type BlockDrawing,
  type BorderMarks,
  borderMarks,
  CARD_PADDING,
  cardTextLook,
  colorNumber,
  drawBoxBorder,
  drawCardShape,
  FALLBACK_DRAWING,
  type Grip,
  inkOn,
  KEPT_BORDERS,
  MAX_BORDER_MARKS,
  type NameLabel,
  type OwnLook,
  type PenPaint,
  type PenStroke,
  type PicturePlace,
  reflowOriginalSize,
  type ShapeLook,
  shapeLook,
  type ShapePen,
  styleFor,
  type TextLook,
  type TextStyle,
  textStyle,
} from "./src/blocks/drawing.ts";
export { NOTE_BODY_INSET } from "./src/blocks/note.ts";
export { MAX_INTERNED, StyleInterner } from "./src/styleInterning.ts";
export { BLOCK_DRAWINGS, drawingOf, joinBlockDrawings } from "./src/blocks/registry.ts";
export {
  type BlockRules,
  gripHolds,
  gripScale,
  GROUP_MINIMUM,
  type HandleRule,
  HANDLES_FOR,
  handlesFor,
  offeredHandle,
  rulesOf,
  scalesType,
} from "./src/blocks/rules.ts";
export { TEXT_DRAWING } from "./src/blocks/text.ts";
export { strokePaint } from "./src/inkPaint.ts";
export {
  type FreehandLine,
  freehandOutline,
  type FreehandPoint,
  measuredPressure,
} from "./src/freehand.ts";
export {
  averageMeasure,
  layoutText,
  type MeasureText,
  TEXT_INSET,
  TEXT_LEADING,
  textDirection,
  type TextLayout,
  type TextLayoutOptions,
  type TextLine,
  TextLines,
} from "./src/textLayout.ts";
export {
  averageWidth,
  type CharacterWidth,
  FIT_CACHE_SIZE,
  FIT_SIZES,
  FIT_SLACK,
  type FitBox,
  type FitStyle,
  fitText,
  SMALLEST_FIT_SIZE,
  textAtSize,
  type TextFit,
} from "./src/textFit.ts";
export {
  demandFonts,
  fontsChanged,
  fontsVersion,
  fontWidths,
  onFontDemand,
  onFontsChanged,
  onScriptText,
  warmFontsForText,
} from "./src/fontWidths.ts";
export { fontOf, type ThemeFonts } from "./src/blocks/styleLook.ts";
export {
  HEADER_BAND,
  HEADER_FULL_LEAST,
  HEADER_GAP_PIXELS,
  HEADER_GRIP,
  HEADER_HEIGHT_PIXELS,
  HEADER_HIDE_WIDTH,
  headerForm,
  headerIconMask,
  headerLabel,
  joinHeaderIcons,
  MAXIMUM_HEADERS,
  untitledName,
} from "./src/blockHeaders.ts";
export { ACTION_PADDING, actionScreenRect, type DrawnAction } from "./src/headerActions.ts";
export { type DrawnLabel, type LabelForm, sameLabel, shownLabel } from "./src/drawnLabels.ts";
export {
  ACTION_FOCUS_RING,
  headerColors,
  headerStyle,
  labelColor,
  type LabelElement,
  type LabelStyle,
  labelStyle,
  NameLabelLayer,
  pinnedStyle,
  type PinView,
  ZOOM_VARIABLE,
} from "./src/nameLabels.ts";
export { isPinned, type NamePin, type PinInput, pinName, samePin } from "./src/namePin.ts";
export {
  ConnectorLabelLayer,
  LABEL_ZOOM,
  type LabelPoint,
  type PlacedLabel,
  placedLabels,
  placedStyle,
  pointAlong,
  readableAngle,
  samePlace,
} from "./src/connectorLabels.ts";
export {
  ALL_LINES_UP_TO,
  BAR_ALPHA,
  drawable,
  type LineLayout,
  type LineWindow,
  type PictureSource,
  sameDrawing,
  type SceneBlock,
  type SceneChip,
} from "./src/blockSprite/spriteTypes.ts";
export { BlockSprite } from "./src/blockSprite/blockSprite.ts";
export { lineLayout, linePlacement, startAligned } from "./src/blockSprite/lineLayout.ts";
export { ArrivalPeek, PAGE_PEEK_TIMERS, PEEK_DELAY_MS, PeekIntent } from "./src/peekIntent.ts";
export { FOLD_MS, foldEase, folds, MOST_FOLDING } from "./src/cardFolds.ts";
export {
  collapsedHeight,
  collapsedResizeHeight,
  type DrawnSize,
  FOLDED_STRIP_HEIGHT,
  type RenderedBlock,
  renderedRect,
} from "./src/renderedRect.ts";
export {
  BAR_TEXT_SIZE,
  type BlockForm,
  blockForm,
  CLOSE_ZOOM,
  FAR_HEIGHT,
  FAR_ZOOM,
  layerDraws,
  STEP_DOWN,
  type TextForm,
  textForm,
} from "./src/levelOfDetail.ts";
export {
  LIVE_GROUP_ID_PREFIX,
  LIVE_STYLE_ATTRIBUTE,
  type LiveGrouped,
  type LiveStyle,
  liveStyle,
  type LiveStyled,
  type LiveStyleGroup,
  liveStyleGroup,
  type StyleWrites,
} from "./src/liveStyle.ts";
export {
  BOARD_LINK_DRAWING,
  LINK_PREVIEW_MINIMUM,
  LINK_PREVIEW_TOP,
  linkCaption,
  linkPicture,
} from "./src/blocks/boardLink.ts";
export {
  cropToFit,
  layoutPreview,
  type LinkPreview,
  MAX_PREVIEW_TILES,
  MAX_SHOWN_NAME,
  plainName,
  PREVIEW_FRAME,
  PREVIEW_TONES,
  type PreviewRect,
  type PreviewTone,
  type SceneLink,
  type SummaryTileLike,
} from "./src/linkLook.ts";
export { paintPreview, type PreviewPainter, PreviewTextures } from "./src/previewTextures.ts";
export { TILE_EDGE_WIDTH, tileColor, toneColor } from "./src/previewTiles.ts";
export {
  LOADING_PICTURE,
  PICTURE_COPY_SIDE,
  type PictureBitmap,
  type PictureState,
  type ScenePicture,
  type TableCovers,
} from "./src/pictureLook.ts";
export {
  type LaidOutLine,
  layoutLines,
  type LineResult,
  MAX_LINE_CHARACTERS,
  NoteLines,
} from "./src/noteLayout.ts";
export {
  cardBelow,
  type CardFrame,
  type CardLayer,
  type DrawnCard,
  drawnHeight,
  type DrawnLine,
  type DrawnPeek,
  type DrawnPeer,
  MAX_DRAWN_HEIGHT,
  reuseCard,
  sameCards,
  sameContent,
} from "./src/cardLayer.ts";
export {
  clipPathOf,
  encloses,
  intersection,
  NO_ROOM,
  sameClip,
  showsAny,
} from "./src/frameClip.ts";
export { concealedBy, touchesOnlyHidden } from "./src/hiddenContent.ts";
export {
  type LayerChanges,
  type LayeredSceneBlock,
  type SceneLayer,
  SceneLayers,
} from "./src/sceneLayers.ts";
export { type LineMarks, lineMarks, PathData, pathNumber } from "./src/lineMarks.ts";
export {
  BURIAL_STEP,
  type BurialSource,
  type BuriedLine,
  buryingCard,
  endsPassedOver,
  LineBurial,
  sameLine,
  steppedBounds,
} from "./src/lineBurial.ts";
export { type BuriedStroke, BuriedStrokes, type StrokePainter } from "./src/buriedStrokes.ts";
export {
  boardToScreen,
  type Camera,
  centeredCamera,
  clampZoom,
  edgePoint,
  fitRects,
  HOME_CAMERA,
  LADDER_TOLERANCE,
  ladderStep,
  MAX_ZOOM,
  MIN_ZOOM,
  overlaps,
  pan,
  type Point,
  type Rect,
  screenToBoard,
  visibleRect,
  ZOOM_LADDER,
  zoomAt,
} from "./src/camera.ts";
export {
  GRID_FADE_FULL,
  GRID_FADE_START,
  GRID_LEVELS,
  GRID_STYLES,
  type GridBackground,
  gridBackground,
  gridColor,
  type GridLevel,
  gridLevels,
  gridSpacing,
  type GridStyle,
  isGridStyle,
} from "./src/gridBackground.ts";
export { AGENT_CHIP_COMMAND } from "./src/agentChips.ts";
export { FILE_DROP_SIZE, type FileDrop } from "./src/fileDrop.ts";
export { BoardScene } from "./src/scene/boardScene.ts";
export {
  buriedLine,
  MAX_BURIED_LINES,
  MAX_BURIED_STROKES,
  type SceneConnector,
} from "./src/sceneConnector.ts";
export { ERASE_DIM, GRID_SIZE, LINE_TEXTS_PER_FRAME } from "./src/scene/sceneConstants.ts";
export type { SceneLock, SceneOptions, ScenePeer } from "./src/sceneParties.ts";
export { mapNodesAreDrawn, setMapNodesDrawn } from "./src/mindMapNodes.ts";
export { type PlaceRequest, type SceneEvents } from "./src/sceneEvents.ts";
export {
  CARET_MARGIN,
  MAX_READING_ZOOM,
  READABLE_PIXELS,
  READING_MS,
  READING_PIXELS,
  readingZoom,
  revealShift,
  visibleHeight,
} from "./src/readingCamera.ts";
export { addTools, isAddTool } from "./src/addTools.ts";
export {
  COMMENT_CURSOR,
  COMMENT_TOOL,
  type CommentTarget,
  type Decorations,
  DRAFT_THRESHOLD,
  DRAG_THRESHOLD,
  EDGE_SPEED,
  EDGE_ZONE,
  edgePanSpeed,
  edgesOf,
  ERASE_TOOL,
  ERASER_CURSOR,
  ERASER_RADIUS,
  type GestureEnd,
  type InputHost,
  type LeftOut,
  lockableTool,
  MAX_INK_SAMPLES,
  MIN_DRAFT_WIDTH,
  type Modifiers,
  NO_DECORATIONS,
  NO_MODIFIERS,
  type PointerKind,
  pointerKindOf,
  type PreviewPlace,
  type Reshape,
  SceneInput,
  type SelectionGesture,
  toGrid,
  type Tool,
  TOUCH_DRAG_THRESHOLD,
  TOUCH_REACH,
  type TypeScale,
} from "./src/sceneInput.ts";
export { scaleBox, scaledTypeSize } from "./src/resizeScaling.ts";
export {
  type FollowingBlock,
  groupCommit,
  groupPreview,
  type GroupTurn,
  type GroupTurnTarget,
  type RotateGroupGesture,
  turnAbout,
  type TurnedPlace,
  type TurningBlock,
} from "./src/selectionRotation.ts";
export {
  type ListenedCanvas,
  type ListenedElement,
  type ListenedInput,
  listenToBoard,
  modifiersOf,
  typingTarget,
} from "./src/sceneListeners.ts";
export { heldKeyName, HeldNudge, type NudgeMove } from "./src/heldNudge.ts";
export {
  type LinkClickAction,
  linkClickAction,
  type LinkClickContext,
  type LinkPressKind,
} from "./src/linkClick.ts";
export {
  SCENE_GESTURES,
  type SceneGesture,
  SelectionFrameReporter,
  selectionScreenRect,
} from "./src/selectionReport.ts";
export { DOT_OFFSET } from "./src/connectionDots.ts";
export {
  type FoldBadge,
  foldBadgeAt,
  foldBadgeRect,
  foldBadgeText,
  MOST_SHOWN,
} from "./src/foldBadges.ts";
export { BlockFolds } from "./src/blockFolds.ts";
export {
  MAX_REACTION_ROWS,
  MOST_COUNTED,
  REACTION_MIN_WIDTH,
  REACTION_PILL_HEIGHT,
  reactionCountText,
  type ReactionHover,
  type ReactionPill,
  reactionPillAt,
  reactionPills,
  type ReactionRow,
} from "./src/reactionPills.ts";
export { showReactionPills } from "./src/blockMarks.ts";
export {
  cssColor,
  emptyFrame,
  hoverShape,
  MAX_OUTLINES,
  outlinesOnScreen,
  selectionShapes,
} from "./src/overlay/overlayShapes.ts";
export { edgeLine } from "./src/overlayLines.ts";
export {
  FLASH_RING,
  type FlashRing,
  type FoundRing,
  type HoverInput,
  type OverlayFrame,
  type OverlayHost,
  type OverlayHover,
  type OverlayLabel,
  type OverlayLock,
  type OverlayStyle,
  type SelectionInput,
} from "./src/overlay/overlayTypes.ts";
export { handleCenter, SceneOverlay } from "./src/overlay/sceneOverlay.ts";
export {
  linkBadgeRect,
  LOCK_BADGE_GAP,
  LOCK_BADGE_MIN_WIDTH,
  LOCK_BADGE_SIZE,
  lockBadgeRect,
  MAX_LOCK_BADGES,
} from "./src/overlayBadges.ts";
export {
  boundsOf,
  CORNER_ONLY_BELOW,
  cursorFor,
  type Handle,
  HANDLE_REACH,
  HANDLE_SIZE,
  handleAt,
  HANDLELESS_BELOW,
  type HandlePoint,
  handlePoints,
  HANDLES,
  type MarqueeCandidate,
  marqueeHits,
  marqueeRect,
  type ResizeOptions,
  resizeRect,
  scaleRects,
  shownHandles,
  SIDE_HANDLES_FROM,
} from "./src/selectionGeometry.ts";
export {
  type LineSpan,
  type MoveSnap,
  type ResizeSnap,
  SNAP_DISTANCE,
  type SnapAxis,
  type SnapEdges,
  type SnapGuide,
  snapMove,
  snapResize,
  SnapTargets,
} from "./src/snapping.ts";
export {
  BURST_GAP_MS,
  DERIVED_LEGACY_DELTA_RATIO,
  LINE_HEIGHT_PIXELS,
  looksLikeMouseWheel,
  MAX_PAN_PER_EVENT,
  MAX_PINCH_ZOOM_PER_EVENT,
  MOUSE_NOTCH_MINIMUM_PIXELS,
  MOUSE_ZOOM_STEP,
  type NavigationMode,
  PAGE_HEIGHT_PIXELS,
  PINCH_ZOOM_SENSITIVITY,
  WHEEL_DELTA_PER_NOTCH,
  type WheelChoice,
  WheelClassifier,
  wheelDeltaInPixels,
  type WheelInput,
  type WheelIntent,
} from "./src/wheel.ts";
export {
  isZoomMotionSettled,
  ladderMotion,
  startZoomMotion,
  stepZoomMotion,
  ZOOM_EASING_TIME_CONSTANT_MS,
  ZOOM_SETTLED_TOLERANCE,
  type ZoomMotion,
} from "./src/cameraMotion.ts";
export {
  cssColorToNumber,
  type NoteColors,
  type OverlayTokens,
  type PaletteColor,
  paletteToken,
  peerColor,
  readSceneTheme,
  readStickyPaper,
  type SceneTheme,
  type StickyPaper,
  stickyPaperToken,
  SYNTAX_CATEGORIES,
  toneBorderToken,
  type Translucent,
} from "./src/sceneTheme.ts";
export {
  FALLBACK_NOTE_COLORS,
  FALLBACK_OVERLAY,
  FALLBACK_STICKY_PAPER,
  FALLBACK_THEME,
  STICKY_RADIUS,
  STICKY_SHADOW_LIGHT,
} from "./src/sceneThemeFallback.ts";
export {
  liftReach,
  liftSide,
  LiftSprite,
  liftTexture,
  MAX_SHADOW_LAYERS,
  MAX_SHADOW_LENGTH,
  paintLift,
  paintLiftShadows,
  type PaperLift,
  readShadow,
  type ShadowLayer,
} from "./src/paperLift.ts";
export { type Ease, type SceneMotion, sceneMotion } from "./src/canvasMotion.ts";
export {
  PEER_IDLE_MS,
  PEER_INTERVAL_MS,
  PEER_SNAP_PIXELS,
  PEER_TRAIL_MS,
  PeerMotion,
  type PeerPlace,
  type PeerPoint,
} from "./src/peerMotion.ts";
export {
  MAX_PEER_CHAT,
  MAX_PEER_NAME,
  peerChat,
  peerLabel,
  peerTextColor,
} from "./src/peerLabels.ts";
export {
  MAX_PEER_BLOCKS,
  MAX_PEER_OUTLINES,
  type OverlayPeerSelection,
  PEER_RING_GAP,
  PEER_SELECTION_ALPHA,
} from "./src/peerSelections.ts";
export { CELL_SIZE, gridCells, SpatialIndex } from "./src/spatialIndex.ts";
export {
  boardToMap,
  drawableBlock,
  drawItems,
  drawPeerViews,
  type MapSize,
  mapToBoard,
  MIN_VIEW_SIZE,
  MINIMAP_PADDING,
  MINIMAP_REACH,
  type MinimapBlock,
  type MinimapItem,
  type MinimapItems,
  minimapItems,
  type MinimapLayout,
  minimapLayout,
  minimapLook,
  MinimapPainter,
  type MinimapPeerView,
  PEER_VIEW_LINE,
  peerViewAt,
  pictureArea,
  rectOnMap,
  shownLayout,
  SLICE_BLOCKS,
  SLICED_BLOCKS,
  unionRect,
  VIEW_LINE_OPACITY,
  VIEW_RING,
} from "./src/minimap.ts";
export { clipPath, clipRectsOf, wholeLine } from "./src/connectorClip.ts";
export {
  blocksBounds,
  CanvasPen,
  cssHex,
  IMAGE_PADDING,
  IMAGE_SCALE,
  type ImageCanvas,
  type ImageContext,
  imageFrameClips,
  type ImageSize,
  imageSize,
  type ImageSource,
  MAX_IMAGE_SIDE,
  offscreenCanvas,
  PAINT_SLICE_MS,
  paintBlock,
  type PaintedPicture,
  type PaintedPin,
  type PaintingContext,
  paintLabel,
  paintOrder,
  SelectionPainter,
  selectionPng,
  warmBlockFonts,
} from "./src/selectionImage.ts";
export {
  embeddedAddress,
  exportArea,
  MAX_SVG_SIDE,
  type PictureOptions,
  selectionPicture,
  selectionSvg,
  sizeOfPicture,
  type SvgOptions,
  type SvgPicture,
} from "./src/selectionPicture.ts";
export { colorOf, escapeXml, fontParts, SvgContext, type TextMeasure } from "./src/svgContext.ts";
export { FALLBACK_LINE_TOKENS, type LineTokens, readLineTokens } from "./src/lineTokens.ts";
export { FALLBACK_LINK_TOKENS, type LinkTokens, readLinkTokens } from "./src/linkTokens.ts";
export {
  LINK_CARD_PICTURE_INSET,
  LINK_CARD_PICTURE_RADIUS,
  type LinkCardPicture,
  linkCardPicturePlace,
  paintBoardLinkPreview,
  paintLinkCardPicture,
} from "./src/linkExportPictures.ts";
export {
  fittedText,
  NOTE_PICTURE,
  type PaintedNote,
  type PaintedNoteRow,
  type PaintedPiece,
  paintNote,
} from "./src/notePicture.ts";
export {
  type GlyphLookup,
  type GlyphPlace,
  joinOverlayGlyphs,
  paintOverlayGlyph,
} from "./src/overlayGlyphs.ts";
export {
  ICON_UNITS,
  type IconCommand,
  iconCommands,
  type IconPlace,
  paintIcon,
  readIconPath,
} from "./src/iconPicture.ts";
export {
  type Contrast,
  type ContrastPage,
  type ContrastQuery,
  followContrast,
  forcedSceneTheme,
  moreContrastTheme,
  pageContrast,
  pageSceneTheme,
  readSystemColor,
  SYSTEM_COLORS,
  type SystemColor,
} from "./src/contrastTheme.ts";
export {
  CHIP_FONT_SIZE,
  CHIP_GAP,
  CHIP_HEIGHT,
  CHIP_INSET,
  CHIP_PADDING,
  CHIP_ROW,
  chipRow,
  type PlacedChip,
} from "./src/tagChips.ts";
export { type LoadOrder, loadOrder, MAX_ANCESTORS, type Placed } from "./src/loadOrder.ts";
export {
  type ContentLoadEvents,
  type ContentLoadOptions,
  type ContentLoadRequest,
  ContentLoads,
  LOAD_DEADLINE_MS,
  LOAD_MARGIN_SCREENS,
  type LoadPlace,
  loadRank,
  type LoadTimers,
  MOST_LOADS_IN_FLIGHT,
  MOST_QUEUED_LOADS,
  PAGE_LOAD_TIMERS,
} from "./src/contentLoads.ts";
export {
  type ContentState,
  type PointedBlock,
  PointedContent,
  type PointedContentOptions,
  RELEASE_AFTER_MS,
  RELEASE_SCREENS,
} from "./src/pointedContent.ts";
export {
  IDLE as IDLE_LOAD,
  type LoadClock,
  LoadProgress,
  type LoadView,
  MAX_FAILURE_LENGTH,
  PILL_DELAY_MS,
} from "./src/loadProgress.ts";
export { STAGE_SLICE } from "./src/stagedBlocks.ts";
export {
  PLAY_GLYPH_SIZE,
  PLAY_TARGET_MIN,
  playGlyphDiameter,
  playGlyphRect,
  pressesPlayGlyph,
} from "./src/playGlyph.ts";
export {
  FADE_MS as PICTURE_FADE_MS,
  fadeAlpha,
  MOST_FADING,
  PictureFades,
  picturesFade,
} from "./src/pictureFades.ts";
export {
  CHUNK as TILE_CHUNK,
  CHUNKS_PER_FRAME,
  FRAME_TILE_ALPHA,
  type Tile,
  tileRuns,
  WaitingTiles,
} from "./src/waitingTiles.ts";
export { type CanvasWords, canvasWords, setCanvasWords } from "./src/canvasWords.ts";
export { EndStrip, type EndStripMotion, type EndStripPorts } from "./src/endStrip.ts";
export {
  type EndFocus,
  type EndRegion,
  endShift,
  type EndSize,
  isWidthBound,
  KEEP_MARGIN,
  refitCamera,
} from "./src/endStripRefit.ts";
export {
  HALO_HOLD_MS,
  HALO_TONES,
  type HaloMotion,
  type HaloPlan,
  type HaloTone,
  isHaloTone,
  MAX_HALO_BLOCKS,
  MAX_HALO_IDS_READ,
} from "./src/haloHighlight.ts";
export { FLASH_MS } from "./src/linkFlash.ts";
export { type ChatSeamReads, ChatSeams } from "./src/chatSeams.ts";
export { type FitPlan, fitPlanOf, type FitSource } from "./src/fitPlan.ts";
