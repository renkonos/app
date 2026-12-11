DROP INDEX "account_issuer_accountId_uidx";--> statement-breakpoint
ALTER TABLE "auth_accounts" DROP COLUMN "issuer";