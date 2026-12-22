/**
 * @module
 * A recipe holds the most script a run takes (ADR-0511): the protocol's limit and Code Mode's are
 * one number, so a script that was saved can always be run.
 */
import { assertEquals } from "@std/assert";
import { MAX_RECIPE_SCRIPT } from "@notorious/protocol/recipe";
import { MAX_SCRIPT_CHARACTERS } from "../module.ts";

Deno.test("a recipe's script limit is the limit of a run's script", () => {
  assertEquals(MAX_RECIPE_SCRIPT, MAX_SCRIPT_CHARACTERS);
});
