# @notorious/validation

How Notorious reads a value it did not make (a message, a file, a tool call) into a typed value, or
refuses it with the path to the first problem. It is the one package that imports Valibot; every
other package describes values with the schemas exported here and takes their types from them with
`Infer` (ADR-0045, validation.md).

May depend on: nothing inside Notorious (see engineering.md).

## What is here

- `src/schema.ts`: the types every package names: `Schema`, `Infer`, `ObjectFields`.
- `src/values.ts`: single values: `text`, `number`, `boolean`, `literal`, `oneOf`, `bytes`,
  `unknownValue`.
- `src/shapes.ts`: values made of others: `object`, `fieldsOf`, `optional`, `nullable`, `list`,
  `dictionary`, `union`, `variant`.
- `src/refinement.ts`: `refine`, a rule about a value as a whole.
- `src/description.ts`: `describe`, which attaches a description to any schema.
- `src/jsonSchema.ts`: `jsonSchema`, a schema written out as JSON Schema through
  `@valibot/to-json-schema`.
- `src/reading.ts`: reading a value through a schema: `check`, `read`, `is`, `checkJson`, and
  `ValidationError`.
- `errors.ts` (`@notorious/validation/errors`), the slim errors module every layer and the page
  import: `NotoriousError`, the abstract base class of every error, with the standard set of its
  subclasses named after .NET's exceptions (`src/errors/notoriousError.ts`), the registry of its
  codes as one table for each class (`errorCodes.ts`), its safe text and context (`errorText.ts`),
  its wire form (`errorWire.ts`) and the helpers a catch names its expected failure with
  (`errorHandling.ts`). It holds no schema and runs nothing as it loads.
- `errorReports.ts` (`@notorious/validation/errorReports`), the heavy errors module only the core,
  the workers and the host import: the schemas of an error's context, wire form and log entry
  (`errorSchemas.ts`), `fromWire` (`errorRead.ts`), the crash log's entry and `logError`
  (`errorLog.ts`) and the capture every thread's top level installs (`errorCapture.ts`) (errors.md,
  ADR-0321, ADR-0326).
