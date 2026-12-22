/**
 * @module
 * Making the first run's project once, however many times the person presses Continue (#2297).
 * The step makes a project and then its first board, and either call may fail after the vault did
 * its work (the vault restarted before it answered, so the person is told to try again). A retry
 * that made a project again would leave two of the same name. So each try first looks for what an
 * earlier try made: the project this run made, or a project of that name in the tree the page
 * holds (the vault was made a moment ago, so a project of that name is the first try's), and the
 * board in it; only what is missing is made.
 *
 * ```mermaid
 * flowchart TD
 *   TRY["Continue"] --> FIND{"a project of this name?"}
 *   FIND -->|"no"| MAKE["make the project"]
 *   FIND -->|"yes"| BOARD
 *   MAKE --> BOARD{"a board in it?"}
 *   BOARD -->|"no"| MAKEB["make the board"]
 *   BOARD -->|"yes"| DONE["its id"]
 *   MAKEB --> DONE
 * ```
 */
import type { TreeEntry } from "./types.ts";

/**
 * What the first project's making needs: the tree the page holds now, and the two vault calls,
 * each answering the id of what it made.
 */
export interface FirstProjectPorts {
  entries(): readonly TreeEntry[];
  makeProject(name: string): Promise<string>;
  makeBoard(parent: string): Promise<string>;
}

/**
 * The function the first run's step calls with the person's project name: it answers the id of the
 * project's first board, making the project and the board only if an earlier try has not.
 */
export function firstProjectMaker(ports: FirstProjectPorts): (name: string) => Promise<string> {
  // The project this run made, by name, in case its answer arrived but the board's did not.
  const made = new Map<string, string>();
  return async (name) => {
    const found = made.get(name) ??
      ports.entries().find((entry) => entry.kind === "project" && entry.name === name)?.id;
    const project = found ?? await ports.makeProject(name);
    made.set(name, project);
    const board = ports.entries().find((entry) =>
      entry.kind === "board" && entry.parent === project
    );
    return board?.id ?? await ports.makeBoard(project);
  };
}
