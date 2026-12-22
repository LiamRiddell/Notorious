/**
 * @module
 * `@notorious/storage/memory`: the in-memory storage adapter, for tests that need a vault's
 * storage without a disk (#1422). It passes the same conformance suite as every other adapter.
 */
export { MemoryStorage, type MemoryStorageOptions } from "./src/memoryStorage.ts";
