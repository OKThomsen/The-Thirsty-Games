import { expect, it } from 'vitest';
import { districtAt, districtShapes, snapToDistrictLines } from './districts.js';

const center = { lat: 55.4, lng: 10.39 };
const area = { center, radiusM: 1000 };
const at = (x: number, y: number) => ({
  lat: center.lat + y / 110_540,
  lng: center.lng + x / (111_320 * Math.cos((center.lat * Math.PI) / 180)),
});
const base = [at(-1100, 0), at(-300, 0), at(0, 50), at(300, 0), at(1100, 0)];
for (const [label, cut] of [
  [
    'ends exactly on corners of the other cut',
    [at(-300, 0), at(-300, 400), at(300, 400), at(300, 0)],
  ],
  ['ends just above the other cut', [at(-250, 10), at(-250, 400), at(250, 400), at(250, 10)]],
  ['ends just below the other cut', [at(-250, -10), at(-250, 400), at(250, 400), at(250, -10)]],
  ['ends 40 m short of the other cut', [at(-250, 40), at(-250, 400), at(250, 400), at(250, 40)]],
] as const) {
  it(label, () => {
    const shapes = districtShapes(area, { cuts: [base, [...cut]], names: [] });
    expect(shapes.length, label).toBe(3);
  });
}
it('runs along the other cut before branching off', () => {
  const shapes = districtShapes(area, {
    cuts: [base, [at(-1000, 0), at(-300, 0), at(-300, 400), at(300, 400), at(300, 0)]],
    names: [],
  });
  expect(shapes.length).toBe(3);
});

it('names the part a cut encloses against another cut', () => {
  expect(
    districtAt(
      area,
      {
        cuts: [base, [at(-250, 40), at(-250, 400), at(250, 400), at(250, 40)]],
        names: [{ name: 'District 2', at: at(0, 250) }],
      },
      at(100, 200),
    ),
  ).toBe('District 2');
});

it('snaps a click near a line onto it', () => {
  const cuts = { cuts: [base], names: [] };
  const snapped = snapToDistrictLines(area, cuts, at(-600, 30), 40);
  expect(Math.abs(snapped.lat - center.lat)).toBeLessThan(1e-7);
  expect(snapToDistrictLines(area, cuts, at(-600, 80), 40)).toEqual(at(-600, 80));
  // The zone edge counts too.
  const edge = snapToDistrictLines(area, cuts, at(0, -985), 40);
  expect(Math.abs((edge.lat - center.lat) * 110_540 + 1000)).toBeLessThan(1);
});
