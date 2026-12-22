/**
 * @module
 * How Home's two toasts are held (design specification 4.10.1): both go by themselves, the Undo
 * toast and an export with a way to open its folder after twice the hold, and none shows while a
 * dialog shelves it. Kept apart from the Home screen so a test reads them without drawing it.
 */
/**
 * How Home's Undo toast is held: shown while a delete is pending and no dialog shelves it, and it
 * offers an action, so it stays twice the hold.
 */
export function undoToastHold(
  pending: boolean,
  shelved: boolean,
): { readonly shown: boolean; readonly withAction: boolean } {
  return { shown: pending && !shelved, withAction: true };
}

/**
 * How Home's export toast is held: shown with an outcome and no dialog over it, and twice the hold
 * only when it offers Show in folder (a success and a way to open the folder).
 */
export function exportToastHold(
  exported: { readonly failed?: boolean } | null,
  shelved: boolean,
  canShow: boolean,
): { readonly shown: boolean; readonly withAction: boolean } {
  return {
    shown: exported !== null && !shelved,
    withAction: exported !== null && exported.failed !== true && canShow,
  };
}
