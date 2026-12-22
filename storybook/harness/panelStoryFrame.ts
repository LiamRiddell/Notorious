/**
 * @module
 * The height of the frame the navigation panel stories draw their window in, shared so every
 * story that docks the panel beside Home, Settings or a board fits the same window (#3504).
 */

/**
 * The panel stories' frame height: 640 px, and never taller than the window, so a 600 px
 * high run draws the foot rows inside the window instead of past its edge.
 */
export const PANEL_STORY_FRAME_HEIGHT = "min(640px, 100vh)";
