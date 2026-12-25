/**
 * @module
 * What each Core API method and event does, in words. These are read only to write the Core API
 * document (`coreDocument.ts`, docs/reference/core-api.json), never by a client or the page, so
 * they sit apart from the tables in `coreApi.ts`: a page that imports the tables does not carry
 * the words. A method or event without an entry here does not type
 * check.
 */
import type { CoreMethodName } from "./coreApi.ts";

/**
 * The name of an event a topic may send.
 */
export type CoreEventName =
  | "board.snapshot"
  | "board.patch"
  | "board.locks"
  | "board.votes"
  | "board.presence"
  | "board.results"
  | "board.content.window"
  | "board.image.request"
  | "board.reloaded"
  | "connections.snapshot"
  | "connections.changed"
  | "app.snapshot"
  | "app.changed"
  | "app.build"
  | "agent.approvals"
  | "vault.shown"
  | "export.progress"
  | "folder.waiting"
  | "vault.snapshot"
  | "vault.tree"
  | "vault.summary"
  | "vault.preview"
  | "vault.removed"
  | "vault.health"
  | "boards.working"
  | "activity.snapshot"
  | "activity.added"
  | "thread.snapshot"
  | "thread.message"
  | "replay.snapshot"
  | "replay.frame"
  | "replay.closed"
  | "run.snapshot"
  | "run.text"
  | "run.step.start"
  | "run.step.touch"
  | "run.step.end"
  | "run.approval"
  | "run.note"
  | "run.end";

/**
 * What each method does, by name.
 */
export const CORE_METHOD_DESCRIPTIONS: Readonly<Record<CoreMethodName, string>> = {
  "app.state": "The app's state: vaults, the open vault and its tree",
  "app.close.check":
    "What closing the window now would cost: unsaved changes, agents holding locks",
  "app.close.seen": "The person has seen the close question, so it is not asked again",
  "app.window.shown":
    "Whether the window is on screen: while it is minimized or in the tray the core sends its " +
    "board only who is here, and one fresh snapshot when it is shown again (ADR-0032)",
  "app.agent.answer": "The person's answer to an agent waiting to connect or to reach further",
  "app.folder.choose": "Ask the person for a folder with the system's folder dialog",
  "app.file.save": "Ask the person where to save one file with the system's save dialog",
  "command.run": "Run one registered command outside a board",
  "board.open": "The whole board once, without following it (a copy, an export)",
  "board.run": "Run registered edit commands on a board as one change, all or none",
  "board.history": "Undo this client's last change on a board, or redo the last undone one",
  "board.sync":
    "Which comment messages on a board no other device of the vault is known to hold yet " +
    "(ADR-0229), and how many other devices there are to compare with",
  "board.edit":
    "Begin editing a block (take its editing lock, or renew it) or end the edit; the lock " +
    "ends 5 seconds after the last begin",
  "board.break":
    "Break the agents' locks that stop the person changing blocks (an agent's hold or " +
    "editing lock); a person's lock is never broken",
  "activity.list": "A vault's activity, newest first, filtered by board, thread, writer or name",
  "thread.post": "Post the person's message to a thread in the vault on screen",
  "thread.read": "A page of a thread's messages, oldest first: the latest, or those before one",
  "replay.open": "Open a replay of a board's history, on a copy that live editing never waits on",
  "replay.seek": "Move a replay's playhead; the frame arrives on its replay topic",
  "replay.timeline":
    "A page of a replay's timeline: each change's time, author, note, thread and what it added, changed and removed",
  "replay.compare": "How a board differs between two points of a replay",
  "replay.close": "Close a replay; closing one that is not open does nothing",
  "content.window.open":
    "Open a window of a pointed block's content by its board and block; its messages arrive " +
    "on the board's topic as board.content.window",
  "content.window.close": "Close a content window; closing one that is not open does nothing",
  "search.query":
    "The blocks of the vault on screen matching a query, best first, as you type; how many boards are still being read",
  "search.describe":
    "What each block of a search result says around the words matched: its title and a one line snippet, for the results shown",
  "image.store":
    "Store a picture file in the open vault once by its content hash, answering its blob and size",
  "image.read": "A picture file of the open vault, by its blob name, as base64",
  "file.store":
    "Store a file a table's row is given in the open vault once by its content hash, answering it as the row names it",
  "board.image.answer":
    "The window's picture of the blocks an agent asked for (board.image.request), or why it has none",
  "board.vote":
    "Run one step of the board's dot vote as the person (#1010): start it, put a dot on a " +
    "block, take one back, end it to show the counts, or cancel it",
  "board.presence":
    "Where this client points, what it has selected, the part of a board on its screen, and " +
    "how many times it has asked everyone to come to it, who it is bringing to its view now, " +
    "whom it follows, the short message following its cursor, the last emoji it floated, " +
    "and the board timer it runs",
  "solve.suggest":
    "The words a note's editor offers for the word before the caret: the names the note " +
    "defines on the lines above, and Solve's functions, units and other words (ADR-0161)",
  "solve.tokens":
    "The colors of a note's lines as Solve reads them: for each line asked about, its parts " +
    "and the category Solve Engine gives each, such as a number, a unit or a function " +
    "(ADR-0162)",
};

/**
 * What each event is, by name.
 */
export const CORE_EVENT_DESCRIPTIONS: Readonly<Record<CoreEventName, string>> = {
  "board.snapshot": "The whole board",
  "board.patch": "The blocks a batch touched",
  "board.locks": "Every lock, when any changes",
  "board.votes": "The board's open dot vote as this person sees it, or none",
  "board.presence": "Who is there and where",
  "board.results": "A note's Solve results",
  "board.content.window":
    "A message of a pointed block's content window: its rows, a patch, a refusal or its end",
  "board.image.request":
    "An agent asks the window showing this board for a picture of blocks on it; " +
    "answer with board.image.answer",
  "board.reloaded": "The board was opened again after its worker failed; read it again",
  "connections.snapshot":
    "The board and its change number now; connector events follow from the next",
  "connections.changed":
    "What a committed change or a refusal did to connectors: added, reconnected, " +
    "removed, restyled, relabelled or refused with a reason, at most 100 and the rest counted",
  "app.snapshot": "The app's state",
  "app.changed": "The app's state changed as a whole; read app.state again",
  "app.build": "The page bundle the core serves changed; a page from another build reloads",
  "agent.approvals": "Agents waiting for the person to let them in",
  "vault.shown":
    "The window now shows this vault; the shell host keeps track of which window holds which",
  "export.progress": "How far the export under way has got: files written of all of them",
  "folder.waiting":
    "Whether the core has the system's folder window open to have the person confirm a folder",
  "vault.snapshot": "The vault's tree, summaries, recently deleted, health and working boards",
  "vault.tree": "The vault's tree",
  "vault.summary": "One board's summary",
  "vault.preview": "A board has a new preview picture, painted in the background",
  "vault.removed": "Recently deleted",
  "vault.health": "Whether the vault saves and can be reached",
  "boards.working": "The boards an agent is working on now",
  "activity.snapshot": "The vault's latest changes, newest last",
  "activity.added": "Changes just committed on any of the vault's boards, newest last",
  "thread.snapshot": "The thread's latest messages, oldest first",
  "thread.message": "A message just posted to the thread, by the person or an agent",
  "replay.snapshot": "The replay: its board and how many changes its history holds",
  "replay.frame": "The board at the playhead, as it differs from the replay's last frame",
  "replay.closed": "The replay closed: asked to, unused for ten minutes, its vault closed, or " +
    "the history worker stopped",
  "run.snapshot": "A run of the built-in agent: the protocol version its events speak",
  "run.text": "A batch of the model's words, cleaned of what a person cannot see",
  "run.step.start": "The agent began a step: the command's name and the count so far",
  "run.step.touch":
    "What a step is about: the tool, the ids of the blocks it names and a short label",
  "run.step.end": "A step ended: done, refused, failed or closed with the run, and the reason",
  "run.approval":
    "The agent's calls that change a board wait for the person's approval, or the card's answer",
  "run.note": "A calm note about the model: slow to start, or unable to call tools or stream",
  "run.end": "The run ended: answered, stopped, out of steps or failed; the topic closes after it",
};
