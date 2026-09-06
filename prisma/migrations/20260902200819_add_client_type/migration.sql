-- CreateEnum
CREATE TYPE "ClientType" AS ENUM ('INDIVIDUAL', 'BUSINESS');

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "clientType" "ClientType" NOT NULL DEFAULT 'BUSINESS';
