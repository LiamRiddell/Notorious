/**
 * @module
 * Board schema step 6 to 7: pictures and row files name registry assets (#1985, ADR-0486). An
 * image's `image.asset` and a table row's `files[].asset` name the registry asset that holds the
 * file as `<id>.<extension>`, where they named a blob `<sha256>.<extension>`. A board made
 * before still names its blobs, which every build keeps reading, so the step rewrites no block:
 * it writes only the new number.
 */
import { defineStep } from "../step.ts";

export default defineStep({
  id: "board007PicturesAndRowFilesName",
  from: 6,
  to: 7,
  describe: "pictures and row files name registry assets",
  why: "A build that reads only schema 6 refuses a name of the form `<id>.png` as no blob's, so " +
    "it would draw no picture, drop the name from every copy and every save of the block, and " +
    "refuse a row's file; the number makes that build open the board read only, naming the " +
    "newer format, rather than lose a person's picture.",
  shapes: {},
  // Nothing to write: a block that names a blob is what it was.
  migrate: (view) => {
    void view;
  },
});
