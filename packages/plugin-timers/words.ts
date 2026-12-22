/**
 * @module
 * The timers plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The timers plugin's English, by id.
 */
export const TIMERS_WORDS = {
  plugin: "timers",
  english: {
    "tmr.byYou": "Started by you",
    "boardMenu.view.timer": "Timer",
    "tmr.up": "Time is up",
    "tmr.hours": "{n, plural, one {# hour} other {# hours}}",
    "tmr.minutes": "{n, plural, one {# minute} other {# minutes}}",
    "tmr.seconds": "{n, plural, one {# second} other {# seconds}}",
    "tmr.left": "{time} left",
    "tmr.timeUp": "Time is up",
    "tmr.resume": "Resume the timer",
    "tmr.pause": "Pause the timer",
    "tmr.addMinute": "Add a minute",
    "tmr.plusMinute": "+1 min",
    "tmr.stop": "Stop the timer",
    "tmr.startedBy": "Started by {name}",
    "u.someoneLower": "someone",
    "tmr.label": "Board timer, {words}{paused, select, yes {, paused} other {}}",
    "tmr.onlyOwner": "Only {name} can change it",
    "tmr.itsOwner": "its owner",
    "tmr.none": "No timer on this board",
    "tmr.read":
      "{words}{paused, select, yes {, paused} other {}}, {own, select, yes {started by you} other {started by {name}}}",
    "tmr.minuteLeft": "One minute left",
    "tmr.setup": "Timer setup",
    "tmr.setMinutes": "Minutes",
    "tmr.setSeconds": "Seconds",
    "tmr.presets": "Presets",
    "tmr.preset": "{count, plural, one {# minute} other {# minutes}}",
    "tmr.chime": "Chime",
    "tmr.chimeHint": "A soft sound when the time is up, on this device",
    "tmr.start": "Start",
    "tmr.problemMinutes": "Minutes are a whole number from 0 to 360",
    "tmr.problemSeconds": "Seconds are a whole number from 0 to 59",
    "tmr.problemShort": "A timer runs for at least 10 seconds",
    "tmr.problemLong": "A timer runs for at most 6 hours",
  },
} as const satisfies PluginWordsSlice;
