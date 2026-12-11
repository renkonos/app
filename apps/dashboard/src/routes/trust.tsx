import { Button } from "@renkonos/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { AuthShell } from "~/features/auth/auth-shell";
import { TrustGuide } from "~/features/tls-trust/trust-guide";
import { TLS_CA_ENV_VAR } from "~/lib/tls-cert-shared";
import { getTlsCertInfo } from "~/server/services";

export const Route = createFileRoute("/trust")({
  loader: async () => ({
    tlsCert: await getTlsCertInfo(),
  }),
  component: TrustRoute,
});

function TrustRoute() {
  const { tlsCert } = Route.useLoaderData();

  return (
    <AuthShell
      title="Trust this instance"
      description="Install this server's local root certificate once so your browser trusts RenkonOS over HTTPS without warnings."
      badge={tlsCert.configured ? "LAN HTTPS ready" : "Not configured"}
      badgeTone={tlsCert.configured ? "claimed" : "unclaimed"}
      maxWidthClassName="max-w-xl"
    >
      {tlsCert.configured ? (
        <TrustGuide cert={tlsCert} showVerifyAction />
      ) : (
        <div className="flex flex-col gap-4 rounded-lg border border-border/60 border-dashed bg-muted/20 p-5 text-muted-foreground text-sm leading-relaxed">
          <p>
            No LAN root CA certificate is configured on this server. Set{" "}
            <code className="font-mono text-foreground text-xs">
              {TLS_CA_ENV_VAR}
            </code>{" "}
            to the PEM path of your reverse proxy&apos;s local root CA (for
            example Caddy&apos;s <code>root.crt</code>) and restart the
            dashboard.
          </p>
          <div>
            <Button
              variant="outline"
              size="sm"
              render={<Link to="/" />}
              className="font-mono text-xs"
            >
              <ArrowLeft className="size-3.5" aria-hidden />
              Back to dashboard
            </Button>
          </div>
        </div>
      )}
    </AuthShell>
  );
}
