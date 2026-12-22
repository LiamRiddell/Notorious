/**
 * @module
 * What Home's New board menu and its empty state run to start a board from a template or the
 * sample, where the app can do them.
 */
import type { Template } from "@notorious/protocol";
import type { HomeActions } from "./vaultHome/homeHelpers.ts";

/**
 * The two starts Home offers beyond a plain board: from a template, into `project`, and the
 * sample, which `select` shows once it is made. Each is left out (undefined, null) where the app
 * cannot do it.
 */
export function starterActions(
  actions: Pick<HomeActions, "createBoardFromTemplate" | "trySample">,
  project: string | null,
  select: (project: string) => void,
): {
  readonly fromTemplate: ((template: Template) => void) | undefined;
  readonly trySample: (() => void) | null;
} {
  const { createBoardFromTemplate, trySample } = actions;
  return {
    fromTemplate: createBoardFromTemplate === undefined
      ? undefined
      : (template) => void createBoardFromTemplate(project, template),
    trySample: trySample === undefined
      ? null
      : () => void trySample().then((created) => created === null || select(created)),
  };
}
