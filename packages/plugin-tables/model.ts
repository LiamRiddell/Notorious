/**
 * @module
 * @notorious/plugin-tables/model: the tables plugin's model part, for every process that reads a
 * board (the core, the page and the board-reading workers), with no React and no page code
 * (#1544, ADR-0368). The app joins `TABLES_MODEL` into each process's model from its one list,
 * `apps/desktop/plugins/model.ts`. The table's definition and its writers are here too, for the
 * plugin's page parts and for the app's tests.
 */
export {
  markdownCell,
  TABLE,
  TABLE_NOUN,
  tableMarkdown,
  tableName,
  tableRows,
} from "./src/tableDefinition.ts";
export { TABLES_MODEL } from "./src/tablesModel.ts";
export {
  DATASET,
  DATASET_HEADER_ENTRY,
  DATASET_LIMITS,
  datasetCellText,
  type DatasetColumn,
  datasetColumns,
  datasetCsv,
  datasetMarkdown,
  datasetName,
  datasetRowId,
  datasetRows,
} from "./src/datasetDocument.ts";
