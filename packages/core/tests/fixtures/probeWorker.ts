/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
// Tries one file operation it is told to, and reports whether Deno's permissions allowed it.
// Started with a real thread's permissions to prove the second layer of the vault fence.
self.onmessage = async (event: MessageEvent<{ operation: "read" | "write"; path: string }>) => {
  const { operation, path } = event.data;
  try {
    if (operation === "read") await Deno.readTextFile(path);
    else await Deno.writeTextFile(path, "probe");
    self.postMessage("allowed");
  } catch (error) {
    self.postMessage(
      error instanceof Deno.errors.NotCapable ? "denied" : `failed: ${(error as Error).name}`,
    );
  }
};
