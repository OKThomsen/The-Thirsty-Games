CREATE TABLE "airstrikes" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"hotspot_id" integer NOT NULL,
	"requested_by" integer,
	"status" text NOT NULL,
	"damage" integer NOT NULL,
	"announced" boolean DEFAULT true NOT NULL,
	"lands_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "mines" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "spycams" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "airstrikes" ADD CONSTRAINT "airstrikes_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airstrikes" ADD CONSTRAINT "airstrikes_hotspot_id_game_hotspots_id_fk" FOREIGN KEY ("hotspot_id") REFERENCES "public"."game_hotspots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "airstrikes" ADD CONSTRAINT "airstrikes_requested_by_tributes_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."tributes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "airstrikes_game" ON "airstrikes" USING btree ("game_id");