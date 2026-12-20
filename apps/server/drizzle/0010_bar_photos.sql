DROP INDEX "game_photos_place_tribute";--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "restocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tributes" ADD COLUMN "at_place" jsonb;--> statement-breakpoint
CREATE INDEX "game_photos_place_tribute" ON "game_photos" USING btree ("hotspot_id","tribute_id");