ALTER TABLE "users" ADD COLUMN "tracking_token_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tracked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tributes" DROP COLUMN "tracking_token_hash";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_tracking_token_hash_unique" UNIQUE("tracking_token_hash");