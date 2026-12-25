/**
 * @module
 * The kit's ChangeCard. Its sum form, a line of a note with its sum, is held here as the markup it
 * had before the card could show plain words (#4329), so widening it changes nothing for a caller
 * that asks for nothing new.
 */
import { assertEquals } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type ChangeCardProps, Nui } from "../kit.ts";
import { CHANGE_CARD_WORDS_CSS } from "../src/kitChangeCard.ts";
import { focusRing } from "../src/kitFocus.ts";
import { PROTOTYPE_WORDS } from "#test-kit";

/**
 * The markup of a card, each icon written as its name and color, since its path is the icon's own.
 * `loose` holds values the types refuse, as a plugin's own script could pass them.
 */
function card(props: ChangeCardProps, loose: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(Nui.ChangeCard, { ...props, ...loose })).replace(
    /<svg([^>]*)>.*?<\/svg>/g,
    (_svg, attributes: string) => {
      const icon = /data-icon="([^"]*)"/.exec(attributes)?.[1] ?? "unnamed";
      const color = /style="([^"]*)"/.exec(attributes)?.[1];
      return color === undefined ? `[${icon}]` : `[${icon} ${color}]`;
    },
  );
}

/**
 * The opening tag of a card named `name` with `status`.
 */
function root(name: string, status: string): string {
  return `<div class="nui-change-card" role="group" aria-label="${name}" ` +
    `data-slot="change-card" data-status="${status}">`;
}

/**
 * A card's header: its icon, its title and its status badge.
 */
function header(title: string, tone: string, badgeIcon: string, status: string): string {
  return '<div class="nui-change-card__header">[calculator color:var(--tone-signal-fg)]' +
    `<span class="nui-change-card__title text-label">${title}</span>` +
    '<span class="nui-badge text-caption nui-change-card__status" data-slot="badge" ' +
    `data-tone="${tone}" data-size="sm">${badgeIcon}` +
    `<span class="nui-badge__label">${status}</span></span></div>`;
}

/**
 * A drawn line of the sum form, `drawn` its text's own markup.
 */
function line(side: "before" | "after", struck: boolean, name: string, drawn: string): string {
  return `<div class="nui-change-card__line text-mono" data-kind="${side}"` +
    `${struck ? ' data-struck="true"' : ""}>` +
    `<span class="nui-change-card__marker" aria-hidden="true">${side === "before" ? "−" : "+"}` +
    `</span><span class="nui-sr-only">${name}: </span>${drawn}</div>`;
}

/**
 * A struck line's text.
 */
function struck(text: string): string {
  return `<span class="nui-change-card__expr">${text}</span>`;
}

/**
 * A line's text in the sum's colors: each part's kind and its characters.
 */
function colored(...parts: readonly (readonly [string, string])[]): string {
  const spans = parts.map(([kind, text]) => `<span class="nui-hl-${kind}">${text}</span>`);
  return `<code class="nui-code nui-change-card__expr" data-slot="highlight">${
    spans.join(" ")
  }</code>`;
}

const APPLIED = header("Note", "success", "[check]", "Applied");

Deno.test("change card, sum form: both lines, the title and the result", () => {
  assertEquals(
    card({ title: "Budget", before: "rate = 40", after: "rate = 48", result: "$480.00" }),
    root("Change to Budget", "applied") +
      header("Budget", "success", "[check]", "Applied")
        .replace('text-label">', 'text-label" title="Budget">') +
      '<div class="nui-change-card__diff">' +
      line("before", true, "Before", struck("rate = 40")) +
      line(
        "after",
        false,
        "After",
        colored(["keyword", "rate"], ["operator", "="], ["number", "48"]) +
          '<span class="nui-change-card__result text-mono-medium">$480.00</span>',
      ) + "</div></div>",
  );
});

Deno.test("change card, sum form: an added line, a removed line and no icon", () => {
  assertEquals(
    card({ after: "tax" }),
    `${root("Change", "applied")}${APPLIED}<div class="nui-change-card__diff">` +
      `${line("after", false, "Added", colored(["keyword", "tax"]))}</div></div>`,
  );
  assertEquals(
    card({ before: " tax ", icon: "none" }),
    root("Change", "applied") + APPLIED.replace("[calculator color:var(--tone-signal-fg)]", "") +
      `<div class="nui-change-card__diff">${line("before", true, "Before", struck("tax"))}` +
      "</div></div>",
  );
});

Deno.test("change card, sum form: proposed, and undone with the lines' parts swapped", () => {
  assertEquals(
    card({ before: "a", after: "b", status: "proposed" }),
    root("Change", "proposed") +
      header(
        "Note",
        "signal",
        '<span class="nui-badge__dot" aria-hidden="true"></span>',
        "Proposed",
      ) +
      `<div class="nui-change-card__diff">${line("before", true, "Before", struck("a"))}` +
      `${line("after", false, "After", colored(["variable", "b"]))}</div></div>`,
  );
  assertEquals(
    card({ before: "a", after: "b", status: "undone" }),
    root("Change", "undone") + header("Note", "neutral", "[undo-2]", "Undone") +
      `<div class="nui-change-card__diff">` +
      line("before", false, "Restored", colored(["variable", "a"])) +
      `${line("after", true, "Undone", struck("b"))}</div></div>`,
  );
});

Deno.test("change card, sum form: a note and actions written as one string", () => {
  const action = (variant: string, words: string) =>
    '<button type="button" class="nui-button text-label" data-slot="button" ' +
    `data-variant="${variant}" data-size="sm" data-surface="panel">` +
    `<span class="nui-button__label">${words}</span></button>`;
  assertEquals(
    card({ actions: "Keep|Undo", children: "Total 12" }),
    `${root("Change", "applied")}${APPLIED}` +
      '<div class="nui-change-card__note text-small">Total 12</div>' +
      `<div class="nui-change-card__actions">${action("default", "Keep")}${
        action("outline", "Undo")
      }</div></div>`,
  );
});

/**
 * A side of the words form: its name, then its text, or the note in the place of a text not here yet.
 */
function side(kind: "before" | "after", name: string, drawn: string, waiting = false): string {
  return `<div class="nui-change-card__side" data-kind="${kind}">` +
    `<div class="nui-change-card__side-name text-caption">${name}</div>` +
    '<div class="nui-change-card__words text-small nui-focus"' +
    `${waiting ? ' data-held="true" data-waiting="true"' : ""}>${drawn}</div></div>`;
}

/**
 * The markup of a words card between its header and its note, without the ids React gives.
 */
function words(props: Omit<ChangeCardProps, "format">): string {
  const drawn = card({ status: "none", icon: "none", format: "words", ...props })
    .replace(/ id="[^"]*"/g, "");
  const start = drawn.indexOf('<div class="nui-change-card__sides">');
  return start < 0 ? "" : drawn.slice(start);
}

/**
 * The words form's text area, closed with the card's own end.
 */
function sides(...drawn: readonly string[]): string {
  return `<div class="nui-change-card__sides">${drawn.join("")}</div></div>`;
}

const ON_ITS_WAY = "The old text is on its way";

Deno.test("change card, words form: every text has the room its focus ring takes above it", () => {
  const rules = CHANGE_CARD_WORDS_CSS.split("\n");
  const rule = rules.filter((each) => each.startsWith(":root .nui-change-card__words {"));
  assertEquals(rule.length, 1);
  const room = /[{;] margin-top: ([^;]+);/.exec(rule[0] ?? "")?.[1] ?? "no room";
  // The same reach as the outer ring's own, so the two can never drift apart.
  assertEquals(focusRing("var(--card)").includes(`0 0 0 ${room} var(--ring)`), true, room);
});

Deno.test("change card, words form: each side is drawn as plain text under its own name", () => {
  assertEquals(
    words({ before: "Fly on Monday", after: "tax = 2 + 2", result: "4" }),
    sides(side("before", "Before", "Fly on Monday"), side("after", "After", "tax = 2 + 2")),
  );
  assertEquals(
    words({ before: "a", after: "b", beforeLabel: "Vorher", afterLabel: "Nachher" }),
    sides(side("before", "Vorher", "a"), side("after", "Nachher", "b")),
  );
});

Deno.test("change card, words form: a missing side is left out, and a waiting one keeps its place", () => {
  const waiting = side("before", "Before", ON_ITS_WAY, true);
  const now = side("after", "After", "now");
  for (const before of [undefined, "", " \n\t "]) {
    assertEquals(words({ before, beforeNote: ON_ITS_WAY, after: "now" }), sides(waiting, now));
    assertEquals(words({ before, beforeNote: ON_ITS_WAY }), sides(waiting));
    assertEquals(words({ before, after: "now" }), sides(now));
    assertEquals(words({ before, after: " " }), "");
  }
  assertEquals(words({ before: "was", after: "\n" }), sides(side("before", "Before", "was")));
  assertEquals(
    words({ before: "was", beforeNote: ON_ITS_WAY, after: "now" }),
    sides(side("before", "Before", "was"), now),
  );
});

Deno.test("change card, words form: spaces and line breaks are kept, and markup is words", () => {
  assertEquals(
    words({ before: "  one\n\n two ", after: '<b>x</b><img src=x onerror="alert(1)">' }),
    sides(
      side("before", "Before", "  one\n\n two "),
      side(
        "after",
        "After",
        "&lt;b&gt;x&lt;/b&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
      ),
    ),
  );
});

Deno.test("change card: a move says so with no badge and no empty before or after", () => {
  const moved = card({
    title: "Travel plan",
    icon: "none",
    format: "words",
    status: "none",
    children: "The sticky moved",
  });
  assertEquals(
    moved,
    root("Change to Travel plan", "none") + '<div class="nui-change-card__header">' +
      '<span class="nui-change-card__title text-label" title="Travel plan">Travel plan</span></div>' +
      '<div class="nui-change-card__note text-small">The sticky moved</div></div>',
  );
});

Deno.test("change card: no badge in the sum form too, and an unknown format or status is the default", () => {
  assertEquals(card({ before: "1", status: "none" }).includes("nui-badge"), false);
  const plain = card({ before: "1 + 1", after: "2" });
  for (const word of [...PROTOTYPE_WORDS, "Words", ""]) {
    assertEquals(
      card({ before: "1 + 1", after: "2" }, { format: word, status: word }),
      plain,
      word,
    );
  }
});
