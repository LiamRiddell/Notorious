/**
 * @module
 * Tests of a frame's fill on its kit card (#215): the frame's own fill takes the place of the kit's
 * region color, so No color is transparent and an opacity shows the board through it, as the
 * canvas draws them; a frame hiding its contents stays opaque; a hostile style keeps the kit's own.
 */
import "#plugin-words";
import { assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { FRAME, NO_STYLE } from "@notorious/model/blocks";
import { frameStyle } from "@notorious/app/plugin";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { FrameCard } from "../src/frameCard.tsx";

/**
 * A frame with its defaults filled in.
 */
function frame(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "f1",
    kind: "frame",
    x: 0,
    y: 0,
    w: 720,
    h: 460,
    title: "Sprint",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("frame fill: a frame with no fill of its own keeps the kit's region color", () => {
  assertEquals(frameStyle(FRAME, NO_STYLE), {});
  assertEquals(frameStyle(FRAME, undefined), {});
});

Deno.test("frame fill: the fill sets the region's color, at its opacity", () => {
  assertEquals(frameStyle(FRAME, { fill: "light_blue" }), {
    "--nui-frame-fill": "var(--board-color-light-blue)",
  });
  assertEquals(frameStyle(FRAME, { fill: "light_blue", fillOpacity: 0.5 }), {
    "--nui-frame-fill": "color-mix(in srgb, var(--board-color-light-blue) 50%, transparent)",
  });
  assertEquals(frameStyle(FRAME, { fill: "#1a2b3c", fillOpacity: 1 }), {
    "--nui-frame-fill": "#1a2b3c",
  });
});

Deno.test("frame fill: No color is transparent, and a covered frame stays opaque", () => {
  assertEquals(frameStyle(FRAME, { fill: "none" }), { "--nui-frame-fill": "transparent" });
  assertEquals(frameStyle(FRAME, { fill: "none" }, true), {
    "--nui-frame-fill": "linear-gradient(transparent, transparent), var(--canvas-frame)",
  });
});

Deno.test("frame fill: hostile styles keep the kit's own color", () => {
  const hostile: readonly unknown[] = [
    { fill: "url(javascript:alert(1))" },
    { fill: "red; background: url(x)" },
    { fill: "light_blue", fillOpacity: "0.5" },
    { fill: "light_blue", fillOpacity: 2 },
    { __proto__: { fill: "pink" } },
    JSON.parse('{"__proto__": {"fill": "pink"}}'),
    "fill: pink",
    [],
    null,
  ];
  for (const style of hostile) {
    const css = frameStyle(FRAME, style);
    const fill = css["--nui-frame-fill"] ?? "";
    assertEquals(fill.includes("url") || fill.includes(";"), false, JSON.stringify(style));
  }
  // An opacity out of range reads as unset: the fill drawn opaque.
  assertEquals(frameStyle(FRAME, { fill: "light_blue", fillOpacity: 2 }), {
    "--nui-frame-fill": "var(--board-color-light-blue)",
  });
  assertEquals(Object.hasOwn(Object.prototype, "fill"), false);
});

Deno.test("frame fill: the kit card carries the fill on its root and draws no layer over it", () => {
  const markup = renderToStaticMarkup(
    <FrameCard
      block={frame({ style: { fill: "light_blue", fillOpacity: 0.5 } })}
      results={[]}
    />,
  );
  assertStringIncludes(
    markup,
    "--nui-frame-fill:color-mix(in srgb, var(--board-color-light-blue) 50%, transparent)",
  );
  assertEquals(markup.includes("data-frame-fill"), false);
  const plain = renderToStaticMarkup(<FrameCard block={frame()} results={[]} />);
  assertEquals(plain.includes("--nui-frame-fill"), false);
});

Deno.test("frame border: the card's region takes the border's color, style, width and opacity", () => {
  assertEquals(
    frameStyle(FRAME, { border: "red", borderStyle: "dotted", borderWidth: 4, borderOpacity: 0.5 }),
    {
      "--nui-frame-edge": "color-mix(in srgb, var(--board-color-red) 50%, transparent)",
      "--frame-border-style": "dotted",
      "--frame-border-width": "4px",
    },
  );
  // No color removes the border; an opacity alone dims the kit's own edge.
  assertEquals(frameStyle(FRAME, { border: "none" }), { "--nui-frame-edge": "transparent" });
  assertEquals(frameStyle(FRAME, { borderOpacity: 0.3 }), {
    "--nui-frame-edge": "color-mix(in srgb, var(--border) 30%, transparent)",
  });
  // A hostile style or width is no border.
  assertEquals(frameStyle(FRAME, { borderStyle: "solid; color: red", borderWidth: "4px" }), {});
  assertEquals(frameStyle(FRAME, { borderWidth: 1e9, border: "url(x)" }), {});
  const markup = renderToStaticMarkup(
    <FrameCard block={frame({ style: { borderStyle: "dashed", borderWidth: 8 } })} results={[]} />,
  );
  assertStringIncludes(markup, "--frame-border-style:dashed");
  assertStringIncludes(markup, "*:nth-2:[border-style:var(--frame-border-style,solid)]");
});

Deno.test("frame card: it names its region as a group, and a hidden frame says so on its cover", () => {
  for (const theme of ["light", "dark"]) {
    const named = renderToStaticMarkup(
      <div data-theme={theme}>
        <FrameCard block={frame({ title: "Week one" })} results={[]} />
      </div>,
    );
    assertStringIncludes(named, "Week one");
    assertStringIncludes(named, 'role="group"');
    assertEquals(named.includes("data-frame-cover"), false);
    const covered = renderToStaticMarkup(
      <div data-theme={theme}>
        <FrameCard block={frame({ title: "", contentHidden: true })} results={[]} />
      </div>,
    );
    assertStringIncludes(covered, "Untitled frame");
    assertStringIncludes(covered, 'aria-label="Content hidden"');
  }
  // A name that is script stays text.
  const script = renderToStaticMarkup(
    <FrameCard block={frame({ title: "<script>alert(1)</script>" })} results={[]} />,
  );
  assertEquals(script.includes("<script>"), false);
});

Deno.test("frame card: a collapsed frame says so on its strip, an open or covered one does not (#3511)", () => {
  const folded = renderToStaticMarkup(
    <FrameCard block={frame({ collapsed: true })} results={[]} />,
  );
  assertStringIncludes(folded, "data-frame-collapsed");
  assertStringIncludes(folded, "Content collapsed");
  assertEquals(
    renderToStaticMarkup(<FrameCard block={frame()} results={[]} />).includes(
      "data-frame-collapsed",
    ),
    false,
  );
  const covered = renderToStaticMarkup(
    <FrameCard block={frame({ contentHidden: true })} results={[]} />,
  );
  assertEquals(covered.includes("data-frame-collapsed"), false);
  assertStringIncludes(covered, "data-frame-cover");
});
