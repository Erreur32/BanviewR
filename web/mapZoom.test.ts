import { describe, expect, it } from 'vitest';
import { dotScale, fullView, MAX_ZOOM, panBy, zoomAt, zoomCentre, zoomOf } from './mapZoom.ts';

const W = 720;
const H = 284;
const full = fullView(W, H);

describe('zoomAt', () => {
  it('keeps the pointed map point under the pointer', () => {
    const view = zoomAt(full, 2, 180, 71, W, H);
    expect(zoomOf(view, W)).toBe(2);
    // 180 was a quarter of the width, it stays a quarter of the new view
    expect((180 - view.x) / view.w).toBeCloseTo(0.25);
    expect((71 - view.y) / view.h).toBeCloseTo(0.25);
  });

  it('never zooms out past the whole map nor in past the limit', () => {
    expect(zoomAt(full, 0.5, 100, 100, W, H)).toEqual(full);
    expect(zoomOf(zoomAt(full, 1000, 100, 100, W, H), W)).toBe(MAX_ZOOM);
  });

  it('stays inside the map near an edge', () => {
    const view = zoomAt(full, 4, W, H, W, H);
    expect(view.x + view.w).toBeCloseTo(W);
    expect(view.y + view.h).toBeCloseTo(H);
  });
});

describe('zoomCentre and panBy', () => {
  it('zooms on the middle and back out to the whole map', () => {
    const view = zoomCentre(full, 2, W, H);
    expect(view.x + view.w / 2).toBeCloseTo(W / 2);
    expect(zoomCentre(view, 0.5, W, H)).toEqual(full);
  });

  it('pans within the edges', () => {
    const view = zoomCentre(full, 2, W, H);
    expect(panBy(view, 50, 0, W, H).x).toBeCloseTo(view.x + 50);
    expect(panBy(view, -10_000, -10_000, W, H)).toMatchObject({ x: 0, y: 0 });
    expect(panBy(full, 30, 30, W, H)).toEqual(full);
  });
});

describe('dotScale', () => {
  it('shrinks dots slower than the zoom', () => {
    expect(dotScale(1)).toBe(1);
    expect(dotScale(4)).toBe(0.5);
  });
});
