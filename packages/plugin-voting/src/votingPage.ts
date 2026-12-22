/**
 * @module
 * Everything the voting plugin hands the page (ADR-0364): its commands, their handlers, the part
 * each open board keeps, the bar and badges drawn over the board and the main menu's Dot vote.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { VOTING_COMMANDS } from "./voteCommands.ts";
import { VOTE_HANDLERS } from "./voteHandlers.ts";
import { VoteBadges, VoteBar } from "./voteLayer.tsx";
import { VOTE_MENU } from "./voteMenu.ts";
import { votingBoardPart } from "./votingBoardPart.ts";
import { VOTING_WORDS_PART } from "./votingWords.ts";

/**
 * The voting plugin's page parts.
 */
export const VOTING_PAGE: PagePlugin = Object.freeze({
  plugin: "voting",
  commands: VOTING_COMMANDS,
  handlers: VOTE_HANDLERS,
  boardPart: votingBoardPart,
  boardViews: Object.freeze([VoteBadges, VoteBar]),
  editMenu: Object.freeze([VOTE_MENU]),
  words: VOTING_WORDS_PART,
});
