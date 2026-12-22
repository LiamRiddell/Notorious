/**
 * @module
 * What's new and the update states (docs/product/app-flows.md, S-UPDATE). The release notes
 * are the changelog's latest section, which `deno task release` folds from the changesets; the
 * window shows them once after a new version first runs, and from the main menu at any time.
 * Updates come from an update source: the update check (updateCheck.ts, ADR-0313) learns of a
 * newer release and sends the person to its page, since the app does not patch itself yet.
 */
import { logFailure } from "./failureLog.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * One part of the release notes: "Added", and its items.
 */
export interface NotesSection {
  readonly title: string;
  readonly items: readonly string[];
}

/**
 * A version's release notes.
 */
export interface ReleaseNotes {
  readonly version: string;
  readonly sections: readonly NotesSection[];
}

/**
 * The most sections the sheet shows, as the kit's Sheet takes them.
 */
export const MAX_SECTIONS = 20;

/**
 * The most items in one section the sheet shows.
 */
export const MAX_ITEMS = 50;

/**
 * The heading of the part of a version's notes that is about working on Notorious, not using it.
 * The changelog keeps it, and the sheet a person sees leaves it out.
 */
export const DEVELOPER_SECTION = "For developers";

/**
 * Removes Markdown's inline marks (code ticks, links, emphasis), leaving the words.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]*)\*\*/g, "$1")
    .replace(/(^|\s)\*([^*]+)\*/g, "$1$2")
    .trim();
}

/**
 * The newest version's notes in a changelog (`## 0.3.0 (date)`, then `### Added` and `- item`
 * lines), without the part for developers, or null when it has none.
 */
export function latestNotes(changelog: string): ReleaseNotes | null {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => /^## \d+\.\d+\.\d+/.test(line));
  if (start === -1) return null;
  const version = lines[start]?.match(/^## (\d+\.\d+\.\d+)/)?.[1];
  if (version === undefined) return null;
  const sections: { title: string; items: string[] }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("### ")) {
      sections.push({ title: line.slice(4).trim(), items: [] });
    } else if (line.startsWith("- ")) {
      // An item before the first section heading belongs to none, and is left out.
      sections.at(-1)?.items.push(plainText(line.slice(2)));
    }
  }
  return {
    version,
    sections: sections.filter((section) => section.title !== DEVELOPER_SECTION).slice(
      0,
      MAX_SECTIONS,
    ).map((section) => ({
      title: section.title,
      items: section.items.slice(0, MAX_ITEMS),
    })),
  };
}

/**
 * Reads the changelog shipped with the app, or answers null when it is not there.
 */
export async function shippedNotes(
  file: URL = new URL("../../../CHANGELOG.md", import.meta.url),
): Promise<ReleaseNotes | null> {
  try {
    return latestNotes(await Deno.readTextFile(file));
  } catch (error) {
    // A build shipped without its changelog has no notes to show; any other failure is logged.
    if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
    return null;
  }
}

/**
 * Where an update stands: none, ready, or failed. A ready update with a `page` is downloaded
 * from that page (#1203, ADR-0313); one without installs on a restart.
 */
export type UpdateStatus =
  | { readonly state: "none" }
  | { readonly state: "ready"; readonly version: string; readonly page?: string }
  | { readonly state: "failed"; readonly version: string; readonly reason: string };

/**
 * Where updates come from: the update check in the app, a stand-in in the stories and tests.
 */
export interface UpdateSource {
  status(): UpdateStatus;
  /**
   * Installs the ready update: opens its release page while the app does not patch itself.
   */
  install(): Promise<void>;
  /**
   * Tries a failed update, or the check, again.
   */
  retry(): Promise<void>;
}

/**
 * No updates: the source of a core with no update check (tools and tests).
 */
export const NO_UPDATES: UpdateSource = {
  status: () => ({ state: "none" }),
  install: () =>
    Promise.reject(new InvalidOperationError({ message: "There is no update to install" })),
  retry: () => Promise.resolve(),
};
