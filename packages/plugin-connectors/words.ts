/**
 * @module
 * The connectors plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The connectors plugin's English, by id.
 */
export const CONNECTORS_WORDS = {
  plugin: "connectors",
  english: {
    "line.word":
      "{word, select, straight {Straight line} elbowed {Elbowed line} curved {Curved line} none {Still} forward {Flow forward} backward {Flow backward} horizontal {Level text} aligned {Text turned with the line} other {{word}}}",
    "edit.labelCut":
      "A label holds at most {max} {max, plural, one {character} other {characters}}",
    "edit.lineGone": "The line was removed, so the label was not saved",
    "edit.labelGone": "The label was removed by someone else, so your text was not saved",
    "edit.labelNotSavedYet":
      "Not saved yet: the label is kept and is sent as soon as the board answers",
    "edit.labelSaved": "Saved: the label reached the board",
    "edit.labelRefused": "The label was not saved: {reason}",
    "line.selectOneLine": "Select one line",
    "line.startOfLine": "Start of line",
    "line.endOfLine": "End of line",
    "line.resetPath": "Reset path",
    "line.lineType": "Line type",
    "line.reverseDirection": "Reverse direction",
    "line.addLabel": "Add label",
    "line.endsFloat": "The ends already float",
    "line.floatEnds": "Float ends",
    "line.selectALine": "Select a line",
    "line.addText": "Add text",
    "line.addTextFirst": "Add text to the line first",
    "line.textDirection": "Text direction",
    "line.textSize": "Text size",
    "line.themeTextColor": "Theme text color",
    "line.lineStyle": "Line style",
    "line.textColor": "Text color",
    "line.addObjectAtEnd": "Add object at the end",
    "line.insertIntoLine": "Insert into the line",
    "line.popoverNoJumps": "Curved lines have no jumps",
    "line.lineLook": "Line look",
    "line.lineAnimation": "Line animation",
  },
} as const satisfies PluginWordsSlice;
