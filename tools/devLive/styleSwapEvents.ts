/**
 * @module
 * The names of the two events the live client dispatches on the window around a style sheet swap
 * (docs/architecture/dev-feedback.md, Live morph). The live client is a plain script, so it reads
 * these names through its template; the overlay imports them to listen. They are DOM events and
 * carry no data: the overlay reads the page itself, before the first and after the second.
 */

/**
 * Dispatched just before the page's style text is replaced; the page still shows the old look.
 */
export const STYLE_SWAP_BEFORE_EVENT = "notorious-dev:style-swap-before";

/**
 * Dispatched just after the page's style text was replaced; the page now shows the new look.
 */
export const STYLE_SWAP_AFTER_EVENT = "notorious-dev:style-swap-after";
