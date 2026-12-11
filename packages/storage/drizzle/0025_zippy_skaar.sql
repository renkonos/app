--> better-auth 1.7 keys provider identities on `(issuer, account_id)` instead
--> of `provider_id`, and requires `issuer`. Shipping 1.7 against a 1.6 schema
--> breaks the account lookup and surfaces as "User not found" on every sign-in.
-->
--> drizzle-kit generates this column as NOT NULL in one statement, which
--> Postgres rejects while rows exist. The upgrade guide's required order is
--> add-nullable, backfill, then constrain — so this file is hand-written.
ALTER TABLE "auth_accounts" ADD COLUMN "issuer" text;--> statement-breakpoint

--> Issuer values are prescribed, not free-form. Email/password accounts take
--> the literal `local:credential`. Anything else gets the guide's synthetic
--> namespace for an OAuth provider with no known issuer; a provider that has
--> a real OIDC issuer must be corrected to that exact value before it is
--> trusted, since an issuer must never be derived from a mutable value.
--> This deployment configures only emailAndPassword, so the second branch is
--> a safety net rather than an expected path.
UPDATE "auth_accounts"
SET "issuer" = CASE
  WHEN "provider_id" = 'credential' THEN 'local:credential'
  ELSE 'local:oauth:' || "provider_id"
END
WHERE "issuer" IS NULL;--> statement-breakpoint

--> Fail loudly rather than silently constraining a half-filled column.
DO $$
DECLARE unresolved bigint;
BEGIN
  SELECT count(*) INTO unresolved FROM "auth_accounts" WHERE "issuer" IS NULL OR "issuer" = '';
  IF unresolved > 0 THEN
    RAISE EXCEPTION 'auth_accounts.issuer unresolved for % row(s); backfill before constraining', unresolved;
  END IF;
END $$;--> statement-breakpoint

--> Collisions must be resolved by a human, never merged automatically: a
--> duplicate key across two users is an ownership question, not a dedupe.
DO $$
DECLARE dupes bigint;
BEGIN
  SELECT count(*) INTO dupes FROM (
    SELECT 1 FROM "auth_accounts" GROUP BY "issuer", "account_id" HAVING count(*) > 1
  ) collisions;
  IF dupes > 0 THEN
    RAISE EXCEPTION '% duplicate (issuer, account_id) key(s) in auth_accounts; resolve ownership before creating the unique index', dupes;
  END IF;
END $$;--> statement-breakpoint

ALTER TABLE "auth_accounts" ALTER COLUMN "issuer" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "account_issuer_accountId_uidx" ON "auth_accounts" USING btree ("issuer","account_id");
