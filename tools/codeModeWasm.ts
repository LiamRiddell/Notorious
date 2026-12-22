/**
 * @module
 * Writes QuickJS's WebAssembly into Code Mode's isolate as a generated module of bytes (ADR-0413):
 * `packages/mcp-code-mode/src/isolate/generated/quickjsWasm.ts`, its base64 text and its SHA-256.
 * The loader compiles it once per process and checks the hash first, so the core reads no file to
 * get it and needs no read permission. Run with `deno task code-mode:wasm` after changing the
 * pinned `@jitl/quickjs-wasmfile-release-sync`; a test fails when the module differs from the
 * pinned package's file.
 */
import { encodeBase64, encodeHex } from "@std/encoding";
import { printLine } from "./terminal.ts";

/**
 * The pinned variant's WebAssembly, as `deno install` lays it out.
 */
export const QUICKJS_WASM_SOURCE =
  "node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm";

/**
 * Where the generated module is written, from the repository root.
 */
export const QUICKJS_WASM_MODULE = "packages/mcp-code-mode/src/isolate/generated/quickjsWasm.ts";

/**
 * The pinned version of the QuickJS packages, kept beside the bytes so a stale module is plain.
 */
export const QUICKJS_VERSION = "0.32.0";

/**
 * The SHA-256 of `bytes`, as lowercase hex.
 */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

/**
 * The generated module's text for `bytes`.
 */
export async function renderQuickjsModule(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return "/**\n * @module\n * QuickJS's WebAssembly for Code Mode's isolate, written by `deno task code-mode:wasm` from\n" +
    ` * @jitl/quickjs-wasmfile-release-sync ${QUICKJS_VERSION} (MIT). Generated; do not edit.\n */\n\n` +
    "/**\n * The pinned QuickJS packages' version.\n */\n" +
    `export const QUICKJS_VERSION = "${QUICKJS_VERSION}";\n\n` +
    "/**\n * The SHA-256 of the bytes, checked before they are compiled.\n */\n" +
    `export const QUICKJS_WASM_SHA256 = "${await sha256Hex(bytes)}";\n\n` +
    "/**\n * The WebAssembly, as base64.\n */\n" +
    `export const QUICKJS_WASM_BASE64 = "${encodeBase64(bytes)}";\n`;
}

if (import.meta.main) {
  const bytes = await Deno.readFile(QUICKJS_WASM_SOURCE);
  await Deno.writeTextFile(QUICKJS_WASM_MODULE, await renderQuickjsModule(bytes));
  printLine(`wrote ${QUICKJS_WASM_MODULE} (${bytes.length} bytes of WebAssembly)`);
}
