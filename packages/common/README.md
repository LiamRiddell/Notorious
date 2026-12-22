# @notorious/common

The small pure helpers every package shares, so a piece of logic several packages need has one copy
and one set of tests. The decision is ADR-0360 and the page, with the audit of the copies it
replaces, is common.md.

May depend on: nothing at all (see engineering.md). Every package may import it. Its source imports
no package of ours, no library, not even the standard library, and names no `Deno` API, so the page,
the workers and the core can all load it; the boundary check refuses all three. Typed errors stay in
`@notorious/validation/errors`.

## What is here

- `src/async.ts`: `delay`, a pause held to what a timer takes, and `nextTimerTurn`, the next turn of
  the timer queue.
- `src/bytes.ts`: `bytesToHex`, bytes as lower-case hex, and `sameBytes`, two byte arrays compared
  in constant time.
- `src/collections.ts`: `lowerBoundOfNumbers` and `lowerBoundOfWords`, where a value belongs in a
  sorted list, one helper for each kind of list so each stays monomorphic.
- `src/color.ts`: `colorToHex` and `hexToColor`, a color as a number and as `#rrggbb`, and the WCAG
  2 `relativeLuminance` and `contrastRatio`.
- `src/geometry.ts`: the `Point` and `Rect` shapes, `sameRect`, `containsPoint`, `centerOf` and
  `segmentDistance`, which takes plain numbers so it stays monomorphic on the hit testing path.
- `src/ids.ts`: `randomHex` and `randomLettersAndDigits`, random names from the web platform's
  random source.
- `src/math.ts`: `clamp`, a value held inside a range, NaN read as the low end, and
  `roundToHundredths`.
- `src/text.ts`: `escapeMarkup`, text made safe for HTML and XML, and `hasLoneSurrogate`, the check
  for a broken character.
- `src/time.ts`: `isoTimeOf`, a stored time as ISO 8601 text, or undefined for no date.

Each module holds one purpose, and a helper arrives in the change that deletes the copies it
replaces. A helper on a hot path (pan, zoom, drawing, a keystroke) allocates nothing and takes one
shape of argument.
