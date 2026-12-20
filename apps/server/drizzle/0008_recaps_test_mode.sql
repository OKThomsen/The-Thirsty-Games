ALTER TABLE "games" ADD COLUMN "test_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "recap" jsonb;--> statement-breakpoint
ALTER TABLE "tributes" ADD COLUMN "death" jsonb;--> statement-breakpoint
ALTER TABLE "tributes" ADD COLUMN "stats" jsonb DEFAULT '{}'::jsonb NOT NULL;