/**
 * @module
 * The tool never ships (ADR-0562): no shipped source names it, no production bundle holds it, and
 * the packaging refuses a build that does.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { InvalidOperationError } from "@notorious/validation/errors";
import { bundleScripts } from "../../bundlePage.ts";
import {
  feedbackToolViolations,
  fileHoldsMarker,
  filesHoldingMarker,
  holdsMarker,
  refuseMarkerInBuild,
  shippedSourcesNamingTheTool,
} from "../exclusion.ts";
import { FEEDBACK_MARKER } from "../marker.ts";

const ROOT = fromFileUrl(new URL("../../../", import.meta.url));

Deno.test("exclusion: no file under packages or apps names the tool, its marker or its store", async () => {
  assertEquals(await shippedSourcesNamingTheTool(ROOT), []);
});

Deno.test("exclusion: the check does find a source that imports the tool", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-exclusion-" });
  try {
    await Deno.mkdir(join(root, "packages", "app", "src"), { recursive: true });
    await Deno.mkdir(join(root, "apps", "desktop", "node_modules", "x"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "packages", "app", "src", "bad.ts"),
      'import "../../../../tools/devFeedback/overlay/main.ts";\n',
    );
    await Deno.writeTextFile(
      join(root, "packages", "app", "src", "good.ts"),
      "export const a = 1;\n",
    );
    await Deno.writeTextFile(
      join(root, "apps", "desktop", "node_modules", "x", "i.ts"),
      "devFeedback",
    );
    assertEquals(await shippedSourcesNamingTheTool(root), ["packages/app/src/bad.ts"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("exclusion: a marker is found in text and across the seam of two reads", async () => {
  assert(holdsMarker(`a ${FEEDBACK_MARKER} b`));
  assert(!holdsMarker("notorious-dev-feedback"));
  const folder = await Deno.makeTempDir({ prefix: "notorious-exclusion-" });
  try {
    // The marker straddles the usual 64 KiB read boundary.
    const path = join(folder, "big.bin");
    await Deno.writeTextFile(path, `${"z".repeat(65_530)}${FEEDBACK_MARKER}${"z".repeat(10)}`);
    assert(await fileHoldsMarker(path));
    await Deno.writeTextFile(path, "z".repeat(200_000));
    assert(!(await fileHoldsMarker(path)));
    await Deno.writeTextFile(path, "");
    assert(!(await fileHoldsMarker(path)));
    await Deno.writeTextFile(join(folder, "bad.bin"), FEEDBACK_MARKER);
    await assertRejects(
      () => refuseMarkerInBuild([path, join(folder, "bad.bin")]),
      InvalidOperationError,
      "bad.bin",
    );
    await refuseMarkerInBuild([path]);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("exclusion: the production page bundle holds no overlay, marker, store or server address", async () => {
  // Bundle the production page, then look for every word the tool, the panel and the store use.
  const folder = await Deno.makeTempDir({ prefix: "notorious-exclusion-" });
  try {
    const first = join(folder, "page.js");
    const second = join(folder, "page.second.js");
    await bundleScripts(first, second);
    for (const path of [first, second]) {
      const bundle = await Deno.readTextFile(path);
      assert(!holdsMarker(bundle), `${path} holds the marker`);
      for (
        const word of [
          "devFeedback",
          "/overlay.js",
          "x-feedback-token",
          ".feedback",
          "session.json",
          "notorious.feedback",
          "data-nv-src",
          "notorious-dev-anchor",
          "notoriousHot",
          "__hotSelf",
          "react-refresh",
          "notorious-dev-bundle",
        ]
      ) {
        assert(!bundle.includes(word), `${path} holds ${word}`);
      }
    }
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("exclusion: the boundary check reports a shipped source that names the tool", async () => {
  assertEquals(await feedbackToolViolations(ROOT), []);
  const root = await Deno.makeTempDir({ prefix: "notorious-exclusion-" });
  try {
    await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
    await Deno.writeTextFile(join(root, "apps", "desktop", "main.ts"), `// ${FEEDBACK_MARKER}\n`);
    const found = await feedbackToolViolations(root);
    assertEquals(found.map((violation) => violation.file), ["apps/desktop/main.ts"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("exclusion: a built folder is checked file by file, and the scan reads css, html and mjs too", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-exclusion-" });
  try {
    await Deno.mkdir(join(root, "static", "assets"), { recursive: true });
    await Deno.writeTextFile(join(root, "static", "assets", "clean.js"), "export const a = 1;");
    assertEquals(await filesHoldingMarker(join(root, "static")), []);
    await Deno.writeTextFile(
      join(root, "static", "assets", "story.js"),
      `x-feedback-token ${FEEDBACK_MARKER}`,
    );
    await Deno.writeTextFile(join(root, "static", "index.html"), `<div id="${FEEDBACK_MARKER}">`);
    assertEquals(await filesHoldingMarker(join(root, "static")), ["assets/story.js", "index.html"]);
    await Deno.mkdir(join(root, "packages", "app"), { recursive: true });
    for (const name of ["a.css", "b.html", "c.mjs"]) {
      await Deno.writeTextFile(join(root, "packages", "app", name), `/* ${FEEDBACK_MARKER} */`);
    }
    assertEquals(
      (await shippedSourcesNamingTheTool(root)).map((file) => file.split("/").pop()),
      ["a.css", "b.html", "c.mjs"],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("exclusion: Storybook includes the overlay's stories only when asked for", async () => {
  const before = Deno.env.get("NOTORIOUS_DEV_FEEDBACK");
  const stories = async (value: string | undefined, tag: string) => {
    if (value === undefined) Deno.env.delete("NOTORIOUS_DEV_FEEDBACK");
    else Deno.env.set("NOTORIOUS_DEV_FEEDBACK", value);
    const loaded = await import(`../../../storybook/configuration/main.ts?${tag}`);
    return JSON.stringify(loaded.default.stories);
  };
  try {
    assert(!(await stories(undefined, "unset")).includes("devFeedback"));
    assert(!(await stories("off", "off")).includes("devFeedback"));
    assert((await stories("on", "on")).includes("devFeedback"));
  } finally {
    if (before === undefined) Deno.env.delete("NOTORIOUS_DEV_FEEDBACK");
    else Deno.env.set("NOTORIOUS_DEV_FEEDBACK", before);
  }
});

Deno.test("exclusion: shipped code importing any overlay file, the docked panel included, is refused", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-exclusion-" });
  try {
    await Deno.mkdir(join(root, "packages", "app", "src"), { recursive: true });
    const names: string[] = [];
    for await (const entry of Deno.readDir(join(ROOT, "tools", "devFeedback", "overlay"))) {
      if (entry.isFile && entry.name.endsWith(".ts")) names.push(entry.name);
    }
    // The panel's files (dock.ts, ui.ts) are among them, so a new overlay file is covered at once.
    assert(names.includes("dock.ts") && names.includes("ui.ts"));
    for (const name of names) {
      await Deno.writeTextFile(
        join(root, "packages", "app", "src", `uses-${name}`),
        `import "../../../../tools/devFeedback/overlay/${name}";
`,
      );
    }
    const found = await shippedSourcesNamingTheTool(root);
    assertEquals(found.length, names.length);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
