/**
 * @module
 * Crop mode over the image the board's store names (ADR-0124), drawn in the board's own screen.
 */
import { type ReactNode, useEffect } from "react";
import type { BoardController } from "./boardController.ts";
import { CropMode } from "./cropMode.tsx";
import { translate } from "./language.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * Crop mode over the image the store names, following the camera and the image (ADR-0124); it
 * ends when the image goes, is locked, or shows another picture, which it says.
 */
export function ImageCropMode(
  props: { readonly controller: BoardController; readonly revision: number },
): ReactNode {
  const cropping = useBoardStore((state) => state.cropping);
  const camera = useBoardStore((state) => state.camera);
  const image = cropping === null ? undefined : props.controller.block(cropping.block);
  const replaced = image?.image !== undefined && image.image.asset !== cropping?.asset;
  const ended = cropping !== null && (image?.image === undefined || image.locked || replaced);
  useEffect(() => {
    if (!ended || cropping === null) return;
    props.controller.endCrop(cropping.block, null);
    if (replaced) useBoardStore.getState().say(translate("scr.replaced"));
  }, [ended, replaced, cropping, props.controller]);
  if (cropping === null || ended || image?.image === undefined || camera === null) return null;
  const { block } = cropping;
  return (
    <CropMode
      key={block}
      image={{ x: image.x, y: image.y, w: image.w, h: image.h, image: image.image }}
      url={image.picture?.state === "ready" ? image.picture.url : null}
      camera={camera}
      onDone={(rect) => props.controller.endCrop(block, rect)}
      onCancel={() => props.controller.endCrop(block, null)}
    />
  );
}
