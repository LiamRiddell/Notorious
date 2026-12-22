/**
 * @module
 * The templates plugin's dialogs say their words through its own words part (#1057, ADR-0272,
 * ADR-0380, ADR-0401): drawn in English, each label is the plugin's, in the accented language none
 * of their English is left, and text people typed (a template's name) passes through as text,
 * script-shaped or not. The plugin's language stories check the mirrored language too.
 */
import { englishLeft, inLanguage } from "#plugin-words";
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { translate } from "../src/templatesWords.ts";
import { TemplateDialog } from "../src/templateDialog.tsx";
import { TemplatesDialog } from "../src/templatesDialog.tsx";

/**
 * `text` as React writes it into HTML.
 */
function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
}

/**
 * Both dialogs, the list holding one template named `name`.
 */
function both(name: string): string {
  return renderToStaticMarkup(
    <div>
      <TemplatesDialog
        templates={[{ id: "t1", name, description: "", blocks: 3 }]}
        actions={{
          preview: () => Promise.resolve(new Uint8Array()),
          place: () => {},
          rename: () => Promise.resolve(),
          remove: () => Promise.resolve(),
          copy: () => Promise.resolve(),
        }}
        onClose={() => {}}
      />
      <TemplateDialog name="Plan" blocks={2} onSave={() => Promise.resolve()} onClose={() => {}} />
    </div>,
  );
}

Deno.test("the templates dialogs say nothing in English when the accented language is shown", async () => {
  const html = await inLanguage("en-XA", () => both("My plan"));
  assertEquals(
    englishLeft(html, [
      "templates.description",
      "templates.builtIn",
      "templates.mine",
      "templates.place",
      "templates.copy",
      "templates.rename",
      "templateDialog.title",
      "templateDialog.name",
      "templateDialog.descriptionLabel",
      "templateDialog.save",
    ]),
    [],
  );
  assertStringIncludes(html, "My plan");
});

Deno.test("the Save as template dialog counts blocks by the plural rule", () => {
  const say = (count: number) => translate("templateDialog.description", { count });
  assertStringIncludes(say(1), "these 1 block again");
  assertStringIncludes(say(2), "these 2 blocks again");
  assertStringIncludes(say(0), "these 0 blocks again");
  assertStringIncludes(say(10 ** 12), "these 1000000000000 blocks again");
});

Deno.test("the templates dialogs say the plugin's words", () => {
  const html = both("My plan");
  for (
    const id of [
      "templates.place",
      "templates.copy",
      "templates.rename",
      "templateDialog.name",
      "templateDialog.save",
    ] as const
  ) {
    assertStringIncludes(html, escaped(translate(id)), id);
  }
  assertStringIncludes(html, "My plan");
});

Deno.test("the templates dialogs: hostile: a script-shaped name is text, never markup", () => {
  const html = both("<script>alert(1)</script>");
  assertStringIncludes(html, escaped("<script>alert(1)</script>"));
  assertFalse(html.includes("<script>"));
});
