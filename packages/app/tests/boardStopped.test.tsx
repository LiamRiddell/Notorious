import { assert, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardToast } from "../src/boardScreen/boardScreenChrome.tsx";

const QUIET = { message: null, notice: null, refusal: null, undo: 0, onUndo: () => {} };

Deno.test("stopped board: the toast says so with Reopen, in both themes, ahead of any other", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardToast {...QUIET} notice="Exported Trip budget" stopped onReopen={() => {}} />
      </div>,
    );
    assertStringIncludes(html, "This board stopped responding");
    assertStringIncludes(html, "Everything else keeps working.");
    assertStringIncludes(html, "Reopen");
    assert(!html.includes("Exported Trip budget"));
  }
});

Deno.test("stopped board: no toast while the board runs", () => {
  assert(renderToStaticMarkup(<BoardToast {...QUIET} stopped={false} />) === "");
});
