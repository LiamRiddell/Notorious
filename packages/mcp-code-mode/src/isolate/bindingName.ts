/**
 * @module
 * The longest name a binding call may carry, shared by the isolate, which refuses a longer one to
 * the script as `missing`, and the loader's schema, which reads it (security review L2).
 */

/**
 * The most characters a binding call's name may hold.
 */
export const MAX_BINDING_NAME = 200;
