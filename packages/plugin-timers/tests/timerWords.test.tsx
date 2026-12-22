/**
 * @module
 * The timers plugin's words (ADR-0401), in every language: its slice is its own, handed to the page
 * by its words part, and every word the card, its spoken time and the Timer submenu say comes from
 * it. Shown in the accented pseudo-language, none of their English is left and a count keeps
 * English's plural rule; in the mirrored one the page is written right to left; a name people typed
 * passes through as text, markup-shaped or a message's syntax or not; and English reads as before.
 */
import { accent, escaped, inLanguage, PLUGIN_ENGLISH } from "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { TIMERS_WORDS } from "../words.ts";
import { TimerCard } from "../src/boardTimerCard.tsx";
import { type ShownTimer, startTimer, timerWords } from "../src/boardTimer.ts";
import { TIMER_MENU } from "../src/timerMenu.ts";
import { TIMERS_PAGE } from "../src/timersPage.ts";
import { TIMER_WORDS } from "../src/timerWords.ts";

type TimerWordId = keyof typeof TIMERS_WORDS.english;

/**
 * A timer of a minute started at 0, the person's own or Ayo's.
 */
function shown(own: boolean, name = "Ayo"): ShownTimer {
  return { timer: startTimer(1, 0), owner: own ? "s1" : "s2", name, own };
}

/**
 * The card drawn at 30 seconds in, as static markup.
 */
function card(timer: ShownTimer): string {
  return renderToStaticMarkup(
    <TimerCard shown={timer} run={() => {}} now={() => 30_000} chime={() => {}} />,
  );
}

/**
 * Asserts that `html` holds each message, which has no arguments, accented and none in English.
 */
function assertAccented(html: string, ids: readonly TimerWordId[]): void {
  for (const id of ids) {
    const english = TIMERS_WORDS.english[id];
    assertStringIncludes(html, escaped(accent(english)), id);
    assertFalse(html.includes(`>${escaped(english)}<`), `${id} is still English`);
    assertFalse(html.includes(`"${escaped(english)}"`), `${id} is still English as an attribute`);
  }
}

/**
 * The labels of a menu's rows and of their rows, in order.
 */
function labels(items: readonly NuiMenuItem[]): string[] {
  return items.flatMap((item) => {
    if (typeof item === "string") return [];
    const own = typeof item.label === "string" ? [item.label] : [];
    return [...own, ...(Array.isArray(item.items) ? labels(item.items) : [])];
  });
}

Deno.test("the timers plugin hands in its own words, and the app's catalog holds none of them", () => {
  assertEquals(TIMERS_WORDS.plugin, "timers");
  assertEquals(TIMERS_PAGE.words, TIMER_WORDS);
  assertEquals(TIMER_WORDS.plugin, "timers");
  const ids = Object.keys(TIMERS_WORDS.english).filter((id): id is TimerWordId =>
    Object.hasOwn(TIMERS_WORDS.english, id)
  );
  assert(ids.length > 10);
  for (const id of ids) {
    assertEquals(PLUGIN_ENGLISH[id], TIMERS_WORDS.english[id], id);
    // A message with arguments is said with none, which leaves its words and its arguments' names.
    if (!TIMERS_WORDS.english[id].includes("{")) {
      assertEquals(TIMER_WORDS.translate(id), TIMERS_WORDS.english[id], id);
    }
  }
});

Deno.test("the timer card says nothing in English in the accented language", async () => {
  const html = await inLanguage("en-XA", () => card(shown(true)));
  assertAccented(html, ["tmr.pause", "tmr.stop", "tmr.plusMinute", "tmr.byYou"]);
  // The spoken time is accented, its numbers kept.
  const label = await inLanguage("en-XA", () =>
    TIMER_WORDS.translate("tmr.label", {
      words: timerWords(30_000),
      paused: "no",
    }));
  assertStringIncludes(label, accent("Board timer, "));
  assertStringIncludes(label, "30");
  assertEquals(
    card(shown(true)).includes(escaped(accent("Started by you"))),
    false,
    "English after",
  );
});

Deno.test("the timer card in the mirrored language is written right to left, its words accented", async () => {
  const drawn = await inLanguage("ar-XB", (page) => ({ page, html: card(shown(false)) }));
  assertEquals(drawn.page.direction, "rtl");
  assertEquals(drawn.page.language, "ar-XB");
  assertStringIncludes(drawn.html, escaped(accent("Pause the timer")));
  // Someone else's name passes through as written, inside the accented sentence.
  assertStringIncludes(drawn.html, "Ayo");
  assertFalse(drawn.html.includes(">Started by Ayo<"), "the sentence is not English");
});

Deno.test("a count of minutes keeps English's plural rule in the accented language", async () => {
  const chips = () => [1, 3, 5].map((count) => ({ count }));
  const english = chips().map(({ count }) => TIMER_WORDS.translate("tmr.preset", { count }));
  assertEquals(english, ["1 minute", "3 minutes", "5 minutes"]);
  const [one, three, five] = await inLanguage(
    "en-XA",
    () => chips().map(({ count }) => TIMER_WORDS.translate("tmr.preset", { count })),
  );
  const word = (label: string | undefined) => label?.replace(/^\d+ /, "");
  assertEquals(word(one), accent("minute"));
  assertEquals(word(three), accent("minutes"));
  assertEquals(word(three), word(five), "3 and 5 share the other form");
  assertEquals(await inLanguage("en-XA", () => labels([TIMER_MENU.item()])[0]), accent("Timer"));
  const spoken = await inLanguage("en-XA", () => timerWords(3_661_000));
  for (const word of ["hour", "minute", "second", "left"]) {
    assertStringIncludes(spoken, accent(word), word);
  }
});

Deno.test("hostile: a name shaped like markup or a message's syntax is text, in every language", async () => {
  for (const name of ["<script>alert(1)</script>", "{count, plural, other {#}}", "__proto__"]) {
    for (const code of ["en", "en-XA", "ar-XB"]) {
      const html = await inLanguage(code, () => card(shown(false, name)));
      assertFalse(html.includes("<script>"), `${code}: ${name}`);
      assertStringIncludes(html, escaped(name), `${code}: ${name}`);
    }
  }
  // A blank name is someone, in the language shown.
  const blank = await inLanguage("en-XA", () => card(shown(false, "  ")));
  assertStringIncludes(blank, escaped(accent("someone")));
});

Deno.test("English reads byte for byte as the timer said it before its words moved", () => {
  assert(card(shown(true)).includes(">Started by you<"));
  assertEquals(timerWords(270_000), "4 minutes and 30 seconds left");
  assertEquals(TIMER_WORDS.translate("tmr.onlyOwner", { name: "Ayo" }), "Only Ayo can change it");
});
