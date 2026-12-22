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

describe('lines anywhere', () => {
  const square = (x: number, y: number, s: number) => [
    at(x, y),
    at(x + s, y),
    at(x + s, y + s),
    at(x, y + s),
    at(x, y),
  ];

  it('makes a district of a loop outside the zone', () => {
    const districts = { cuts: [square(2000, 0, 300)], names: [{ name: 'Far', at: at(2150, 150) }] };
    expect(districtAt(area, districts, at(2100, 100))).toBe('Far');
    expect(districtAt(area, districts, at(2500, 100))).toBeNull();
  });

  it('closes a loop whose end was clicked near its start', () => {
    const loop = [at(2000, 0), at(2300, 0), at(2300, 300), at(2000, 300), at(2010, 30)];
    expect(districtShapes(area, { cuts: [loop], names: [] })).toHaveLength(2);
  });

  it('cuts an island loop out of the part around it', () => {
    const districts = {
      cuts: [square(-100, -100, 200)],
      names: [
        { name: 'Inner', at: at(0, 0) },
        { name: 'Outer', at: at(500, 0) },
      ],
    };
    const shapes = districtShapes(area, districts);
    expect(shapes).toHaveLength(2);
    expect(shapes.find((s) => s.name === 'Outer')!.holes).toHaveLength(1);
    expect(districtAt(area, districts, at(50, 50))).toBe('Inner');
    expect(districtAt(area, districts, at(300, 300))).toBe('Outer');
  });

  it('makes a part where two lines cross outside the zone', () => {
    const shapes = districtShapes(area, {
      cuts: [
        [at(-1500, 0), at(1500, 0), at(1500, 1500)],
        [at(0, -1500), at(0, 1500), at(1600, 1500)],
      ],
      names: [],
    });
    // Four quarters of the circle, plus the area outside it closed by the two lines.
    expect(shapes).toHaveLength(5);
  });
});

describe('merging', () => {
  const halves: Districts = {
    cuts: [[at(0, 1100), at(0, -1100)]],
    names: [{ name: 'West', at: at(-500, 0) }],
  };

  it('leaves the other half unnamed until it is merged', () => {
    expect(districtAt(area, halves, at(500, 0))).toBeNull();
    expect(districtShapes(area, halves)).toHaveLength(2);
  });

  it('joins a merged part into one district without a line between', () => {
    const merged = {
      ...halves,
      names: [{ name: 'West', at: at(-500, 0), also: [at(500, 0)] }],
    };
    expect(districtAt(area, merged, at(600, 300))).toBe('West');
    const shapes = districtShapes(area, merged);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.name).toBe('West');
  });

  it('keeps the line to parts of other districts', () => {
    const shapes = districtShapes(area, {
      cuts: [
        [at(0, 1100), at(0, -1100)],
        [at(-1100, 0), at(1100, 0)],
      ],
      names: [
        { name: 'North', at: at(-500, 500), also: [at(500, 500)] },
        { name: 'South', at: at(-500, -500) },
      ],
    });
    expect(shapes.map((s) => s.name).sort()).toEqual(['North', 'South', null]);
  });
});
