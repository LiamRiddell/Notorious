/**
 * @module
 * The soft chime a board timer plays when it ends (#993, ADR-0240): two short sine tones, a fifth
 * apart, at a low volume, about half a second in all, through the Web Audio API. Where the page
 * has no Web Audio, or the device will not start it, nothing plays and nothing fails. The card
 * takes the chime as a function, so tests and stories hear it as a call.
 */
import { fallbackWhenExpected, ignoreExpected } from "@notorious/validation/errors";

/**
 * The two tones, in hertz, and when each starts after the first, in seconds.
 */
const TONES = Object.freeze([
  { hertz: 660, start: 0 },
  { hertz: 990, start: 0.2 },
]);

/**
 * How long each tone sounds, in seconds, and its loudest volume, from 0 to 1.
 */
const TONE = Object.freeze({ seconds: 0.3, volume: 0.08 });

/**
 * The page's one audio context, made at the first chime.
 */
let context: AudioContext | null = null;

/**
 * The page's audio context, or null where Web Audio is missing or refuses to start.
 */
function audioContext(): AudioContext | null {
  if (context !== null) return context;
  const Context = globalThis.AudioContext;
  if (typeof Context !== "function") return null;
  try {
    context = new Context();
  } catch (error) {
    // A page that may not make audio is refused with a DOMException and stays silent.
    ignoreExpected(error, DOMException);
    return null;
  }
  return context;
}

/**
 * Plays one tone on `audio` at `hertz`, `start` seconds from now, rising and falling softly so it
 * never clicks.
 */
function tone(audio: AudioContext, hertz: number, start: number): void {
  const at = audio.currentTime + start;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(hertz, at);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(TONE.volume, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + TONE.seconds);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(at);
  oscillator.stop(at + TONE.seconds);
}

/**
 * Plays the chime once. Does nothing where Web Audio is missing or the device refuses to play.
 */
export function playChime(): void {
  const audio = audioContext();
  if (audio === null) return;
  try {
    // A context made before any press starts suspended; asking it to run is all a page can do.
    if (audio.state === "suspended") {
      void audio.resume().catch((error) => fallbackWhenExpected(error, undefined, DOMException));
    }
    for (const { hertz, start } of TONES) tone(audio, hertz, start);
  } catch (error) {
    // A device that cannot play refuses with a DOMException and stays silent.
    ignoreExpected(error, DOMException);
  }
}
