/**
 * @module
 *
 * The `notorious/no-type-assertions` lint rule (ADR-0075): a `.tsx` file holds no type
 * assertion (`value as Shape`) other than `as const`, and no non-null assertion (`value!`).
 * The older `<Shape>value` cannot be written in a `.tsx` file, where it opens an element.
 *
 * The rule reads Deno's syntax tree, so the text of a component ("Save as PDF") is never taken
 * for code; that is why the style check's scanner reads `.tsx` files for rule-switching
 * comments only (ADR-0044). `.ts` files stay with the style check, which carries the allowance
 * list for files written before the rule. A comment that switches this rule off is itself
 * refused by the style check.
 */

/**
 * The rule's name inside the plugin; deno lint reports it as `notorious/no-type-assertions`.
 */
export const RULE_NAME = "no-type-assertions";

/**
 * What the rule says for each kind of assertion, with what to write instead.
 */
export const MESSAGES = Object.freeze({
  cast: "a type assertion tells the compiler a shape it never checked; read the value " +
    "through a schema, narrow it with a check, or type the value where it is made",
  nonNull: "a non-null assertion claims a value is there; check for the missing value " +
    "and handle it",
});

/**
 * Whether a file is one the rule reads: a `.tsx` file, whatever the case of its extension.
 */
export function readsFile(filename: string): boolean {
  return filename.toLowerCase().endsWith(".tsx");
}

/**
 * Whether a type annotation is the `const` of `as const`, which asserts nothing and only keeps
 * a literal's own type.
 */
export function isConstType(type: Deno.lint.TypeNode): boolean {
  return type.type === "TSTypeReference" && type.typeName.type === "Identifier" &&
    type.typeName.name === "const";
}

/**
 * The rule: each assertion in a `.tsx` file is reported where it stands.
 */
const noTypeAssertions: Deno.lint.Rule = {
  create(context) {
    if (!readsFile(context.filename)) return {};
    return {
      TSAsExpression(node) {
        if (!isConstType(node.typeAnnotation)) context.report({ node, message: MESSAGES.cast });
      },
      TSNonNullExpression(node) {
        context.report({ node, message: MESSAGES.nonNull });
      },
    };
  },
};

/**
 * The repository's own lint plugin, listed in `deno.json` so `deno lint`, and with it
 * `deno task verify`, runs its rules on every file.
 */
const plugin: Deno.lint.Plugin = {
  name: "notorious",
  rules: { [RULE_NAME]: noTypeAssertions },
};

export default plugin;
