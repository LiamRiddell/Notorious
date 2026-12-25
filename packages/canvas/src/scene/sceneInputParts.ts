/**
 * @module
 * The parts of the input host each layer of the board scene builds, named so a layer's method says
 * what it hands the input in one word and the scene file stays under the size a file may hold.
 */
import type { InputHost } from "../inputHost.ts";

/**
 * What the gestures read: the camera, the tool, what is where and what is selected.
 */
export type SceneQueries = Pick<
  InputHost,
  | "camera"
  | "setCamera"
  | "zoomSmoothly"
  | "viewport"
  | "tool"
  | "setTool"
  | "previewInk"
  | "ink"
  | "placed"
  | "handle"
  | "selection"
  | "selected"
  | "select"
  | "showSelection"
  | "connectorAt"
  | "connectorSelection"
  | "selectConnectors"
  | "connectorsIn"
  | "lassoTaken"
  | "endHandleAt"
  | "connectorEnds"
  | "outlined"
  | "lockedBy"
  | "readOnly"
  | "locked"
  | "moving"
  | "rect"
  | "rotateTarget"
  | "rotateGroupTarget"
  | "rotationOf"
  | "rules"
  | "kindRules"
  | "typeScale"
  | "contentHeight"
  | "candidates"
  | "snapTargets"
  | "gridSize"
  | "pointerKind"
  | "drawingsNear"
  | "previewErase"
  | "erase"
  | "target"
  | "connectTarget"
  | "selectable"
  | "entered"
  | "membersOf"
  | "frameAt"
  | "frameHolding"
  | "holdsBlocks"
  | "baselineOf"
  | "baselineOffsetOf"
>;

/**
 * What a double click asks of the connectors' labels.
 */
export type LabelIntents = Pick<
  InputHost,
  "labelAt" | "lineAt" | "editLabel" | "labelShare" | "previewLabel" | "moveLabel"
>;

/**
 * The intents of the bend handles.
 */
export type BendIntents = Pick<
  InputHost,
  "bendHandleAt" | "previewBend" | "bend" | "bendSnapTargets"
>;

/**
 * The intents of the rotate handles.
 */
export type RotateIntents = Pick<
  InputHost,
  "previewRotation" | "commitRotate" | "commitRotateGroup"
>;

/**
 * What the gestures ask for: drawing ahead of the core, and intents for the app.
 */
export type SceneIntents = Pick<
  InputHost,
  | "preview"
  | "previewCopies"
  | "previewReconnect"
  | "reconnect"
  | "removeConnector"
  | "previewConnector"
  | "decorate"
  | "setCursor"
  | "commitMove"
  | "commitNudge"
  | "commitDuplicate"
  | "commitReshape"
  | "create"
  | "placeSize"
  | "parentOf"
  | "connect"
  | "dropLine"
  | "quickCreate"
  | "dotAt"
  | "nearDots"
  | "edit"
  | "contextMenu"
  | "pointer"
  | "gesture"
  | "bendHandleAt"
  | "previewBend"
  | "bend"
  | "bendSnapTargets"
  | "previewRotation"
  | "commitRotate"
  | "commitRotateGroup"
  | "labelAt"
  | "lineAt"
  | "editLabel"
  | "labelShare"
  | "previewLabel"
  | "moveLabel"
  | "refusedWrite"
  | "comment"
>;
