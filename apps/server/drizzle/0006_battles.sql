CREATE TABLE "game_battles" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"attacker_id" integer NOT NULL,
	"defender_id" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"attacker_weapon" text,
	"defender_weapon" text,
	"turn" text,
	"strikes" integer DEFAULT 0 NOT NULL,
	"forfeit" text,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome" text,
	"winner" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "game_battles" ADD CONSTRAINT "game_battles_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_battles" ADD CONSTRAINT "game_battles_attacker_id_tributes_id_fk" FOREIGN KEY ("attacker_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_battles" ADD CONSTRAINT "game_battles_defender_id_tributes_id_fk" FOREIGN KEY ("defender_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_battles_game" ON "game_battles" USING btree ("game_id");