import { isErr } from "@onrails/result";
import { createFileRoute } from "@tanstack/react-router";
import {
  buildAppleMobileConfig,
  formatCertFilename,
  readConfiguredTlsCaCert,
} from "~/server/tls-cert";

/**
 * Public download endpoint for an Apple Configuration Profile (.mobileconfig)
 * wrapping the instance's LAN Root CA certificate for iOS, iPadOS, and macOS.
 */
type RouteHandlerCtx = { request: Request };

export const Route = createFileRoute("/api/tls/ca.mobileconfig")({
  server: {
    handlers: {
      GET: async ({ request }: RouteHandlerCtx) => {
        const result = await readConfiguredTlsCaCert();
        if (isErr(result) || !result.value) {
          return new Response("No LAN TLS CA certificate configured.", {
            status: 404,
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }
        const host = new URL(request.url).hostname;
        const filename = formatCertFilename(host, "mobileconfig");
        const profile = buildAppleMobileConfig({
          derBase64: result.value.derBase64,
          fingerprintSha256: result.value.fingerprintSha256,
          host,
          displayName: result.value.subject || `RenkonOS CA (${host})`,
        });
        return new Response(profile, {
          headers: {
            "content-type": "application/x-apple-aspen-config",
            "content-disposition": `attachment; filename="${filename}"`,
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
