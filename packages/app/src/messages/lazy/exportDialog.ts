/**
 * @module
 * The English messages of the export dialog, opened by choice, so its words are in the second
 * script and arrive when it opens (ADR-0275). The ids and syntax are those of every message
 * (ADR-0272).
 */
export const EXPORT_DIALOG_MESSAGES = {
  "exportDialog.title": "Export {name}",
  "exportDialog.description":
    "Anything you make leaves in an open format. Nothing in the folder is replaced.",
  "exportDialog.submit": "Export",
  "exportDialog.chooseFolder": "Choose where to export {name}",
  "exportDialog.exporting": "Exporting {name}",
  "exportDialog.progress": "{written} of {total} files",
  "exportDialog.closeNote": "You can close this. The export carries on and says when it is done.",
  "exportDialog.format": "Format",
  "exportDialog.kind.picture": "Picture",
  "exportDialog.kind.pictureDescription":
    "A PNG, JPG or SVG of the board, of a part of it or of what is selected",
  "exportDialog.kind.pdf": "PDF",
  "exportDialog.kind.pdfDescription":
    "A page for each frame, in the order of frames, or one page of what is chosen",
  "exportDialog.kind.diagrams": "Diagrams",
  "exportDialog.kind.diagramsDescription":
    "Each Mermaid diagram as a drawing or as its text, a file each",
  "exportDialog.kind.vault": "Vault backup",
  "exportDialog.kind.vaultDescription":
    "Every board in this vault as open files in a folder you choose",
  "exportDialog.type": "File type",
  "exportDialog.type.png": "PNG",
  "exportDialog.type.jpg": "JPG",
  "exportDialog.type.svg": "SVG",
  "exportDialog.type.diagramSvg": "Drawings (SVG)",
  "exportDialog.type.diagramMmd": "Mermaid source",
  "exportDialog.area": "Area",
  "exportDialog.area.board": "Whole board",
  "exportDialog.area.selection": "Selection",
  "exportDialog.area.frame": "A frame",
  "exportDialog.area.drawn": "Drawn area",
  "exportDialog.area.draw": "Draw an area",
  "exportDialog.area.frameLabel": "Frame",
  "exportDialog.area.framePlaceholder": "Choose a frame",
  "exportDialog.area.unnamedFrame": "Frame",
  "exportDialog.area.drawnSummary": "{width} by {height} pixels at 100%",
  "exportDialog.area.redraw": "Draw again",
  "exportDialog.draw.region": "Area to export",
  "exportDialog.draw.hint": "Drag on the board to draw the area to export.",
  "exportDialog.draw.help":
    "Arrow keys move the whole area, whichever part has focus. Shift and an arrow resize it. Enter exports. Escape or Back goes back and keeps your area.",
  "exportDialog.draw.areaLabel": "Area, {width} by {height}",
  "exportDialog.draw.needArea": "Draw an area first, then press Enter.",
  "exportDialog.draw.backKeeps": "Goes back and keeps your area. Escape does the same.",
  "exportDialog.draw.size": "{width} × {height}",
  "exportDialog.draw.back": "Back",
  "exportDialog.draw.island": "Export this area",
  "exportDialog.look.width": "Width",
  "exportDialog.look.widthLabel": "Width in pixels",
  "exportDialog.look.widthInvalid": "Enter a whole width from 1 to {max} pixels",
  "exportDialog.look.widthHint": "A whole number of pixels, from 1 to {max}",
  "exportDialog.look.jpegNoTransparency":
    "A JPG keeps no transparency. Choose PNG or SVG to leave the background out.",
  "exportDialog.estimate.pixels": "About {width} by {height} pixels",
  "exportDialog.estimate.scaledDown": "About {width} by {height} pixels, scaled to fit {max}",
  "exportDialog.estimate.pages": "{count} {count, plural, one {page} other {pages}}",
  "exportDialog.estimate.vector": "A vector picture, {width} by {height} pixels at 100%",
  "exportDialog.painting": "Painting the picture",
  "exportDialog.canceled": "Export canceled. Nothing was written.",
  "exportDialog.stopping": "Stopping the export",
  "exportDialog.unstoppable": "This export cannot be stopped. It will finish.",
  "exportDialog.failedTitle": "Your work is safe. The export did not finish.",
  "exportDialog.failedAfterClose":
    "Your work is safe. The export of {name} did not finish. {reason}",
  "exportDialog.reason.noSpace":
    "{known, select, yes {The export needs {needed, number} GB and the drive has {free, number} GB free. Free some space or choose another drive.} other {The drive does not have room for this export. Free some space or choose another drive.}}",
  "exportDialog.reason.noBoard":
    "The board has to be open in a window to export it as a picture. Open it and try again.",
  "exportDialog.reason.missing": "There is nothing to export in that part. Choose another area.",
  "exportDialog.reason.tooLarge":
    "This is too large to export as one file. Choose a smaller area or a lower scale.",
  "exportDialog.reason.invalid":
    "Those choices cannot be exported together. Change one and try again.",
  "exportDialog.reason.rateLimited":
    "Another export is still running in this window. Wait for it to finish, or stop it first.",
  "exportDialog.reason.unreachable": "Notorious did not answer. Try again in a moment.",
  "exportDialog.notStopped": "Could not stop the export. It carries on.",
  "exportDialog.failedUnknown": "Something went wrong. Try again, or choose another folder.",
  "exportDialog.writing": "Writing the files",
  "exportDialog.stopNote": "Cancel stops the export and writes nothing.",
  "exportDialog.waitingForFolder": "Waiting for you to choose the folder",
  "exportDialog.waitingNote":
    "Choose the folder in the window that opened. If you can't see it, look behind Notorious.",
  "exportDialog.format.jpg": "JPG picture",
  "exportDialog.format.boardsvg": "SVG picture",
  "exportDialog.format.canvas": "JSON Canvas",
  "exportDialog.format.canvasDescription": "One .canvas file in the open JSON Canvas format",
  "exportDialog.format.markdown": "Markdown",
  "exportDialog.format.markdownDescription": "A file per note and sticky, with each line's result",
  "exportDialog.format.csv": "CSV",
  "exportDialog.format.csvDescription": "A table per kind of block that spreadsheets open",
  "exportDialog.format.png": "PNG picture",
  "exportDialog.format.pdf": "PDF document",
  "exportDialog.comments": "Include comments",
  "exportDialog.keepColors": "Keep text and highlight colors",
  "exportDialog.look.scale": "Scale",
  "exportDialog.look.theme": "Theme",
  "exportDialog.look.themeScreen": "As on screen",
  "exportDialog.look.themeLight": "Light",
  "exportDialog.look.themeDark": "Dark",
  "exportDialog.look.background": "Background",
  "exportDialog.look.backgroundBoard": "Board color",
  "exportDialog.look.backgroundTransparent": "Transparent",
  "exportDialog.file": "File",
  "exportDialog.folder": "Folder",
} as const;
