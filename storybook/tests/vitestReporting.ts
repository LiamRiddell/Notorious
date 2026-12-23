/**
 * @module
 * The part of Vitest's reporting a stand-in for it must keep: Vitest tells every reporter it was
 * given about each story file it runs. On a hosted runner a run brings a reporter of its own, the
 * watchdog's (silentBrowser.ts), which counts a run it heard nothing of as failed, so a stand-in that
 * told nobody would fail there and pass on every other machine.
 */
import { ownField } from "../../packages/validation/module.ts";

/**
 * Tells the reporters in `options` that each of `files` began and ended, as Vitest does. A reporter
 * given by name ("verbose") is Vitest's own and has nothing to be told.
 *
 * @param options The options `startVitest` was called with.
 * @param files The run's files, in the shape Vitest answers them.
 */
export function reportFiles(options: Record<string, unknown>, files: readonly unknown[]): void {
  const reporters = ownField(options, "reporters");
  if (!Array.isArray(reporters)) return;
  for (const file of files) {
    const testModule = { moduleId: ownField(file, "filepath") };
    for (const hook of ["onTestModuleStart", "onTestModuleEnd"]) {
      for (const reporter of reporters) {
        const listener = ownField(reporter, hook);
        if (typeof listener === "function") listener(testModule);
      }
    }
  }
}
