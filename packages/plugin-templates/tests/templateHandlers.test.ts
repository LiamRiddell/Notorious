/**
 * @module
 * The templates plugin's handlers and board part (#223, #228, ADR-0380): Save as template opens on
 * the blocks named or the selection, named from the first block, and says what to do with nothing
 * selected; Templates opens the list; Place reads the template from the vault and pastes it; the
 * presets run the style panel's steps only with something selected. Hostile: inputs out of shape
 * refused before anything runs, prototype words as ids, a template the vault no longer holds, a
 * board with no templates part, a host that cannot reach the vault, and a board that closes with
 * its dialogs open.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { MAX_LOCK_BLOCKS } from "@notorious/protocol";
import { read } from "@notorious/validation";
import { type BoardPartHost, PageCommandError, type PluginPort } from "@notorious/app/plugin";
import { TEMPLATE_HANDLERS } from "../src/templateHandlers.ts";
import {
  SELECT_TO_SAVE_TEMPLATE,
  TEMPLATE_UNREAD,
  TemplatesBoardPart,
} from "../src/templatesBoardPart.ts";
import { ShownTemplatesStore } from "../src/templateShown.ts";
import { pluginPortStandIn } from "#plugin-port";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * What a fake board says, reads and pastes, and the template fragment its vault answers.
 */
interface Recorded {
  readonly said: string[];
  readonly requested: string[];
  readonly pasted: unknown[];
}

/**
 * A host for board `BOARD` with `selection` selected, whose vault answers `fragment` for every
 * template, or refuses when it is null; `vault` false leaves out the ways to reach the vault.
 */
function hostOf(
  selection: readonly string[],
  fragment: string | null,
  vault = true,
): { readonly host: BoardPartHost; readonly recorded: Recorded } {
  const recorded: Recorded = { said: [], requested: [], pasted: [] };
  // The board's own parts: it reads its selection and first block's text, and says what it says.
  const host: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Ana" }),
    board: () => BOARD,
    blocks: () => [],
    selection: () => selection,
    say: (message) => void recorded.said.push(messageText(message)),
    call: () => new Promise<never>(() => {}),
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
    blockText: (id) => id === "f1" ? { title: "Week one", text: "" } : undefined,
  };
  // The ways to reach the vault, which record each read and paste.
  if (!vault) return { host, recorded };
  return {
    recorded,
    host: {
      ...host,
      request: (command, input, answer) => {
        recorded.requested.push(`${command} ${JSON.stringify(input)}`);
        if (fragment === null) return Promise.reject(new PageCommandError("No such template"));
        return Promise.resolve(read(answer, { fragment }, "answer"));
      },
      paste: (pasted) => {
        recorded.pasted.push(pasted);
        return Promise.resolve();
      },
    },
  };
}

/**
 * A port whose board keeps `part`, with `selection` selected, recording the preset steps.
 */
function portOf(
  part: TemplatesBoardPart | undefined,
  selection: readonly string[] = [],
): { readonly port: PluginPort; readonly log: string[] } {
  const log: string[] = [];
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "templates" ? part : undefined,
    savePreset: () => (log.push("save preset"), true),
    applyPreset: (id) => (log.push(`apply preset ${id}`), true),
    selection,
    // Edits to the selection that change nothing: no templates handler edits the selection.
    selectionEdits: {
      unlocked: () => ({ free: [], locked: 0 }),
      changeable: () => [],
      write: () => Promise.resolve(null),
      lockedHint: () => "",
    },
  });
  return { port, log };
}

/**
 * Runs handler `name` as the page's runner does.
 */
function run(name: string, input: unknown, port: PluginPort): void {
  TEMPLATE_HANDLERS[name]?.run(input, port);
}

Deno.test("save template open: the blocks named, or the selection, named from the first", () => {
  const shown = new ShownTemplatesStore();
  const { host } = hostOf(["n2"], "[]");
  const part = new TemplatesBoardPart(host, shown);
  const { port } = portOf(part);
  run("app.save_template.open", {}, port);
  assertEquals(shown.shown?.save, { blocks: ["n2"], name: "Template" });
  run("app.save_template.open", { blocks: ["f1", "n2"] }, port);
  assertEquals(shown.shown?.save, { blocks: ["f1", "n2"], name: "Week one" });
  assertEquals(shown.shown?.list, false);
});

Deno.test("save template open: with nothing selected it says so and opens nothing", () => {
  const shown = new ShownTemplatesStore();
  const { host, recorded } = hostOf([], "[]");
  run("app.save_template.open", {}, portOf(new TemplatesBoardPart(host, shown)).port);
  assertEquals(recorded.said, [SELECT_TO_SAVE_TEMPLATE]);
  assertEquals(shown.shown, null);
});

Deno.test("save template open: hostile: blocks out of shape are refused before anything opens", () => {
  const shown = new ShownTemplatesStore();
  const { port } = portOf(new TemplatesBoardPart(hostOf(["b1"], "[]").host, shown));
  const many = Array.from({ length: MAX_LOCK_BLOCKS + 1 }, (_, at) => `b${at}`);
  const bad = [
    { blocks: [] },
    { blocks: ["a", "a"] },
    { blocks: "f1" },
    { blocks: [""] },
    { blocks: ["../a"] },
    { blocks: ["x".repeat(65)] },
    { blocks: many },
  ];
  for (const input of bad) {
    assertThrows(() => run("app.save_template.open", input, port), InputError, undefined);
  }
  assertEquals(shown.shown, null);
});

Deno.test("templates: the list opens beside the save dialog, and closes with its board", () => {
  const shown = new ShownTemplatesStore();
  const { host } = hostOf(["b1"], "[]");
  const part = new TemplatesBoardPart(host, shown);
  const other = new TemplatesBoardPart(host, shown);
  run("app.templates.open", {}, portOf(part).port);
  assertEquals(shown.shown?.list, true);
  run("app.save_template.open", {}, portOf(part).port);
  assertEquals([shown.shown?.list, shown.shown?.save?.blocks], [true, ["b1"]]);
  // Another board closing leaves these open; this one closing closes both.
  other.close();
  assertEquals(shown.shown?.list, true);
  part.close();
  assertEquals(shown.shown, null);
});

Deno.test("templates: a template is placed by its id, read from the vault and pasted", async () => {
  const { host, recorded } = hostOf([], '{"version":1,"blocks":[]}');
  await new TemplatesBoardPart(host, new ShownTemplatesStore()).place("t1");
  assertEquals(recorded.requested, ['vault.template.read {"template":"t1"}']);
  assertEquals(recorded.pasted, [{ version: 1, blocks: [] }]);
  assertEquals(recorded.said, []);
});

Deno.test("templates: hostile: one the vault refuses, or a host with no vault, is said", async () => {
  const gone = hostOf([], null);
  await new TemplatesBoardPart(gone.host, new ShownTemplatesStore()).place("t1");
  assertEquals([gone.recorded.said, gone.recorded.pasted], [["No such template"], []]);
  const broken = hostOf([], "{not json");
  await new TemplatesBoardPart(broken.host, new ShownTemplatesStore()).place("t1");
  assertEquals(broken.recorded.pasted, []);
  assertEquals(broken.recorded.said.length, 1);
  const none = hostOf([], "[]", false);
  await new TemplatesBoardPart(none.host, new ShownTemplatesStore()).place("t1");
  assertEquals(none.recorded.said, [TEMPLATE_UNREAD]);
});

Deno.test("templates: hostile: ids out of shape are refused before anything runs", async () => {
  const { host, recorded } = hostOf([], "[]");
  const { port } = portOf(new TemplatesBoardPart(host, new ShownTemplatesStore()));
  const bad = [{}, { template: "" }, { template: "../t" }, { template: 7 }, {
    template: "x".repeat(65),
  }];
  for (const input of bad) {
    assertThrows(() => run("app.template.place", input, port), InputError, undefined);
  }
  assertEquals(recorded.requested, []);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]{1,64}$/.test(one))) {
      run("app.template.place", { template: word }, port);
    }
  });
  assertEquals(recorded.requested.includes('vault.template.read {"template":"__proto__"}'), true);
});

Deno.test("templates: a board with no templates part refuses, naming the command", () => {
  const { port } = portOf(undefined);
  for (const name of ["app.save_template.open", "app.templates.open", "app.template.place"]) {
    const input = name === "app.template.place" ? { template: "t1" } : {};
    assertThrows(() => run(name, input, port), PageCommandError, `${name}: this board has no`);
  }
});

Deno.test("presets: saved and applied through the style steps, only with something selected", () => {
  const { port, log } = portOf(undefined, ["b1"]);
  run("app.selection.save_style_preset", {}, port);
  run("app.selection.apply_style_preset", { id: "calm" }, port);
  assertEquals(log, ["save preset", "apply preset calm"]);
  const save = TEMPLATE_HANDLERS["app.selection.save_style_preset"];
  assertEquals(save?.available?.({}, port), true);
  assertEquals(save?.available?.({}, portOf(undefined).port), false);
  assertThrows(
    () => run("app.selection.apply_style_preset", { id: "../x" }, port),
    InputError,
    undefined,
  );
  assertEquals(log.length, 2);
});

Deno.test("templates: placed at a drop point, the part hands the point to the board's paste (#3431)", async () => {
  const { host, recorded } = hostOf([], '{"version":1,"blocks":[]}');
  const starts: unknown[] = [];
  const part = new TemplatesBoardPart({
    ...host,
    paste: (fragment, start) => {
      starts.push(start);
      return host.paste?.(fragment) ?? Promise.resolve();
    },
  }, new ShownTemplatesStore());
  const { port } = portOf(part);
  run("app.template.place", { template: "t1", at: { x: 12.5, y: -40 } }, port);
  run("app.template.place", { template: "t1" }, port);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(starts, [{ x: 12.5, y: -40 }, undefined]);
  assertEquals(recorded.pasted.length, 2);
});

Deno.test("templates: hostile: a drop point out of shape is refused before the vault is read (#3431)", () => {
  const { host, recorded } = hostOf([], "[]");
  const { port } = portOf(new TemplatesBoardPart(host, new ShownTemplatesStore()));
  const bad = [
    { template: "t1", at: { x: Number.NaN, y: 0 } },
    { template: "t1", at: { x: 0, y: Number.POSITIVE_INFINITY } },
    { template: "t1", at: { x: 1e10, y: 0 } },
    { template: "t1", at: { x: 0 } },
    { template: "t1", at: [1, 2] },
    { template: "t1", at: "0,0" },
    { template: "t1", at: { x: "1", y: 2 } },
  ];
  for (const input of bad) {
    assertThrows(() => run("app.template.place", input, port), InputError, undefined);
  }
  assertEquals(recorded.requested, []);
});

Deno.test("templates: a template of 1,000 blocks is read once and pasted whole at the drop point (#3431)", async () => {
  const blocks = Array.from({ length: 1000 }, (_, at) => ({ id: `b${at}` }));
  const { host, recorded } = hostOf([], JSON.stringify({ version: 1, blocks }));
  await new TemplatesBoardPart(host, new ShownTemplatesStore()).place("big", { x: 0, y: 0 });
  assertEquals(recorded.requested.length, 1);
  assertEquals(recorded.pasted.length, 1);
});
