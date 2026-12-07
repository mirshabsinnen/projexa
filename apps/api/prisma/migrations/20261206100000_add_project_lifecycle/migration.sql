-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNING', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED');

-- AlterTable
ALTER TABLE "projects"
ADD COLUMN "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNING',
ADD COLUMN "archived_at" TIMESTAMP(3);
