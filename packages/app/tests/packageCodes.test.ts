/**
 * @module
 * The words that packages below the app own are stable codes there and catalog messages here
 * (ADR-0310, #1057): every block kind has its nouns, every find filter and provider kind its name,
 * the paste refusal and the board link states their text, and each reads the same in English as
 * the package's own text agents get. A code no message knows reads as a plain fallback, never as
 * the raw text it was given.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  FIND_FILTER_LABELS,
  FIND_FILTERS,
  MAX_PASTED_CELLS,
  TOO_MANY_CELLS,
} from "@notorious/commands";
import {
  blockDefinition,
  DELETED_BOARD_TEXT,
  MISSING_BOARD_TEXT,
  SELF_LINK_TEXT,
  UNNAMED_BOARD_TEXT,
} from "@notorious/model/blocks";
import { BLOCK_KINDS, MODEL_PROVIDER_KINDS } from "@notorious/protocol";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { providerHint, providerLabel } from "../src/modelWords.ts";
import { kindNoun } from "../src/blocks/shared/kindNoun.ts";
import { captionOf } from "../src/boardLinks.ts";
import { translate } from "../src/language.ts";
import { bulkStatus } from "../src/railBulk.tsx";

Deno.test("package codes: every block kind has the nouns the model has, in each form", () => {
  // A kind a plugin package owns has no definition until its model part joins (ADR-0368), and
  // keeps its nouns in the catalog: the stamp's are the stamps plugin's words.
  assertEquals(blockDefinition("stamp"), undefined);
  assertEquals([kindNoun("stamp"), kindNoun("stamp", "plural")], ["stamp", "stamps"]);
  for (const kind of BLOCK_KINDS.filter((known) => blockDefinition(known) !== undefined)) {
    const noun = blockDefinition(kind)?.noun;
    assert(noun !== undefined, kind);
    assertEquals(kindNoun(kind), noun.bare);
    assertEquals(kindNoun(kind, "indefinite"), noun.indefinite);
    assertEquals(kindNoun(kind, "plural"), noun.plural);
    assertEquals(kindNoun(kind, "title"), noun.bare.charAt(0).toUpperCase() + noun.bare.slice(1));
  }
});

Deno.test("package codes: a kind this build does not know is an item, whatever it is written as", () => {
  for (const hostile of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Sticky", "sticky ", 42, null, {}]) {
    assertEquals(kindNoun(hostile), "item");
    assertEquals(kindNoun(hostile, "indefinite"), "an item");
    assertEquals(kindNoun(hostile, "plural"), "items");
    assertEquals(kindNoun(hostile, "title"), "Item");
  }
});

Deno.test("package codes: every find filter has its label in the catalog", () => {
  for (const filter of FIND_FILTERS) {
    assertEquals(translate("find.filter", { filter }), FIND_FILTER_LABELS[filter]);
  }
});

Deno.test("package codes: every provider kind has its label and hint, and an unknown id is Model", () => {
  for (const kind of MODEL_PROVIDER_KINDS) {
    assertEquals(providerLabel(kind.id), kind.label);
    assertEquals(providerHint(kind), kind.hint);
  }
  for (const hostile of [...PROTOTYPE_WORDS, ...TEXT_EDGES, 7, undefined]) {
    assertEquals(providerLabel(hostile), translate("agentModels.modelFallback"));
  }
});

Deno.test("package codes: the paste refusal says the limit the command holds", () => {
  assertEquals(
    translate("boardClipboard.tooManyCells", { limit: MAX_PASTED_CELLS }),
    TOO_MANY_CELLS,
  );
  assertEquals(bulkStatus(MAX_PASTED_CELLS + 1).text, TOO_MANY_CELLS);
});

Deno.test("package codes: the board link states are the model's English", () => {
  assertEquals(captionOf("deleted", ""), DELETED_BOARD_TEXT);
  assertEquals(captionOf("missing", ""), MISSING_BOARD_TEXT);
  assertEquals(captionOf("self", ""), SELF_LINK_TEXT);
  assertEquals(captionOf("ok", ""), UNNAMED_BOARD_TEXT);
  assertEquals(captionOf("ok", "Budget"), "");
  assertNotEquals(captionOf("missing", "x"), "");
});

Deno.test("package codes: the core's silence reads as the English line", () => {
  assertEquals(translate("record.coreSilent"), "The core could not answer. Try again.");
});
