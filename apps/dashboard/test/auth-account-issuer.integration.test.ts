import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { isErr } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import {
  authAccounts,
  authSessions,
  authUsers,
  authVerifications,
  initializeStorage,
  setupDatabase,
} from "@renkonos/storage";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin } from "better-auth/plugins";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

/**
 * Verifies better-auth 1.7.3+ credential sign-up and sign-in against the
 * Drizzle `auth_accounts` schema (without the reverted 1.7.0–1.7.2 `issuer`
 * column).
 */

const DB_URL =
  process.env.DATABASE_URL ??
  "postgres://postgres:postgres@localhost:5433/postgres";

const client = new SQL(DB_URL);

const buildAuth = () =>
  betterAuth({
    appName: "RenkonOS",
    // Mirrors apps/dashboard/src/server/auth.ts; long enough to avoid the
    // library's low-entropy warning muddying test output.
    secret: "renkonos-integration-test-secret-000000000000",
    advanced: { useSecureCookies: false },
    database: drizzleAdapter(drizzle({ client }), {
      provider: "pg",
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
      },
    }),
    emailAndPassword: { enabled: true },
    plugins: [admin()],
  });

const uniqueEmail = () =>
  `issuer-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

// Migrates but does not clean: this file can run against the dev database, and
// every row created is namespaced by a unique email. `setupTestDatabase()` would
// wipe the workspaces there.
beforeAll(async () => {
  initializeStorage(SettingsSchema.parse({}));
  const ready = await setupDatabase();
  if (isErr(ready)) throw ready.error;
});
afterAll(() => client.close());

describe("auth_accounts credential auth", () => {
  it("writes a credential account row on email/password sign-up", async () => {
    const auth = buildAuth();
    const email = uniqueEmail();

    const signUp = await auth.api.signUpEmail({
      body: {
        email,
        password: "integration-password-123456",
        name: "Issuer Test",
      },
    });

    const rows = await client`
      select provider_id, account_id, user_id
      from auth_accounts where user_id = ${signUp.user.id}`;

    expect(rows).toHaveLength(1);
    expect(rows[0].provider_id).toBe("credential");
    expect(rows[0].account_id).toBe(signUp.user.id);
  });

  it("lets a newly signed-up credential account sign in", async () => {
    const auth = buildAuth();
    const email = uniqueEmail();
    const password = "integration-password-123456";

    await auth.api.signUpEmail({
      body: { email, password, name: "Issuer Test" },
    });
    const signIn = await auth.api.signInEmail({ body: { email, password } });

    expect(signIn.user?.email).toBe(email);
  });
});
