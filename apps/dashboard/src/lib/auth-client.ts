import { adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * Same-origin auth client. Resolved from `window` at runtime so the one
 * build works on any port (dev 4899, docker 4860, …); the SSR fallback is
 * never used for real calls — guards read the session server-side.
 */
const baseURL =
  typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:4860";

export const authClient = createAuthClient({
  baseURL,
  plugins: [adminClient()],
});
