/**
 * @module
 * @notorious/app/startGuard: stands the guard over the page's start as it loads (ADR-0319). The
 * page's entry imports it before anything else, so a module that fails as the page loads draws
 * the start crash screen with Reload rather than leaving the window blank (`src/startGuard.ts`).
 */
import { guardWindowStart } from "./src/startGuard.ts";

guardWindowStart();
