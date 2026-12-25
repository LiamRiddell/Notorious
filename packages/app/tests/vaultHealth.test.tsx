import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  editsWaiting,
  EditsWaitingBanner,
  HealthList,
  heldBoards,
  ReachBanner,
  ReachDialog,
  reachDialog,
  SaveBanner,
  saveBanner,
  skippedReason,
  SkippedToast,
} from "../src/vaultHealth.tsx";
import type { TreeEntry, VaultHealth } from "../src/types.ts";

const HEALTHY: VaultHealth = { saveProblem: null, diskFull: false, skipped: [], reach: "ok" };
const FULL: VaultHealth = {
  saveProblem: "There is not enough space on the disk. (os error 112)",
  diskFull: true,
  skipped: [],
  reach: "ok",
};
const SKIPPED: VaultHealth = {
  saveProblem: null,
  diskFull: false,
  skipped: [
    { path: "docs/01J/changes/01K/000004.chg", problem: "truncated" },
    { path: "docs/01J/changes/01K/000005.chg", problem: "hash_mismatch" },
  ],
  reach: "ok",
};

Deno.test("health: the banner shows only while saves fail, and names a full drive", () => {
  assertEquals(saveBanner(undefined, "My vault"), null);
  assertEquals(saveBanner(HEALTHY, "My vault"), null);
  assertEquals(saveBanner(FULL, "My vault"), {
    title: "Notorious can't save: the drive with My vault is full",
    description: "Your changes are kept and will save when there's room.",
  });
  const other = saveBanner({ ...FULL, diskFull: false, saveProblem: "Access is denied." }, "Work");
  assertEquals(other?.title, "Notorious can't save Work");
  assertStringIncludes(other?.description ?? "", "Access is denied.");
});

Deno.test("health: the save banner shortens the home folder to a tilde", () => {
  const paths = saveBanner(
    {
      ...FULL,
      diskFull: false,
      saveProblem: "Access is denied. (os error 5): C:\\Users\\Sam Lee\\Notes\\000004.chg",
    },
    "Work",
  );
  assertStringIncludes(paths?.description ?? "", "~\\Notes\\000004.chg");
  assert(!(paths?.description ?? "").includes("Sam"));
});

Deno.test("health: the save banner writes every home folder as ~ whatever the system, slash or case (#3933)", () => {
  const said = (problem: string): string =>
    saveBanner({ ...FULL, diskFull: false, saveProblem: problem }, "Work")?.description ?? "";
  const cases: readonly (readonly [string, string])[] = [
    [
      "Access is denied. (os error 5): C:\\Users\\Sam Lee\\Notes\\000004.chg",
      "~\\Notes\\000004.chg",
    ],
    ["No room for c:/USERS/Sam Lee\\Notes/000004.chg", "~\\Notes/000004.chg"],
    [
      "Permission denied (os error 13): /Users/sam/Library/Notes/000004.chg",
      "~/Library/Notes/000004.chg",
    ],
    [
      "Permission denied (os error 13): /home/sam/.local/share/Notes/000004.chg",
      "~/.local/share/Notes/000004.chg",
    ],
    ["Another person's folder, /home/alice/x, and /Users/Bo Lin/y", "~/x, and ~/y"],
  ];
  for (const [problem, shortened] of cases) {
    assertStringIncludes(said(problem), shortened);
    for (const name of ["Sam", "sam", "Lee", "alice", "Bo Lin"]) {
      assert(!said(problem).includes(name), `${name} is named in ${said(problem)}`);
    }
  }
  // A folder that only looks like a home folder is left as it was.
  assertStringIncludes(said("Cannot write /srv/home/x"), "/srv/home/x");
  assertStringIncludes(said("Cannot write /usr/home/x"), "/usr/home/x");
});

Deno.test("health: the banner offers Try again and no close, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <SaveBanner health={FULL} vault="My vault" onRetry={() => {}} />
      </div>,
    );
    assertStringIncludes(html, "the drive with My vault is full");
    assertStringIncludes(html, "Try again");
    assert(!/aria-label="(Dismiss|Close)"/.test(html));
  }
  assertEquals(
    renderToStaticMarkup(<SaveBanner health={HEALTHY} vault="My vault" onRetry={() => {}} />),
    "",
  );
});

Deno.test("health: last edits that wait for their file are said calmly, never as a failed save (#4342)", () => {
  const waiting: VaultHealth = { ...HEALTHY, journalUnread: true };
  assertEquals([editsWaiting(undefined), editsWaiting(HEALTHY)], [false, false]);
  assertEquals([editsWaiting(waiting), saveBanner(waiting, "My vault")], [true, null]);
  // A save that fails, or a vault that can't be reached, is the one thing said while it lasts.
  assertEquals(editsWaiting({ ...FULL, journalUnread: true }), false);
  assertEquals(editsWaiting({ ...waiting, reach: "moved" }), false);
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <EditsWaitingBanner health={waiting} />
      </div>,
    );
    // The app can't know what is in a file it can't open: a chunk may hold all of it already.
    assertStringIncludes(
      html,
      "Your work is safe, but some of your last edits may not be showing yet",
    );
    assertStringIncludes(html, "everything you do now is saved");
    assert(!html.includes("can&#x27;t save"), "nothing says that saving fails");
    assert(!html.includes("Try again"), "nothing has to be pressed");
    assertStringIncludes(html, 'aria-label="Close"');
    assertStringIncludes(html, 'role="status"');
  }
  assertEquals(renderToStaticMarkup(<EditsWaitingBanner health={HEALTHY} />), "");
});

Deno.test("health: a hostile vault name or problem shows as text", () => {
  const name = "<img src=x onerror=alert(1)>";
  const html = renderToStaticMarkup(
    <SaveBanner
      health={{ ...FULL, diskFull: false, saveProblem: name }}
      vault={name}
      onRetry={() => {}}
    />,
  );
  assert(!html.includes("<img"));
});

Deno.test("health: the skipped toast shows when files were skipped, with Details", () => {
  const html = renderToStaticMarkup(<SkippedToast health={SKIPPED} onDetails={() => {}} />);
  assertStringIncludes(html, "Some changes couldn&#x27;t be read and were skipped");
  assertStringIncludes(html, "Everything else opened normally.");
  assertStringIncludes(html, "Details");
  assertEquals(renderToStaticMarkup(<SkippedToast health={HEALTHY} onDetails={() => {}} />), "");
  assertEquals(renderToStaticMarkup(<SkippedToast health={undefined} onDetails={() => {}} />), "");
});

Deno.test("health: Settings lists each skipped file with its reason, or says none were", () => {
  const html = renderToStaticMarkup(<HealthList health={SKIPPED} vault="My vault" />);
  assertStringIncludes(html, "000004.chg");
  assertStringIncludes(html, "Cut short before its last change");
  assertStringIncludes(html, "Changed after it was written");
  assertStringIncludes(html, "were skipped");
  const none = renderToStaticMarkup(<HealthList health={HEALTHY} vault="My vault" />);
  assertStringIncludes(none, "Every file in My vault opened normally.");
  // A vault with nothing skipped is never told that files were.
  assert(!none.includes("were skipped"));
  assert(
    !renderToStaticMarkup(<HealthList health={undefined} vault="My vault" />).includes("skipped"),
  );
});

Deno.test("health: every reason reads in plain words, and an unknown one as damaged", () => {
  for (
    const problem of [
      "truncated",
      "hash_mismatch",
      "wrong_replica",
      "newer_format",
      "too_large",
      "history_trimmed",
      "older_format",
    ]
  ) {
    assert(!skippedReason(problem).includes("_"));
    assert(skippedReason(problem) !== "Damaged", problem);
  }
  for (const problem of ["", "constructor", "__proto__", "bad_magic"]) {
    assertEquals(skippedReason(problem), "Damaged");
  }
});

Deno.test("reach: a vault that can't be reached offers Locate, Try again and Close vault", () => {
  assertEquals(reachDialog(HEALTHY, "My vault"), null);
  assertEquals(reachDialog(undefined, "My vault"), null);
  const moved = reachDialog({ ...HEALTHY, reach: "moved" }, "My vault");
  assertEquals(moved?.title, "Can't reach My vault");
  assertEquals(moved?.actions, ["Locate", "Try again", "Close vault"]);
  const denied = reachDialog({ ...HEALTHY, reach: "denied" }, "My vault");
  assertEquals(denied?.title, "Windows isn't letting Notorious write to My vault");
  assertEquals(denied?.actions, ["Try again", "Close vault"]);
});

Deno.test("reach: the dialog replaces the banner, and a hostile name shows as text", () => {
  const moved: VaultHealth = { ...FULL, reach: "moved" };
  assertEquals(saveBanner(moved, "My vault"), null);
  const name = "<script>alert(1)</script>";
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <ReachDialog health={moved} vault={name} onAction={() => {}} />
      </div>,
    );
    assert(!html.includes("<script>"));
    assertStringIncludes(html, "Locate");
  }
});

Deno.test("reach banner: a board stays on screen read-only, naming why with the dialog's choices (#237)", () => {
  assertEquals(
    renderToStaticMarkup(<ReachBanner health={HEALTHY} vault="My vault" onAction={() => {}} />),
    "",
  );
  const moved = renderToStaticMarkup(
    <ReachBanner health={{ ...HEALTHY, reach: "moved" }} vault="My vault" onAction={() => {}} />,
  );
  assertStringIncludes(moved, "Read-only: can&#x27;t reach My vault");
  for (const action of ["Locate", "Try again", "Close vault"]) assertStringIncludes(moved, action);
  const denied = renderToStaticMarkup(
    <ReachBanner
      health={{ ...HEALTHY, reach: "denied" }}
      vault="My vault"
      canShow
      onAction={() => {}}
    />,
  );
  assertStringIncludes(denied, "Read-only: Windows isn&#x27;t letting Notorious write to My vault");
  assertStringIncludes(denied, "Show in File Explorer");
  // A vault name shaped like markup is only text.
  const hostile = renderToStaticMarkup(
    <ReachBanner
      health={{ ...HEALTHY, reach: "moved" }}
      vault="<img onerror=x>"
      onAction={() => {}}
    />,
  );
  assert(!hostile.includes("<img"));
});

const BOARD_A = "01JB8Q00000000000000000BRA";
const BOARD_B = "01JB8Q00000000000000000BRB";
const PROJECT_ENTRY: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Trips",
  parent: null,
  index: 0,
  documentId: null,
};
const entryOf = (id: string, name: string, documentId: string | null): TreeEntry => ({
  ...PROJECT_ENTRY,
  id,
  kind: "board",
  name,
  parent: "1@1",
  documentId,
});

Deno.test("held boards: only boards whose document id is exactly held, by name, in the tree's order", () => {
  const entries = [
    PROJECT_ENTRY,
    entryOf("2@1", "Lisbon", BOARD_A),
    entryOf("3@1", "Porto", BOARD_B),
    entryOf("4@1", "Faro", null),
  ];
  assertEquals(heldBoards([BOARD_B, BOARD_A], entries).map((entry) => entry.name), [
    "Lisbon",
    "Porto",
  ]);
  assertEquals(heldBoards(undefined, entries), []);
  assertEquals(heldBoards([], entries), []);
  // An id that names no board (deleted since) and a project's document are never shown.
  assertEquals(heldBoards(["01JB8Q00000000000000000GON"], entries), []);
  assertEquals(heldBoards([BOARD_A.toLowerCase(), `${BOARD_A}x`], entries), []);
});

Deno.test("health: held boards are listed by name with calm words, and the section is gone when none is held", () => {
  const entries = [PROJECT_ENTRY, entryOf("2@1", "Lisbon", BOARD_A)];
  const html = renderToStaticMarkup(
    <HealthList health={HEALTHY} vault="My vault" held={{ ids: [BOARD_A], entries }} />,
  );
  assertStringIncludes(html, "Edits waiting for the update");
  assertStringIncludes(html, "Your work is safe");
  assertStringIncludes(html, "Lisbon");
  assertStringIncludes(html, "Waiting for the update");
  const none = renderToStaticMarkup(
    <HealthList health={HEALTHY} vault="My vault" held={{ ids: [], entries }} />,
  );
  assert(!none.includes("Edits waiting"), "no section when nothing is held");
  // The held list emptied while shown: the same entries, no ids, no section.
  assert(!none.includes("Lisbon"));
});

Deno.test("hostile: a board name of script-shaped text, a very long name and prototype words are drawn as text", () => {
  const attack = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;
  const entries = [
    PROJECT_ENTRY,
    entryOf("2@1", attack, BOARD_A),
    entryOf("3@1", "x".repeat(5_000), BOARD_B),
    entryOf("4@1", "__proto__", "01JB8Q00000000000000000BRC"),
  ];
  const html = renderToStaticMarkup(
    <HealthList
      health={HEALTHY}
      vault="My vault"
      held={{ ids: [BOARD_A, BOARD_B, "01JB8Q00000000000000000BRC", "__proto__"], entries }}
    />,
  );
  assert(!html.includes("<script>"));
  assert(!html.includes("<img"));
  assertStringIncludes(html, "&lt;script&gt;");
  assertStringIncludes(html, "__proto__");
  // The 5,000-character name is drawn whole, and the board named `__proto__` is a row of its own.
  assertStringIncludes(html, "x".repeat(5_000));
  assertStringIncludes(html, ">__proto__</span>");
});
