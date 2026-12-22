/**
 * @module
 * The vault's templates as the core keeps them (#228, ADR-0232): blocks saved from a board to
 * place again on any board of the vault. Saving makes the fragment a copy makes from the board
 * as the core holds it, and asks the window showing the board for a picture of the blocks; the
 * vault's worker writes both as blobs and the template into the vault's tree. The person's
 * windows read the templates in the app snapshot (`vault.templates`); an agent is answered the
 * templates alone, never the app, which names the person's folders.
 *
 * ```mermaid
 * flowchart LR
 *   SAVE["vault.template.save"] --> FRAGMENT["The fragment of the blocks"]
 *   SAVE --> PICTURE["The window's picture, when it shows the board"]
 *   FRAGMENT --> THREAD["VaultThread: vault.template.add"]
 *   PICTURE --> THREAD
 *   THREAD --> TREE["The vault's tree: templates"]
 * ```
 */
import { logFailure } from "./failureLog.ts";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import type { Block, Connector, ExportTemplate } from "@notorious/model";
import {
  BUILT_IN_TEMPLATES,
  builtInTemplate,
  fragmentOf,
  plainFragmentSource,
} from "@notorious/model/fragment";
import type { Template } from "@notorious/protocol";
import { checkJson, ownField, unknownValue } from "@notorious/validation";
import type { VaultThread } from "./vaultThread.ts";

/**
 * The commands that change the vault's templates, answered with the templates as they now are.
 */
export const TEMPLATE_COMMANDS: ReadonlySet<string> = new Set([
  "vault.template.save",
  "vault.template.copy",
  "vault.template.rename",
  "vault.template.remove",
]);

/**
 * The blocks a template is saved from: the fragment of them as JSON text, and how many blocks it
 * holds, the frames' contents among them.
 */
export interface TemplateBlocks {
  readonly fragment: string;
  readonly blocks: number;
}

/**
 * The fragment of blocks `ids` of a board, as a template keeps it: each block named, everything
 * its frames hold and the connectors among them, named by no board, so placing it always puts it
 * where the person is looking. Throws the reason for blocks that cannot be saved: none named, one
 * the board does not hold, or too many.
 */
export function templateBlocks(
  blocks: readonly Block[],
  connectors: readonly Connector[],
  ids: readonly string[],
): TemplateBlocks {
  const made = fragmentOf(plainFragmentSource(blocks, connectors), ids, null);
  if (!made.ok) throw new ArgumentError({ message: made.message, context: { argument: "ids" } });
  return { fragment: JSON.stringify(made.fragment), blocks: made.fragment.blocks.length };
}

/**
 * The built-in templates a held feature keeps out beyond the examples (ADR-0549, ADR-0421): the
 * Mind map template while mind maps are held back, so an agent cannot place a map through it.
 * Listed, read and copied only while the feature is on.
 */
const HELD_BUILT_INS: ReadonlyMap<string, string> = new Map([[
  "builtin-mind-map",
  "connectors.mindMap",
]]);

/**
 * The feature that holds every built-in template back as an example (ADR-0564).
 */
const EXAMPLES_FEATURE = "templates.examples";

/**
 * Whether a held feature keeps built-in template `template` out, as `featureIsOn` says: every
 * built-in while the examples are held, and the Mind map one while mind maps are. A name that is
 * no built-in's is never held here; the vault answers it.
 */
function builtInIsHeld(template: string, featureIsOn: (feature: string) => boolean): boolean {
  if (builtInTemplate(template) === undefined) return false;
  if (!featureIsOn(EXAMPLES_FEATURE)) return true;
  const feature = HELD_BUILT_INS.get(template);
  return feature !== undefined && !featureIsOn(feature);
}

/**
 * The refusal for a built-in template a held feature keeps out: `feature.unreleased`, in calm words.
 */
function heldTemplateRefusal(): InvalidOperationError {
  return new InvalidOperationError({
    code: "feature.unreleased",
    message: "That template is coming in a later release.",
    context: { what: "template" },
  });
}

/**
 * A template's fragment as the JSON text a paste takes: a built-in's from the app (ADR-0242), any
 * other read from the vault.
 */
export async function readAnyTemplate(
  thread: Pick<VaultThread, "readTemplate">,
  template: string,
  featureIsOn: (feature: string) => boolean = () => true,
): Promise<string> {
  if (builtInIsHeld(template, featureIsOn)) throw heldTemplateRefusal();
  const built = builtInTemplate(template);
  return built === undefined ? await thread.readTemplate(template) : JSON.stringify(built.fragment);
}

/**
 * What `vault.template.list` answers: the vault's templates by name, and the built-in starter
 * templates, each without its blocks (read one with `vault.template.read`).
 */
export interface TemplateList {
  readonly templates: readonly Template[];
  readonly builtIn: readonly Template[];
}

/**
 * The templates a board can place, for `vault.template.list`: `thread`'s vault's own, and the
 * built-in ones as the Templates list shows them, in its order. A built-in is described by its
 * id, name, description and block count alone; its fragment stays out of the answer.
 */
export function listTemplates(
  thread: Pick<VaultThread, "templates">,
  featureIsOn: (feature: string) => boolean = () => true,
): TemplateList {
  return {
    templates: thread.templates,
    builtIn: BUILT_IN_TEMPLATES.filter((built) => !builtInIsHeld(built.id, featureIsOn)).map((
      built,
    ) => ({
      id: built.id,
      name: built.name,
      description: built.description,
      blocks: built.blocks,
    })),
  };
}

/**
 * Saves a copy of built-in template `template` into `thread`'s vault under `newId()`, named
 * `name` or the built-in's own name, and answers the templates as they now are. Refused for an
 * id that names no built-in template.
 */
export function copyBuiltInTemplate(
  thread: Pick<VaultThread, "addTemplate">,
  template: string,
  name: string | null,
  newId: () => string,
  featureIsOn: (feature: string) => boolean = () => true,
): Promise<readonly Template[]> {
  if (builtInIsHeld(template, featureIsOn)) return Promise.reject(heldTemplateRefusal());
  const built = builtInTemplate(template);
  if (built === undefined) {
    return Promise.reject(
      new NotFoundError({
        message: "only a built-in template is copied to My templates",
        context: { what: "template" },
      }),
    );
  }
  return thread.addTemplate(
    newId(),
    name ?? built.name,
    built.description,
    built.blocks,
    JSON.stringify(built.fragment),
    null,
  );
}

/**
 * Runs a rename or a removal of a template on `thread`'s vault, with `input` already read through
 * the command's schema, and answers the templates as they now are.
 */
export function runTemplateChange(
  thread: VaultThread,
  name: string,
  input: unknown,
): Promise<readonly Template[]> {
  const given = (key: string) => {
    const value = ownField(input, key);
    return typeof value === "string" ? value : null;
  };
  const template = given("template") ?? "";
  switch (name) {
    case "vault.template.rename":
      return thread.renameTemplate(template, given("name") ?? "", given("description"));
    case "vault.template.remove":
      return thread.removeTemplate(template);
    default:
      return Promise.reject(
        new NotFoundError({
          message: `${name.slice(0, 64)} is not a template change`,
          context: { what: "command" },
        }),
      );
  }
}

/**
 * The vault's templates as its export writes them (#228), each with its fragment read back from
 * its blob; one whose blob cannot be read or is no JSON is left out rather than failing the
 * export.
 */
export async function exportTemplates(thread: VaultThread): Promise<ExportTemplate[]> {
  const read = await Promise.all(thread.templates.map(async (template) => {
    try {
      const json = checkJson(unknownValue(), await thread.readTemplate(template.id));
      // A template whose blob is no JSON is left out of the export.
      return json.ok
        ? [{ name: template.name, description: template.description, fragment: json.value }]
        : [];
    } catch (error) {
      // A blob that cannot be read leaves its template out rather than failing the export; why
      // is logged.
      logFailure(error);
      return [];
    }
  }));
  return read.flat();
}
