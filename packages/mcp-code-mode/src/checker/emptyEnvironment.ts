/**
 * @module
 * Imported before TypeScript by the semantic checker's child process (ADR-0626): TypeScript reads a
 * few environment variables as it loads, which the child may not, so `process.env` is an empty
 * object before TypeScript is loaded. ES modules run in import order, so this one runs first.
 */

// Deno gives every module a Node-compatible `process`; its environment becomes an empty object,
// so nothing TypeScript reads as it loads asks for a permission the child does not hold.
const nodeProcess: unknown = Reflect.get(globalThis, "process");
if (typeof nodeProcess === "object" && nodeProcess !== null) {
  Object.defineProperty(nodeProcess, "env", { value: {}, configurable: true, writable: false });
}
