/**
 * @module
 * The boundary check's rules on what a file's code names, beside what it imports
 * (`tools/boundaries.ts`): a storage-only file names no `Deno` API, and a content-blind file
 * holds none of the vault key's content purposes as a string (ADR-0444). Both read a file with the
 * style scanner, so a comment never counts.
 */
import { scanTypeScript } from "./style/scanner.ts";

/**
 * One import that breaks a rule.
 */
export interface Violation {
  /**
   * The file, relative to the workspace root, with forward slashes.
   */
  readonly file: string;
  /**
   * The line, counted from 1.
   */
  readonly line: number;
  readonly specifier: string;
  readonly message: string;
}

/**
 * Files that read and write only through the storage interface: the code of a file it covers
 * names no `Deno` API (its comments and strings may), since every disk call is the storage
 * adapter's. Paths are as in a folder rule.
 */
export interface StorageOnlyRule {
  /**
   * What the files are, for the message: "a vault worker file".
   */
  readonly name: string;
  /**
   * The files the rule covers.
   */
  readonly files: readonly string[];
  /**
   * Files the rule leaves out although `files` holds them, each for a reason in the rules.
   */
  readonly except?: readonly string[];
  /**
   * What a violation says after the file's line; the vault worker's words when left out.
   */
  readonly message?: string;
}

/**
 * Files that never read a vault's content (ADR-0444): their code holds none of `words` as a whole
 * string, so they derive no key that opens the vault's files. Comments and longer strings that
 * hold a word may. Paths are as in a folder rule.
 */
export interface ContentBlindRule {
  /**
   * What the files are, for the message: "a sync worker file".
   */
  readonly name: string;
  /**
   * The files the rule covers.
   */
  readonly files: readonly string[];
  /**
   * The strings their code never holds: the key purposes that open a vault's content.
   */
  readonly words: readonly string[];
  /**
   * What a violation says after the file's line.
   */
  readonly message: string;
}

/**
 * The lines of a file a storage-only rule covers whose code names `Deno`, read with the style
 * scanner so a comment or a string that mentions it is never taken for a call. Any use counts
 * (`Deno.readFile`, `Deno.errors`, `const { open } = Deno`), since none of it is the storage's.
 */
export function storageOnlyViolations(
  rule: StorageOnlyRule,
  shown: string,
  source: string,
): Violation[] {
  const violations: Violation[] = [];
  for (const [index, line] of scanTypeScript(source).entries()) {
    if (!/\bDeno\b/.test(line.code)) continue;
    violations.push({
      file: shown,
      line: index + 1,
      specifier: "",
      message: `${rule.name} ${
        rule.message ??
          "reaches the disk only through @notorious/storage; Deno's API is the storage adapter's " +
            "(@notorious/storage-local)"
      }`,
    });
  }
  return violations;
}

/**
 * The lines of a file a content-blind rule covers whose code holds one of its words as a whole
 * string, in any quote. The style scanner blanks a string's contents and keeps its quotes, so a
 * string is code where the scanned line holds its opening quote, and a comment never counts.
 */
export function contentBlindViolations(
  rule: ContentBlindRule,
  shown: string,
  source: string,
): Violation[] {
  const violations: Violation[] = [];
  const lines = source.split("\n");
  const words = new Set(rule.words);
  for (const [index, line] of scanTypeScript(source).entries()) {
    for (const found of (lines[index] ?? "").matchAll(/(["'`])([A-Za-z]+)\1/g)) {
      // Only a string the scanner read as code, holding exactly one of the words.
      if (line.code[found.index] !== found[1] || !words.has(found[2] ?? "")) continue;
      violations.push({
        file: shown,
        line: index + 1,
        specifier: "",
        message: rule.name + " " + rule.message,
      });
    }
  }
  return violations;
}
