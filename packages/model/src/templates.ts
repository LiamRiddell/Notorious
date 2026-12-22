/**
 * @module
 * How the vault tree keeps the vault's templates (#228, ADR-0232). They live in the tree
 * document's `templates` root map, one map per template id holding `name`, `description`,
 * `fragment` (the blob of its blocks), `preview` (the blob of its picture, when it has one) and
 * `blocks` (how many it holds). Each template is its own map, so two devices saving templates at
 * once both keep theirs, and a rename on one device and a removal on another resolve as any map
 * does. Read item by item, an entry that is not a template reads as none, and an id such as
 * `__proto__` stays an ordinary key. They are listed by name, then by id, so every replica lists
 * them alike; past MAX_TEMPLATES only the first are listed.
 */
import { LoroMap } from "loro-crdt";
import {
  MAX_TEMPLATES,
  TEMPLATE,
  type Template,
  TEMPLATE_FRAGMENT_BLOB,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The name of the tree document's root map that holds the vault's templates.
 */
export const TEMPLATES_ROOT = "templates";

/**
 * One template as the tree stores it: what travels, and the blob holding its fragment.
 */
export interface StoredTemplate extends Template {
  readonly fragment: string;
}

/**
 * One stored template, read leniently: an entry that is not a map holding a name, a description,
 * a count of blocks and a fragment blob reads as none; a preview that is no PNG blob reads as none.
 */
export function readTemplate(id: string, value: unknown): StoredTemplate | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const preview: unknown = value.get("preview");
  const read = check(TEMPLATE, {
    id,
    name: value.get("name"),
    description: value.get("description") ?? "",
    blocks: value.get("blocks"),
    ...(typeof preview === "string" ? { preview } : {}),
  });
  const fragment = check(TEMPLATE_FRAGMENT_BLOB, value.get("fragment"));
  if (!fragment.ok) return undefined;
  if (read.ok) return { ...read.value, fragment: fragment.value };
  // A preview that does not read is left out rather than losing the template.
  const bare = check(TEMPLATE, {
    id,
    name: value.get("name"),
    description: value.get("description") ?? "",
    blocks: value.get("blocks"),
  });
  return bare.ok ? { ...bare.value, fragment: fragment.value } : undefined;
}

/**
 * Orders templates by name, as a person reads them, then by id, so every replica lists them alike.
 */
export function byTemplateName(first: Template, second: Template): number {
  const named = first.name.localeCompare(second.name, "en", { sensitivity: "base" });
  if (named !== 0) return named;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * Every template a `templates` root map holds, checked, by name, the first MAX_TEMPLATES of them.
 */
export function readTemplates(root: LoroMap | null): StoredTemplate[] {
  const templates: StoredTemplate[] = [];
  for (const id of root?.keys() ?? []) {
    const template = readTemplate(id, root?.get(id));
    if (template !== undefined) templates.push(template);
  }
  return templates.sort(byTemplateName).slice(0, MAX_TEMPLATES);
}
