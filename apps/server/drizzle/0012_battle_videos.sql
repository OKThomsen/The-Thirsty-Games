CREATE TABLE "battle_videos" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"battle_id" integer NOT NULL,
	"tribute_id" integer NOT NULL,
	"status" text DEFAULT 'recording' NOT NULL,
	"source_type" text NOT NULL,
	"chunks" integer DEFAULT 0 NOT NULL,
	"file" text,
	"type" text,
	"size" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "live_video" jsonb;--> statement-breakpoint
ALTER TABLE "battle_videos" ADD CONSTRAINT "battle_videos_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "battle_videos" ADD CONSTRAINT "battle_videos_battle_id_game_battles_id_fk" FOREIGN KEY ("battle_id") REFERENCES "public"."game_battles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "battle_videos" ADD CONSTRAINT "battle_videos_tribute_id_tributes_id_fk" FOREIGN KEY ("tribute_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "battle_videos_game" ON "battle_videos" USING btree ("game_id");