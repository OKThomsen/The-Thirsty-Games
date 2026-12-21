ALTER TABLE "game_photos" ALTER COLUMN "hotspot_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "arenas" ADD COLUMN "districts" jsonb;--> statement-breakpoint
ALTER TABLE "battle_videos" ADD COLUMN "district" text;--> statement-breakpoint
ALTER TABLE "game_photos" ADD COLUMN "district" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "districts" jsonb;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "start_zone" jsonb;