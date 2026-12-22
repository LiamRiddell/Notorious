/**
 * @module
 * The window's answer to `board.mermaid.check` (agentPictures.ts, #1905, ADR-0466): the source is
 * drawn through the diagram interface and answered as the type its first line names and the
 * problem Mermaid found with its line and column, none when it reads; it needs no board, places
 * nothing and is never painted. Hostile: no source, a window that cannot draw, a renderer that
 * cannot run (the page's watchdog hears it), prototype words as source, a request sent again.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { FALLBACK_THEME } from "@notorious/canvas";
import type { DiagramOutcome } from "@notorious/diagrams";
import { IMAGE_ANSWER } from "@notorious/protocol";
import type { ImageAnswer, ImageRequest } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import { reported } from "./reportsHeard.ts";
import { AgentPictures, type PicturePorts } from "../src/agentPictures.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A check request `id` for `source`, naming no block.
 */
function checking(id: string, source?: string): ImageRequest {
  return {
    request: id,
    board: BOARD,
    blocks: [],
    scale: 1,
    answer: "check",
    ...(source === undefined ? {} : { source }),
  };
}

/**
 * Ports whose renderer answers `outcome` for every source and records each source it was asked;
 * nothing else is wired, so a check that painted or read the board would throw.
 */
function ports(outcome: (source: string) => Promise<DiagramOutcome>) {
  const answers: ImageAnswer[] = [];
  const asked: string[] = [];
  const picturePorts: PicturePorts = {
    source: () => {
      throw new TypeError("a check reads no board");
    },
    paint: () => {
      throw new TypeError("a check paints nothing");
    },
    answer: (answer) => {
      answers.push(answer);
      return Promise.resolve();
    },
    check: (source) => {
      asked.push(source);
      return outcome(source);
    },
    ready: () => Promise.reject(new TypeError("a check waits for no board")),
  };
  return { picturePorts, answers, asked };
}

/**
 * An outcome that reads.
 */
const READS = (): Promise<DiagramOutcome> =>
  Promise.resolve({
    ok: true,
    diagram: { svg: "<svg></svg>", width: 10, height: 10, type: "flowchart-v2" },
  });

Deno.test("agent check: a source that reads is answered with its type and no problem", async () => {
  const { picturePorts, answers, asked } = ports(READS);
  await new AgentPictures(picturePorts).answer(checking("c1", "sequenceDiagram\n  A->>B: hi"));
  assertEquals(asked, ["sequenceDiagram\n  A->>B: hi"]);
  assertEquals(answers, [{
    request: "c1",
    image: null,
    check: { type: "Sequence diagram", problems: [] },
    refusal: null,
  }]);
});

Deno.test("agent check: a source Mermaid cannot read is answered with its problem, line and column", async () => {
  const problem = { message: "Expecting 'NODE'", line: 2, column: 9 };
  const { picturePorts, answers } = ports(() => Promise.resolve({ ok: false, problem }));
  await new AgentPictures(picturePorts).answer(checking("c1", "flowchart LR\n  a -->"));
  assertEquals(answers[0]?.check, { type: "Flowchart", problems: [problem] });
  // What is answered is what the wire carries.
  assert(check(IMAGE_ANSWER, answers[0]).ok);
  const placeless = { message: "Unknown diagram", line: null, column: null };
  const bare = ports(() => Promise.resolve({ ok: false, problem: placeless }));
  await new AgentPictures(bare.picturePorts).answer(checking("c2", "nonsense"));
  assertEquals(bare.answers[0]?.check, { type: "Mermaid diagram", problems: [placeless] });
});

Deno.test("agent check: a request with no source, or a window that cannot draw, answers invalid", async () => {
  const { picturePorts, answers, asked } = ports(READS);
  await new AgentPictures(picturePorts).answer(checking("c1"));
  // A window whose ports cannot draw a source at all.
  const bare = ports(READS);
  const cannot: PicturePorts = {
    source: picturePorts.source,
    paint: picturePorts.paint,
    answer: bare.picturePorts.answer,
  };
  await new AgentPictures(cannot).answer(checking("c2", "pie"));
  assertEquals(asked, []);
  for (const refused of [answers[0], bare.answers[0]]) {
    assertEquals(refused?.refusal?.code, "invalid");
    assertEquals(refused?.check, undefined);
  }
});

Deno.test("agent check: a renderer that cannot run is refused invalid and the watchdog hears it", async () => {
  const broken = ports(() => Promise.reject(new IOError({ message: "no library", part: "page" })));
  const heard = await reported(() =>
    new AgentPictures(broken.picturePorts).answer(checking("c1", "pie"))
  );
  assertEquals(broken.answers.length, 1);
  assertEquals(broken.answers[0]?.refusal?.code, "invalid");
  assertEquals(heard.length, 1);
});

Deno.test("hostile: prototype words as source are text, and a request sent again is answered once", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const { picturePorts, answers } = ports(READS);
      await new AgentPictures(picturePorts).answer(checking("c1", word));
      assertEquals(answers[0]?.check?.problems, [], word);
    }
  });
  const { picturePorts, answers, asked } = ports(READS);
  const pictures = new AgentPictures(picturePorts);
  await pictures.answer(checking("c1", "pie"));
  await pictures.answer(checking("c1", "pie"));
  assertEquals([asked.length, answers.length], [1, 1]);
});

Deno.test("agent check: a picture request that names no block is answered missing, never painted (#1905)", async () => {
  const { picturePorts, answers } = ports(READS);
  const empty = {
    ...picturePorts,
    ready: () => Promise.resolve(true),
    source: () => ({ blocks: [], paths: [], theme: FALLBACK_THEME }),
  };
  await new AgentPictures(empty).answer({ request: "p1", board: BOARD, blocks: [], scale: 2 });
  assertEquals(answers[0]?.refusal?.code, "missing");
});
