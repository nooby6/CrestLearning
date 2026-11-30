-- Paystack replaces IntaSend.

-- AlterTable
ALTER TABLE "Teacher" ADD COLUMN     "paystackRecipient" TEXT;

-- IntaSend's bank codes don't match Paystack's: bank details need the bank chosen again from Paystack's list.
UPDATE "Teacher" SET "payoutBankCode" = NULL WHERE "payoutBankCode" IS NOT NULL;

-- Close anything still waiting on IntaSend. Teacher payments become owed again (their reservation is removed).
DELETE FROM "TeacherPayout"
WHERE "status" = 'APPROVED'
  AND "id" IN (SELECT "payoutId" FROM "WalletEntry" WHERE "provider" = 'intasend' AND "status" = 'PENDING' AND "payoutId" IS NOT NULL);

UPDATE "WalletEntry"
SET "status" = 'FAILED',
    "note" = LEFT(CONCAT_WS(' · ', "note", 'Closed when IntaSend was replaced by Paystack'), 300)
WHERE "provider" = 'intasend' AND "status" = 'PENDING';
