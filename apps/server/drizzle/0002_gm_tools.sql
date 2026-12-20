CREATE TABLE "game_hazards" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"name" text NOT NULL,
	"area" jsonb NOT NULL,
	"damage" integer NOT NULL,
	"interval_min" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_searches" (
	"tribute_id" integer NOT NULL,
	"hotspot_id" integer NOT NULL,
	"wave" integer NOT NULL,
	"item" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_searches_tribute_id_hotspot_id_wave_pk" PRIMARY KEY("tribute_id","hotspot_id","wave")
);
--> statement-breakpoint
ALTER TABLE "game_events" ALTER COLUMN "fallen" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "game_events" ALTER COLUMN "remaining" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_events" ALTER COLUMN "total" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_events" ADD COLUMN "tribute_id" integer;--> statement-breakpoint
ALTER TABLE "game_events" ADD COLUMN "message" text;--> statement-breakpoint
ALTER TABLE "game_hotspots" ADD COLUMN "wave" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tributes" ADD COLUMN "pending_item" text;--> statement-breakpoint
ALTER TABLE "tributes" ADD COLUMN "penalty_log" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "game_hazards" ADD CONSTRAINT "game_hazards_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_searches" ADD CONSTRAINT "game_searches_tribute_id_tributes_id_fk" FOREIGN KEY ("tribute_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_searches" ADD CONSTRAINT "game_searches_hotspot_id_game_hotspots_id_fk" FOREIGN KEY ("hotspot_id") REFERENCES "public"."game_hotspots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_hazards_game" ON "game_hazards" USING btree ("game_id");--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_tribute_id_tributes_id_fk" FOREIGN KEY ("tribute_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;