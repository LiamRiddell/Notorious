/**
 * @module
 * Writes the Code Mode API reference, docs/reference/code-mode-api.md, from the command
 * registry (ADR-0413): the declarations a key that reaches everything is offered, so the
 * reference is never out of step with the API agents script against. Run with
 * `deno task code-mode:reference`; a test fails when the checked-in file differs from what this
 * writes.
 */
// The plugin packages' model parts join first, as in the core worker, so the declarations name
// every kind the app knows (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { type Command, createRegistry } from "@notorious/commands";
import { agentCommands, ApiCatalog } from "@notorious/mcp-code-mode";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { printLine } from "./terminal.ts";

/**
 * Where the reference is written, from the repository root.
 */
export const CODE_MODE_REFERENCE_PATH = "docs/reference/code-mode-api.md";

/**
 * The commands of the app as it ships, every plugin on, that an agent may be offered.
 */
export function shippedAgentCommands(): Command[] {
  return agentCommands(createRegistry(CORE_PLUGIN_PACKAGES).list());
}

/**
 * The reference: where it comes from, the preamble every session loads, then the declarations.
 */
export function renderCodeModeReference(): string {
  const catalog = new ApiCatalog(shippedAgentCommands());
  return "# Code Mode API\n\n" +
    "The TypeScript API an agent in Code Mode scripts against " +
    "(ADR-0413), generated from the command " +
    "registry by `deno task code-mode:reference` for a key that reaches everything with every " +
    "plugin on, held back or not: a command whose feature the shipped build holds back (ADR-0421) " +
    "is declared here as an open build offers it, and a script that calls it is told it is held " +
    "back. A session sees only the commands its scope and the plugins that are on allow, " +
    "and finds them with `notorious_api_search` and `notorious_api_describe`.\n\n" +
    "## The preamble\n\nWhat every session loads first:\n\n```text\n" + catalog.preamble() +
    "```\n\n## The declarations\n\n```ts\n" + catalog.declarations() + "```\n";
}

if (import.meta.main) {
  await Deno.writeTextFile(CODE_MODE_REFERENCE_PATH, renderCodeModeReference());
  printLine(`wrote ${CODE_MODE_REFERENCE_PATH}`);
}
