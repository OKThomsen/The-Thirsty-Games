CREATE TABLE "game_caches" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_trades" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"from_id" integer NOT NULL,
	"to_id" integer NOT NULL,
	"from_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"to_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_ok" boolean DEFAULT false NOT NULL,
	"to_ok" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "game_battles" ADD COLUMN "spoils" jsonb;--> statement-breakpoint
ALTER TABLE "game_caches" ADD CONSTRAINT "game_caches_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_trades" ADD CONSTRAINT "game_trades_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_trades" ADD CONSTRAINT "game_trades_from_id_tributes_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_trades" ADD CONSTRAINT "game_trades_to_id_tributes_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_caches_game" ON "game_caches" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "game_trades_game" ON "game_trades" USING btree ("game_id");