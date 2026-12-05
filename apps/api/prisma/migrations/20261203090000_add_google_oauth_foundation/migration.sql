-- CreateEnum
CREATE TYPE "AuthProvider" AS ENUM ('GOOGLE');

-- CreateEnum
CREATE TYPE "OAuthIntent" AS ENUM ('SIGN_IN', 'LINK');

-- AlterTable
ALTER TABLE "sessions"
ADD COLUMN "authenticated_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "users"
ADD COLUMN "email_verified_at" TIMESTAMP(3),
ALTER COLUMN "password_hash" DROP NOT NULL;

-- CreateTable
CREATE TABLE "auth_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" "AuthProvider" NOT NULL,
    "provider_account_id" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_transactions" (
    "id" UUID NOT NULL,
    "provider" "AuthProvider" NOT NULL,
    "intent" "OAuthIntent" NOT NULL,
    "state_hash" VARCHAR(64) NOT NULL,
    "nonce_hash" VARCHAR(64) NOT NULL,
    "browser_binding_hash" VARCHAR(64) NOT NULL,
    "code_verifier_ciphertext" TEXT NOT NULL,
    "initiating_session_id" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auth_accounts_user_id_idx"
ON "auth_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_accounts_provider_provider_account_id_key"
ON "auth_accounts"("provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_transactions_state_hash_key"
ON "oauth_transactions"("state_hash");

-- CreateIndex
CREATE INDEX "oauth_transactions_expires_at_idx"
ON "oauth_transactions"("expires_at");

-- CreateIndex
CREATE INDEX "oauth_transactions_initiating_session_id_idx"
ON "oauth_transactions"("initiating_session_id");

-- AddForeignKey
ALTER TABLE "auth_accounts"
ADD CONSTRAINT "auth_accounts_user_id_fkey"
FOREIGN KEY ("user_id")
REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_transactions"
ADD CONSTRAINT "oauth_transactions_initiating_session_id_fkey"
FOREIGN KEY ("initiating_session_id")
REFERENCES "sessions"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce OAuth transaction intent and session binding. Prisma does not
-- express this conditional invariant in the Prisma schema directly.
ALTER TABLE "oauth_transactions"
ADD CONSTRAINT "oauth_transactions_intent_session_check"
CHECK (
    (
        "intent" = 'SIGN_IN'::"OAuthIntent"
        AND "initiating_session_id" IS NULL
    )
    OR
    (
        "intent" = 'LINK'::"OAuthIntent"
        AND "initiating_session_id" IS NOT NULL
    )
);
