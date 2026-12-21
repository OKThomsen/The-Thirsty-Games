ALTER TABLE "game_battles" ADD COLUMN "attacker_ready" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_battles" ADD COLUMN "defender_ready" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tributes" ADD COLUMN "primary_weapon" text;