/**
 * @module
 * The entry of `deno task ui:check` (tools/uiCheck/main.ts), here so it runs from Storybook's
 * install, where Playwright is, as every Storybook script does (ADR-0020). A first argument of
 * `proof` runs the check's own proof (tools/uiCheck/proof/) instead.
 */
import { main } from "../../tools/uiCheck/main.ts";
import { proofMain } from "../../tools/uiCheck/proof/proofCommand.ts";

Deno.exit(Deno.args[0] === "proof" ? await proofMain(Deno.args.slice(1)) : await main(Deno.args));
