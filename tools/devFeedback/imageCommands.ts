/**
 * @module
 * The agent's side of a thread's pictures (ADR-0621): `deno task feedback attach <id> <file>` keeps a
 * picture in an item's thread (a before, an after, or any picture), and `show` lists the pictures
 * with the path of each file so the agent can open it. The file is checked from its own bytes, never
 * from its name, and a missing file, a folder, a file over the limit and a file that is not a PNG, a
 * JPEG or a WebP are each refused with a plain word and nothing is stored.
 */
import { ArgumentError, LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import {
  extensionOf,
  FEEDBACK_IMAGE_LIMITS,
  FEEDBACK_IMAGE_ROLES,
  type FeedbackImageRole,
} from "./images.ts";
import type { FeedbackView } from "./schema.ts";
import type { FeedbackStore } from "./store.ts";

/**
 * What a picture shows when the agent gives no words for it.
 */
const DEFAULT_ALT: Readonly<Record<FeedbackImageRole, string>> = {
  picked: "The item as it was when it was picked",
  before: "The page before the change",
  after: "The page after the change",
  attached: "A picture from the agent",
};

/**
 * The lines `show` prints for an item's pictures: each one's role, size and file, and how to add
 * more. None for an item with no pictures.
 */
export function imageLines(view: FeedbackView): string[] {
  const images = view.images ?? [];
  const lines = images.map((image) =>
    `picture ${image.role} ${image.id} ${image.width}x${image.height} ${image.mime} ` +
    `file .feedback/images/${view.id}/${image.id}.${extensionOf(image.mime)} by ${
      JSON.stringify(image.by)
    } alt ${JSON.stringify(image.alt)}`
  );
  if (lines.length > 0) {
    lines.push(
      "Open a picture file to see what the owner saw. Add your own with `deno task feedback attach " +
        `${view.id} <file> --role before|after --alt "<what it shows>"`,
    );
  }
  return lines;
}

/**
 * Keeps the picture in `file` in item `id`'s thread and says so.
 */
export async function attachLine(
  store: FeedbackStore,
  id: string,
  file: string | undefined,
  options: { readonly role: string | undefined; readonly alt: string | undefined },
): Promise<string> {
  if (file === undefined || file === "") {
    throw new ArgumentError({ message: "attach needs a file: attach <id> <file>" });
  }
  const role = FEEDBACK_IMAGE_ROLES.find((known) => known === (options.role ?? "attached"));
  if (role === undefined) {
    throw new ArgumentError({ message: `--role is one of ${FEEDBACK_IMAGE_ROLES.join(", ")}` });
  }
  const status = await statFile(file);
  if (status.size > FEEDBACK_IMAGE_LIMITS.bytes) {
    throw new LimitExceededError({ message: "the file is larger than a picture may be" });
  }
  const bytes = await Deno.readFile(file);
  const alt = (options.alt ?? DEFAULT_ALT[role]).trim().slice(0, FEEDBACK_IMAGE_LIMITS.alt);
  const image = await store.addImage(id, bytes, { role, alt, by: "agent" });
  return `picture ${image.id} (${image.role}, ${image.width}x${image.height}) added to ${id}`;
}

async function statFile(file: string): Promise<Deno.FileInfo> {
  try {
    const found = await Deno.stat(file);
    if (!found.isFile) throw new ArgumentError({ message: "the path is not a file" });
    return found;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({ message: "the file is missing", cause: error });
  }
}
