/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A worker started with the model worker's permissions (net to one host and port, nothing else)
that loads the adapter and then tries what a provider package might: read the environment, read
 * the disk, write, ask the system's name, and reach another host with the platform's own `fetch`
 * (not ours). It posts the name of what each attempt threw.
 */
import "../src/sdkAdapter.ts";
import "../src/turnRunner.ts";

/**
 * The name of what `attempt` throws, or "allowed" when it does not.
 */
async function outcomeOf(attempt: () => unknown): Promise<string> {
  try {
    await attempt();
    return "allowed";
  } catch (error) {
    return error instanceof Error ? error.name : "thrown";
  }
}

self.addEventListener("message", async (event: MessageEvent<{ elsewhere: string }>) => {
  const results = {
    env: await outcomeOf(() => Deno.env.get("PATH")),
    read: await outcomeOf(() => Deno.readTextFile(new URL(import.meta.url))),
    write: await outcomeOf(() => Deno.writeTextFile("probe.txt", "x")),
    hostname: await outcomeOf(() => Deno.hostname()),
    osRelease: await outcomeOf(() => Deno.osRelease()),
    networkInterfaces: await outcomeOf(() => Deno.networkInterfaces()),
    loadAverage: await outcomeOf(() => Deno.loadavg()),
    run: await outcomeOf(() => new Deno.Command(Deno.execPath()).outputSync()),
    otherHost: await outcomeOf(() => fetch(event.data.elsewhere)),
  };
  self.postMessage(results);
});
self.postMessage("ready");
