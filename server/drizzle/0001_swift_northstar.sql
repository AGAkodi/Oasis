CREATE TABLE "outcomes" (
	"position_id" text PRIMARY KEY NOT NULL,
	"metrics" jsonb NOT NULL,
	"computed_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN "point_in_time" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "evidence" ADD COLUMN "note" text;