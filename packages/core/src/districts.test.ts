import { describe, expect, it } from 'vitest';
import { districtAt, districtShapes, type Districts } from './districts.js';

const center = { lat: 55.4, lng: 10.39 };
const area = { center, radiusM: 1000 };
/** A spot x metres east and y metres north of the centre. */
const at = (x: number, y: number) => ({
  lat: center.lat + y / 110_540,
  lng: center.lng + x / (111_320 * Math.cos((center.lat * Math.PI) / 180)),
});

// Like the sketch: a cut from top to bottom, one from the left edge to it, one from the right.
const sketch: Districts = {
  cuts: [
    [at(0, 1100), at(50, 0), at(0, -1100)],
    // Clicked just short of the edge: still reaches it.
    [at(-990, 0), at(60, 0)],
    [at(1100, 200), at(30, 200)],
  ],
  names: [
    { name: 'Wildernes', at: at(-500, 500) },
    { name: 'Midtbyen', at: at(-500, -500) },
    { name: 'HC Andersens Kvarter', at: at(500, 600) },
    { name: 'Eventyrhaven', at: at(500, -400) },
  ],
};

describe('districts', () => {
  it('cuts the arena into named parts', () => {
    const shapes = districtShapes(area, sketch);
    expect(shapes).toHaveLength(4);
    expect(shapes.map((s) => s.name).sort()).toEqual([
      'Eventyrhaven',
      'HC Andersens Kvarter',
      'Midtbyen',
      'Wildernes',
    ]);
  });

  it('finds the district of a spot', () => {
    expect(districtAt(area, sketch, at(-300, 100))).toBe('Wildernes');
    expect(districtAt(area, sketch, at(-300, -100))).toBe('Midtbyen');
    expect(districtAt(area, sketch, at(300, 300))).toBe('HC Andersens Kvarter');
    expect(districtAt(area, sketch, at(300, 100))).toBe('Eventyrhaven');
    expect(districtAt(area, sketch, at(2000, 0))).toBeNull();
    expect(districtAt(area, null, at(0, 0))).toBeNull();
  });

  it('ignores a cut that stops in the middle, and leaves parts without a label unnamed', () => {
    const shapes = districtShapes(area, {
      cuts: [[at(-1100, 0), at(-500, 0)]],
      names: [],
    });
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.name).toBeNull();
  });
});
