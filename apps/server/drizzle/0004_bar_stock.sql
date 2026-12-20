ALTER TABLE "game_hotspots" ADD COLUMN "stock" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- Existing bars: as many random items as they had supplies (roughly the loot table's odds).
UPDATE "game_hotspots" SET "stock" = coalesce((
  SELECT jsonb_agg((ARRAY['bread','bread','bread','bandage','bandage','medkit','knife','spear','sword','bow'])[1 + floor(random() * 10)::int])
  FROM generate_series(1, "supplies") AS n
  WHERE n > 0 AND "game_hotspots"."id" IS NOT NULL
), '[]'::jsonb);
