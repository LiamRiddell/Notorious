import { assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type FolderChooser,
  FolderChooserContext,
  FolderField,
  startFolder,
} from "../src/folderField.tsx";

const field = (value: string) => (
  <FolderField
    id="folder"
    value={value}
    dialogTitle="Choose where to export Trip budget"
    onChange={() => {}}
  />
);

const choose: FolderChooser = () => Promise.resolve("D:\\Exports");

Deno.test("folder field: Browse shows only where the dialog can be shown, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const typed = renderToStaticMarkup(<div data-theme={theme}>{field("C:\\Notes")}</div>);
    assertEquals(typed.includes("Browse"), false);
    assertStringIncludes(typed, "C:\\Notes");
    const browsing = renderToStaticMarkup(
      <div data-theme={theme}>
        <FolderChooserContext.Provider value={choose}>
          {field("C:\\Notes")}
        </FolderChooserContext.Provider>
      </div>,
    );
    assertStringIncludes(browsing, "Browse");
  }
});

Deno.test("folder field: a hostile path is shown as text", () => {
  const html = renderToStaticMarkup(field('<script>alert(1)</script>"\u202E'));
  assertEquals(html.includes("<script>"), false);
});

Deno.test("startFolder: the typed folder, trimmed, or Windows' own choice when blank", () => {
  assertEquals(startFolder("  C:\\Users\\you  "), "C:\\Users\\you");
  assertEquals(startFolder(""), null);
  assertEquals(startFolder("   "), null);
  assertEquals(startFolder("__proto__"), "__proto__");
});
