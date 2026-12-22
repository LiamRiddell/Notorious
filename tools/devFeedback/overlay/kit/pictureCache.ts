/// <reference lib="dom" />
/**
 * @module
 * Keeps the pictures of the threads the overlay has drawn (ADR-0621). Each picture is read from the
 * server once, made an address the page can show, and kept for the next time a thread is drawn, so
 * opening a thread again shows its pictures at once. The cache holds a bounded few; the oldest is
 * let go past the limit and its address given back to the browser.
 */

/**
 * The most pictures kept in the page at once.
 */
export const PICTURE_CACHE_LIMIT = 100;

/**
 * Reads one picture's bytes, or answers null when it cannot be read.
 */
export type PictureReader = (item: string, image: string) => Promise<Blob | null>;

/**
 * The pictures loaded so far, keyed by the item and the picture.
 */
export class PictureCache {
  readonly #read: PictureReader;
  readonly #kept = new Map<string, string>();
  readonly #loading = new Map<string, Promise<string | null>>();

  constructor(read: PictureReader) {
    this.#read = read;
  }

  /**
   * The address a loaded picture is shown at, or undefined while it is not loaded.
   */
  loaded(item: string, image: string): string | undefined {
    return this.#kept.get(`${item}/${image}`);
  }

  /**
   * The address of a picture, loading it when it is not kept (at most one read for a picture at a
   * time); null when it cannot be loaded.
   */
  load(item: string, image: string): Promise<string | null> {
    const key = `${item}/${image}`;
    const known = this.#kept.get(key);
    if (known !== undefined) return Promise.resolve(known);
    const pending = this.#loading.get(key) ?? this.#fetch(key, item, image);
    this.#loading.set(key, pending);
    return pending;
  }

  async #fetch(key: string, item: string, image: string): Promise<string | null> {
    try {
      const bytes = await this.#read(item, image);
      if (bytes === null) return null;
      this.#keep(key, URL.createObjectURL(bytes));
      return this.#kept.get(key) ?? null;
    } finally {
      this.#loading.delete(key);
    }
  }

  #keep(key: string, address: string): void {
    this.#kept.set(key, address);
    // The oldest picture is let go past the limit, so a long session holds a bounded few.
    while (this.#kept.size > PICTURE_CACHE_LIMIT) {
      const oldest = this.#kept.keys().next().value;
      if (oldest === undefined) return;
      URL.revokeObjectURL(this.#kept.get(oldest) ?? "");
      this.#kept.delete(oldest);
    }
  }
}
