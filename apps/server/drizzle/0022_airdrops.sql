ALTER TABLE "game_hotspots" ADD COLUMN "lands_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "landed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "emptied_at" timestamp with time zone;