/**
 * @module
 * The pictures a thread holds (ADR-0621): what an image may be, how its type and size are read
 * from its own bytes, and the schema of the small file that describes it. The type a sender claims
 * is never trusted: a picture is accepted only when its first bytes are a PNG, a JPEG or a WebP,
 * and its width and height come from its header. SVG is refused because it can carry script.
 */
import { type Infer, number, object, oneOf, text } from "@notorious/validation";

/**
 * Every size limit of the pictures a thread holds.
 */
export const FEEDBACK_IMAGE_LIMITS = {
  /**
   * The most bytes one picture may hold.
   */
  bytes: 2 * 1_024 * 1_024,
  /**
   * The most pictures one item may hold.
   */
  perItem: 50,
  /**
   * The most characters of alt text.
   */
  alt: 200,
  /**
   * The most pixels a picture may be wide or tall.
   */
  side: 16_384,
} as const;

/**
 * What a picture shows in a thread: the item as it was when it was picked, the page before and
 * after a change, or anything else the agent attaches.
 */
export const FEEDBACK_IMAGE_ROLES = ["picked", "before", "after", "attached"] as const;

/**
 * One role.
 */
export type FeedbackImageRole = (typeof FEEDBACK_IMAGE_ROLES)[number];

/**
 * The file types a picture may be.
 */
export const FEEDBACK_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

/**
 * One file type a picture may be.
 */
export type FeedbackImageType = (typeof FEEDBACK_IMAGE_TYPES)[number];

/**
 * The shape of a picture's id: `img-`, the time in base 36, a dash and six hex digits. No path
 * separator, dot or other character can be in it, so a picture never leaves its folder.
 */
export const FEEDBACK_IMAGE_ID_PATTERN = /^img-[0-9a-z]{6,12}-[0-9a-f]{6}$/;

/**
 * A picture's id.
 */
export const feedbackImageId = text({ min: 10, max: 30, pattern: FEEDBACK_IMAGE_ID_PATTERN });

/**
 * What the store keeps about one picture, and what a page is told: never the bytes.
 */
export const feedbackImageSchema = object({
  id: feedbackImageId,
  role: oneOf(FEEDBACK_IMAGE_ROLES),
  alt: text({ max: FEEDBACK_IMAGE_LIMITS.alt }),
  mime: oneOf(FEEDBACK_IMAGE_TYPES),
  bytes: number({ min: 1, max: FEEDBACK_IMAGE_LIMITS.bytes, whole: true }),
  width: number({ min: 1, max: FEEDBACK_IMAGE_LIMITS.side, whole: true }),
  height: number({ min: 1, max: FEEDBACK_IMAGE_LIMITS.side, whole: true }),
  by: text({ min: 1, max: 80 }),
  at: text({ min: 20, max: 30, pattern: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/ }),
});

/**
 * One picture as described.
 */
export type FeedbackImage = Infer<typeof feedbackImageSchema>;

/**
 * What the header of a picture says.
 */
export interface ImageHeader {
  readonly mime: FeedbackImageType;
  readonly width: number;
  readonly height: number;
}

/**
 * The file extension a picture of `mime` is stored under.
 */
export function extensionOf(mime: FeedbackImageType): string {
  return mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";
}

function same(bytes: Uint8Array, at: number, expected: readonly number[]): boolean {
  return expected.every((value, index) => bytes[at + index] === value);
}

function word(bytes: Uint8Array, at: number, little: boolean): number {
  const first = bytes[at] ?? 0;
  const second = bytes[at + 1] ?? 0;
  return little ? first | (second << 8) : (first << 8) | second;
}

function long(bytes: Uint8Array, at: number): number {
  // Multiplied, not shifted, so a width past 2^31 stays positive and is refused by the limit.
  return ((bytes[at] ?? 0) * 0x1000000) + (((bytes[at + 1] ?? 0) << 16) |
    ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
}

function pngHeader(bytes: Uint8Array): ImageHeader | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const first = [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52];
  if (bytes.length < 24 || !same(bytes, 0, signature) || !same(bytes, 8, first)) return null;
  return { mime: "image/png", width: long(bytes, 16), height: long(bytes, 20) };
}

function jpegHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 4 || !same(bytes, 0, [0xff, 0xd8, 0xff])) return null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // The start of a frame names the size; C4, C8 and CC share the range but are not frames.
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) {
      if (at + 9 > bytes.length) return null;
      return {
        mime: "image/jpeg",
        height: word(bytes, at + 5, false),
        width: word(bytes, at + 7, false),
      };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    at += 2 + word(bytes, at + 2, false);
  }
  return null;
}

function webpHeader(bytes: Uint8Array): ImageHeader | null {
  // A WebP is a RIFF file whose first chunk, lossy, lossless or extended, holds the size.
  if (
    bytes.length < 30 || !same(bytes, 0, [0x52, 0x49, 0x46, 0x46]) ||
    !same(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return null;
  }
  const mime = "image/webp";
  if (same(bytes, 12, [0x56, 0x50, 0x38, 0x20]) && same(bytes, 23, [0x9d, 0x01, 0x2a])) {
    return { mime, width: word(bytes, 26, true) & 0x3fff, height: word(bytes, 28, true) & 0x3fff };
  }
  if (same(bytes, 12, [0x56, 0x50, 0x38, 0x4c]) && bytes[20] === 0x2f) {
    const low = bytes[21] ?? 0;
    const second = bytes[22] ?? 0;
    const third = bytes[23] ?? 0;
    const fourth = bytes[24] ?? 0;
    return {
      mime,
      width: 1 + (((second & 0x3f) << 8) | low),
      height: 1 + (((fourth & 0x0f) << 10) | (third << 2) | ((second & 0xc0) >> 6)),
    };
  }
  if (same(bytes, 12, [0x56, 0x50, 0x38, 0x58])) {
    const wide = (bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16);
    const tall = (bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16);
    return { mime, width: wide + 1, height: tall + 1 };
  }
  return null;
}

/**
 * The type and size a picture's own bytes say, or null when they are not a PNG, a JPEG or a WebP
 * with a size inside the limits. The name or type a sender gave the file plays no part.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const header = pngHeader(bytes) ?? jpegHeader(bytes) ?? webpHeader(bytes);
  if (header === null) return null;
  const { width, height } = header;
  const inside = (side: number) => side >= 1 && side <= FEEDBACK_IMAGE_LIMITS.side;
  return inside(width) && inside(height) ? header : null;
}
