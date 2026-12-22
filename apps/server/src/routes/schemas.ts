import {
  MAX_CUT_POINTS,
  MAX_CUTS,
  MAX_DISTRICT_NAMES,
  MAX_LOOT_WEIGHT,
  RANDOM_ITEM,
  STOCK_KEYS,
} from '@thirsty/core';

/** JSON schemas shared by routes. */
export const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

export const latLngSchema = {
  type: 'object',
  required: ['lat', 'lng'],
  additionalProperties: false,
  properties: {
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lng: { type: 'number', minimum: -180, maximum: 180 },
  },
} as const;

export const circleSchema = {
  type: 'object',
  required: ['center', 'radiusM'],
  additionalProperties: false,
  properties: {
    center: latLngSchema,
    radiusM: { type: 'number', minimum: 10, maximum: 50_000 },
  },
} as const;

const lootWeightsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries(
    STOCK_KEYS.map((key) => [key, { type: 'integer', minimum: 0, maximum: MAX_LOOT_WEIGHT }]),
  ),
} as const;

/** Loot weights for bars and points of interest, or null for the default table. */
export const lootChancesSchema = {
  type: ['object', 'null'],
  required: ['bar', 'poi'],
  additionalProperties: false,
  properties: { bar: lootWeightsSchema, poi: lootWeightsSchema },
} as const;

/** The arena cut into named districts, or null for none. */
export const districtsSchema = {
  type: ['object', 'null'],
  required: ['cuts', 'names'],
  additionalProperties: false,
  properties: {
    cuts: {
      type: 'array',
      maxItems: MAX_CUTS,
      items: { type: 'array', minItems: 2, maxItems: MAX_CUT_POINTS, items: latLngSchema },
    },
    names: {
      type: 'array',
      maxItems: MAX_DISTRICT_NAMES,
      items: {
        type: 'object',
        required: ['name', 'at'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 60 },
          at: latLngSchema,
          also: { type: 'array', maxItems: MAX_DISTRICT_NAMES, items: latLngSchema },
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        },
      },
    },
  },
} as const;

export const arenaSchema = {
  type: 'object',
  required: ['name', 'zone', 'cornucopia', 'hotspots'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    zone: circleSchema,
    cornucopia: latLngSchema,
    loot: lootChancesSchema,
    districts: districtsSchema,
    hotspots: {
      type: 'array',
      maxItems: 200,
      items: {
        type: 'object',
        required: ['name', 'position', 'radiusM'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80 },
          position: latLngSchema,
          radiusM: { type: 'number', minimum: 5, maximum: 500 },
          kind: { type: 'string', enum: ['bar', 'poi'] },
          task: { type: 'string', maxLength: 200 },
          stock: {
            type: 'array',
            maxItems: 100,
            items: { type: 'string', enum: [...STOCK_KEYS, RANDOM_ITEM] },
          },
        },
      },
    },
  },
} as const;
