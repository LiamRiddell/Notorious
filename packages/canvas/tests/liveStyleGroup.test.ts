/**
 * @module
 * Tests for the group of live styles (../src/liveStyle.ts, #1103): many elements moved by rules
 * of one stylesheet, never by their `style` attribute.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { LIVE_GROUP_ID_PREFIX, type LiveGrouped, liveStyleGroup } from "../src/liveStyle.ts";

/**
 * The declarations of a stand-in rule, written the way a page's rule takes them.
 */
class StandInDeclarations {
  constructor(
    readonly declarations: Map<string, string>,
    readonly priorities: Map<string, string>,
    readonly onClear: () => void,
  ) {}

  setProperty(name: string, value: string, priority = ""): void {
    this.declarations.set(name, value);
    this.priorities.set(name, priority);
  }

  // Writing the whole text empties the rule, as the group does when it lets a rule go.
  get cssText(): string {
    return "";
  }

  set cssText(_text: string) {
    this.declarations.clear();
    this.priorities.clear();
    this.onClear();
  }
}

/**
 * A rule of a stand-in stylesheet: what was written to it, and with what priority.
 */
class StandInRule {
  readonly declarations = new Map<string, string>();
  readonly priorities = new Map<string, string>();
  cleared = 0;
  readonly style = new StandInDeclarations(
    this.declarations,
    this.priorities,
    () => this.cleared++,
  );

  constructor(readonly selector: string) {}
}

/**
 * A stand-in stylesheet whose rules are stand-in rules.
 */
class StandInSheet {
  readonly cssRules: StandInRule[] = [];
  insertRule(selector: string, index: number): number {
    this.cssRules.splice(index, 0, new StandInRule(selector.replace(/ \{\}$/, "")));
    return index;
  }
}

/**
 * A stand-in document that adopts stylesheets.
 */
class StandInDocument {
  adoptedStyleSheets: StandInSheet[] = [];
}

/**
 * Runs `run` with the page's stylesheet classes standing in, and puts the globals back.
 */
function withStandIns(run: () => void): void {
  const names = ["CSSStyleSheet", "CSSStyleRule", "Document"];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  Reflect.set(globalThis, "CSSStyleSheet", StandInSheet);
  Reflect.set(globalThis, "CSSStyleRule", StandInRule);
  Reflect.set(globalThis, "Document", StandInDocument);
  try {
    run();
  } finally {
    for (const [name, had, value] of saved) {
      if (had) Reflect.set(globalThis, name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * An element of the stand-in page: its own style, its attributes, and its document.
 */
function element(document: unknown, id = ""): LiveGrouped & {
  readonly attributes: Map<string, string>;
  readonly own: { transform: string; setProperty(name: string, value: string): void };
} {
  const attributes = new Map<string, string>();
  const own = { transform: "", setProperty: (_name: string, _value: string) => {} };
  if (id !== "") attributes.set("id", id);
  return {
    attributes,
    own,
    style: own,
    get id() {
      return attributes.get("id") ?? "";
    },
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: (name) => void attributes.delete(name),
    ownerDocument: document,
  };
}

Deno.test("live style group: a page that cannot adopt stylesheets has none", () => {
  assertEquals(liveStyleGroup(new StandInDocument()), null);
  withStandIns(() => {
    for (const hostile of [null, undefined, 0, "document", {}, [], Object.create(null)]) {
      assertEquals(liveStyleGroup(hostile), null);
    }
  });
});

Deno.test("live style group: one group and one adopted sheet per document", () => {
  withStandIns(() => {
    const document = new StandInDocument();
    const group = liveStyleGroup(document);
    assert(group !== null);
    assert(liveStyleGroup(document) === group);
    assert(liveStyleGroup(new StandInDocument()) !== group);
    assertEquals(document.adoptedStyleSheets.length, 0, "nothing adopted before a style is asked");
    group.styleFor(element(document));
    group.styleFor(element(document));
    assertEquals(document.adoptedStyleSheets.length, 1);
  });
});

Deno.test("live style group: each element is named by an id and written by its own rule, important", () => {
  withStandIns(() => {
    const document = new StandInDocument();
    const group = liveStyleGroup(document);
    assert(group !== null);
    const one = element(document);
    const other = element(document);
    const first = group.styleFor(one);
    const second = group.styleFor(other);
    first.style.setProperty("transform", "translate(1px, 2px)");
    second.style.setProperty("transform", "translate(3px, 4px)");
    const idOne = one.attributes.get("id");
    const idOther = other.attributes.get("id");
    assert(idOne?.startsWith(LIVE_GROUP_ID_PREFIX));
    assert(idOne !== idOther);
    const rules = document.adoptedStyleSheets[0]?.cssRules ?? [];
    assertEquals(rules.map((rule) => rule.selector), [`#${idOne}`, `#${idOther}`]);
    assertEquals(rules[0]?.declarations.get("transform"), "translate(1px, 2px)");
    assertEquals(rules[1]?.declarations.get("transform"), "translate(3px, 4px)");
    assertEquals(rules[0]?.priorities.get("transform"), "important");
    // The elements' own style is not touched.
    assertEquals([one.own.transform, other.own.transform], ["", ""]);
  });
});

Deno.test("live style group: a released rule is emptied and its id given back to the next element", () => {
  withStandIns(() => {
    const document = new StandInDocument();
    const group = liveStyleGroup(document);
    assert(group !== null);
    const gone = element(document);
    const style = group.styleFor(gone);
    style.style.setProperty("transform", "scale(2)");
    const id = gone.attributes.get("id");
    style.release();
    style.release();
    assertFalse(gone.attributes.has("id"), "the element no longer names the rule");
    const rules = document.adoptedStyleSheets[0]?.cssRules ?? [];
    assertEquals([rules[0]?.declarations.size, rules[0]?.cleared], [0, 1]);
    const next = element(document);
    group.styleFor(next);
    assertEquals(next.attributes.get("id"), id);
    assertEquals(rules.length, 1, "the rule is reused, the sheet does not grow");
  });
});

Deno.test("live style group: an element with an id of its own, or a sheet that fails, is styled directly", () => {
  withStandIns(() => {
    const document = new StandInDocument();
    const group = liveStyleGroup(document);
    assert(group !== null);
    const named = element(document, "mine");
    group.styleFor(named).style.setProperty("transform", "none");
    assertEquals([named.own.transform, named.attributes.get("id")], ["none", "mine"]);
    assertEquals(document.adoptedStyleSheets.length, 0);
    // A page that refuses a rule (a strict content security policy) draws the element itself.
    const refusing = new StandInDocument();
    const insert = StandInSheet.prototype.insertRule;
    StandInSheet.prototype.insertRule = () => {
      throw new DOMException("refused", "NotAllowedError");
    };
    try {
      const refused = element(refusing);
      liveStyleGroup(refusing)?.styleFor(refused).style.setProperty("transform", "none");
      assertEquals(refused.own.transform, "none");
      assertFalse(refused.attributes.has("id"));
    } finally {
      StandInSheet.prototype.insertRule = insert;
    }
  });
});

Deno.test("live style group: hostile values are written as given, never run", () => {
  withStandIns(() => {
    const document = new StandInDocument();
    const group = liveStyleGroup(document);
    assert(group !== null);
    const style = group.styleFor(element(document));
    for (const text of TEXT_EDGES) style.style.setProperty("transform", text);
    const rules = document.adoptedStyleSheets[0]?.cssRules ?? [];
    assertEquals(rules[0]?.declarations.get("transform"), TEXT_EDGES.at(-1));
    assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "transform"), false);
  });
});
