/**
 * Holding a vault's saves on their way to the disk (#4342), so a test decides what happens between a
 * save's start and its end, however fast or slow the machine is.
 */

/**
 * The saves held: `reached` settles once one asks to write its chunk, and `letGo` lets the ones
 * asked for so far go on, while later ones are held again.
 */
export interface HeldChunks {
  readonly reached: Promise<void>;
  readonly letGo: () => void;
}

/**
 * Holds the write of every chunk asked for from now on until `body` lets it go, or ends. Nothing of
 * a held chunk is on the disk meanwhile.
 */
export async function withHeldChunks<Value>(
  body: (chunks: HeldChunks) => Promise<Value>,
): Promise<Value> {
  const { open } = Deno;
  const asked = Promise.withResolvers<void>();
  let gate = Promise.withResolvers<void>();
  Deno.open = async (path, options) => {
    if (/\.chg\..*\.part$/.test(String(path))) {
      const mine = gate;
      asked.resolve();
      await mine.promise;
    }
    return await open(path, options);
  };
  const letGo = () => {
    gate.resolve();
    gate = Promise.withResolvers<void>();
  };
  try {
    return await body({ reached: asked.promise, letGo });
  } finally {
    Deno.open = open;
    gate.resolve();
  }
}
