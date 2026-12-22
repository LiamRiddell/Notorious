/**
 * @module
 * The presence plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The presence plugin's English, by id.
 */
export const PRESENCE_WORDS = {
  plugin: "presence",
  english: {
    "vf.left": "{name} left the board, so you stopped following them",
    "brg.followers": " · {n, number} following",
    "brg.everyone": "Bringing everyone to your view{count}",
    "brg.one": "Bringing {name} to your view{count}",
    "brg.someone": "someone",
    "brg.many": "Bringing {n, plural, one {# person} other {# people}} to your view{count}",
    "brg.notOne": "{name} is not following",
    "brg.notMany": "{name} and {n, plural, one {# more is} other {# more are}} not following",
    "brg.brought": "{name} brought you to their view",
    "brg.wants": "{name} wants you to follow them, in {left, number}",
    "brg.stopped": "{name} stopped bringing you to their view",
    "fields.chat.placeholder": "Say something",
    "fields.chat.label": "Message next to your cursor",
    "fields.chat.send": "Send",
    "fields.chat.close": "Close",
    "emj.name":
      "{code, select, thumbs_up {Thumbs up} applause {Applause} party {Celebration} laugh {Laughing} surprised {Surprised} thinking {Thinking} fire {Fire} idea {Idea} other {}}",
    "emo.float": "Float an emoji",
    "emo.closeAria": "Close the emoji picker",
    "emo.closeTitle": "Close (Shift+E)",
    "fol.someone": "Following someone",
    "fol.following": "Following {name}",
    "u.stop": "Stop",
    "fol.awaySomeone": "You left someone's view",
    "fol.away": "You left {name}'s view",
    "fol.stayHere": "Stay here",
    "fol.followAgain": "Follow again",
    "fol.notNow": "Not now",
    "ros.stopFollowing": "Stop following",
    "ros.follow": "Follow",
    "ros.stopBringing": "Stop bringing",
    "ros.bringToMe": "Bring to me",
    "ros.agentFol": "They are told where you are looking",
    "ros.viewFol": "Their view follows yours",
    "ros.unbringAll": "Stop bringing people",
    "ros.bringAll": "Bring everyone to me",
    "ros.viewsFol": "Their views follow yours",
    "brg.summoned": "{name} brought everyone to their view",
  },
} as const satisfies PluginWordsSlice;
