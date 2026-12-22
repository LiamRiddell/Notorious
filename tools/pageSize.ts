/**
 * @module
 * The size of the page a build makes, printed at bundle time so growth shows (ADR-0475). A number,
 * not a budget: nothing here fails a build. The page the shell loads inlines the first script and
 * the style sheet and names the second script by hash, so their bytes plus the markup the page
 * adds are what the shell's `MAX_PAGE_LENGTH` bounds.
 */
import { MAX_PAGE_LENGTH } from "@notorious/shell";

/**
 * The byte sizes of the three files a build writes.
 */
export interface PageFileSizes {
  readonly script: number;
  readonly second: number;
  readonly styles: number;
}

/**
 * One line telling the size of the page's files and how much of the shell's bound they are.
 */
export function pageSizeLine(sizes: PageFileSizes): string {
  const total = sizes.script + sizes.second + sizes.styles;
  const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(2);
  const percent = Math.round((total / MAX_PAGE_LENGTH) * 100);
  return `page files ${megabytes(total)} MB (script ${megabytes(sizes.script)}, second script ${
    megabytes(sizes.second)
  }, styles ${megabytes(sizes.styles)}), ${percent} percent of the shell's ${
    megabytes(MAX_PAGE_LENGTH)
  } MB page bound`;
}
