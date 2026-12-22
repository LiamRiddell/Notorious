/**
 * @module
 * A picture of a board still loading waits for it (#564, ADR-0273): the render window paints only
 * once every block is drawn and the fonts are loaded, and a board that closes first, or a wait that
 * fails, is an invalid answer with its reason, never a half-drawn picture or a crash.
 */
import { assertEquals } from "@std/assert";
import { reported } from "./reportsHeard.ts";
import { FALLBACK_THEME, type ImageSource, type SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import type { ImageAnswer, ImageRequest } from "@notorious/protocol";
import { AgentPictures, type PicturePorts } from "../src/agentPictures.ts";

const REQUEST: ImageRequest = {
  request: "r1",
  board: "01JB8Q00000000000000000BRD",
  blocks: ["n1"],
  scale: 2,
};

/**
 * A note called n1 at the origin.
 */
function note(): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Ports that paint one block, recording what is painted and answered.
 */
function ports(ready?: PicturePorts["ready"]) {
  const answers: ImageAnswer[] = [];
  const painted: number[] = [];
  const picturePorts: PicturePorts = {
    source: (): ImageSource => ({ blocks: [note()], paths: [], theme: FALLBACK_THEME }),
    paint: (_source, scale) => {
      painted.push(scale);
      const area = { x: 0, y: 0, w: 200, h: 160 };
      const size = { width: 400, height: 320, scale, area, scaledDown: false };
      return Promise.resolve({ png: new Blob([new Uint8Array([137, 80, 78, 71])]), size });
    },
    answer: (answer) => {
      answers.push(answer);
      return Promise.resolve();
    },
    ...(ready === undefined ? {} : { ready }),
  };
  return { picturePorts, answers, painted };
}

Deno.test("agent pictures: a board still loading is not painted until it is drawn in full", async () => {
  let loaded: (value: boolean) => void = () => {};
  const { picturePorts, answers, painted } = ports(
    () => new Promise<boolean>((resolve) => (loaded = resolve)),
  );
  const waiting = new AgentPictures(picturePorts).answer(REQUEST);
  await new Promise((done) => setTimeout(done, 20));
  assertEquals([painted, answers], [[], []]);
  loaded(true);
  await waiting;
  assertEquals(painted, [2]);
  assertEquals(answers[0]?.image?.width, 400);
});

Deno.test("agent pictures: a board that closes before it loads is refused invalid, with the reason", async () => {
  const { picturePorts, answers, painted } = ports(() => Promise.resolve(false));
  await new AgentPictures(picturePorts).answer(REQUEST);
  assertEquals(painted, []);
  assertEquals(answers[0]?.refusal?.code, "invalid");
  assertEquals(answers[0]?.refusal?.message, "the board did not finish loading in time");
});

Deno.test("agent pictures: a wait that throws is an invalid answer, never a crash", async () => {
  const { picturePorts, answers } = ports(() => Promise.reject(new Error("gone")));
  // A wait that throws is the page's own failure: the agent is refused and the watchdog hears it.
  const heard = await reported(() => new AgentPictures(picturePorts).answer(REQUEST));
  assertEquals(answers[0]?.refusal?.code, "invalid");
  assertEquals(heard.length, 1);
});

Deno.test("agent pictures: a board already loaded is painted at once", async () => {
  const { picturePorts, painted } = ports(() => Promise.resolve(true));
  await new AgentPictures(picturePorts).answer(REQUEST);
  assertEquals(painted, [2]);
});
