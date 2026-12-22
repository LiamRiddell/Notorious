/**
 * @module
 * What each way of leaving an edit that ends it for another block asks for: the next sticky (Tab,
 * #205) and the mind map's next node or move (Tab, Enter, Shift+Tab, #166, #1832).
 */
import type { MapRelation } from "@notorious/commands";
import type { NextStickyDirection } from "@notorious/model/blocks";
import type { LeaveReason } from "../blocks/shared/contract.ts";

/**
 * Where the next sticky goes for each way of leaving that makes one (#205).
 */
export const NEXT_OF: Readonly<Partial<Record<LeaveReason, NextStickyDirection>>> = Object.freeze({
  "next-right": "right",
  "next-below": "below",
});

/**
 * What each way of leaving that adds a mind map node, or moves one up a level, asks for (#166,
 * #1832).
 */
export const MAP_OF: Readonly<Partial<Record<LeaveReason, MapRelation>>> = Object.freeze({
  "map-child": "child",
  "map-sibling": "sibling",
  "map-promote": "promote",
});
