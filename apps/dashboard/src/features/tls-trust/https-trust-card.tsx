import { Button, copyToClipboard } from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { Check, Copy, ExternalLink, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { SettingsCard } from "~/components/settings-card";
import { TLS_CA_ENV_VAR, type TlsCertInfoDto } from "~/lib/tls-cert-shared";
import { buildTrustUrls } from "./client-platform";
import { QrCode } from "./qr-code";
import { TrustGuide } from "./trust-guide";

type HttpsTrustCardProps = {
  cert: TlsCertInfoDto;
};

type OnboardingQrPanelProps = {
  httpTrustUrl: string;
};

function OnboardingQrPanel({ httpTrustUrl }: OnboardingQrPanelProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleCopyUrl = useCallback(async () => {
    const ok = await copyToClipboard(httpTrustUrl);
    if (!ok) {
      toast.error("Failed to copy onboarding link");
      return;
    }
    setCopiedUrl(true);
    toast.success("Onboarding link copied");
    window.setTimeout(() => setCopiedUrl(false), 1800);
  }, [httpTrustUrl]);

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <QrCode
        value={httpTrustUrl}
        size={136}
        label={`QR code for ${httpTrustUrl}`}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/40 px-2.5 py-2">
          <code className="min-w-0 flex-1 truncate font-mono text-foreground text-xs">
            {httpTrustUrl}
          </code>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={handleCopyUrl}
            aria-label="Copy onboarding URL"
          >
            {copiedUrl ? (
              <Check className="size-3.5 text-status-healthy" aria-hidden />
            ) : (
              <Copy className="size-3.5" aria-hidden />
            )}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Opens the standalone trust guide without requiring sign-in. On iOS,
          scan with the Camera app to open in Safari.
        </p>
        <div>
          <Button
            variant="outline"
            size="sm"
            render={<Link to="/trust" />}
            className="font-mono text-xs"
          >
            Open trust guide
            <ExternalLink className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}

type TrustRowProps = {
  name: string;
  blurb: string;
  children: React.ReactNode;
};

const TrustRow = ({ name, blurb, children }: TrustRowProps) => (
  <div className="grid grid-cols-1 gap-4 py-5 first:pt-0 last:pb-0 md:grid-cols-12 md:gap-8">
    <div className="md:col-span-4">
      <div className="font-medium text-foreground text-sm">{name}</div>
      <p className="mt-1 text-muted-foreground text-xs leading-relaxed">
        {blurb}
      </p>
    </div>
    <div className="min-w-0 md:col-span-8">{children}</div>
  </div>
);

export function HttpsTrustCard({ cert }: HttpsTrustCardProps) {
  const [origin, setOrigin] = useState("http://localhost");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const urls = useMemo(() => buildTrustUrls(origin), [origin]);

  return (
    <SettingsCard
      icon={ShieldCheck}
      title="LAN HTTPS"
      description="Install this instance's local root CA certificate on phones and laptops so HTTPS works without browser warnings."
    >
      {cert.configured ? (
        <div className="divide-y divide-border/50">
          <TrustRow
            name="Add another device"
            blurb="Scan on a phone or tablet to download and install the certificate over plain HTTP before switching to HTTPS."
          >
            <OnboardingQrPanel httpTrustUrl={urls.httpTrustUrl} />
          </TrustRow>

          <TrustRow
            name="Certificate & steps"
            blurb="Download the root CA or copy a one-line install command for any operating system."
          >
            <TrustGuide cert={cert} />
          </TrustRow>
        </div>
      ) : (
        <div className="rounded-lg border border-border/60 border-dashed bg-muted/20 p-4 text-muted-foreground text-xs leading-relaxed">
          No LAN root CA certificate is configured. Set{" "}
          <code className="font-mono text-foreground">{TLS_CA_ENV_VAR}</code> to
          your reverse proxy&apos;s root CA PEM path (for example Caddy&apos;s{" "}
          <code className="font-mono text-foreground">root.crt</code>) to enable
          one-click certificate download and QR onboarding.
        </div>
      )}
    </SettingsCard>
  );
}
