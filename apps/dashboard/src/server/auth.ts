import { logger } from "@renkonos/core";
import {
  authAccounts,
  authSessions,
  authUsers,
  authVerifications,
  getDb,
} from "@renkonos/storage";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { count } from "drizzle-orm";
import { getDashboardServices } from "~/server/agent/services";

/**
 * Cookie signing secret. The session token itself is random and validated
 * against the database, so a known fallback secret does not let anyone mint
 * sessions — but set RENKONOS_AUTH_SECRET for anything beyond localhost.
 */
const FALLBACK_SECRET = "renkonos-local-dev-secret";

const isLoopbackOrigin = (origin: string): boolean => {
  try {
    const { hostname, protocol } = new URL(origin);
    return (
      protocol === "http:" &&
      (hostname === "localhost" || hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
};

/** Same-origin by Host header — covers LAN IPs/hostnames and proxies. */
const isSameHostOrigin = (origin: string, request?: Request): boolean => {
  const host = request?.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};

/** Zero rows in auth_users ⇒ the instance is unclaimed (setup must run). */
export async function countAuthUsers(): Promise<number> {
  const [row] = await getDb().select({ value: count() }).from(authUsers);
  return row?.value ?? 0;
}

function buildAuth() {
  const secret = process.env.RENKONOS_AUTH_SECRET;
  if (!secret) {
    logger.warn(
      "auth: RENKONOS_AUTH_SECRET not set — using a well-known dev secret. " +
        "Fine on localhost; set it if the dashboard is reachable by others.",
    );
  }
  return betterAuth({
    appName: "RenkonOS",
    secret: secret ?? FALLBACK_SECRET,
    // Local-first app served from whatever host/port the user runs it on —
    // trust loopback plus whatever origin matches the request's own Host
    // header (LAN IPs, hostnames) instead of pinning one baseURL.
    trustedOrigins: (request) => {
      const origin = request?.headers.get("origin");
      if (!origin) return [];
      if (isLoopbackOrigin(origin) || isSameHostOrigin(origin, request)) {
        return [origin];
      }
      return [];
    },
    advanced: {
      // better-auth defaults secure cookies to NODE_ENV=production when no
      // baseURL is set, which silently drops the session cookie on plain-http
      // deployments (LAN boxes) — sign-in "succeeds" but never sticks. This
      // app is typically served over http, so secure is opt-in for TLS
      // setups via RENKONOS_SECURE_COOKIES=1.
      useSecureCookies: process.env.RENKONOS_SECURE_COOKIES === "1",
    },
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
      },
    }),
    emailAndPassword: { enabled: true },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    plugins: [admin()],
    // Open-webui model: the wizard's first sign-up claims the instance as
    // master admin; afterwards public sign-up is closed and only the admin
    // plugin's create-user (admin session required) can add accounts.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        if ((await countAuthUsers()) > 0) {
          throw new APIError("FORBIDDEN", {
            message:
              "Sign-up is closed. Ask an admin to create an account for you.",
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: {
              ...user,
              // First account is always master admin; later ones keep the
              // role the admin picked (create-user), defaulting to "user".
              role:
                (await countAuthUsers()) === 0
                  ? "admin"
                  : ((user as { role?: string | null }).role ?? "user"),
            },
          }),
        },
      },
    },
  });
}

let authInstance: ReturnType<typeof buildAuth> | null = null;

/**
 * Lazily constructed so the storage pool (and its migrations) are
 * initialized by the service graph before better-auth touches the DB.
 */
export async function getAuth() {
  if (!authInstance) {
    await getDashboardServices();
    authInstance = buildAuth();
  }
  return authInstance;
}

export type Auth = Awaited<ReturnType<typeof getAuth>>;
