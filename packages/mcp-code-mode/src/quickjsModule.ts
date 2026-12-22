/**
 * @module
 * QuickJS's WebAssembly, compiled once per process (ADR-0413). The bytes ship in a generated
 * module (`isolate/generated/quickjsWasm.ts`), so no file is read for them; their SHA-256 is
 * checked before they are compiled, and the compiled module is handed to each isolate, which then
 * skips the compile.
 */
import { decodeBase64, encodeHex } from "@std/encoding";
import { FormatError } from "@notorious/validation/errors";
import { QUICKJS_WASM_BASE64, QUICKJS_WASM_SHA256 } from "./isolate/generated/quickjsWasm.ts";

/**
 * The compile under way or done, shared by every loader in the process.
 */
let compiled: Promise<WebAssembly.Module> | null = null;

/**
 * Checks `bytes` against `sha256` and compiles them. Throws a FormatError when the hash differs,
 * so bytes that were changed never run.
 */
export async function compileChecked(
  bytes: Uint8Array<ArrayBuffer>,
  sha256: string,
): Promise<WebAssembly.Module> {
  const digest = encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  if (digest !== sha256) {
    throw new FormatError({
      code: "codemode.engine-changed",
      message: "QuickJS's WebAssembly does not match its SHA-256; it was not compiled",
    });
  }
  return await WebAssembly.compile(bytes);
}

/**
 * The compiled QuickJS, compiled on first need. A compile that fails is tried again next time.
 */
export function compiledQuickjs(): Promise<WebAssembly.Module> {
  if (compiled !== null) return compiled;
  const attempt = compileChecked(decodeBase64(QUICKJS_WASM_BASE64), QUICKJS_WASM_SHA256);
  compiled = attempt;
  attempt.catch((error: unknown) => {
    // The failure goes to whoever asked; the next ask compiles again.
    if (compiled === attempt) compiled = null;
    return error;
  });
  return attempt;
}
