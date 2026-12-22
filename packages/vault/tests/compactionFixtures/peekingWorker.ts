/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A compaction worker that tries to reach past its fence: it reads the file and writes beside it
 * at the path it is sent, reaches the network and reads the environment, and answers which of
 * them were refused (compactionSupervisor.test.ts).
 */
async function refused(attempt: () => Promise<unknown>): Promise<boolean> {
  try {
    await attempt();
    return false;
  } catch (error) {
    if (error instanceof Deno.errors.NotCapable || error instanceof Deno.errors.PermissionDenied) {
      return true;
    }
    throw error;
  }
}

self.onmessage = async (event: MessageEvent) => {
  const path = String(event.data);
  self.postMessage({
    read: await refused(() => Deno.readFile(path)),
    write: await refused(() => Deno.writeTextFile(`${path}.part`, "x")),
    net: await refused(() => fetch("http://127.0.0.1:47613/")),
    env: await refused(() => Promise.resolve(Deno.env.get("PATH"))),
  });
};
