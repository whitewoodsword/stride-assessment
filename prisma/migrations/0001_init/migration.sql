BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Goal" AS ENUM ('loss', 'keep', 'gain');

-- CreateEnum
CREATE TYPE "Sex" AS ENUM ('Female', 'Male');

-- CreateEnum
CREATE TYPE "Status" AS ENUM ('FREE', 'PAID');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "tokenHash" VARCHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "Assessment" (
    "userId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "step" SMALLINT NOT NULL DEFAULT 0,
    "goal" "Goal",
    "sex" "Sex",
    "age" SMALLINT,
    "heightCm" DECIMAL(5,2),
    "weightKg" DECIMAL(4,1),
    "targetKg" DECIMAL(4,1),
    "activity" SMALLINT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Assessment_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AssessmentResult" (
    "userId" UUID NOT NULL,
    "sourceVersion" INTEGER NOT NULL,
    "sourceStep" SMALLINT NOT NULL DEFAULT 5,
    "bmi" DECIMAL(5,2) NOT NULL,
    "dailyKcal" INTEGER NOT NULL,
    "targetDate" DATE NOT NULL,
    "algorithmVersion" VARCHAR(40) NOT NULL,
    "computedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssessmentResult_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "userId" UUID NOT NULL,
    "subscription_status" "Status" NOT NULL DEFAULT 'FREE',

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "Payment" (
    "userId" UUID NOT NULL,
    "receiptId" UUID NOT NULL,
    "paidAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Assessment_userId_version_step_key" ON "Assessment"("userId", "version", "step");

-- CreateIndex
CREATE UNIQUE INDEX "AssessmentResult_userId_sourceVersion_sourceStep_key" ON "AssessmentResult"("userId", "sourceVersion", "sourceStep");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_receiptId_key" ON "Payment"("receiptId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssessmentResult" ADD CONSTRAINT "AssessmentResult_userId_sourceVersion_sourceStep_fkey" FOREIGN KEY ("userId", "sourceVersion", "sourceStep") REFERENCES "Assessment"("userId", "version", "step") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Subscription"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prisma does not express these row-level invariants. Keep them in SQL.
ALTER TABLE "Session"
    ADD CONSTRAINT "session_digest" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT "session_lifetime" CHECK ("expiresAt" > "createdAt");

ALTER TABLE "Assessment"
    ADD CONSTRAINT "assessment_progress" CHECK ("step" BETWEEN 0 AND 5 AND "version" >= "step"),
    ADD CONSTRAINT "assessment_prefix" CHECK (
        ("goal" IS NOT NULL) = ("step" >= 1) AND
        ("sex" IS NOT NULL) = ("step" >= 2) AND
        ("age" IS NOT NULL) = ("step" >= 2) AND
        ("heightCm" IS NOT NULL) = ("step" >= 3) AND
        ("weightKg" IS NOT NULL) = ("step" >= 3) AND
        ("targetKg" IS NOT NULL) = ("step" >= 4) AND
        ("activity" IS NOT NULL) = ("step" = 5)
    ),
    ADD CONSTRAINT "assessment_bounds" CHECK (
        ("age" IS NULL OR "age" BETWEEN 20 AND 75) AND
        ("heightCm" IS NULL OR "heightCm" BETWEEN 120 AND 225) AND
        ("weightKg" IS NULL OR "weightKg" BETWEEN 30 AND 250) AND
        ("targetKg" IS NULL OR "targetKg" BETWEEN 30 AND 250) AND
        ("activity" IS NULL OR "activity" BETWEEN 0 AND 3)
    ),
    ADD CONSTRAINT "assessment_direction" CHECK (
        "targetKg" IS NULL OR
        ("goal" = 'loss' AND "targetKg" < "weightKg") OR
        ("goal" = 'keep' AND "targetKg" = "weightKg") OR
        ("goal" = 'gain' AND "targetKg" > "weightKg")
    );

ALTER TABLE "AssessmentResult"
    ADD CONSTRAINT "result_complete" CHECK ("sourceStep" = 5),
    ADD CONSTRAINT "result_values" CHECK (
        "bmi" BETWEEN 0.01 AND 999.99 AND "dailyKcal" > 0 AND
        btrim("algorithmVersion") <> '' AND isfinite("targetDate")
    );

COMMIT;
