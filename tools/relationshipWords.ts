/**
 * @module
 *
 * The words the relationship format measurement (#1262) writes its synthetic boards from: the
 * vocabulary of a team planning work on a board, so every label reads as one a person would
 * write and tokenizes as such text does.
 */

/**
 * Words that open a label.
 */
export const OPENING_WORDS: readonly string[] = [
  "Draft",
  "Review",
  "Ship",
  "Plan",
  "Test",
  "Measure",
  "Fix",
  "Write",
  "Check",
  "Design",
  "Build",
  "Ask",
  "Agree",
  "Book",
  "Choose",
  "Collect",
  "Compare",
  "Confirm",
  "Decide",
  "Explain",
  "Find",
  "Follow up on",
  "Interview",
  "List",
  "Map",
  "Move",
  "Order",
  "Prepare",
  "Price",
  "Publish",
  "Record",
  "Rename",
  "Retire",
  "Schedule",
  "Share",
  "Sketch",
  "Sort",
  "Split",
  "Summarize",
  "Update",
];

/**
 * Words that carry a label's subject.
 */
export const SUBJECT_WORDS: readonly string[] = [
  "the onboarding flow",
  "pricing page",
  "billing export",
  "mobile layout",
  "search results",
  "release notes",
  "sync conflicts",
  "invoice template",
  "support macros",
  "trial emails",
  "the vendor list",
  "launch checklist",
  "survey answers",
  "the roadmap",
  "travel budget",
  "venue options",
  "the hiring loop",
  "design tokens",
  "error messages",
  "the data model",
  "keyboard shortcuts",
  "access reviews",
  "the backlog",
  "status report",
  "user interviews",
  "churn numbers",
  "the import wizard",
  "cache warmup",
  "audit log",
  "partner contract",
  "the style guide",
  "beta feedback",
  "renewal quotes",
  "dark theme",
  "the sales deck",
  "offline mode",
  "test plan",
  "risk register",
  "kickoff agenda",
  "the welcome tour",
];

/**
 * Words that end a longer label.
 */
export const TRAILING_WORDS: readonly string[] = [
  "before Friday",
  "with the support team",
  "for the next release",
  "in the shared folder",
  "after the board meeting",
  "for enterprise customers",
  "with legal",
  "by end of quarter",
  "against last year",
  "for the Berlin office",
  "before we freeze scope",
  "with real data",
  "once finance signs off",
  "for screen readers",
  "on slow networks",
  "in three languages",
  "for the press kit",
  "with two options",
  "and note the gaps",
  "if the numbers hold",
];

/**
 * Words that name a frame.
 */
export const FRAME_WORDS: readonly string[] = [
  "Discovery",
  "Launch plan",
  "Q3 goals",
  "Research",
  "Open questions",
  "Design review",
  "Backlog",
  "Customer feedback",
  "Risks",
  "Hiring",
  "Budget",
  "Retrospective",
  "Sprint 14",
  "Partners",
  "Marketing",
  "Ideas parking lot",
  "Done this week",
  "Blocked",
  "Ops",
  "Legal",
];

/**
 * The sentences a long note's body is written from.
 */
export const NOTE_SENTENCES: readonly string[] = [
  "We agreed to keep the first version small and measure before adding anything.",
  "The numbers from last month are in the shared sheet, tab two.",
  "Ask Priya whether the vendor can deliver before the freeze.",
  "Three customers asked for this in the last round of interviews.",
  "Open question: who owns the follow up once the pilot ends?",
  "The current flow loses about a fifth of people at the second step.",
  "Budget is tight, so anything over two weeks needs a second look.",
  "Legal wants the wording checked before it goes to customers.",
  "This depends on the export work landing first.",
  "Keep the old path working until everyone has moved over.",
];

/**
 * The words a connector's label says.
 */
export const LINK_LABELS: readonly string[] = [
  "then",
  "if yes",
  "if no",
  "depends on",
  "blocks",
  "feeds into",
  "approved by",
  "owned by",
  "see also",
  "next quarter",
  "needs review",
  "after launch",
  "maybe",
  "data from",
];
