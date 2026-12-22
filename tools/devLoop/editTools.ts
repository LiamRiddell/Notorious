/**
 * @module
 * The agent's edit tools and the input field that names the file each one writes. One list for
 * the guard hook, the stream reader and the early checks, so they can never disagree about which
 * calls change a file.
 */

/**
 * The tools whose use is a change to a file, with the input field that names it.
 */
export const EDIT_TOOLS: Readonly<Record<string, string>> = {
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};
