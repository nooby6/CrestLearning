-- Paystack's own id for each top-up or transfer, to match it to Paystack's balance history.
ALTER TABLE "WalletEntry" ADD COLUMN "paystackId" TEXT;
CREATE INDEX "WalletEntry_paystackId_idx" ON "WalletEntry"("paystackId");
