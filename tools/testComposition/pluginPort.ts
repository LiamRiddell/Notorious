/**
 * @module
 * A whole board's port as a plugin's handler sees it (`PluginPort`), for the plugin packages'
 * tests and the app's (#1544). Every member is a stand-in that does nothing, answers the quietest
 * thing it may (nothing selected, nothing open, every write refused) and records that it was
 * reached, and a test hands over only the members it cares about. A new member of `PluginPort` is
 * added here once, not to each plugin's test. Tests import it as `#plugin-port`, only from a
 * `tests/` folder; it sits in this folder because its `deno.json` takes the app's compiler options.
 */
import type { PluginPort } from "@notorious/app/plugin";

/**
 * One member of the port a handler reached, and what it was handed.
 */
export interface PortCall {
  readonly member: string;
  readonly input: readonly unknown[];
}

/**
 * The stand-in for `member`: `answer`, recorded in `calls` each time it runs.
 */
function recorded<Input extends unknown[], Answer>(
  calls: PortCall[],
  member: string,
  answer: (...input: Input) => Answer,
): (...input: Input) => Answer {
  return (...input) => {
    calls.push({ member, input });
    return answer(...input);
  };
}

/**
 * A complete port whose members do nothing and record each call in `calls`, with `overrides` in
 * place of the members a test gives. An override of a member that holds others (`selectionEdits`,
 * `drawn`, `links`) replaces that member whole, and a getter stays a getter.
 */
export function pluginPortStandIn(
  overrides: Partial<PluginPort> = {},
  calls: PortCall[] = [],
): PluginPort {
  const port: PluginPort = {
    part: recorded(calls, "part", () => undefined),
    copyImage: recorded(calls, "copyImage", () => {}),
    sidePanel: null,
    setSidePanel: recorded(calls, "setSidePanel", () => {}),
    pastIndex: null,
    viewPast: recorded(calls, "viewPast", () => {}),
    savePreset: recorded(calls, "savePreset", () => false),
    applyPreset: recorded(calls, "applyPreset", () => false),
    selection: [],
    connectorSelection: [],
    say: recorded(calls, "say", () => {}),
    selectionEdits: {
      unlocked: recorded(calls, "selectionEdits.unlocked", () => ({ free: [], locked: 0 })),
      changeable: recorded(calls, "selectionEdits.changeable", () => []),
      write: recorded(calls, "selectionEdits.write", () => Promise.resolve(null)),
      lockedHint: recorded(calls, "selectionEdits.lockedHint", () => ""),
    },
    layersOpen: false,
    setLayersOpen: recorded(calls, "setLayersOpen", () => {}),
    setActiveLayer: recorded(calls, "setActiveLayer", () => {}),
    moveToLayer: recorded(calls, "moveToLayer", () => {}),
    editing: false,
    drawn: {
      block: recorded(calls, "drawn.block", () => undefined),
      blocks: recorded(calls, "drawn.blocks", () => []),
    },
    select: recorded(calls, "select", () => {}),
    unwrapSelection: recorded(calls, "unwrapSelection", () => {}),
    bulkStickies: recorded(calls, "bulkStickies", () => {}),
    frameSelection: recorded(calls, "frameSelection", () => {}),
    collapseInFrame: recorded(calls, "collapseInFrame", () => {}),
    framesOpen: false,
    setFramesOpen: recorded(calls, "setFramesOpen", () => {}),
    setFramesView: recorded(calls, "setFramesView", () => {}),
    showFrame: recorded(calls, "showFrame", () => false),
    stepFrame: recorded(calls, "stepFrame", () => {}),
    addFrameAfter: recorded(calls, "addFrameAfter", () => {}),
    setDefaultLine: recorded(calls, "setDefaultLine", () => false),
    editLineLabel: recorded(calls, "editLineLabel", () => false),
    setConnectorPreviewStyle: recorded(calls, "setConnectorPreviewStyle", () => {}),
    editorCommand: recorded(calls, "editorCommand", () => false),
    openAddress: recorded(calls, "openAddress", () => true),
    links: { newSubBoard: recorded(calls, "links.newSubBoard", () => Promise.resolve()) },
  };
  // The test's members go on as they were written, so a getter (a panel's place the test keeps)
  // is still read each time a handler asks, not once here.
  return Object.defineProperties(port, Object.getOwnPropertyDescriptors(overrides));
}
