/**
 * @module
 * Loro as the Deno processes load it (ADR-0493, #1667): the library's web build, started with its
 * WebAssembly bytes read by the module loader as a raw import. The build every process used
 * before, `loro-crdt/base64`, holds the same bytes as a 4.8 MB text inside its source, so each
 * thread kept the source, the text and the bytes decoded from it in its heap: 12 MB a thread, in
 * every board, content, vault, search, export and history worker, about 100 MB in a full app.
 * The bytes come from the module loader, which reads files for the worker, so a worker with no
 * file access of its own loads Loro with no new permission, as ADR-0014 required of the inline
 * build.
 *
 * The page and Storybook cannot take a raw import, so they take `loroInline.ts` instead (the
 * page's bundle swaps it in, Storybook's resolver maps `loro-crdt` to it).
 *
 * Starting it is the first thing this module does, and WebAssembly's high water
 * (`wasmHighWater.ts`) sees the memory made, as it did for the inline build.
 */
import loroBytes from "loro-crdt-wasm" with { type: "bytes" };
import { initSync } from "loro-crdt-web";

initSync({ module: loroBytes });

export * from "loro-crdt-web";
