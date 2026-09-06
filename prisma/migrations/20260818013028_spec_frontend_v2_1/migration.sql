-- DropIndex
DROP INDEX "stock_movements_operator_denomination_createdAt_idx";

-- DropIndex
DROP INDEX "voucher_codes_operator_denomination_isUsed_idx";

-- AlterTable
ALTER TABLE "recharges" ADD COLUMN     "requestPayload" JSONB,
ADD COLUMN     "responsePayload" JSONB;

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "environment" "TokenEnvironment" NOT NULL DEFAULT 'PROD';

-- AlterTable
ALTER TABLE "voucher_codes" ADD COLUMN     "environment" "TokenEnvironment" NOT NULL DEFAULT 'PROD';

-- CreateTable
CREATE TABLE "app_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "rateLimitPerMinute" INTEGER NOT NULL DEFAULT 20,
    "contractExpiryNoticeDays" INTEGER NOT NULL DEFAULT 7,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_movements_operator_denomination_environment_createdAt_idx" ON "stock_movements"("operator", "denomination", "environment", "createdAt");

-- CreateIndex
CREATE INDEX "voucher_codes_operator_denomination_environment_isUsed_idx" ON "voucher_codes"("operator", "denomination", "environment", "isUsed");
