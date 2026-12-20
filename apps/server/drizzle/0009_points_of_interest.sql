CREATE TABLE "game_photos" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"hotspot_id" integer NOT NULL,
	"tribute_id" integer NOT NULL,
	"file" text NOT NULL,
	"type" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "kind" text DEFAULT 'bar' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "task" text;--> statement-breakpoint
ALTER TABLE "game_photos" ADD CONSTRAINT "game_photos_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_photos" ADD CONSTRAINT "game_photos_hotspot_id_game_hotspots_id_fk" FOREIGN KEY ("hotspot_id") REFERENCES "public"."game_hotspots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_photos" ADD CONSTRAINT "game_photos_tribute_id_tributes_id_fk" FOREIGN KEY ("tribute_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_photos_game" ON "game_photos" USING btree ("game_id");--> statement-breakpoint
CREATE UNIQUE INDEX "game_photos_place_tribute" ON "game_photos" USING btree ("hotspot_id","tribute_id");