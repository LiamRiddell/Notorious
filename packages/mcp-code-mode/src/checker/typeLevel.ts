/**
 * @module
 * The refusal of type-level code (ADR-0413, security review H3): a script may annotate its
 * values, but it may not declare types of its own or compute with them. Type-level computation is
 * cheap to write and costly to check, and one checker serves every key, so a script that declares
 * a type alias, an interface, an enum, a namespace, anything `declare`d or a generic type
 * parameter, or writes a mapped, conditional, template literal, indexed access, `infer`, import or
 * intersection type, is refused from its syntax tree before the semantic check starts, and so is
 * one that writes more than MAX_TYPE_NODES types in all. Parsing is linear in the script's length;
 * a script's types come from the session's declarations.
 */
import { ignoreExpected } from "@notorious/validation/errors";
import ts from "typescript";
import type { CheckError } from "./typeCheck.ts";

/**
 * The code a refusal of our own carries in place of a TypeScript code.
 */
export const OWN_REFUSAL_CODE = 0;

/**
 * The most type annotations, counting each part of a type, one script may write. A script that
 * moves blocks and writes text annotates a few values; past this it is computing with types.
 */
export const MAX_TYPE_NODES = 1_000;

/**
 * The deepest a script's syntax tree may nest. The stripper and the isolate's parser recurse, so
 * a chain nested past this is refused here rather than running either out of stack.
 */
export const MAX_DEPTH = 500;

/**
 * The refusal of a script nested past what can be stripped.
 */
export const TOO_DEEP: CheckError = {
  line: 1,
  message: "the script nests too deeply to check; split it into smaller expressions",
  code: OWN_REFUSAL_CODE,
};

/**
 * What each refused kind of node is called in the refusal.
 */
const REFUSED_KINDS: ReadonlyMap<ts.SyntaxKind, string> = new Map([
  [ts.SyntaxKind.TypeAliasDeclaration, "a type alias"],
  [ts.SyntaxKind.InterfaceDeclaration, "an interface"],
  [ts.SyntaxKind.EnumDeclaration, "an enum"],
  [ts.SyntaxKind.ModuleDeclaration, "a namespace"],
  [ts.SyntaxKind.DeclareKeyword, "declare"],
  [ts.SyntaxKind.TypeParameter, "a generic type parameter"],
  [ts.SyntaxKind.MappedType, "a mapped type"],
  [ts.SyntaxKind.ConditionalType, "a conditional type"],
  [ts.SyntaxKind.TemplateLiteralType, "a template literal type"],
  [ts.SyntaxKind.IndexedAccessType, "an indexed access type"],
  [ts.SyntaxKind.InferType, "an infer type"],
  [ts.SyntaxKind.ImportType, "an import type"],
  [ts.SyntaxKind.IntersectionType, "an intersection type"],
]);

/**
 * The refusal of a script at `node`, saying what it used.
 */
function refusalAt(file: ts.SourceFile, node: ts.Node, what: string): CheckError {
  const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  return {
    line,
    message: `line ${line} uses ${what}; a script declares no types of its own, so annotate ` +
      "values with the board's types or leave them to inference",
    code: OWN_REFUSAL_CODE,
  };
}

/**
 * The first type-level construct in `source`, as the one error it is refused with, or null for a
 * script that only annotates. The tree is walked with a stack of its own, so a deeply nested
 * script cannot exhaust the call stack.
 */
export function typeLevelRefusal(source: string): CheckError | null {
  let file: ts.SourceFile;
  try {
    file = ts.createSourceFile("/script.ts", source, ts.ScriptTarget.ES2022, false);
  } catch (error) {
    // TypeScript's parser recurses; a script nested past the stack is refused, not checked.
    ignoreExpected(error, RangeError);
    return TOO_DEEP;
  }
  const pending: { readonly node: ts.Node; readonly depth: number }[] = [{ node: file, depth: 0 }];
  let first: ts.Node | null = null;
  const typeNodes: ts.Node[] = [];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) break;
    const { node, depth } = next;
    if (depth > MAX_DEPTH) return TOO_DEEP;
    if (REFUSED_KINDS.has(node.kind) && (first === null || node.pos < first.pos)) first = node;
    if (ts.isTypeNode(node)) typeNodes.push(node);
    ts.forEachChild(node, (child) => {
      pending.push({ node: child, depth: depth + 1 });
    }, (children) => {
      for (const child of children) pending.push({ node: child, depth: depth + 1 });
    });
  }
  if (first !== null) return refusalAt(file, first, REFUSED_KINDS.get(first.kind) ?? "a type");
  // The stack meets the nodes out of order, so the one past the budget is found by position.
  const pastBudget = typeNodes.sort((left, right) => left.pos - right.pos)[MAX_TYPE_NODES];
  if (pastBudget === undefined) return null;
  return refusalAt(file, pastBudget, `more than ${MAX_TYPE_NODES} type annotations`);
}
