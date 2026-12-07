// Zoom and pan of the world map: the part of the map shown, as an SVG viewBox.
// Pure functions, the component only feeds them the pointer and wheel events.

export type View = { x: number; y: number; w: number; h: number };

export const MAX_ZOOM = 16;
export const ZOOM_STEP = 1.6;

export const fullView = (width: number, height: number): View => ({ x: 0, y: 0, w: width, h: height });

// How many times the map is enlarged
export const zoomOf = (view: View, width: number) => width / view.w;

// Keeps the view inside the map: no empty band past an edge
function clamp(view: View, width: number, height: number): View {
  const x = Math.min(Math.max(0, view.x), width - view.w);
  const y = Math.min(Math.max(0, view.y), height - view.h);
  return { ...view, x, y };
}

// Zoom by factor (> 1 closer), keeping the map point (px, py) under the same spot on screen
export function zoomAt(view: View, factor: number, px: number, py: number, width: number, height: number): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, zoomOf(view, width) * factor));
  const w = width / zoom;
  const h = height / zoom;
  const fx = (px - view.x) / view.w;
  const fy = (py - view.y) / view.h;
  return clamp({ x: px - fx * w, y: py - fy * h, w, h }, width, height);
}

// Zoom around the middle of what is shown (the + and - buttons)
export const zoomCentre = (view: View, factor: number, width: number, height: number) =>
  zoomAt(view, factor, view.x + view.w / 2, view.y + view.h / 2, width, height);

// Move by (dx, dy) map units
export const panBy = (view: View, dx: number, dy: number, width: number, height: number) =>
  clamp({ ...view, x: view.x + dx, y: view.y + dy }, width, height);

// A dot keeps a readable size on screen: it shrinks with the zoom, but slower,
// so close cities come apart without the dots vanishing
export const dotScale = (zoom: number) => 1 / Math.sqrt(zoom);
