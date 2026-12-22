/**
 * @module
 * The emoji the reaction picker offers (#232, ADR-0184): a short row of the six most used ones,
 * then a larger set found by searching for a name. Every entry is one emoji as `isReactionEmoji`
 * reads it, written as escapes so the source holds no emoji itself. Any other emoji may still be
 * reacted with through the command; the picker only lists these.
 */

/**
 * One emoji the picker offers, with the name a search matches and a screen reader reads.
 */
export interface PickableEmoji {
  readonly emoji: string;
  readonly name: string;
}

/**
 * How many of the emoji show in the short row, before anything is searched for.
 */
export const QUICK_EMOJI = 6;

/**
 * The emoji and their names, the quick row first.
 */
export const PICKABLE_EMOJI: readonly PickableEmoji[] = Object.freeze(
  ([
    ["\u{1F44D}", "Thumbs up"],
    ["\u2764\uFE0F", "Red heart"],
    ["\u{1F389}", "Party popper"],
    ["\u{1F44F}", "Clapping hands"],
    ["\u{1F602}", "Face with tears of joy"],
    ["\u{1F914}", "Thinking face"],
    ["\u{1F44E}", "Thumbs down"],
    ["\u{1F680}", "Rocket"],
    ["\u{1F525}", "Fire"],
    ["\u{1F4AF}", "Hundred points"],
    ["\u2705", "Check mark"],
    ["\u274C", "Cross mark"],
    ["\u2753", "Question mark"],
    ["\u2757", "Exclamation mark"],
    ["\u{1F440}", "Eyes"],
    ["\u{1F64F}", "Folded hands"],
    ["\u{1F64C}", "Raising hands"],
    ["\u{1F4AA}", "Flexed biceps"],
    ["\u{1F44C}", "OK hand"],
    ["\u{1F918}", "Sign of the horns"],
    ["\u{1F91D}", "Handshake"],
    ["\u{1F44B}", "Waving hand"],
    ["\u{1F60A}", "Smiling face"],
    ["\u{1F604}", "Grinning face with smiling eyes"],
    ["\u{1F60D}", "Heart eyes"],
    ["\u{1F973}", "Partying face"],
    ["\u{1F60E}", "Smiling face with sunglasses"],
    ["\u{1F62E}", "Face with open mouth"],
    ["\u{1F632}", "Astonished face"],
    ["\u{1F622}", "Crying face"],
    ["\u{1F62D}", "Loudly crying face"],
    ["\u{1F620}", "Angry face"],
    ["\u{1F605}", "Grinning face with sweat"],
    ["\u{1F60C}", "Relieved face"],
    ["\u{1F643}", "Upside down face"],
    ["\u{1F609}", "Winking face"],
    ["\u{1F615}", "Confused face"],
    ["\u{1F61E}", "Disappointed face"],
    ["\u{1F92F}", "Exploding head"],
    ["\u{1F971}", "Yawning face"],
    ["\u{1F9D0}", "Face with monocle"],
    ["\u{1F924}", "Drooling face"],
    ["\u{1F4A1}", "Light bulb"],
    ["\u2B50", "Star"],
    ["\u{1F31F}", "Glowing star"],
    ["\u2728", "Sparkles"],
    ["\u26A0\uFE0F", "Warning"],
    ["\u231B", "Hourglass"],
    ["\u{1F3AF}", "Direct hit"],
    ["\u{1F3C6}", "Trophy"],
    ["\u{1F947}", "First place medal"],
    ["\u{1F4CC}", "Pushpin"],
    ["\u{1F512}", "Locked"],
    ["\u{1F4A4}", "Sleeping symbol"],
    ["\u{1F49A}", "Green heart"],
    ["\u{1F499}", "Blue heart"],
    ["\u{1F49B}", "Yellow heart"],
    ["\u{1F49C}", "Purple heart"],
    ["\u{1F9E1}", "Orange heart"],
    ["\u{1F5A4}", "Black heart"],
    ["\u{1F494}", "Broken heart"],
    ["\u{1F4A5}", "Collision"],
    ["\u{1F4A9}", "Pile of poo"],
    ["\u{1F47B}", "Ghost"],
    ["\u{1F916}", "Robot"],
    ["\u{1F984}", "Unicorn"],
    ["\u{1F355}", "Pizza"],
    ["\u2615", "Hot beverage"],
    ["\u{1F37A}", "Beer mug"],
    ["\u{1F382}", "Birthday cake"],
    ["\u{1F308}", "Rainbow"],
    ["\u2600\uFE0F", "Sun"],
    ["\u{1F327}\uFE0F", "Rain cloud"],
    ["\u26A1", "High voltage"],
    ["\u{1F4DA}", "Books"],
    ["\u{1F4DD}", "Memo"],
    ["\u{1F4C8}", "Chart increasing"],
    ["\u{1F4C9}", "Chart decreasing"],
    ["\u{1F6A7}", "Construction"],
    ["\u{1F41B}", "Bug"],
    ["\u{1F9EA}", "Test tube"],
    ["\u{1F6E0}\uFE0F", "Hammer and wrench"],
    ["\u{1F4B0}", "Money bag"],
    ["\u{1F4B8}", "Money with wings"],
    ["\u{1F4C5}", "Calendar"],
    ["\u{1F514}", "Bell"],
    ["\u{1F44A}", "Oncoming fist"],
    ["\u270C\uFE0F", "Victory hand"],
    ["\u{1F91E}", "Crossed fingers"],
    ["\u261D\uFE0F", "Index pointing up"],
    ["\u{1F449}", "Backhand index pointing right"],
    ["\u{1F448}", "Backhand index pointing left"],
    ["\u{1F446}", "Backhand index pointing up"],
    ["\u{1F447}", "Backhand index pointing down"],
    ["\u{1F3C1}", "Chequered flag"],
    ["\u{1F6A9}", "Triangular flag"],
    ["\u{1F1EC}\u{1F1E7}", "Flag: United Kingdom"],
    ["\u{1F1FA}\u{1F1F8}", "Flag: United States"],
    ["\u0031\uFE0F\u20E3", "Keycap 1"],
    ["\u0032\uFE0F\u20E3", "Keycap 2"],
    ["\u0033\uFE0F\u20E3", "Keycap 3"],
    ["\u0034\uFE0F\u20E3", "Keycap 4"],
    ["\u0035\uFE0F\u20E3", "Keycap 5"],
    ["\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "Family"],
    ["\u{1F9D1}\u200D\u{1F4BB}", "Technologist"],
    ["\u{1F44D}\u{1F3FD}", "Thumbs up: medium skin tone"],
  ] as const).map(([emoji, name]) => Object.freeze({ emoji, name })),
);

/**
 * The emoji whose name holds `query`, ignoring case and spaces at its ends; the short row for an
 * empty query. Every character of the query is matched as text, never as a pattern.
 */
export function searchEmoji(query: string): readonly PickableEmoji[] {
  const words = query.trim().toLowerCase();
  if (words === "") return PICKABLE_EMOJI.slice(0, QUICK_EMOJI);
  return PICKABLE_EMOJI.filter((entry) => entry.name.toLowerCase().includes(words));
}
