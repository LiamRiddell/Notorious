/**
 * @module
 * The SDK is imported by two files (ADR-0530 decision 1, ADR-0532): the adapter, which builds the
 * provider models from the parts that were proven to run under the fence, and the turn runner, which
 * runs the `ai` package's `streamText`. The `ai` package loads `@ai-sdk/gateway` and so reads the host
 * name when it loads, which the stream worker's one scoped permission `sys: ["hostname"]` allows.
 * No other file may import it, so the permission is needed by no other worker.
 */
import { assertEquals } from "@std/assert";

const PACKAGE = new URL("../", import.meta.url);

/**
 * The module specifiers a source file imports or re-exports.
 */
function specifiersOf(source: string): string[] {
  return [...source.matchAll(/(?:import|export)\s[^;]*?from\s+"([^"]+)"|import\s+"([^"]+)"/g)]
    .map((match) => match[1] ?? match[2] ?? "");
}

async function sourcesIn(folder: URL): Promise<URL[]> {
  const found: URL[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isFile && entry.name.endsWith(".ts")) found.push(new URL(entry.name, folder));
  }
  return found;
}

Deno.test("the adapter imports exactly the SDK provider parts that run under the fence, and not `ai`", async () => {
  const source = await Deno.readTextFile(new URL("src/sdkAdapter.ts", PACKAGE));
  const libraries = specifiersOf(source).filter((name) =>
    !name.startsWith(".") && !name.startsWith("@notorious/")
  );
  assertEquals(libraries.sort(), [
    "@ai-sdk/anthropic/internal",
    "@ai-sdk/openai-compatible",
    "@ai-sdk/provider",
  ]);
});

Deno.test("no other file of the package imports an AI SDK package", async () => {
  const offenders: string[] = [];
  for (const folder of ["src/", "./"]) {
    for (const file of await sourcesIn(new URL(folder, PACKAGE))) {
      if (file.pathname.endsWith("/sdkAdapter.ts") || file.pathname.endsWith("/turnRunner.ts")) {
        continue;
      }
      const names = specifiersOf(await Deno.readTextFile(file));
      if (names.some((name) => name === "ai" || name.startsWith("@ai-sdk/"))) {
        offenders.push(file.pathname);
      }
    }
  }
  assertEquals(offenders, []);
});

Deno.test("the adapter reads no environment, no disk and logs nothing", async () => {
  const source = await Deno.readTextFile(new URL("src/sdkAdapter.ts", PACKAGE));
  for (const word of ["Deno.", "process.", "console.", "import.meta.env"]) {
    assertEquals(source.includes(word), false, word);
  }
});

Deno.test("the turn runner imports the `ai` package and only that", async () => {
  const source = await Deno.readTextFile(new URL("src/turnRunner.ts", PACKAGE));
  const libraries = specifiersOf(source).filter((name) =>
    !name.startsWith(".") && !name.startsWith("@notorious/")
  );
  assertEquals(libraries, ["ai"]);
  for (const word of ["Deno.", "process.", "console.", "import.meta.env"]) {
    assertEquals(source.includes(word), false, word);
  }
});
