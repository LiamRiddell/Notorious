/**
 * @module
 * A model row of the chat's model menu: the name has the room, and the provider's label, which can be
 * long ("A model on this computer"), is cut at a share of the row, so a name is never squeezed out.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelRowView, NoteRowView, type RowActions } from "../src/modelMenuRow.tsx";
import { translate } from "../src/aiAgentWords.ts";

const ACTIONS: RowActions = {
  onPick: () => {},
  onFavorite: () => {},
  onRefresh: () => {},
  onHover: () => {},
};

function rowHtml(section: "favorites" | "provider", name: string, providerLabel: string): string {
  return renderToStaticMarkup(
    <ModelRowView
      row={{
        kind: "model",
        key: "k",
        section,
        provider: "p",
        providerLabel,
        model: name,
        name: null,
        favorite: true,
        current: false,
      }}
      index={0}
      active={false}
      position={1}
      total={1}
      optionId="o"
      translate={translate}
      actions={ACTIONS}
    />,
  );
}

Deno.test("a model row in Favorites names its provider, cut at 45% so the name keeps the room", () => {
  const html = rowHtml("favorites", "llama3.2", "A model on this computer");
  assertStringIncludes(html, "A model on this computer");
  assertStringIncludes(html, "llama3.2");
  assertStringIncludes(html, "max-width:45%");
  assert(html.includes("flex-none"), "the provider's label does not take the name's share");
});

Deno.test("a model row inside its provider's group does not repeat the provider", () => {
  const html = rowHtml("provider", "llama3.2", "A model on this computer");
  assertEquals(html.includes("data-model-provider"), false);
});

Deno.test("a note row's full words are its tooltip, since its one line can cut them (#4002)", () => {
  const html = renderToStaticMarkup(
    <NoteRowView
      row={{ kind: "note", key: "n", provider: "p", note: "keyRefused" }}
      index={0}
      translate={translate}
    />,
  );
  assertStringIncludes(
    html,
    'title="This provider did not accept the key. Replace it in Settings, Agents."',
  );
});
