CREATE TABLE "game_moments" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"moment" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tribute_positions" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"tribute_id" integer NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "recap_draft" jsonb;--> statement-breakpoint
ALTER TABLE "game_moments" ADD CONSTRAINT "game_moments_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tribute_positions" ADD CONSTRAINT "tribute_positions_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tribute_positions" ADD CONSTRAINT "tribute_positions_tribute_id_tributes_id_fk" FOREIGN KEY ("tribute_id") REFERENCES "public"."tributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_moments_game" ON "game_moments" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "tribute_positions_tribute" ON "tribute_positions" USING btree ("tribute_id","id");--> statement-breakpoint
CREATE INDEX "tribute_positions_game" ON "tribute_positions" USING btree ("game_id");