/**
 * @module
 * @notorious/ui/react: the kit's React components and their stories. Kept apart from the main
 * entry so the core, which never draws React, does not load it.
 */
export {
  Button,
  type ButtonVariant,
  ContextMenu,
  Dialog,
  GLASS,
  Icon,
  IconButton,
  KitProvider,
  type MenuItem,
  Panel,
  TextField,
  Toast,
  Toolbar,
} from "./src/react/components.tsx";
export {
  ContentSwap,
  Placeholder,
  PLACEHOLDER_STATES,
  placeholderOffersAction,
  type PlaceholderState,
  Skeleton,
  swapLayers,
} from "./src/react/contentParts.tsx";
export { MotionDemo, type MotionDemoKind, SwapStack } from "./src/react/motionDemo.tsx";
export { STORIES, type Story } from "./src/react/stories.tsx";
