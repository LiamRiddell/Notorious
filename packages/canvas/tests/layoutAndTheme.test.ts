import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { layoutLines } from "../src/noteLayout.ts";
import { cssColorToNumber, paletteToken, peerColor, readSceneTheme } from "../src/sceneTheme.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

Deno.test("note layout: as many lines as fit, each cut to the width, with its result", () => {
  const text =
    "flights = 2 * 640 GBP\nhotel\na very long line that runs past the edge of the card\nhidden";
  const lines = layoutLines(text, [{ line: 0, text: "£1,280.00", error: false }], 3, 20);
  assertEquals(lines.length, 3);
  assertEquals(lines[0]?.result?.text, "£1,280.00");
  assertEquals(lines[0]?.text.length, 9);
  assertEquals(lines[1], { text: "hotel", result: undefined });
  assertEquals(lines[2]?.text.endsWith("…"), true);
  assertEquals(lines[2]?.text.length, 20);
  assertEquals(layoutLines(text, [], 0, 20), []);
  assertEquals(layoutLines("", [], 5, 20), [{ text: "", result: undefined }]);
});

Deno.test("scene theme: CSS colors read as numbers, and anything else as nothing", () => {
  assertEquals(cssColorToNumber("#fff"), 0xffffff);
  assertEquals(cssColorToNumber(" #0A0B0c "), 0x0a0b0c);
  assertEquals(cssColorToNumber("#0a0b0cff"), 0x0a0b0c);
  assertEquals(cssColorToNumber("rgb(255, 0, 16)"), 0xff0010);
  assertEquals(cssColorToNumber("rgba(1 2 3 / 50%)"), 0x010203);
  for (const value of ["", "red", "#12", "rgb(", "url(x)", "#ggg"]) {
    assertEquals(cssColorToNumber(value), undefined);
  }
});

Deno.test("scene theme: tokens are read, and missing ones fall back", () => {
  const tokens: Record<string, string> = { "--card": "#123456", "--font-sans": "Inter" };
  const theme = readSceneTheme((token) => tokens[token] ?? "");
  assertEquals(theme.card, 0x123456);
  assertEquals(theme.fontSans, "Inter");
  assertEquals(theme.border, FALLBACK_THEME.border);
  assertEquals(theme.peers.length, 6);
});

Deno.test("scene theme: a frame's inside is the kit's frame region color, or the fallback", () => {
  assertEquals(
    readSceneTheme((token) => token === "--canvas-frame" ? "#18181b" : "").frameFill,
    0x18181b,
  );
  for (const value of ["", "url(x)", "<script>", "#ggg", "var(--canvas-frame)"]) {
    const theme = readSceneTheme((token) => token === "--canvas-frame" ? value : "");
    assertEquals(theme.frameFill, FALLBACK_THEME.frameFill, value);
  }
});

Deno.test("scene theme: a session always gets the same color", () => {
  assertEquals(peerColor(FALLBACK_THEME, "s12"), peerColor(FALLBACK_THEME, "s12"));
  const colors = new Set(
    ["s1", "s2", "s3", "s4", "s5", "s6", "s7"].map((session) => peerColor(FALLBACK_THEME, session)),
  );
  assertEquals(colors.size > 1, true);
  assertEquals(FALLBACK_THEME.peers.includes(peerColor(FALLBACK_THEME, "")), true);
});

Deno.test("scene theme: sessions a letter apart spread over every color (#147)", () => {
  // A plain sum of the letters gave "peer-ayo" and "peer-mira" one color; the mixed hash does not.
  assertEquals(
    peerColor(FALLBACK_THEME, "peer-ayo") === peerColor(FALLBACK_THEME, "peer-mira"),
    false,
  );
  const named = new Set(
    Array.from({ length: 24 }, (_, index) => peerColor(FALLBACK_THEME, `peer-${index}`)),
  );
  assertEquals(named.size, FALLBACK_THEME.peers.length);
  // Sessions made at random land on each color about as often as on any other.
  const counts = new Map<number, number>();
  for (let index = 0; index < 6_000; index++) {
    const color = peerColor(FALLBACK_THEME, crypto.randomUUID());
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  for (const count of counts.values()) assertEquals(count > 800 && count < 1_200, true);
});

Deno.test("scene theme: the guide color is read from the guide token (#1724)", () => {
  const asked: string[] = [];
  const theme = readSceneTheme((token) => {
    asked.push(token);
    return token === "--guide" ? "#be185d" : "";
  });
  assertEquals(asked.includes("--guide"), true);
  assertEquals(theme.guide, 0xbe185d);
  assertEquals(theme.peers[1], FALLBACK_THEME.peers[1], "the pink peer reads its own tone");
  assertEquals(theme.selection, FALLBACK_THEME.selection);
  const rgb = readSceneTheme((token) => token === "--guide" ? " rgb(10, 20, 30) " : "");
  assertEquals(rgb.guide, 0x0a141e);
  const short = readSceneTheme((token) => token === "--guide" ? "#f0a" : "");
  assertEquals(short.guide, 0xff00aa);
});

Deno.test("scene theme: the guide color falls back when the guide token is missing", () => {
  assertEquals(readSceneTheme(() => "").guide, FALLBACK_THEME.guide);
  assertEquals(
    FALLBACK_THEME.guide,
    0xe5383b,
    "the kit's light guide, red as the reference whiteboard's (#1818)",
  );
  // Other tokens never stand in for the guide.
  const others = readSceneTheme((token) => token === "--guide" ? "" : "#010203");
  assertEquals(others.guide, FALLBACK_THEME.guide);
  assertEquals(others.selection, 0x010203);
});

Deno.test("scene theme: an unreadable guide token falls back instead of drawing a wrong guide", () => {
  const hostile = [
    ...TEXT_EDGES,
    ...PROTOTYPE_WORDS,
    "pink",
    "var(--pink)",
    "#12345",
    "#1234567",
    "hsl(330 81% 60%)",
    "rgb(a, b, c)",
  ];
  for (const value of hostile) {
    const theme = readSceneTheme((token) => token === "--guide" ? value : "");
    assertEquals(theme.guide, FALLBACK_THEME.guide, JSON.stringify(value.slice(0, 30)));
  }
});

Deno.test("scene theme: an out of range guide token is clamped to a real color", () => {
  const theme = readSceneTheme((token) => token === "--guide" ? "rgb(999, 300, 256)" : "");
  assertEquals(theme.guide, 0xffffff);
  const upper = readSceneTheme((token) => token === "--guide" ? "#FFFFFF" : "");
  assertEquals(upper.guide, 0xffffff);
  const black = readSceneTheme((token) => token === "--guide" ? "#000" : "");
  assertEquals(black.guide, 0, "black is a color, not a missing token");
});

Deno.test("scene theme: the guide token reads in every form a browser reports it", () => {
  const forms: [string, number][] = [
    ["#DB2777", 0xdb2777],
    ["\n\t#db2777 ", 0xdb2777],
    ["#db2777ff", 0xdb2777],
    ["rgb(219, 39, 119)", 0xdb2777],
    ["RGB(219,39,119)", 0xdb2777],
    ["rgba(219, 39, 119, 1)", 0xdb2777],
    ["rgb(219 39 119 / 50%)", 0xdb2777],
  ];
  for (const [value, expected] of forms) {
    const theme = readSceneTheme((token) => token === "--guide" ? value : "");
    assertEquals(theme.guide, expected, JSON.stringify(value));
  }
});

Deno.test("scene theme: a theme switch reads a new guide and never changes the fallback", () => {
  const fallback = JSON.stringify(FALLBACK_THEME);
  const light = readSceneTheme((token) => token === "--guide" ? "#be185d" : "");
  const dark = readSceneTheme((token) => token === "--guide" ? "#f472b6" : "");
  assertEquals([light.guide, dark.guide], [0xbe185d, 0xf472b6]);
  assert(light.peers !== FALLBACK_THEME.peers, "each theme has its own palette");
  assertEquals(JSON.stringify(FALLBACK_THEME), fallback);
  assertEquals(Object.isFrozen(FALLBACK_THEME), true);
});

Deno.test("scene theme: every session gets a palette color, whatever it is called", async () => {
  await expectPrototypeUntouched(() => {
    const sessions = [...PROTOTYPE_WORDS, ...TEXT_EDGES, "\uDC00\uD800", "s".repeat(1_000_000)];
    for (const session of sessions) {
      const color = peerColor(FALLBACK_THEME, session);
      assert(FALLBACK_THEME.peers.includes(color), JSON.stringify(session.slice(0, 20)));
    }
  });
  // A theme with no peer colors gives the selection color rather than nothing.
  assertEquals(peerColor({ ...FALLBACK_THEME, peers: [] }, "s1"), FALLBACK_THEME.selection);
});

Deno.test("scene theme: the board palette is read from its tokens, each falling back alone", () => {
  const tokens: Record<string, string> = {
    "--board-color-light-yellow": "#2a2210",
    "--board-color-light-yellow-ink": "#f2c46b",
    "--board-color-pink": "url(x)",
  };
  const theme = readSceneTheme((token) => tokens[token] ?? "");
  assertEquals(theme.palette.get("light_yellow"), { fill: 0x2a2210, ink: 0xf2c46b });
  // A token that cannot be read falls back to its own light value, its ink kept.
  assertEquals(theme.palette.get("pink"), FALLBACK_THEME.palette.get("pink"));
  assertEquals(theme.palette.size, 23);
  assertEquals(FALLBACK_THEME.palette.get("white"), { fill: 0xffffff, ink: 0x0a0a0a });
  assertEquals(FALLBACK_THEME.palette.get("light_yellow")?.fill, 0xfef5d6);
});

Deno.test("scene theme: a palette name from outside finds a color only when it is one", async () => {
  assertEquals(paletteToken("light_yellow"), "board-color-light-yellow");
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "WHITE", "whіte"]) {
      assertEquals(FALLBACK_THEME.palette.get(word), undefined, word.slice(0, 20));
    }
  });
});

Deno.test("scene theme: the canvas's color is read for the selection's halo", () => {
  assertEquals(readSceneTheme((token) => token === "--canvas" ? "#111113" : "").canvas, 0x111113);
  assertEquals(readSceneTheme(() => "").canvas, FALLBACK_THEME.canvas);
});
