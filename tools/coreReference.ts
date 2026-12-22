/**
 * @module
 * Writes the Core API's JSON Schema, docs/reference/core-api.json, from the schemas in
 * `@notorious/protocol`, so the file a client in another language is checked against never
 * drifts from what the core reads. Run with `deno task core:reference`; a test fails when the
 * checked-in file differs from what this writes.
 */
import { coreApiDocument } from "@notorious/protocol";
import { printLine } from "./terminal.ts";
import { IOError } from "@notorious/validation/errors";

/**
 * Where the schema is written, from the repository root.
 */
export const CORE_REFERENCE_PATH = "docs/reference/core-api.json";

/**
 * The document as JSON, formatted the way `deno fmt` formats it, so it passes the format check.
 */
export async function renderCoreReference(): Promise<string> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["fmt", "--ext=json", "-"],
    stdin: "piped",
    stdout: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(`${JSON.stringify(coreApiDocument(), null, 2)}\n`));
  await writer.close();
  const output = await child.output();
  if (!output.success) throw new IOError({ message: "deno fmt failed on the Core API schema" });
  return new TextDecoder().decode(output.stdout);
}

if (import.meta.main) {
  await Deno.writeTextFile(CORE_REFERENCE_PATH, await renderCoreReference());
  printLine(`wrote ${CORE_REFERENCE_PATH}`);
}
