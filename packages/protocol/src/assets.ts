/**
 * @module
 * The asset registry's answers as they cross a thread (ADR-0435): one asset as a person or an
 * agent reads it, a page of the storage view's finder, and the vault's sizes by group. The
 * registry itself lives in `@notorious/model`, which loads Loro; these shapes load nothing, so
 * the page, the core and the MCP gateway read the same models.
 */
import {
  boolean,
  type Infer,
  list,
  nullable,
  number,
  object,
  oneOf,
  text,
} from "@notorious/validation";
import { TREE_ENTRY_PATTERN } from "./coreAppEntries.ts";

/**
 * An asset id: a 26-character vault id.
 */
export const ASSET_ID = text({
  min: 26,
  max: 26,
  pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
  description: "An asset, by its id",
});

/**
 * The groups the storage view sums by, in the order it shows them.
 */
export const ASSET_GROUP_NAMES = [
  "image",
  "video",
  "audio",
  "pdf",
  "text",
  "data",
  "archive",
  "document",
  "other",
] as const;

/**
 * The most assets one page of the finder answers.
 */
export const MAX_ASSET_PAGE = 200;

/**
 * The most assets one trash or restore takes at once.
 */
export const MAX_ASSET_BATCH = 100;

/**
 * The longest name a person gives an asset.
 */
export const MAX_ASSET_NAME = 255;

const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * One asset as it is read: what it is, its size, its name from its label file, who added it and
 * when, and whether it is in the trash.
 */
export const ASSET_VIEW = object({
  id: ASSET_ID,
  kind: oneOf(["file", "document"]),
  type: text({ max: 72 }),
  group: oneOf(ASSET_GROUP_NAMES),
  bytes: COUNT,
  name: text({ max: MAX_ASSET_NAME }),
  addedBy: text({ max: 120 }),
  added: COUNT,
  project: nullable(text({ max: 32, pattern: TREE_ENTRY_PATTERN })),
  trashed: boolean(),
});

/**
 * One asset as it is read.
 */
export type AssetView = Infer<typeof ASSET_VIEW>;

/**
 * A file asset read back for the page or an agent: its bytes in base64, its type sniffed again by
 * the core, and whether the page may draw it as a picture (ADR-0404 §10).
 */
export const ASSET_FILE = object({
  data: text({ max: 140_000_000 }),
  type: text({ max: 72 }),
  picture: boolean(),
});

/**
 * A file asset read back.
 */
export type AssetFileAnswer = Infer<typeof ASSET_FILE>;

/**
 * A page of the finder: the assets, and the id to ask after for the next page, or null at the
 * end.
 */
export const ASSET_PAGE = object({
  assets: list(ASSET_VIEW, { max: MAX_ASSET_PAGE }),
  next: nullable(ASSET_ID),
});

/**
 * A page of the finder.
 */
export type AssetPage = Infer<typeof ASSET_PAGE>;

const GROUP_TOTAL = object({ count: COUNT, bytes: COUNT });

/**
 * The vault's sizes: live assets by group, every live asset, the trash, and the bytes the blobs
 * take on disk with each blob counted once.
 */
export const ASSET_TOTALS = object({
  groups: object({
    image: GROUP_TOTAL,
    video: GROUP_TOTAL,
    audio: GROUP_TOTAL,
    pdf: GROUP_TOTAL,
    text: GROUP_TOTAL,
    data: GROUP_TOTAL,
    archive: GROUP_TOTAL,
    document: GROUP_TOTAL,
    other: GROUP_TOTAL,
  }),
  live: GROUP_TOTAL,
  trashed: GROUP_TOTAL,
  stored: COUNT,
});

/**
 * The vault's sizes.
 */
export type AssetTotalsAnswer = Infer<typeof ASSET_TOTALS>;

/**
 * How the finder orders what it answers: by id (the order assets were added in, oldest first),
 * or largest first.
 */
export const ASSET_SORTS = ["oldest", "largest"] as const;

/**
 * What the storage view's finder asks for. Every filter is the person's own choice; nothing is
 * listed or removed because time passed (ADR-0404 §5).
 */
export const ASSET_QUERY = object({
  sort: oneOf(ASSET_SORTS),
  group: nullable(oneOf(ASSET_GROUP_NAMES)),
  trashed: boolean(),
  addedBefore: nullable(COUNT),
  after: nullable(ASSET_ID),
  limit: number({ min: 1, max: MAX_ASSET_PAGE, whole: true }),
});

/**
 * What the finder asks for.
 */
export type AssetQuery = Infer<typeof ASSET_QUERY>;
