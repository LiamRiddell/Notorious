/**
 * @module
 * `deno task board:check`: drives the board of the real page as a person does, and says whether
 * each thing works: typing into a sticky just made, each Export as row opening its own format and the
 * tool rail's Undo leaving an agent turn alone (#3855, #3856, #3857). The page server must be running
 * (`deno task page:dev`, or the command in docs/architecture/launch-media.md); the model is the launch
 * media's scripted model on 127.0.0.1. The exit code is 0 when every check held.
 *
 * ```mermaid
 * flowchart TD
 *   Page["page server: the real core and page"] --> Run["deno task board:check"]
 *   Run --> Model["scripted model on 127.0.0.1"]
 *   Run --> Checks["one fresh demo vault per check"]
 *   Checks --> Report["a line per check, a picture of each failure"]
 * ```
 */
import { join } from "@std/path";
import { printLine } from "../printing.ts";
import { fallbackWhenExpected, IOError } from "@notorious/validation/errors";
import type { DemoVault } from "../launchMedia/demoVault.ts";
import { mediaScript } from "../launchMedia/mediaScript.ts";
import { launchMediaBrowser } from "../launchMedia/playwrightLoader.ts";
import { startScriptedModel } from "../launchMedia/scriptedModel.ts";
import type { ShotRun } from "../launchMedia/shotKit.ts";
import { type CheckResult, runCheck } from "./checks.ts";
import { type CheckOptions, readOptions } from "./options.ts";

/**
 * Throws an `IOError` unless the app answers at `origin`.
 */
async function requireApp(origin: string): Promise<void> {
  const answer = await fetch(origin).catch((error: unknown) =>
    fallbackWhenExpected(error, null, TypeError)
  );
  if (answer === null || !answer.ok) {
    throw new IOError({
      message:
        `no app answers at ${origin}; start the page server first (docs/architecture/launch-media.md)`,
    });
  }
  await answer.body?.cancel();
}

/**
 * Runs the checks `options` names, one fresh demo vault each, and answers what each came to.
 */
export async function runChecks(options: CheckOptions): Promise<CheckResult[]> {
  // The app must already be serving; the scripted model and the browser start only after that.
  await requireApp(options.origin);
  await Deno.mkdir(join(options.out, "vaults"), { recursive: true });
  let heroBoard = "";
  let launchBoard = "";
  const model = startScriptedModel(() => mediaScript(heroBoard, launchBoard));
  const browser = await launchMediaBrowser();
  // The shot kit's run: the browser, the page, the scripted model and where vaults are made.
  const run: ShotRun = {
    browser,
    origin: options.origin,
    modelAddress: model.address,
    vaultFolder: join(options.out, "vaults"),
    videoFolder: join(options.out, "raw"),
    provider: { id: null },
    onVault: (demo: DemoVault) => {
      heroBoard = demo.heroBoard;
      launchBoard = demo.planBoard;
    },
  };
  // Each check makes its own demo vault, so no check sees another's history or its turn.
  const results: CheckResult[] = [];
  try {
    for (const name of options.only) {
      const result = await runCheck(name, run, options.out);
      printLine(`${result.ok ? "PASS" : "FAIL"} ${result.name}: ${result.detail}`);
      results.push(result);
    }
  } finally {
    await browser.close();
    await model.close();
  }
  return results;
}

if (import.meta.main) {
  const results = await runChecks(readOptions(Deno.args));
  Deno.exit(results.every((result) => result.ok) ? 0 : 1);
}
