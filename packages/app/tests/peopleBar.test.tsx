/**
 * @module
 * The people bar as it is drawn (#151, ADR-0152): one toolbar of avatar buttons, each named and
 * ringed in its session's color, an agent's with the agent glyph, three shown and "+N" for the
 * rest; and the keys that move along it. Every length, duration and focus ring comes from the
 * kit's tokens (#1182). Hostile: a name shaped like markup is text, a session shaped like CSS
 * colors nothing but the ring, and keys on an empty bar move nowhere.
 */
import { OPACITY } from "@notorious/ui/motion";
import { assert, assertEquals, assertMatch, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { SIZE_TOKENS, SPACING_TOKENS, STROKE_TOKENS, tokensCss } from "@notorious/ui";
import { colorText, sessionColor } from "../src/sessionColor.ts";
import {
  AVATAR_BUTTON_CLASSES,
  closedBy,
  IDLE_OPACITY,
  MORE_BUTTON_CLASSES,
  opened,
  PEOPLE_BAR_CLASSES,
  PeopleBar,
  rovingIndex,
} from "../src/peopleBar.tsx";
import type { FollowedPeer, PresenceEntry } from "../src/types.ts";

/**
 * Someone on the board.
 */
function peer(session: string, name: string, kind: "person" | "agent" = "person"): PresenceEntry {
  return { session, name, kind, cursor: null, selection: [] };
}

/**
 * The bar drawn for `peers`, as static markup.
 */
function barMarkup(peers: readonly PresenceEntry[], own: FollowedPeer | null = null): string {
  return renderToStaticMarkup(<PeopleBar peers={peers} own={own} run={() => {}} />);
}

Deno.test("people bar: one toolbar, an avatar button for each, named and ringed", () => {
  const markup = barMarkup([peer("s-agent", "Research agent", "agent"), peer("s-ayo", "Ayo")]);
  assertStringIncludes(markup, 'role="toolbar"');
  assertStringIncludes(markup, 'aria-label="People on this board"');
  // People come first: Ayo is drawn before the agent.
  assert(markup.indexOf('aria-label="Ayo"') < markup.indexOf("Research agent, agent"));
  assertStringIncludes(markup, `border-color:${sessionColor("s-ayo")}`);
  assertStringIncludes(markup, 'data-kind="agent"');
  assertStringIncludes(markup, 'aria-haspopup="menu"');
  assert(!markup.includes("data-people-more"), "two need no count");
  // One Tab stop: the first avatar.
  assertEquals(markup.match(/tabindex="0"/g)?.length, 1);
});

Deno.test("people bar: boundary: three shown, then +N for the rest", () => {
  const five = barMarkup(
    ["Ayo", "Bea", "Cai", "Dee", "Eli"].map((name) => peer(`s-${name}`, name)),
  );
  assertEquals(five.match(/data-person=/g)?.length, 3);
  assertStringIncludes(five, ">+2</button>");
  assertStringIncludes(five, 'aria-label="Everyone on this board, 5"');
  const three = barMarkup(["Ayo", "Bea", "Cai"].map((name) => peer(`s-${name}`, name)));
  assertEquals(three.match(/data-person=/g)?.length, 3);
  assert(!three.includes("data-people-more"));
});

Deno.test("people bar: hostile: a markup name is escaped text", () => {
  const markup = barMarkup([peer("s1", '<img src=x onerror="alert(1)">')]);
  assert(!markup.includes("<img"), "a name is text, never markup");
  assertStringIncludes(markup, "&lt;img");
});

Deno.test("people bar: the session color is the theme's own, as #rrggbb", () => {
  assert(/^#[0-9a-f]{6}$/.test(sessionColor("s-ayo")));
  assertEquals(sessionColor("s-ayo"), sessionColor("s-ayo"), "a session keeps its color");
  assertEquals(colorText(Number.NaN), "#000000");
});

Deno.test("people bar: the arrows, Home and End move along it and wrap", () => {
  assertEquals(rovingIndex("ArrowRight", 0, 4), 1);
  assertEquals(rovingIndex("ArrowDown", 3, 4), 0, "past the end wraps to the start");
  assertEquals(rovingIndex("ArrowLeft", 0, 4), 3, "before the start wraps to the end");
  assertEquals(rovingIndex("ArrowUp", 2, 4), 1);
  assertEquals(rovingIndex("Home", 3, 4), 0);
  assertEquals(rovingIndex("End", 0, 4), 3);
  assertEquals(rovingIndex("Tab", 0, 4), null, "Tab leaves the bar");
  assertEquals(rovingIndex("Enter", 0, 4), null);
});

Deno.test("people bar: hostile: keys on an empty bar, and odd key names, move nowhere", () => {
  for (const key of ["ArrowRight", "Home", "End"]) assertEquals(rovingIndex(key, 0, 0), null);
  for (const key of ["", "constructor", "__proto__", "arrowright", "ArrowRight "]) {
    assertEquals(rovingIndex(key, 1, 4), null, JSON.stringify(key));
  }
  assertEquals(rovingIndex("ArrowRight", 0, 1), 0, "one part stays put");
});

Deno.test("people bar: the person's own avatar is drawn last, named as theirs, and counted (#151)", () => {
  const sam = { session: "s-sam", name: "Sam", kind: "person" } as const;
  const markup = barMarkup(
    ["Ayo", "Bea", "Cai", "Dee"].map((name) => peer(`s-${name}`, name)),
    sam,
  );
  assertStringIncludes(markup, 'aria-label="Sam (you)"');
  assertEquals(markup.match(/data-own=""/g)?.length, 1, "one own avatar");
  // Drawn after "+1", so the others stay first.
  assert(markup.indexOf(">+1</button>") < markup.indexOf("Sam (you)"));
  assertStringIncludes(markup, `border-color:${sessionColor("s-sam")}`);
  assertEquals(markup.match(/tabindex="0"/g)?.length, 1, "still one Tab stop");
  assert(!barMarkup([peer("s-ayo", "Ayo")]).includes("data-own"), "nobody known, no own avatar");
});

/**
 * The three class lists the bar draws with.
 */
const BAR_CLASSES = [PEOPLE_BAR_CLASSES, AVATAR_BUTTON_CLASSES, MORE_BUTTON_CLASSES];

/**
 * The custom properties the kit declares: its token sheet and its own style sheet.
 */
async function kitVariables(): Promise<ReadonlySet<string>> {
  const bundle = await Deno.readTextFile(new URL("../../ui/src/kit/bundle.css", import.meta.url));
  const declared = `${tokensCss()}
${bundle}`.matchAll(/(--[a-z0-9-]+)\s*:/g);
  return new Set([...declared].map((match) => match[1] ?? ""));
}

Deno.test("people bar: every length, duration and easing it names is a kit token (#1182)", async () => {
  const declared = await kitVariables();
  for (const classes of BAR_CLASSES) {
    const named = [...classes.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1] ?? "");
    assert(named.length > 0, classes);
    for (const variable of named) assert(declared.has(variable), `${variable} is a kit token`);
  }
  assertStringIncludes(PEOPLE_BAR_CLASSES, "p-[var(--island-padding)]");
  assertStringIncludes(PEOPLE_BAR_CLASSES, "rounded-[var(--radius-island)]");
  assertStringIncludes(AVATAR_BUTTON_CLASSES, "border-[length:var(--stroke-emphasis)]");
  assertStringIncludes(AVATAR_BUTTON_CLASSES, "duration-[var(--duration-fast)]");
});

Deno.test("people bar: no pixel literal, Tailwind step or outline focus is left (#1182)", () => {
  for (const classes of BAR_CLASSES) {
    // A literal such as p-[5px], a numbered step such as border-2, h-8 or duration-150, and
    // Tailwind's own outline focus are each a size or a ring the kit's tokens do not set.
    assert(!/\[\d+(\.\d+)?px\]/.test(classes), `no pixel literal in ${classes}`);
    assert(!/(^|\s)(border|h|min-w|px|p|duration)-[1-9]/.test(classes), `no step in ${classes}`);
    assert(!classes.includes("outline"), `no outline focus in ${classes}`);
  }
  // The avatars and "+N" take the kit's one focus treatment; the bar itself is not a stop.
  assertMatch(AVATAR_BUTTON_CLASSES, /(^|\s)nui-focus(\s|$)/);
  assertMatch(MORE_BUTTON_CLASSES, /(^|\s)nui-focus(\s|$)/);
  assert(!PEOPLE_BAR_CLASSES.includes("nui-focus"));
});

Deno.test("people bar: boundary: +N is as tall as an avatar button, the bar an island of 48", () => {
  const avatarOuter = SIZE_TOKENS["chip-md"] + 2 * STROKE_TOKENS["stroke-emphasis"];
  assertEquals(avatarOuter, 32, "a 28 avatar inside two 2 px ring edges");
  const outer = "calc(var(--chip-md)_+_2_*_var(--stroke-emphasis))";
  assertStringIncludes(MORE_BUTTON_CLASSES, `h-[${outer}]`);
  assertStringIncludes(MORE_BUTTON_CLASSES, `min-w-[${outer}]`);
  // The buttons and the island's padding fit inside island-size, which sets the bar's height:
  // its edge is drawn inside it, so it adds nothing (design philosophy, "Chrome geometry").
  assert(2 * SPACING_TOKENS["island-padding"] + avatarOuter <= SIZE_TOKENS["island-size"]);
  assertEquals(SIZE_TOKENS["island-size"], 48);
  assertStringIncludes(PEOPLE_BAR_CLASSES, "min-h-[var(--island-size)]");
  // On the one floating material, whose shadow draws the edge inside it (V39, V66, #2066).
  assertStringIncludes(PEOPLE_BAR_CLASSES, "nui-float");
  assert(!/(^|\s)(bg-card|shadow-card)(\s|$)/.test(PEOPLE_BAR_CLASSES), "not a card of its own");
  assert(!/(^|\s)border(\s|$)/.test(PEOPLE_BAR_CLASSES), "no outer edge to add to the height");
  // The idle class and the grow-in motion's last frame agree on the idle opacity: opacity-dimmed.
  assertStringIncludes(AVATAR_BUTTON_CLASSES, "data-[idle]:opacity-[var(--opacity-dimmed)]");
  assertEquals(IDLE_OPACITY, OPACITY["opacity-dimmed"]);
});

Deno.test("people bar: the markup carries the token classes, and no inline opacity", () => {
  const markup = barMarkup(
    ["Ayo", "Bea", "Cai", "Dee"].map((name) => peer(`s-${name}`, name)),
    { session: "s-sam", name: "Sam", kind: "person" },
  );
  assertEquals(markup.split(`class="${AVATAR_BUTTON_CLASSES}"`).length - 1, 4, "three and own");
  assertStringIncludes(markup, `class="${MORE_BUTTON_CLASSES}"`);
  assertStringIncludes(markup, `class="${PEOPLE_BAR_CLASSES}"`);
  assert(!markup.includes("opacity:"), "idle is drawn by data-idle, never an inline opacity");
  assert(!markup.includes("outline"), "no outline focus");
});

Deno.test("people bar: hostile: a session shaped like CSS colors only the ring", () => {
  for (const session of ["x;opacity:0", "__proto__", "constructor", "red ;border:9px", ""]) {
    const markup = barMarkup([peer(session, "Ayo")]);
    // The button's own style; the kit's Avatar inside it sets its tone variables.
    const button = /<button[^>]*\sstyle="([^"]*)"/.exec(markup)?.[1] ?? "";
    assertMatch(button, /^border-color:#[0-9a-f]{6}$/, JSON.stringify(session));
    // The session is written only as attribute text, never into a style.
    assert(
      ![...markup.matchAll(/style="([^"]*)"/g)].some((match) => match[1]?.includes("opacity")),
    );
  }
});

Deno.test("people bar: a late close of an earlier opening never closes a newer one", () => {
  // Ayo's menu is leaving (opening 1) when Bea's is opened (opening 2): Ayo's late close is
  // dropped and Bea's menu stays.
  const ayo = opened("ayo", 1);
  const bea = opened("bea", 2);
  assertEquals(closedBy(bea, ayo.serial), bea);
  assertEquals(closedBy(bea, bea.serial), null);
});

Deno.test("people bar: rapid presses on one avatar keep the last opening and close only it", () => {
  let state: ReturnType<typeof opened<string>> | null = null;
  for (let serial = 1; serial <= 50; serial++) state = opened("ayo", serial);
  // Every earlier opening's close arrives late, in any order, and changes nothing.
  for (let serial = 50; serial >= 1; serial--) {
    if (serial !== 50) assertEquals(closedBy(state, serial), state);
  }
  assertEquals(closedBy(state, 50), null);
  // A close with nothing open is nothing to close.
  assertEquals(closedBy(null, 1), null);
});
