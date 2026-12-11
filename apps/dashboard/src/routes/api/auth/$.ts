import { createFileRoute } from "@tanstack/react-router";
import { getAuth } from "~/server/auth";

/**
 * better-auth catch-all: sign-in/out, session, and admin-plugin endpoints
 * all live under /api/auth/*. The library does its own routing off the
 * request URL; we just hand it the raw Request.
 */
type RouteHandlerCtx = { request: Request };

const handle = async ({ request }: RouteHandlerCtx) =>
  (await getAuth()).handler(request);

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
    },
  },
});
