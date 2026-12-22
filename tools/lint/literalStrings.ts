/**
 * @module
 *
 * The `notorious/no-literal-strings` rule (ADR-0272, #1057): the words the app shows come from the
 * message catalog, never from a string written into a component. The rule reads Deno's syntax
 * tree and reports each place a person-facing string is written as a literal:
 *
 * - the text of a JSX element (`<p>Save</p>`, `{"Save"}`);
 * - a JSX attribute that is read by a person (`title`, `label`, `aria-label`, `placeholder`,
 *   `alt` and the like) given a string, or a template with no placeholder or with some;
 * - a property that names words (`label`, `description`, `tooltip`, `hint`, `reason`...) given a
 *   string;
 * - a string passed to a function that shows it to a person: a toast (`notify`), a status line
 *   (`say`), a refusal (`refuse`), a label builder (`commandRow("Import…")`); see `SINKS`.
 *
 * A string counts as person-facing when it has a letter and either a space or a capital first
 * letter: `"Save as"` and `"Back"` do, `"arrow-left"`, `"md"` and `"board.rename"` do not. The
 * rule is not listed in `deno.json`: `tools/i18nGate.ts` runs it over the app's code and holds
 * the findings against a baseline of the strings that existed when the gate was added, which can
 * only shrink. A finding is reported with the string itself as its message, quoted as JSON.
 */

/**
 * The rule's name inside the plugin.
 */
export const RULE_NAME = "no-literal-strings";

/**
 * The name of the second rule: a date, number or list is written through the formatting module of
 * `@notorious/i18n` (`useFormats`, `formatsFor`), never with `Intl` or `toLocaleString` called
 * directly. Case mapping (`toLocaleLowerCase`) is not formatting and is not reported.
 */
export const FORMATTING_RULE_NAME = "no-direct-formatting";

/**
 * The methods that write a date, time or number in the device's language.
 */
export const LOCALE_METHODS: ReadonlySet<string> = new Set([
  "toLocaleString",
  "toLocaleDateString",
  "toLocaleTimeString",
]);

/**
 * JSX attributes a person reads or hears.
 */
export const READ_ATTRIBUTES: ReadonlySet<string> = new Set([
  "title",
  "label",
  "aria-label",
  "aria-description",
  "aria-roledescription",
  "aria-valuetext",
  "placeholder",
  "alt",
  "description",
  "tooltip",
  "hint",
  "caption",
  "subtitle",
  "heading",
  "emptyText",
]);

/**
 * Object properties that name words a person reads.
 */
export const READ_PROPERTIES: ReadonlySet<string> = new Set([
  "label",
  "description",
  "placeholder",
  "tooltip",
  "hint",
  "reason",
  "caption",
  "subtitle",
  "heading",
  "title",
  "ariaLabel",
  "message",
  "text",
  "summary",
]);

/**
 * Functions that show a string argument to a person: the board's toast and status line, the
 * refusals of the fields that read text, and the builders of menu rows and toolbar choices. A call
 * is matched by the name it is called by (`say(...)`, `host.say(...)`, `this.refuse(...)`), so a
 * function with the same name that does not show its argument would be reported too; give it
 * another name. Errors are not here: an error's message (`new FormatError({ message })`) is as
 * often for a log or an agent as for a person, so the gate cannot tell them apart; the screens
 * that show one pass it through `say` or `fail`, which the gate reads.
 */
export const SINKS: ReadonlySet<string> = new Set([
  "say",
  "notify",
  "notifyExported",
  "refuse",
  "announce",
  "fail",
  "setSaid",
  "commandRow",
  "row",
  "alignChoice",
  "styleChoice",
  "distributeChoice",
  "layoutChoice",
  "titleField",
  "bodyField",
  "stampRow",
  "warningFor",
  "closeWarning",
]);

/**
 * The name a call is made by: `say` for `say(...)`, `host.say(...)` and `this.say(...)`; nothing
 * for a computed member or any other callee.
 */
export function calleeName(callee: Deno.lint.Node): string | undefined {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type !== "MemberExpression" || callee.computed) return undefined;
  return callee.property.type === "Identifier" ? callee.property.name : undefined;
}

/**
 * Whether a file is one the rule reads: TypeScript under `packages/app/src/` or a plugin package's
 * `src/` (`packages/plugin-timers/src/`, ADR-0364), except the catalog itself and anything that is
 * a test or a story.
 */
export function readsFile(filename: string): boolean {
  const path = filename.replaceAll("\\", "/");
  if (/(?:^|\/)packages\/plugin-[a-z][a-z0-9-]*\/src\/.*\.tsx?$/i.test(path)) return true;
  const at = path.indexOf("packages/app/src/");
  if (at === -1 || !/\.tsx?$/i.test(path)) return false;
  const inside = path.slice(at + "packages/app/src/".length);
  return !inside.startsWith("messages/");
}

/**
 * Names that are the same in every language and so are written as they are.
 */
export const BRAND_NAMES: ReadonlySet<string> = new Set(["Notorious"]);

/**
 * Whether a piece of text is person-facing: it has a letter, and a space or a capital first
 * letter. The text of a template has `{}` where its placeholders were.
 */
export function isPersonFacing(text: string): boolean {
  const trimmed = text.trim();
  if (!/\p{L}/u.test(trimmed) || BRAND_NAMES.has(trimmed)) return false;
  return /\s/.test(trimmed) || /^\p{Lu}/u.test(trimmed);
}

/**
 * The strings an expression writes literally: a string, a template (its placeholders as `{}`),
 * and either branch of a condition or side of `&&`, `||` and `??`.
 */
export function literalsOf(node: unknown): string[] {
  if (typeof node !== "object" || node === null) return [];
  const type: unknown = Reflect.get(node, "type");
  if (type === "Literal") {
    const value: unknown = Reflect.get(node, "value");
    return typeof value === "string" ? [value] : [];
  }
  if (type === "TemplateLiteral") {
    const text = templateText(node);
    return text === "" ? [] : [text];
  }
  if (type === "JSXExpressionContainer") return literalsOf(Reflect.get(node, "expression"));
  if (type === "ConditionalExpression") {
    return [
      ...literalsOf(Reflect.get(node, "consequent")),
      ...literalsOf(Reflect.get(node, "alternate")),
    ];
  }
  if (type === "BinaryExpression" && Reflect.get(node, "operator") === "+") {
    // "Held by " + name: the literal side is the words, whichever side it stands on.
    return [...literalsOf(Reflect.get(node, "left")), ...literalsOf(Reflect.get(node, "right"))];
  }
  if (type === "LogicalExpression") {
    return [...literalsOf(Reflect.get(node, "left")), ...literalsOf(Reflect.get(node, "right"))];
  }
  return [];
}

function templateText(node: object): string {
  const quasis: unknown = Reflect.get(node, "quasis");
  if (!Array.isArray(quasis)) return "";
  return quasis.map((quasi) => {
    const cooked: unknown = typeof quasi === "object" && quasi !== null
      ? Reflect.get(quasi, "cooked") ?? Reflect.get(quasi, "raw")
      : undefined;
    return typeof cooked === "string" ? cooked : "";
  }).join("{}");
}

function propertyName(key: Deno.lint.Node): string | undefined {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return undefined;
}

function attributeName(name: Deno.lint.Node): string | undefined {
  return name.type === "JSXIdentifier" ? name.name : undefined;
}

/**
 * True when `object` is the options an error is made with (`new FormatError({ message })`): an
 * error's message is as often for the log or an agent as for a person, as a plain
 * `new Error(...)`'s was, so the gate cannot tell; a screen that shows one says it through `say`
 * or `fail`, which the gate reads.
 */
function isErrorOptions(object: Deno.lint.Node): boolean {
  if (object.type !== "ObjectExpression") return false;
  const made = object.parent;
  return made.type === "NewExpression" && made.callee.type === "Identifier" &&
    /Error$/.test(made.callee.name);
}

/**
 * The message a finding carries: the string, quoted.
 */
export function findingMessage(text: string): string {
  return JSON.stringify(text);
}

/**
 * The rule: each person-facing literal is reported where it stands.
 */
const noLiteralStrings: Deno.lint.Rule = {
  create(context) {
    if (!readsFile(context.filename)) return {};
    const report = (node: Deno.lint.Node, texts: readonly string[]) => {
      for (const text of texts) {
        if (isPersonFacing(text)) context.report({ node, message: findingMessage(text) });
      }
    };
    // One visitor for each place a string is written for a person: element text, an attribute,
    // a call to a function that shows its argument, and a property that names words.
    return {
      JSXText(node) {
        report(node, [node.value]);
      },
      JSXExpressionContainer(node) {
        if (node.parent.type !== "JSXAttribute") report(node, literalsOf(node));
      },
      JSXAttribute(node) {
        const name = attributeName(node.name);
        if (name !== undefined && READ_ATTRIBUTES.has(name)) report(node, literalsOf(node.value));
      },
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name === undefined || !SINKS.has(name)) return;
        for (const argument of node.arguments) report(node, literalsOf(argument));
      },
      Property(node) {
        const name = propertyName(node.key);
        if (name === undefined || !READ_PROPERTIES.has(name)) return;
        if (name === "message" && isErrorOptions(node.parent)) return;
        report(node, literalsOf(node.value));
      },
    };
  },
};

/**
 * What a finding of the formatting rule says: the method or the `Intl` member, quoted.
 */
function formattingFinding(node: Deno.lint.Node): string | undefined {
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
    const name = calleeName(node.callee);
    return name !== undefined && LOCALE_METHODS.has(name) ? name : undefined;
  }
  if (node.type === "MemberExpression" && node.object.type === "Identifier") {
    return node.object.name === "Intl" ? "Intl" : undefined;
  }
  return undefined;
}

/**
 * The second rule: dates, times and numbers are formatted by the one module, never by a direct
 * call that follows the device's language on its own.
 */
const noDirectFormatting: Deno.lint.Rule = {
  create(context) {
    if (!readsFile(context.filename)) return {};
    const report = (node: Deno.lint.Node) => {
      const found = formattingFinding(node);
      if (found !== undefined) context.report({ node, message: JSON.stringify(found) });
    };
    return { CallExpression: report, MemberExpression: report };
  },
};

/**
 * The rules as a plugin, for `Deno.lint.runPlugin`.
 */
const plugin: Deno.lint.Plugin = {
  name: "notorious",
  rules: { [RULE_NAME]: noLiteralStrings, [FORMATTING_RULE_NAME]: noDirectFormatting },
};

export default plugin;
