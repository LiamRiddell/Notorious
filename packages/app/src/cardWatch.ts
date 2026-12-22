/**
 * @module
 * How a card is watched for a change of size (#3209).
 */
/**
 * The card, and its parts when it is held taller than its content (`minimum`, content can grow
 * inside it), watched for a change of size: `report` runs when one resizes. The parts are found
 * when the observer first reports, after the browser has laid the card out: finding them in the
 * effect of the commit forced a style and layout pass of every card on the board for each new
 * card, in the middle of a zoom that restyles them all (#3209). Answers how to stop watching.
 * The first report calls `report` once more when the parts start reporting; the scene ignores a
 * height it already holds (`setDrawnSize`), so the repeat costs nothing. `Target` is an element;
 * a test gives its own observer and parts.
 */
export function watchWith<Target>(
  card: Target,
  minimum: boolean,
  report: () => void,
  makeObserver: (callback: () => void) => {
    observe(target: Target): void;
    disconnect(): void;
  },
  partsOf: (card: Target) => readonly Target[],
): () => void {
  let watching = !minimum;
  let stopped = false;
  const observer = makeObserver(() => {
    // A report queued before the card was released is dropped.
    if (stopped) return;
    if (!watching) {
      watching = true;
      for (const part of partsOf(card)) observer.observe(part);
    }
    report();
  });
  observer.observe(card);
  return () => {
    stopped = true;
    observer.disconnect();
  };
}

/**
 * `watchWith` for a card on the page, which watches with a `ResizeObserver`.
 */
export function watchOnPage(
  card: HTMLElement,
  minimum: boolean,
  report: () => void,
  partsOf: (card: HTMLElement) => readonly HTMLElement[],
): () => void {
  return watchWith(card, minimum, report, (callback) => new ResizeObserver(callback), partsOf);
}
