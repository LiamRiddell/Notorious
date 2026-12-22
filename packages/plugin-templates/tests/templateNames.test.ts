/**
 * @module
 * Save as template's names (#228, ADR-0232): the name it starts with is the first block's title or
 * first line, cut to 120 characters, or "Template"; the dialog says why a name or description
 * cannot be saved as typed. Hostile: names with hidden characters, direction overrides, spaces at
 * the ends or past the limit; prototype words, which are ordinary names. The commands that open
 * the dialog are tested in `templateHandlers.test.ts`.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  suggestedTemplateName,
  templateDescriptionProblem,
  templateNameProblem,
} from "../src/templateNames.ts";

Deno.test("save template: the name starts from the frame's title or the first line", () => {
  assertEquals(suggestedTemplateName({ title: "  Week one  ", text: "" }), "Week one");
  assertEquals(suggestedTemplateName({ title: "", text: "Retro\nWhat went well" }), "Retro");
  assertEquals(suggestedTemplateName({ title: "", text: "\r\n" }), "Template");
  assertEquals(suggestedTemplateName({ text: "  " }), "Template");
  assertEquals(suggestedTemplateName(undefined), "Template");
  // Cut by characters, never through one, and with no space left at the cut.
  assertEquals(suggestedTemplateName({ text: "x".repeat(500) }).length, 120);
  const emoji = suggestedTemplateName({ text: "\u{1F600}".repeat(130) });
  assertEquals(Array.from(emoji).length, 120);
  assertEquals(suggestedTemplateName({ text: `${"a".repeat(119)} b` }), "a".repeat(119));
});

Deno.test("save template: a name or description that cannot be saved says why", () => {
  assertEquals(templateNameProblem("Weekly plan"), null);
  assertEquals(templateNameProblem(""), "Give the template a name");
  assertEquals(templateNameProblem("   "), "Give the template a name");
  assertEquals(templateNameProblem(" Plan"), "Take the spaces off the ends of the name");
  assertEquals(templateNameProblem("x".repeat(121)), "Names are at most 120 characters");
  assertEquals(templateNameProblem("x".repeat(120)), null);
  for (const hidden of ["Pl\u200Ban", "\u202EnalP", "Plan\u0000x", "a\uD800b"]) {
    assertEquals(templateNameProblem(hidden), "The name has characters that do not show", hidden);
  }
  // Script-shaped text and other scripts are names like any other, shown as written.
  assertEquals(templateNameProblem("<script>alert(1)</script>"), null);
  assertEquals(templateNameProblem("Іdeas"), null);
  assertEquals(templateDescriptionProblem(""), null);
  assertEquals(templateDescriptionProblem("For retros"), null);
  assertEquals(
    templateDescriptionProblem("x".repeat(501)),
    "Descriptions are at most 500 characters",
  );
  assertEquals(templateDescriptionProblem("Ends "), "Take the spaces off the ends");
  assertEquals(
    templateDescriptionProblem("a\u200Bb"),
    "The description has characters that do not show",
  );
});

Deno.test("save template: hostile: prototype words are ordinary names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const problem = templateNameProblem(word);
      if (word.trim() === word && word !== "") assertEquals(problem, null, word);
      assertEquals(
        suggestedTemplateName({ text: word }),
        word.trim() === "" ? "Template" : word.trim(),
      );
    }
  });
});
