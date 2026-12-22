/**
 * @module
 * Brings shadcn/ui components into `packages/ui/src/base/` exactly as the shadcn CLI wrote
 * them (docs/architecture/ui.md, "Upstream stays updatable"). Run the CLI in a scratch
 * project (`npx shadcn@latest add button dialog ...`), then
 * `deno task shadcn:sync <scratch>/src`. The one change made to each file is its import
 * paths: the CLI's `@/components/ui/x` and `@/lib/utils` become relative paths with
 * extensions, which Deno needs, and its `lucide-react` import becomes the kit's own marks
 * (`react/baseIcons.tsx`), so no other icon library is shipped (ADR-0473). Nothing else in a base
 * file is ever edited by hand.
 */
import { join } from "@std/path";
import { printError } from "./terminal.ts";

/**
 * Where the base components live.
 */
const BASE = new URL("../packages/ui/src/base/", import.meta.url);

/**
 * Rewrites one file's imports from the CLI's aliases to relative paths with extensions, and the
 * CLI's icon library to the kit's marks.
 */
export function rewriteImports(source: string): string {
  return source
    .replaceAll(/from "(?:@\/lib\/utils|cn)"/g, 'from "../lib/utils.ts"')
    .replaceAll(/from "@\/components\/ui\/([a-z-]+)"/g, 'from "./$1.tsx"')
    .replaceAll(/from "lucide-react"/g, 'from "../../react/baseIcons.tsx"');
}

if (import.meta.main) {
  const source = Deno.args[0];
  if (source === undefined) {
    printError("usage: deno task shadcn:sync <the CLI project's src folder>");
    Deno.exit(2);
  }
  const components = new URL("components/", BASE);
  await Deno.mkdir(components, { recursive: true });
  for await (const entry of Deno.readDir(join(source, "components", "ui"))) {
    if (!entry.isFile || !entry.name.endsWith(".tsx")) continue;
    const text = await Deno.readTextFile(join(source, "components", "ui", entry.name));
    await Deno.writeTextFile(new URL(entry.name, components), rewriteImports(text));
  }
  await Deno.mkdir(new URL("lib/", BASE), { recursive: true });
  const helpers = await Deno.readTextFile(join(source, "lib", "utils.ts"));
  await Deno.writeTextFile(new URL("lib/utils.ts", BASE), helpers);
}
