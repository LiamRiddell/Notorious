import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertStringIncludes,
} from "@std/assert";
import {
  CANVAS_FONT_STACK,
  CANVAS_MONO_FONT_STACK,
  CJK_FALLBACK_STACK,
  EMBED_FRAME_ORIGINS,
  fontStack,
  PAGE_BUILD_META,
  PAGE_BUILD_PATTERN,
  PAGE_DEVELOPMENT_META,
  PAGE_FACES_META,
  PAGE_FONTS_BINDING,
  PAGE_FONTS_META,
  PAGE_SECOND_SCRIPT_BINDING,
  PAGE_SECOND_SCRIPT_META,
} from "@notorious/protocol";
import { canvasTypeCss, color, KIT_AMENDMENTS_CSS, THEMES, tokensCss } from "@notorious/ui";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { appPage, appPageCsp, inlineScript, pageBuild, scriptHash } from "../ui/appPage.ts";

/**
 * Page assets with a second script, the text the core hands the page.
 */
function assetsOf(script: string, second = "globalThis.second = 1;", styles = "") {
  return { script, second, styles };
}

Deno.test("app page: only the app's two scripts run, each named by its hash", async () => {
  const bundle = "console.log('app')";
  const second = "globalThis.second = 1;";
  const page = await appPage(assetsOf(bundle, second));
  const hash = await scriptHash(bundle);
  const secondHash = await scriptHash(second);
  assertStringIncludes(page, `script-src 'sha256-${hash}' 'sha256-${secondHash}'"`);
  assertEquals(page.match(/<script/g)?.length, 1, "one script element: the second is not inline");
  assert(!page.includes(second), "the second script's text is not in the page");
  assertStringIncludes(page, `<div id="root"></div>`);
  assertStringIncludes(page, "font-src data:;", "the kit's typefaces travel inline");
  assertStringIncludes(page, "default-src 'none'");
  assert(!page.includes("connect-src"), "the page fetches nothing");
  assert(!page.includes("unsafe-eval"));
});

Deno.test("app page: the policy names scripts by hash only, never a source", async () => {
  const policy = appPageCsp(await scriptHash("a"), await scriptHash("b"));
  const scriptSources = policy.split("; ").find((part) => part.startsWith("script-src ")) ?? "";
  const sources = scriptSources.slice("script-src ".length).split(" ");
  assertEquals(sources.length, 2);
  for (const source of sources) assert(/^'sha256-[A-Za-z0-9+/]{43}='$/.test(source), source);
  for (
    const forbidden of ["'self'", "'unsafe-inline'", "'unsafe-eval'", "blob:", "data:", "*", "http"]
  ) {
    assert(!scriptSources.includes(forbidden), forbidden);
  }
});

Deno.test("app page: frames may load only the three video players, from privacy-enhanced origins (#182)", async () => {
  const policy = appPageCsp(await scriptHash("a"), await scriptHash("b"));
  const frames = policy.split("; ").find((part) => part.startsWith("frame-src ")) ?? "";
  assertEquals(frames.slice("frame-src ".length).split(" "), [
    "https://www.youtube-nocookie.com",
    "https://player.vimeo.com",
    "https://www.loom.com",
  ]);
  for (const origin of EMBED_FRAME_ORIGINS) {
    assert(origin.startsWith("https://") && !origin.includes("*"), origin);
  }
  // Nothing else opened up: no tracking YouTube host, no wildcard, no http, and no other directive
  // names a video host.
  for (const forbidden of ["https://www.youtube.com", "*", "http:", "'self'", "data:", "blob:"]) {
    assert(!frames.includes(forbidden), forbidden);
  }
  const others = policy.split("; ").filter((part) => !part.startsWith("frame-src "));
  for (const part of others) {
    assert(!/youtube|vimeo|loom/.test(part), part);
  }
  assertEquals(policy.includes("child-src"), false);
  assertEquals(policy.includes("frame-ancestors"), false);
});

Deno.test("app page: the second script's hash is in the head, for the page to check", async () => {
  const second = "globalThis.second = 1;";
  const page = await appPage(assetsOf("x", second));
  assertStringIncludes(
    page,
    `<meta name="${PAGE_SECOND_SCRIPT_META}" content="${await scriptHash(second)}">`,
  );
  assertEquals(PAGE_SECOND_SCRIPT_BINDING, "notoriousSecondScript");
});

Deno.test("app page: the CJK fonts' manifest hash is in the head, opens no source, and is part of the build (ADR-0261)", async () => {
  const manifest = '{"version":1,"scripts":[]}';
  const assets = { ...assetsOf("x"), fonts: manifest };
  const page = await appPage(assets);
  assertStringIncludes(
    page,
    `<meta name="${PAGE_FONTS_META}" content="${await scriptHash(manifest)}">`,
  );
  assert(!page.includes(manifest), "the manifest's text is handed over, not in the page");
  assertEquals(PAGE_FONTS_BINDING, "notoriousFont");
  // The policy is the same with and without: the fonts travel through the bound function.
  const plain = await appPage(assetsOf("x"));
  assert(!plain.includes(PAGE_FONTS_META), "a build with no fonts names none");
  assertEquals(
    page.match(/Content-Security-Policy" content="[^"]*"/)?.[0],
    plain.match(/Content-Security-Policy" content="[^"]*"/)?.[0],
  );
  assertNotEquals(await pageBuild(assets), await pageBuild(assetsOf("x")));
  assertNotEquals(await pageBuild({ ...assets, fonts: '{"version":1}' }), await pageBuild(assets));
  assert(PAGE_BUILD_PATTERN.test(await pageBuild(assets)));
});

Deno.test("app page: the kit's sans and mono tokens name the CJK families after their own face, so the default faces reach them", async () => {
  const page = await appPage(assetsOf("x"));
  assertStringIncludes(page, `--font-sans: ${fontStack("sans")};`);
  assertStringIncludes(page, `--font-mono: ${fontStack("mono")};`);
  assertStringIncludes(fontStack("sans"), `, ${CJK_FALLBACK_STACK}, ui-sans-serif`);
  // The last definition wins, so ours must come after the kit's own.
  assertStringIncludes(page.slice(page.lastIndexOf(":root { --font-sans:")), "Noto Sans JP");
  assertStringIncludes(
    page.slice(page.lastIndexOf(":root { --font-sans:")),
    '--font-mono: "DM Mono"',
  );
});

Deno.test("app page: the canvas tokens name every bundled face and no system face, and the board's cards take them (ADR-0415)", async () => {
  const page = await appPage(assetsOf("x"));
  assertStringIncludes(page, `--font-canvas: ${CANVAS_FONT_STACK};`);
  assertStringIncludes(page, `--font-canvas-mono: ${CANVAS_MONO_FONT_STACK};`);
  // The kit's short canvas tokens come first, so the page's full stacks win.
  assert(
    page.lastIndexOf("--font-canvas:") > page.indexOf('--font-canvas: "Noto Sans", sans-serif'),
  );
  assertStringIncludes(page.slice(page.lastIndexOf("--font-canvas:")), "Noto Sans Arabic");
  for (const system of ["system-ui", "Segoe UI", "-apple-system", "Menlo", "Consolas"]) {
    assertFalse(CANVAS_FONT_STACK.includes(system), system);
    assertFalse(CANVAS_MONO_FONT_STACK.includes(system), system);
  }
  assertStringIncludes(page, canvasTypeCss());
});

Deno.test("app page: a hostile manifest text cannot reach the head, only its hash does", async () => {
  for (
    const fonts of [
      `"><script>alert(1)</script>`,
      `</title><b id="hostile">`,
      ...PROTOTYPE_WORDS,
      "",
    ]
  ) {
    const page = await appPage({ ...assetsOf("x"), fonts });
    assert(!page.includes(fonts) || fonts === "", fonts);
    assertEquals(page.match(/<script/g)?.length, 1);
  }
});

Deno.test("app page: a script that says </script> cannot end its element early", async () => {
  const hostile = `const text = "</script><script>alert(1)</script>"; </SCRIPT >`;
  const safe = inlineScript(hostile);
  assert(!/<\/script/i.test(safe));
  const page = await appPage(assetsOf(hostile));
  // The script element ends exactly where the page ends it.
  assertEquals(page.split(/<\/script>/i).length - 1, 1);
  assertStringIncludes(page, `'sha256-${await scriptHash(safe)}'`);
});

Deno.test("app page: a second script that says </script> is not in the page at all", async () => {
  const hostile = `</script><script>alert(1)</script>`;
  const page = await appPage(assetsOf("x", hostile));
  assert(!page.includes("alert(1)"));
  assertStringIncludes(page, `'sha256-${await scriptHash(hostile)}'`, "named by its raw text");
});

Deno.test("app page: the development shim may fetch only from the page's own server", async () => {
  const page = await appPage(assetsOf("x"), {
    shim: "window.bindings = {}",
    connect: "http://127.0.0.1:47400",
  });
  assertStringIncludes(page, "connect-src http://127.0.0.1:47400");
  assertStringIncludes(page, "<script>window.bindings = {}</script>");
  assertEquals(appPageCsp("abc", "def").includes("connect-src"), false);
});

Deno.test("app page: only a development page carries the development meta element (ADR-0314)", async () => {
  const meta = `<meta name="${PAGE_DEVELOPMENT_META}" content="">`;
  const release = await appPage(assetsOf("x"));
  assert(!release.includes(PAGE_DEVELOPMENT_META), "a release page takes the browser keys back");
  const watched = await appPage(assetsOf("x"), {});
  assertStringIncludes(watched, meta);
  assertEquals(watched.match(/<script/g)?.length, 1, "with no shim, still one script");
  assert(!watched.includes("connect-src"), "with no address, it fetches nothing");
  const shimmed = await appPage(assetsOf("x"), { shim: "window.bindings = {}" });
  assertStringIncludes(shimmed, meta);
  assert(!shimmed.includes("<script>window.bindings"), "a shim with no address is not run");
  const tab = await appPage(assetsOf("x"), { shim: "s", connect: "http://127.0.0.1:47400" });
  assertStringIncludes(tab, meta);
  // The meta element is not the build: a page and its development twin share one.
  assertEquals(await pageBuild(assetsOf("x")), await pageBuild(assetsOf("x")));
});

Deno.test("app page: a style sheet that says </style> cannot end its element early", async () => {
  const page = await appPage(
    assetsOf("x", "y", "a::after { content: '</style><script>alert(1)'; }"),
  );
  assertEquals(page.split(/<\/style>/i).length - 1, 1);
  assertStringIncludes(page, "content: '<\\/style><script>alert(1)'", "kept as text in the sheet");
});

Deno.test("app page: the kit's amendments come after the kit's own sheet, so they win (design specification 2.1)", async () => {
  const page = await appPage(assetsOf("x", "y", ".kit-sheet { color: red; }"));
  const amendments = page.lastIndexOf(KIT_AMENDMENTS_CSS);
  assert(amendments > 0, "the page carries the amendments");
  assert(page.indexOf(".kit-sheet") < amendments, "they follow the bundled sheet");
  assertEquals(page.split(KIT_AMENDMENTS_CSS).length, 2, "once");
});

Deno.test("app page: the page carries its build, the hash of both its scripts", async () => {
  const assets = assetsOf("console.log('app')");
  const build = await pageBuild(assets);
  assert(PAGE_BUILD_PATTERN.test(build), build);
  const page = await appPage(assets);
  assertStringIncludes(page, `<meta name="${PAGE_BUILD_META}" content="${build}">`);
  assertNotEquals(
    build,
    await scriptHash(assets.script),
    "the build is not the first script's hash",
  );
  // The style sheet and the development shim are not the build: only the scripts are.
  assertEquals(await pageBuild({ ...assets, styles: "a {}" }), build);
  assertNotEquals(await pageBuild({ ...assets, script: "console.log('next')" }), build);
  // A change to the second script alone is a new build, so an open page reloads onto it.
  assertNotEquals(await pageBuild({ ...assets, second: "globalThis.second = 2;" }), build);
});

Deno.test("app page: the build of a hostile script is still a plain build id", async () => {
  const hostile = [
    `"><meta name="${PAGE_BUILD_META}" content="x">`,
    `"><meta name="${PAGE_SECOND_SCRIPT_META}" content="x">`,
    "</script><script>alert(1)</script>",
    "\u0000‮",
    "",
    "x".repeat(100_000),
    ...TEXT_EDGES,
    ...PROTOTYPE_WORDS,
  ];
  for (const script of hostile) {
    for (const second of [script, "ok"]) {
      const build = await pageBuild(assetsOf(script, second));
      assert(PAGE_BUILD_PATTERN.test(build), build);
      const page = await appPage(assetsOf(script, second));
      assertEquals(
        page.split(`name="${PAGE_BUILD_META}"`).length - 1,
        script.includes(PAGE_BUILD_META) ? 2 : 1,
      );
      assertStringIncludes(page, `content="${build}"`);
      // The meta element for the second script is the page's own, whatever the scripts hold.
      assertStringIncludes(page, `content="${await scriptHash(second)}"`);
    }
  }
});

Deno.test("app page: the block faces' manifest hash is in the head, its text is not, and it is part of the build (ADR-0263)", async () => {
  const faces = '{"version":1,"faces":[]}';
  const assets = { ...assetsOf("x"), faces };
  const page = await appPage(assets);
  assertStringIncludes(
    page,
    `<meta name="${PAGE_FACES_META}" content="${await scriptHash(faces)}">`,
  );
  assert(!page.includes(faces), "the manifest's text is handed over, not in the page");
  const plain = await appPage(assetsOf("x"));
  assert(!plain.includes(PAGE_FACES_META), "a build with no faces names none");
  // Same policy: the faces travel through the bound function, as bytes, not as a font source.
  assertEquals(
    page.match(/Content-Security-Policy" content="[^"]*"/)?.[0],
    plain.match(/Content-Security-Policy" content="[^"]*"/)?.[0],
  );
  assertNotEquals(await pageBuild(assets), await pageBuild(assetsOf("x")));
  assertNotEquals(await pageBuild({ ...assets, faces: '{"version":1}' }), await pageBuild(assets));
  // The two manifests are two inputs: swapping which is which changes the build.
  const other = '{"version":1,"scripts":[]}';
  const both = { ...assetsOf("x"), fonts: faces, faces: other };
  const swapped = { ...assetsOf("x"), fonts: other, faces };
  assertNotEquals(await pageBuild(both), await pageBuild(swapped));
  assert(PAGE_BUILD_PATTERN.test(await pageBuild(both)));
});

Deno.test("app page: a menu row that names a font family passes it to its text (ADR-0263)", async () => {
  const page = await appPage(assetsOf("x"));
  assertStringIncludes(
    page,
    '.nui-menu__item[style*="font-family"] > .nui-menu__text { font-family: inherit; }',
  );
});

Deno.test("app page: a bundled sheet carries the kit's two typefaces and none of the block faces (ADR-0263)", async () => {
  const styles = await Deno.readTextFile(new URL("../ui/generated/page.css", import.meta.url))
    .catch(() => "");
  // Where the bundle has been made, its sheet names the kit's two and none of the block faces.
  if (styles === "") return;
  for (const family of ["Inter", "Noto Sans", "Noto Serif", "Lora", "Caveat", "Oswald"]) {
    assert(!styles.includes(`font-family: "${family}"; font-style`), family);
  }
  assertStringIncludes(styles, `font-family: "Bricolage Grotesque"; font-style`);
});

/**
 * Every value the page's styles declare for one custom property, in order.
 */
function declaredValues(page: string, token: string): string[] {
  const pattern = new RegExp(`--${token}:\\s*([^;]+);`, "g");
  return [...page.matchAll(pattern)].map((match) => (match[1] ?? "").trim());
}

Deno.test("app page: the selection, its foreground and its soft ground are the kit's in both themes (#1176)", async () => {
  const page = await appPage(assetsOf("x"));
  const kit = tokensCss({ followSystem: true });
  for (const token of ["selection", "selection-foreground", "selection-soft"] as const) {
    // Only the kit declares them, so nothing after it replaces the kit's values.
    assertEquals(declaredValues(page, token), declaredValues(kit, token), `--${token}`);
    const values = new Set(declaredValues(page, token));
    assertEquals(values, new Set(THEMES.map((theme) => color(token, theme))), `--${token}`);
  }
  // A focus ring is the kit's alias of the selection, or of the stepped up ring while More contrast
  // is on (#2964), never a value of the page's own.
  assertEquals(
    new Set(declaredValues(page, "ring")),
    new Set(["var(--selection)", "var(--ring-more)"]),
  );
});

Deno.test("app page: the bundled sheet declares none of the selection tokens over the kit's (#1176)", async () => {
  // The bundled sheet comes after the tokens, so a declaration in it would win on the page.
  const kitSheet = new URL("../../../packages/ui/src/kit/bundle.css", import.meta.url);
  const pageSheet = new URL("../ui/generated/page.css", import.meta.url);
  const sheets = [
    await Deno.readTextFile(kitSheet),
    // The generated sheet exists only where the bundle has been made.
    await Deno.readTextFile(pageSheet).catch(() => ""),
  ];
  for (const sheet of sheets) {
    for (const token of ["selection", "selection-foreground", "selection-soft", "ring"]) {
      assertEquals(declaredValues(sheet, token), [], `--${token} in a bundled sheet`);
    }
  }
});

Deno.test("the policy lets no code compile: no unsafe-eval and no wasm-unsafe-eval (ADR-0507)", async () => {
  const hash = await scriptHash("a");
  for (const extra of [undefined, { hash, connect: "http://127.0.0.1:1" }]) {
    const sources = appPageCsp(hash, hash, extra).split(/[\s;]+/);
    assertFalse(sources.includes("'unsafe-eval'"));
    assertFalse(sources.includes("'wasm-unsafe-eval'"));
  }
});
