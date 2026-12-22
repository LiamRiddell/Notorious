/**
 * @module
 * The images plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The images plugin's English, by id.
 */
export const IMAGES_WORDS = {
  plugin: "images",
  english: {
    "image.tip": "Pictures from this computer",
    "image.pickOne": "Select one image",
    "image.unlock": "Unlock to edit",
    "image.noAlt": "No alt text yet",
    "image.cropPicture": "Crop",
    "image.replace": "Replace image",
    "image.altText": "Alt text",
    "image.altChip": "Alt",
    "image.download": "Download",
    "image.savePicture": "Save picture as",
    "image.copyPicture": "Copy picture",
    "image.editAlt": "Edit alt text",
    "image.size": "Size",
    "image.sizeOriginal": "Original size (1x)",
    "image.sizeHalf": "Half of original size (0.5x)",
    "image.replaceComputer": "From this computer",
    "image.replaceClipboard": "From the clipboard",
    "image.altSummary": "alt text: {alt}",
    "image.noAltSummary": "no alt text",
    // Spoken after the file name and alt text. A separate copy from the card's "This picture can't
    // be shown" (`imageCard.failed`) with the same meaning, not the same words.
    "image.failedSummary": "picture can't be shown",
    "image.name": "Image",
    "image.nameLabel": "Image name",
    "image.untitled": "Untitled image",
  },
} as const satisfies PluginWordsSlice;
