ALTER TABLE "game_hazards" ALTER COLUMN "area" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_hazards" ADD COLUMN "district" text;--> statement-breakpoint
ALTER TABLE "game_hazards" ADD COLUMN "interval_s" integer;--> statement-breakpoint
UPDATE "game_hazards" SET "interval_s" = "interval_min" * 60;--> statement-breakpoint
ALTER TABLE "game_hazards" ALTER COLUMN "interval_s" SET NOT NULL;