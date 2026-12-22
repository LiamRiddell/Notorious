/**
 * @module
 * Following what a block links to (#226, ADR-0119): a block link goes to its blocks; a web page or
 * an email address opens through the core once its site has been let open this session, and asks
 * first otherwise, naming the site in ASCII; a block that links nowhere says so. Link to is
 * registered with no key and Open link with Ctrl+Shift+Enter on a selection (#1253), which
 * follows the last block selected; a double click on a link follows it once. Hostile:
 * `javascript:`, look-alike hosts, prototype words.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import {
  EMAIL_SITE,
  type FollowHost,
  followHref,
  NO_LINK,
  RecentFollows,
  REPEAT_FOLLOW_MS,
  siteOf,
} from "../src/blockHrefs.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A host that trusts `trusted` and keeps what it did.
 */
function host(trusted: readonly string[] = []) {
  const log: string[] = [];
  const follow: FollowHost = {
    goTo: (board, blocks) => log.push(`go ${board} ${blocks.join(",")}`) > 0,
    trusted: (site) => trusted.includes(site),
    ask: (question) => void log.push(`ask ${question.site} ${question.href}`),
    open: (href) => void log.push(`open ${href}`),
    say: (message) => void log.push(`say ${message}`),
    openThread: (board, thread) => log.push(`thread ${board} ${thread}`) > 0 && thread !== "gone",
  };
  return { follow, log };
}

Deno.test("follow: block links go, trusted sites open, new sites ask first", () => {
  const blocks = host();
  followHref(blocks.follow, "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1,n2");
  assertEquals(blocks.log, ["go 01JABCDEFGHJKMNPQRSTVWXYZ0 n1,n2"]);
  const fresh = host();
  followHref(fresh.follow, "https://Example.com/plan");
  assertEquals(fresh.log, ["ask example.com https://example.com/plan"]);
  const known = host(["example.com"]);
  followHref(known.follow, "https://example.com/plan");
  assertEquals(known.log, ["open https://example.com/plan"]);
  const mail = host();
  followHref(mail.follow, "mailto:sam@example.com");
  assertEquals(mail.log, [`ask ${EMAIL_SITE} mailto:sam@example.com`]);
  assertEquals(
    siteOf("https://\u0430pple.com/"),
    "xn--pple-43d.com",
    "a look-alike asked by its ASCII host",
  );
});

Deno.test("hostile: a block linking nowhere, or to no link, says so and opens nothing", () => {
  for (const href of [undefined, "javascript:alert(1)", "file:///C:/", "", ...PROTOTYPE_WORDS]) {
    const { follow, log } = host(["example.com"]);
    assertEquals(followHref(follow, href), false, String(href));
    assertEquals(log, [`say ${NO_LINK}`]);
  }
});

Deno.test("commands: Link to has Ctrl+K and Open link has Ctrl+Shift+Enter on a selection", () => {
  const registry = createRegistry();
  // Ctrl+K is the link key, as in the reference whiteboard (#2077); the palette moved to Ctrl+/.
  assertEquals(registry.get("app.selection.link_to")?.keys, [{
    keys: "Ctrl+K",
    when: "selection",
  }]);
  assertEquals(registry.get("app.link.follow")?.keys, [{
    keys: "Ctrl+Shift+Enter",
    when: "selection",
  }]);
  const selected = recordingPort({ selection: ["a1", "n2"] });
  // With no block or address given, the last block selected is followed (#1253).
  new PageCommands(selected.port).run("app.link.follow", {});
  assertEquals(selected.log.at(-1), "follow n2");
  const none = recordingPort({ selection: [] });
  new PageCommands(none.port).run("app.link.follow", {});
  assertEquals(none.log.at(-1), "follow ");
});

Deno.test("commands: Link to and Open link run through the page", () => {
  const registry = createRegistry();
  assertEquals(registry.get("app.link.follow")?.kind, "view");
  const recording = recordingPort({ selection: ["n1"] });
  const commands = new PageCommands(recording.port);
  commands.run("app.selection.link_to", {});
  commands.run("app.link.follow", { block: "n1" });
  assertEquals(recording.log.slice(-2), ["edit link", "follow n1"]);
  // A link in a comment is followed by its address, in place of a block's (#208).
  commands.run("app.link.follow", { block: "n1", href: "https://example.com/a" });
  assertEquals(recording.log.at(-1), "open https://example.com/a");
  // An address too long for a link is refused by the schema, never followed.
  assertThrows(() =>
    commands.run("app.link.follow", { href: `https://example.com/${"a".repeat(3000)}` })
  );
  assertEquals(recording.log.at(-1), "open https://example.com/a");
});

Deno.test("follow: a press repeated within a moment follows once, and a new address follows", () => {
  const recent = new RecentFollows();
  const href = "https://example.com/a";
  assertEquals(recent.repeats(href, 1000), false);
  assertEquals(recent.repeats(href, 1000 + REPEAT_FOLLOW_MS - 1), true, "the same click twice");
  // Each press keeps the moment alive, so a run of impatient presses is one follow.
  assertEquals(recent.repeats(href, 1000 + 2 * REPEAT_FOLLOW_MS - 2), true);
  assertEquals(recent.repeats(href, 1000 + 4 * REPEAT_FOLLOW_MS), false, "a later follow is new");
  assertEquals(recent.repeats("https://example.com/b", 1000 + 4 * REPEAT_FOLLOW_MS + 1), false);
  assertEquals(
    recent.repeats(href, 1000 + 4 * REPEAT_FOLLOW_MS + 2),
    false,
    "another address between",
  );
});

Deno.test("hostile: a clock that is no time, or runs backwards, never hides a follow", () => {
  const recent = new RecentFollows();
  const href = "mailto:sam@example.com";
  assertEquals(recent.repeats(href, Number.NaN), false);
  assertEquals(recent.repeats(href, Number.NaN), false);
  assertEquals(recent.repeats(href, 5000), false);
  assertEquals(recent.repeats(href, 4000), false, "earlier than the last follow");
  assertEquals(recent.repeats(href, Number.POSITIVE_INFINITY), false);
});

Deno.test("follow: a repeated press opens a site, or goes to blocks, only once", () => {
  const known = host(["example.com"]);
  const recent = new RecentFollows();
  let now = 100;
  const follow: FollowHost = { ...known.follow, repeated: (href) => recent.repeats(href, now) };
  for (
    const href of [
      "https://example.com/plan",
      "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1",
    ]
  ) {
    now += 10_000;
    assertEquals(followHref(follow, href), true);
    now += 5;
    assertEquals(followHref(follow, href), true, "the second press is the first one again");
  }
  assertEquals(known.log, [
    "open https://example.com/plan",
    "go 01JABCDEFGHJKMNPQRSTVWXYZ0 n1",
  ]);
  // An address that only asks first is asked every time, and answering it does not hide the next
  // press: the question is not a follow.
  const fresh = host();
  const first = new RecentFollows();
  const asking: FollowHost = { ...fresh.follow, repeated: (href) => first.repeats(href, now) };
  followHref(asking, "https://example.com/plan");
  now += 5;
  followHref(asking, "https://example.com/plan");
  assertEquals(fresh.log.length, 2);
  const trusted = host(["example.com"]);
  const second = new RecentFollows();
  const opening: FollowHost = { ...trusted.follow, repeated: (href) => second.repeats(href, now) };
  followHref(opening, "https://example.com/plan");
  assertEquals(trusted.log, ["open https://example.com/plan"]);
  // A refused address says so every time, since nothing was followed.
  followHref(follow, "javascript:alert(1)");
  now += 1;
  followHref(follow, "javascript:alert(1)");
  assertEquals(known.log.slice(2), [`say ${NO_LINK}`, `say ${NO_LINK}`]);
});

Deno.test("follow: a link to a comment thread shows it, and says so when it is not on the board (#1834)", () => {
  const board = "01JABCDEFGHJKMNPQRSTVWXYZ0";
  const shown = host();
  assertEquals(followHref(shown.follow, `notorious://boards/${board}/comments/t1`), true);
  assertEquals(shown.log, [`thread ${board} t1`]);
  const gone = host();
  assertEquals(followHref(gone.follow, `notorious://boards/${board}/comments/gone`), false);
  assertEquals(gone.log, [`thread ${board} gone`, "say That comment is not on this board"]);
  // A host that shows no threads says so; a look-alike or doubled link is no link at all.
  const none: FollowHost = { ...host().follow, openThread: undefined };
  assertEquals(followHref(none, `notorious://boards/${board}/comments/t1`), false);
  const refused = host();
  for (
    const text of [
      `notorious://boards/${board}/comments/t1,t2`,
      `notorious://boards/${board}/comments/t\u0430`,
    ]
  ) {
    assertEquals(followHref(refused.follow, text), false);
  }
  assertEquals(refused.log.every((line) => line.startsWith("say")), true);
});
