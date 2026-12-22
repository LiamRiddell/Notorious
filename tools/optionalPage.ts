/**
 * @module
 * Reads a plan page that the public tree may not have. The private repository keeps the plan
 * (architecture pages, decision records, the audit tables) and the public tree leaves it out
 * (ADR-0657), so a check that holds code against a plan page reads it through this and skips what
 * it cannot read, where the private repository reads it every time. Only a missing page is a skip;
 * a page that cannot be read for any other reason is an error.
 */

/**
 * The text of the file at `location`, or `null` when no such file exists.
 */
export async function readOptionalText(location: string | URL): Promise<string | null> {
  try {
    return await Deno.readTextFile(location);
  } catch (error) {
    // A page the public tree leaves out is the expected miss; any other failure is passed on.
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}
