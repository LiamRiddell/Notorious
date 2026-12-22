/**
 * @module
 * The board's pointed content as the cards read it (#1670, ADR-0434 §13): the holder the board
 * controller's driver keeps, or null outside a board, where a pointed block draws its skeleton.
 */
import { createContext } from "react";
import type { PointedContent } from "@notorious/canvas";
import type { WindowedRows } from "./windowedRows.ts";

/**
 * The open board's pointed content, or null with no board.
 */
export const PointedContentContext = createContext<PointedContent<WindowedRows> | null>(null);
