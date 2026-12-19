-- AlterTable
ALTER TABLE "tasks"
ADD COLUMN "creator_id" UUID,
ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

-- Backfill deterministic positions without inventing historical creators.
WITH ranked_tasks AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (
            PARTITION BY "project_id", "status"
            ORDER BY "created_at" ASC, "id" ASC
        ) - 1 AS "position"
    FROM "tasks"
)
UPDATE "tasks"
SET "position" = ranked_tasks."position"
FROM ranked_tasks
WHERE "tasks"."id" = ranked_tasks."id";

-- CreateIndex
CREATE INDEX "tasks_project_id_status_position_idx" ON "tasks"("project_id", "status", "position");

-- CreateIndex
CREATE INDEX "tasks_creator_id_idx" ON "tasks"("creator_id");

-- AddForeignKey
ALTER TABLE "tasks"
ADD CONSTRAINT "tasks_creator_id_fkey"
FOREIGN KEY ("creator_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
