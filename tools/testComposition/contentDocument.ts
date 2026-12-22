/**
 * @module
 * `#content-document` (ADR-0406 Enforcement, #1662): the helper every plugin's content document
 * tests stand on. It joins a `ContentTypePart` for a plugin in the test process, as the app's
 * composition does, and gives replicas of one document, each a content actor over the core's CRDT
 * adapter: `replica()` makes one (the first creates the document, the rest start from its state),
 * `sync()` hands every replica's changes to every other, `runSteps()` runs the type's migration
 * steps up to a replica's installed version, `plan()` runs a plan as a plugin's command and
 * `undo()` undoes a writer's last plan. `FIXTURE_CARDS` is a content type with one root of each
 * kind, for the core's own tests of the edit set (`contentFixtures.ts`).
 *
 * Only a `tests/` folder imports it.
 */
import {
  ContentActor,
  type ContentOutcome,
  type ContentWriter,
} from "@notorious/collaboration-server";
import {
  type ContentTypePart,
  CrdtDocument,
  createContentDocument,
  joinContentType,
  type PlanDocument,
  type SliceClock,
  type StepRun,
  type VersionWitness,
} from "@notorious/model";
import { type PluginId } from "@notorious/plugins";
import { ArgumentError } from "@notorious/validation/errors";

export { FIXTURE_CARDS, FIXTURE_ROWS } from "./contentFixtures.ts";

/**
 * One replica of the document: its actor, and the data version and floor it was made with.
 */
export interface ContentReplica {
  readonly actor: ContentActor;
  readonly document: CrdtDocument;
}

/**
 * What one replica is made with: the owning plugin's installed data version (1 by default) and
 * the vault's floor as this replica reads it.
 */
export interface ReplicaOptions {
  readonly installed?: number;
  readonly floor?: () => number;
  readonly windowOpen?: () => boolean;
  readonly witness?: VersionWitness;
}

/**
 * A step's clock in a test: real time, and a pause that yields once to the microtask queue, so a
 * step in slices finishes within the test.
 */
export const TEST_CLOCK: SliceClock = Object.freeze({
  now: () => performance.now(),
  pause: () => Promise.resolve(),
});

/**
 * The person writing in a test.
 */
export const PERSON: ContentWriter = Object.freeze({ id: "person", agent: false });

/**
 * An agent writing in a test.
 */
export const AGENT: ContentWriter = Object.freeze({ id: "agent", agent: true });

/**
 * The kit over one content type.
 */
export interface ContentKit {
  readonly owner: PluginId;
  readonly part: ContentTypePart;
  replica(options?: ReplicaOptions): ContentReplica;
  sync(...replicas: readonly ContentReplica[]): void;
  runSteps(replica: ContentReplica): Promise<StepRun>;
  plan(
    replica: ContentReplica,
    planner: string | null,
    plan: (document: PlanDocument) => unknown,
    writer?: ContentWriter,
  ): ContentOutcome;
  undo(replica: ContentReplica, writer?: ContentWriter): ContentOutcome;
}

/**
 * Joins `part` as `owner`'s content type in this test process and answers the kit over it. A part
 * the join refuses throws, so a test's fixture is never silently left out.
 */
export function contentKit(owner: PluginId, part: ContentTypePart): ContentKit {
  // The first replica creates the document; every later one starts from its whole state.
  const problem = joinContentType(owner, part);
  if (problem !== null) {
    throw new ArgumentError({ message: `the fixture ${part.type} ${problem}` });
  }
  let first: CrdtDocument | null = null;
  return {
    owner,
    part,
    replica(options = {}) {
      const installed = options.installed ?? 1;
      let document: CrdtDocument;
      if (first === null) {
        document = createContentDocument(part, installed);
        first = document;
      } else {
        document = CrdtDocument.create();
        document.import(first.exportSince(null));
      }
      const actor = new ContentActor(document, part.type, {
        installed,
        floor: options.floor ?? (() => 0),
        windowOpen: options.windowOpen ?? (() => false),
        ...(options.witness === undefined ? {} : { witness: options.witness }),
        clock: TEST_CLOCK,
      });
      return { actor, document };
    },
    sync(...replicas) {
      for (const from of replicas) {
        for (const to of replicas) {
          if (from !== to) to.document.import(from.document.exportSince(null));
        }
      }
    },
    runSteps: (replica) => replica.actor.migrate(),
    plan: (replica, planner, plan, writer = PERSON) => replica.actor.plan(planner, writer, plan),
    undo: (replica, writer = PERSON) => replica.actor.undo(writer),
  };
}
