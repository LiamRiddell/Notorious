import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { AGENT_REACHES } from "@notorious/protocol";
import {
  AgentApproval,
  type ApprovalPlace,
  approvalReply,
  defaultReach,
  type InFlight,
  offeredChoices,
  reachChoices,
  reachNow,
  readReach,
  sendAnswer,
  sendOnce,
  widerReaches,
} from "../src/agentApproval.tsx";
import { Bridge } from "../src/bridge.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { fakeCore, settle } from "./fakeCore.ts";
import type { TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};
const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Planning",
  parent: "1@1",
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};
const ON_BOARD: ApprovalPlace = { vault: "My vault", board: BOARD, project: PROJECT };
const ON_HOME: ApprovalPlace = { vault: "My vault", board: null, project: null };

Deno.test("approval: the four reaches on a board, narrowest first; two on Home", () => {
  assertEquals(reachChoices(ON_BOARD).map((choice) => choice.value), [
    "board",
    "project",
    "vault",
    "read",
  ]);
  assertEquals(
    reachChoices(ON_BOARD)[1]?.description,
    "It can read and change every board in Japan trip 2027",
  );
  assertEquals(reachChoices(ON_HOME).map((choice) => choice.value), ["vault", "read"]);
});

Deno.test("approval: This project is chosen first; Read only where there is no project", () => {
  assertEquals(defaultReach(ON_BOARD), "project");
  assertEquals(defaultReach(ON_HOME), "read");
});

Deno.test("approval: the reply names only the board or project its reach means", () => {
  assertEquals(approvalReply(ON_BOARD, "board", true, true), {
    allow: true,
    reach: "board",
    board: "01JB8Q00000000000000000BRD",
    project: null,
    remember: true,
  });
  assertEquals(approvalReply(ON_BOARD, "project", true, false).project, "1@1");
  assertEquals(approvalReply(ON_BOARD, "vault", false, true).board, null);
  assertEquals(approvalReply(ON_HOME, "board", true, true).board, null, "no board to name");
});

Deno.test("approval: the dialog names the agent as text, in both themes, and the expired state", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <AgentApproval
          request={{ id: "r1", name: "<img src=x onerror=alert(1)>", status: "waiting" }}
          place={ON_BOARD}
          onAnswer={() => {}}
        />
      </div>,
    );
    assert(!html.includes("<img"), "a name cannot carry markup");
    assert(!html.includes("Remember for this agent"), "nothing is remembered from an answer");
  }
  const expired = renderToStaticMarkup(
    <AgentApproval
      request={{ id: "r1", name: "Research agent", status: "expired" }}
      place={ON_BOARD}
      onAnswer={() => {}}
    />,
  );
  assertStringIncludes(expired, "This request expired");
});

Deno.test("approval, wider: only what reaches further is offered, the narrowest first", () => {
  assertEquals(offeredChoices(ON_BOARD, "board").map((choice) => choice.value), [
    "project",
    "vault",
  ]);
  assertEquals(offeredChoices(ON_BOARD, "read").map((choice) => choice.value), [
    "board",
    "project",
    "vault",
  ]);
  assertEquals(offeredChoices(ON_HOME, "project").map((choice) => choice.value), ["vault"]);
  assertEquals(defaultReach(ON_BOARD, "board"), "project");
  assertEquals(defaultReach(ON_HOME, "read"), "vault");
  // A new agent is offered every reach, as before.
  assertEquals(offeredChoices(ON_BOARD).length, 4);
  assertEquals(widerReaches("vault"), []);
});

Deno.test("approval, wider: names what the agent has now and shows its reason as text", () => {
  const html = renderToStaticMarkup(
    <AgentApproval
      request={{
        id: "r1",
        name: "Research agent",
        status: "waiting",
        wider: { has: "read", reason: "<img src=x onerror=alert(1)> to add notes" },
      }}
      place={ON_BOARD}
      onAnswer={() => {}}
    />,
  );
  assertStringIncludes(html, "Research agent wants to reach more of My vault");
  assertStringIncludes(html, "It can read My vault but not change anything.");
  assertStringIncludes(html, "&lt;img src=x onerror=alert(1)&gt; to add notes");
  assert(!html.includes("<img src=x"), "the reason is never markup");
  assert(!html.includes("Read only"), "less than it has is not offered");
});

Deno.test("reachNow: one plain line per reach", () => {
  assertEquals(reachNow("board", "My vault"), "It can change one board.");
  assertEquals(reachNow("project", "My vault"), "It can change the boards of one project.");
  assertEquals(reachNow("vault", "My vault"), "It can change everything in My vault.");
});

Deno.test("readReach: each reach the Core API names, and nothing else", () => {
  for (const reach of AGENT_REACHES) assertEquals(readReach(reach), reach);
  for (const value of ["Board", "board ", "", "everything", "read only"]) {
    assertEquals(readReach(value), null, value);
  }
});

Deno.test("readReach: hostile: no value or inherited name reads as a reach", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...VALUE_EDGES, ...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
      assertEquals(readReach(value), null);
    }
    assertEquals(readReach(new String("board")), null, "a boxed string is not text");
  });
});

Deno.test("sendOnce: a second press while the first answer travels sends nothing", async () => {
  const inFlight: InFlight = { current: false };
  let sent = 0;
  let land = () => {};
  const send = () => {
    sent += 1;
    return new Promise<void>((resolve) => {
      land = resolve;
    });
  };
  assertEquals(sendOnce(inFlight, send), true);
  assertEquals(sendOnce(inFlight, send), false, "the double press");
  assertEquals(sendOnce(inFlight, send), false, "Escape after Allow");
  await settle();
  assertEquals(sent, 1);
  assertEquals(sendOnce(inFlight, send), false, "still in flight");
  land();
  await settle();
  assertEquals(sendOnce(inFlight, send), true, "once it lands, another answer may go");
  await settle();
  assertEquals(sent, 2);
});

Deno.test("sendOnce: a refused or throwing send lets the next press through", async () => {
  const inFlight: InFlight = { current: false };
  assertEquals(sendOnce(inFlight, () => Promise.reject(new Error("refused"))), true);
  await settle();
  assertEquals(inFlight.current, false);
  assertEquals(
    sendOnce(inFlight, () => {
      throw new Error("broke");
    }),
    true,
  );
  await settle();
  assertEquals(inFlight.current, false, "a send that throws releases too");
  assertEquals(sendOnce(inFlight, () => {}), true, "a send that answers nothing");
  await settle();
  assertEquals(inFlight.current, false);
});

/**
 * A core that lets the first answer to a request in and refuses every later one, as the core's
 * approvals do once a request is answered, counting the answers it was sent.
 */
function answeringCore(): { bridge: Bridge; answers: () => number } {
  let answers = 0;
  const core = fakeCore({
    answer: (method) => {
      if (method !== "app.agent.answer") return Promise.resolve(null);
      answers += 1;
      return answers === 1
        ? Promise.resolve(null)
        : Promise.reject(new Error("This request is no longer waiting"));
    },
  });
  return { bridge: new Bridge(core.bindings), answers: () => answers };
}

const ALLOW = approvalReply(ON_BOARD, "project", true, true);

Deno.test("approval: a double Allow sends one answer and keeps the board on screen (#1191)", async () => {
  useAppStore.setState({ failure: null, board: BOARD });
  useNavStore.getState().setNotice(null);
  const { bridge, answers } = answeringCore();
  const inFlight: InFlight = { current: false };
  const press = () => sendOnce(inFlight, () => sendAnswer(bridge, "r1", ALLOW));
  assertEquals(press(), true);
  assertEquals(press(), false);
  await settle();
  assertEquals(answers(), 1);
  assertEquals(useNavStore.getState().notice, null, "nothing was refused");
  assertEquals(useAppStore.getState().failure, null);
  assertEquals(useAppStore.getState().board, BOARD);
});

Deno.test("approval: an answer the core refuses is a notice, never the failure screen (#1191)", async () => {
  useAppStore.setState({ failure: null, board: BOARD });
  useNavStore.getState().setNotice(null);
  const { bridge } = answeringCore();
  await sendAnswer(bridge, "r1", ALLOW);
  // A second window, or an agent's own timeout, answered first: the core refuses this one.
  await sendAnswer(bridge, "r1", ALLOW);
  assertEquals(useNavStore.getState().notice, "This request is no longer waiting");
  assertEquals(useAppStore.getState().failure, null);
  assertEquals(useAppStore.getState().board, BOARD, "the board stays on screen");
});

Deno.test("approval: hostile request ids are refused by the bridge and said, never thrown", async () => {
  const { bridge } = answeringCore();
  for (const id of [...PROTOTYPE_WORDS, "", "x".repeat(10_000), "<script>alert(1)</script>"]) {
    useNavStore.getState().setNotice(null);
    await expectPrototypeUntouched(() => sendAnswer(bridge, id, ALLOW));
    assertEquals(useAppStore.getState().failure, null, id);
  }
});

Deno.test("approval: the dialog says what the agent can do, for how long and how to take it back", () => {
  const descriptions = reachChoices(ON_BOARD).map((choice) => choice.description);
  assertEquals(descriptions, [
    "It can read and change Planning, the board that is open, and no other board",
    "It can read and change every board in Japan trip 2027",
    "It can read and change everything in My vault, every project and board",
    "It can read everything in My vault and change nothing",
  ]);
  const html = renderToStaticMarkup(
    <AgentApproval
      request={{ id: "r1", name: "Research agent", status: "waiting" }}
      place={ON_BOARD}
      onAnswer={() => {}}
    />,
  );
  assertStringIncludes(html, "Research agent wants to work in My vault");
  assertStringIncludes(html, "It can&#x27;t read or change anything until you allow it.");
  assertStringIncludes(html, "lasts for this connection only and is not remembered");
  assertStringIncludes(html, "revoke the agent in Settings, Agents");
});

Deno.test("approval: an expired request does not promise what an answer would last", () => {
  const html = renderToStaticMarkup(
    <AgentApproval
      request={{ id: "r1", name: "Research agent", status: "expired" }}
      place={ON_BOARD}
      onAnswer={() => {}}
    />,
  );
  assert(!html.includes("lasts for this connection"));
});

Deno.test("approval: a hostile name stays text in the lasting line's dialog too", () => {
  const html = renderToStaticMarkup(
    <AgentApproval
      request={{ id: "r1", name: "<script>alert(1)</script>", status: "waiting" }}
      place={ON_HOME}
      onAnswer={() => {}}
    />,
  );
  assert(!html.includes("<script>"));
  assertStringIncludes(html, "lasts for this connection only");
});
