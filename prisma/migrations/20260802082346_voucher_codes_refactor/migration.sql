/*
  Warnings:

  - You are about to drop the column `stockId` on the `stock_movements` table. All the data in the column will be lost.
  - You are about to drop the `stock` table. If the table is not empty, all the data it contains will be lost.
  - Added the required column `denomination` to the `stock_movements` table without a default value. This is not possible if the table is not empty.
  - Added the required column `operator` to the `stock_movements` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_stockId_fkey";

-- DropIndex
DROP INDEX "stock_movements_stockId_createdAt_idx";

-- AlterTable
ALTER TABLE "stock_movements" DROP COLUMN "stockId",
ADD COLUMN     "denomination" DECIMAL(10,2) NOT NULL,
ADD COLUMN     "operator" "Operator" NOT NULL;

-- DropTable
DROP TABLE "stock";

-- CreateTable
CREATE TABLE "voucher_codes" (
    "id" TEXT NOT NULL,
    "operator" "Operator" NOT NULL,
    "denomination" DECIMAL(10,2) NOT NULL,
    "code" TEXT NOT NULL,
    "isUsed" BOOLEAN NOT NULL DEFAULT false,
    "usedAt" TIMESTAMP(3),
    "rechargeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voucher_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_thresholds" (
    "id" TEXT NOT NULL,
    "operator" "Operator" NOT NULL,
    "denomination" DECIMAL(10,2) NOT NULL,
    "lowStockThreshold" INTEGER NOT NULL DEFAULT 10,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_thresholds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "voucher_codes_code_key" ON "voucher_codes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "voucher_codes_rechargeId_key" ON "voucher_codes"("rechargeId");

-- CreateIndex
CREATE INDEX "voucher_codes_operator_denomination_isUsed_idx" ON "voucher_codes"("operator", "denomination", "isUsed");

-- CreateIndex
CREATE UNIQUE INDEX "stock_thresholds_operator_denomination_key" ON "stock_thresholds"("operator", "denomination");

-- CreateIndex
CREATE INDEX "stock_movements_operator_denomination_createdAt_idx" ON "stock_movements"("operator", "denomination", "createdAt");

-- AddForeignKey
ALTER TABLE "voucher_codes" ADD CONSTRAINT "voucher_codes_rechargeId_fkey" FOREIGN KEY ("rechargeId") REFERENCES "recharges"("id") ON DELETE SET NULL ON UPDATE CASCADE;
