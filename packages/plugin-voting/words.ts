/**
 * @module
 * The voting plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The voting plugin's English, by id.
 */
export const VOTING_WORDS = {
  plugin: "voting",
  english: {
    "vot.summary":
      "{left, number} of {dots, plural, one {# dot} other {# dots}} left, {done, number} of {voters, plural, one {# person} other {# people}} done",
    "vot.selectFrame": "Select one frame to start a vote in it",
    "vot.startedBy": "Started by {name}",
    "vot.addDot": "Add dot",
    "vot.takeBack": "Take back",
    "vot.end": "End vote",
    "vot.yourDots": "Your dots",
    "vot.resultDots": "Dots from the vote",
    "mainMenu.dotVote": "Dot vote",
    "mainMenu.voteBoard": "Start a vote on the board",
    "mainMenu.voteFrame": "Start a vote in the selected frame",
    "mainMenu.voteEnd": "End the vote",
    "mainMenu.voteCancel": "Cancel the vote",
  },
} as const satisfies PluginWordsSlice;
