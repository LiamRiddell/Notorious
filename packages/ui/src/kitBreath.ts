/**
 * @module
 * The working mark's breath, an amendment to the kit's build kept in its own file so the list of
 * amendments stays within the size a file may hold.
 */

/**
 * One breath of the working mark is `duration-breath` (1300 ms), its own token since
 * `duration-slow` moved to 300 ms (design specification 2.1.9). The kit's build still writes it
 * as five `duration-slow`. Reduced motion still stops it: the kit's rule there is `!important`.
 */
export const BREATH_CSS = ":root .nui-breathe { animation-duration: var(--duration-breath); }";
