/**
 * @module
 * The module a Deno runs as the semantic checker child, with no permissions (ADR-0626): it runs the
 * checker until the loader closes its input.
 */
import { runSemanticChecker } from "./semanticMain.ts";

await runSemanticChecker();
