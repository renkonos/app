import { isErr } from "@onrails/result";
import { createFileRoute } from "@tanstack/react-router";
import { formatCertFilename, readConfiguredTlsCaCert } from "~/server/tls-cert";

/**
 * Public download endpoint for the instance's LAN Root CA certificate (PEM).
 * Unauthenticated by design so brand-new devices can install the CA before
 * signing in (and over plain HTTP via a reverse-proxy exception).
 */
type RouteHandlerCtx = { request: Request };

export const Route = createFileRoute("/api/tls/ca.crt")({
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
        const filename = formatCertFilename(host, "crt");
        return new Response(result.value.pem, {
          headers: {
            "content-type": "application/x-x509-ca-cert",
            "content-disposition": `attachment; filename="${filename}"`,
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
