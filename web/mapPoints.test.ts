import { describe, expect, it } from 'vitest';
import { countryCentres, dotRadius, outlineCentre, project } from './mapPoints.ts';
import world from './world.json';

describe('map points', () => {
  it('projects like the map outlines', () => {
    expect(project(0, 0)).toEqual([360, 168]);
    expect(project(84, -180)).toEqual([0, 0]);
    // Below the map's edge: kept on it
    expect(project(-80, 0)[1]).toBe(284);
  });

  it('puts a country at the centre of its largest piece', () => {
    // A 10 x 10 square and a small island far away
    expect(outlineCentre('M0,0L10,0L10,10L0,10ZM100,100L101,100L101,101L100,101Z')).toEqual([5, 5]);
    const centres = countryCentres(world.countries);
    // Metropolitan France, not the Atlantic between it and Guyana
    const [x, y] = centres.get('FR') ?? [0, 0];
    expect(x).toBeGreaterThan(project(46, -5)[0]);
    expect(x).toBeLessThan(project(46, 8)[0]);
    expect(y).toBeGreaterThan(project(51, 2)[1]);
    expect(y).toBeLessThan(project(42, 2)[1]);
  });

  it('sizes dots by bans', () => {
    expect(dotRadius(100, 100)).toBe(5.5);
    expect(dotRadius(1, 100)).toBeCloseTo(1.9);
  });
});
