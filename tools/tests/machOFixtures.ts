/**
 * @module
 * Made up Mach-O files for the tests: a thin program, a universal file and their load commands.
 */
/**
 * One load command as bytes: its kind, then `words` (little endian numbers), padded to `size`.
 */
export function command(
  kind: number,
  words: readonly number[],
  size = 8 + words.length * 4,
): Uint8Array {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, kind, true);
  view.setUint32(4, size, true);
  words.forEach((word, index) => view.setUint32(8 + index * 4, word, true));
  return bytes;
}

/**
 * A made up thin Mach-O program: a 64 bit header and the given load commands.
 */
export function thin(commands: readonly Uint8Array[], magic = 0xfeedfacf): Uint8Array {
  const wide = magic === 0xfeedfacf;
  const headerSize = wide ? 32 : 28;
  const total = commands.reduce((sum, one) => sum + one.length, 0);
  const bytes = new Uint8Array(headerSize + total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(16, commands.length, true);
  view.setUint32(20, total, true);
  let at = headerSize;
  for (const one of commands) {
    bytes.set(one, at);
    at += one.length;
  }
  return bytes;
}

/**
 * `LC_BUILD_VERSION` for a platform and a minimum such as 12.0 (packed as 12 << 16).
 */
export function build(platform: number, major: number, minor = 0): Uint8Array {
  return command(0x32, [platform, (major << 16) | (minor << 8), 0, 0]);
}

/**
 * A made up universal file holding the given programs, each at its own offset.
 */
export function universal(programs: readonly Uint8Array[], wide = false): Uint8Array {
  const entry = wide ? 32 : 20;
  let offset = 8 + programs.length * entry;
  const parts: Uint8Array[] = [];
  const header = new Uint8Array(offset);
  const view = new DataView(header.buffer);
  view.setUint32(0, wide ? 0xcafebabf : 0xcafebabe, false);
  view.setUint32(4, programs.length, false);
  // One table entry for each program, then the programs themselves in the same order.
  programs.forEach((program, index) => {
    const at = 8 + index * entry;
    if (wide) {
      view.setBigUint64(at + 8, BigInt(offset), false);
      view.setBigUint64(at + 16, BigInt(program.length), false);
    } else {
      view.setUint32(at + 8, offset, false);
      view.setUint32(at + 12, program.length, false);
    }
    parts.push(program);
    offset += program.length;
  });
  const bytes = new Uint8Array(offset);
  bytes.set(header, 0);
  let at = header.length;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}
