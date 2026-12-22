/**
 * @module
 * Loro as the page and Storybook load it (ADR-0493): the library's inline build, which holds its
 * WebAssembly as text in its source, so a browser needs no second file, which the page's content
 * security policy would refuse (#1863). The Deno processes load `loroWasm.ts` instead.
 */
export * from "loro-crdt-inline";
