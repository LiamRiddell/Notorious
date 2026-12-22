/**
 * @module
 * Finds the finished objects inside a reply that is still being written, so design mode can show
 * each variation as soon as its object is complete instead of waiting for the whole reply. The reply
 * is one JSON object whose `variations` and `rationales` lists hold objects; this reads the text as
 * it arrives, character by character, and hands back each list element the moment its closing brace
 * is read. It judges nothing: every element it returns is parsed and checked by the caller, and the
 * whole reply is still judged when it ends, so a scanner that is fooled (prose with braces in it, a
 * fenced reply, text that is not JSON) can only show a row early that the end then replaces.
 */

/**
 * The most text the scanner reads. A reply past it is no longer scanned, and the end judges it.
 */
export const SCANNER_LIMIT = 200_000;

/**
 * One finished element of a top level list of the reply.
 */
export interface ScannedElement {
  /**
   * The name of the list the element is in: `variations` or `rationales`.
   */
  readonly list: string;
  /**
   * The element's text, an object from its opening to its closing brace.
   */
  readonly text: string;
}

/**
 * Reads a reply as it arrives.
 */
export class ReplyScanner {
  #characters = 0;
  #depth = 0;
  #inString = false;
  #escaped = false;
  /**
   * The text of the string being read, kept only at depth 1 where a key or a short value is.
   */
  #string = "";
  #lastKey = "";
  #list = "";
  #elementStart = -1;
  #element = "";

  /**
   * Reads the next piece of the reply and answers the elements that this piece finished, in order.
   */
  feed(piece: string): ScannedElement[] {
    const finished: ScannedElement[] = [];
    for (const character of piece) {
      if (this.#characters >= SCANNER_LIMIT) break;
      this.#characters += 1;
      if (this.#elementStart >= 0) this.#element += character;
      const done = this.#read(character);
      if (done !== null) finished.push(done);
    }
    return finished;
  }

  #read(character: string): ScannedElement | null {
    if (this.#inString) {
      this.#readString(character);
      return null;
    }
    if (character === '"') {
      this.#inString = true;
      this.#string = "";
      return null;
    }
    if (character === "{" || character === "[") return this.#open(character);
    if (character === "}" || character === "]") return this.#close();
    return null;
  }

  #readString(character: string): void {
    if (this.#escaped) {
      this.#escaped = false;
      if (this.#depth === 1) this.#string += character;
    } else if (character === "\\") {
      this.#escaped = true;
    } else if (character === '"') {
      this.#inString = false;
      // A string read at depth 1 is a key or a short value; the last one names the next list.
      if (this.#depth === 1) this.#lastKey = this.#string;
    } else if (this.#depth === 1 && this.#string.length < 40) {
      this.#string += character;
    }
  }

  #open(character: string): null {
    this.#depth += 1;
    if (character === "[" && this.#depth === 2) this.#list = this.#lastKey;
    if (character === "{" && this.#depth === 3 && this.#list !== "") {
      this.#elementStart = this.#characters - 1;
      this.#element = "{";
    }
    return null;
  }

  #close(): ScannedElement | null {
    const closing = this.#depth;
    this.#depth = Math.max(this.#depth - 1, 0);
    if (closing === 3 && this.#elementStart >= 0) {
      const finished = { list: this.#list, text: this.#element };
      this.#elementStart = -1;
      this.#element = "";
      return finished;
    }
    if (closing === 2) this.#list = "";
    return null;
  }
}
