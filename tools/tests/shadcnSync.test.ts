/**
 * @module
 * The shadcn sync's one edit to a base file is its imports (ADR-0473): the CLI's aliases become
 * relative paths, and its icon library becomes the kit's own marks.
 */
import { assertEquals } from "@std/assert";
import { rewriteImports } from "../shadcnSync.ts";

Deno.test("shadcn sync: aliases become relative paths with extensions", () => {
  assertEquals(
    rewriteImports(
      'import { cn } from "@/lib/utils"\nimport { Button } from "@/components/ui/button"',
    ),
    'import { cn } from "../lib/utils.ts"\nimport { Button } from "./button.tsx"',
  );
});

Deno.test("shadcn sync: the CLI's icon library becomes the kit's marks", () => {
  assertEquals(
    rewriteImports('import { XIcon } from "lucide-react"'),
    'import { XIcon } from "../../react/baseIcons.tsx"',
  );
});

Deno.test("shadcn sync: another library, a look-alike and plain text are left alone", () => {
  for (
    const text of [
      'import { a } from "lucide-react-native"',
      'import { a } from "lucide"',
      'const note = "from lucide-react";',
      "",
      "constructor __proto__ toString",
      '\u202Efrom "lucide-react"'.replace("lucide-react", "lucіde-react"),
    ]
  ) {
    assertEquals(rewriteImports(text), text);
  }
});
