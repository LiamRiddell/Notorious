/**
 * @module
 * What a table's cell editing says (#1409): what a column takes, said beside an editor whose text
 * does not read as its type yet and in the refusal when the edit ends with such text, and the
 * messages for a cell not saved yet, saved, refused, or gone while it was typed.
 */
import { MAX_PERSON_NAME, type TableColumn } from "@notorious/model/blocks";
import { translate } from "./tablesWords.ts";

/**
 * What a column takes, naming it: "Due takes a date written as YYYY-MM-DD".
 */
export function columnTakes(column: TableColumn, name: string): string {
  switch (column.type) {
    case "number":
      return translate("table.takesNumber", { column: name });
    case "date":
      return translate("table.takesDate", { column: name });
    case "choice":
      return translate("table.takesChoice", { column: name });
    case "person":
      return translate("table.takesPerson", { column: name, max: MAX_PERSON_NAME });
    case "link":
      return translate("table.takesLink", { column: name });
    case "text":
      return translate("table.takesText", { column: name });
  }
}

/**
 * The refusal of text a column cannot hold, the text kept for Edit again.
 */
export function cellUnfit(column: TableColumn, name: string): string {
  return translate("table.cellUnfit", { reason: columnTakes(column, name) });
}
