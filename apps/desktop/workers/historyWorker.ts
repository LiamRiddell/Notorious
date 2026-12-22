/**
 * @module
 * The history worker as the app starts it (#1590, ADR-0368): it reads a board's history to
 * replay it, restore it and undo one writer's changes. It joins the plugin packages' model parts
 * first (`composedModel.ts`), so every kind a plugin owns is known before a block is read, then
 * runs the package's own worker module. The core starts it from here (`workerEntries.ts` in
 * `@notorious/core`) under the package module's fence: only the code it loads differs, never
 * what it may reach.
 */
import "./composedModel.ts";
import "@notorious/collaboration-server/replayWorker";
