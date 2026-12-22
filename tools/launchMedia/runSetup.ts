/**
 * @module
 * What every launch media run needs before a shot: the app answering, the scripted model on a free
 * port, the headless browser and the folders. `withShotRun` builds a `ShotRun`, hands it to a
 * function and always closes the browser and the model afterwards.
 */
import { join } from "@std/path";
import { fallbackWhenExpected, IOError } from "@notorious/validation/errors";
import type { DemoVault } from "./demoVault.ts";
import { launchMediaBrowser } from "./playwrightLoader.ts";
import type { ScriptSource } from "./scriptedModel.ts";
import { startScriptedModel } from "./scriptedModel.ts";
import type { ShotRun } from "./shotKit.ts";

/**
 * Throws an `IOError` unless the app answers at `origin`.
 */
export async function requireApp(origin: string): Promise<void> {
  const answer = await fetch(origin).catch((error: unknown) =>
    fallbackWhenExpected(error, null, TypeError)
  );
  if (answer === null || !answer.ok) {
    throw new IOError({
      message:
        `no app answers at ${origin}; start it first as docs/architecture/launch-media.md says`,
    });
  }
  await answer.body?.cancel();
}

/**
 * What a run is made from: where the app is, where the files go, and the script the model follows,
 * which may read the boards of the vault the shot made last.
 */
export interface RunSetup {
  readonly origin: string;
  readonly out: string;
  readonly script: (vault: () => DemoVault | null) => ScriptSource;
}

/**
 * Starts the model and the browser, runs `work` with the `ShotRun` they make and closes both.
 */
export async function withShotRun<Result>(
  setup: RunSetup,
  work: (run: ShotRun) => Promise<Result>,
): Promise<Result> {
  // Check the page is up, then start the scripted model and the browser the work uses.
  await requireApp(setup.origin);
  const videoFolder = join(setup.out, "raw");
  const vaultFolder = join(setup.out, "vaults");
  await Deno.mkdir(videoFolder, { recursive: true });
  await Deno.mkdir(vaultFolder, { recursive: true });
  let latest: DemoVault | null = null;
  const model = startScriptedModel(setup.script(() => latest));
  const browser = await launchMediaBrowser();
  const run: ShotRun = {
    browser,
    origin: setup.origin,
    modelAddress: model.address,
    vaultFolder,
    videoFolder,
    provider: { id: null },
    onVault: (demo: DemoVault) => {
      latest = demo;
    },
  };
  try {
    return await work(run);
  } finally {
    await browser.close();
    await model.close();
  }
}
