import { match } from "@onrails/pattern";
import { Button, cn, copyToClipboard } from "@renkonos/ui";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { TlsCertInfoDto } from "~/lib/tls-cert-shared";
import {
  buildInstallCommands,
  buildTrustUrls,
  CLIENT_PLATFORM_LABELS,
  CLIENT_PLATFORMS,
  type ClientPlatform,
  detectClientPlatform,
  type InstallCommands,
  isIosNonSafari,
} from "./client-platform";

export type ConfiguredTlsCert = Extract<TlsCertInfoDto, { configured: true }>;

type TrustProbeState = "idle" | "checking" | "trusted" | "untrusted";

type CommandSnippetProps = {
  label?: string;
  command: string;
};

function CommandSnippet({ label, command }: CommandSnippetProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(command);
    if (!ok) {
      toast.error("Failed to copy command");
      return;
    }
    setCopied(true);
    toast.success("Copied to clipboard");
    window.setTimeout(() => setCopied(false), 1800);
  }, [command]);

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <span className="font-mono text-[10px] text-muted-foreground uppercase tracking-wider">
          {label}
        </span>
      ) : null}
      <div className="flex items-start gap-2 rounded-md border border-border/60 bg-muted/40 p-2.5">
        <code className="min-w-0 flex-1 overflow-x-auto break-all font-mono text-[11px] text-foreground leading-relaxed">
          {command}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={handleCopy}
          aria-label="Copy command"
          className="shrink-0"
        >
          {copied ? (
            <Check className="size-3.5 text-status-healthy" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </Button>
      </div>
    </div>
  );
}

type StepItem = {
  id: string;
  content: React.ReactNode;
};

type StepListProps = {
  steps: readonly StepItem[];
};

const StepList = ({ steps }: StepListProps) => (
  <ol className="flex flex-col gap-2 text-muted-foreground text-xs leading-relaxed">
    {steps.map((step, index) => (
      <li key={step.id} className="flex gap-2.5">
        <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border/60 bg-muted/50 font-mono text-[10px] text-foreground">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1">{step.content}</span>
      </li>
    ))}
  </ol>
);

type PlatformTabsProps = {
  platform: ClientPlatform;
  onSelect: (platform: ClientPlatform) => void;
};

const PlatformTabs = ({ platform, onSelect }: PlatformTabsProps) => (
  <div
    className="flex flex-wrap gap-1.5"
    role="tablist"
    aria-label="Client operating system"
  >
    {CLIENT_PLATFORMS.map((id) => {
      const active = platform === id;
      return (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => onSelect(id)}
          className={cn(
            "rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors",
            active
              ? "border-primary/60 bg-primary/10 text-foreground"
              : "border-border/50 bg-muted/30 text-muted-foreground hover:border-border hover:text-foreground",
          )}
        >
          {CLIENT_PLATFORM_LABELS[id]}
        </button>
      );
    })}
  </div>
);

type SubjectProps = {
  subject: string;
};

const IosInstructions = ({ subject }: SubjectProps) => (
  <StepList
    steps={[
      {
        id: "ios-download",
        content: (
          <>
            Tap <strong>Download Apple profile</strong> in Safari, then tap{" "}
            <strong>Allow</strong>.
          </>
        ),
      },
      {
        id: "ios-install",
        content: (
          <>
            Open <strong>Settings → Profile Downloaded</strong> (or{" "}
            <strong>General → VPN &amp; Device Management</strong>) and tap{" "}
            <strong>Install</strong>.
          </>
        ),
      },
      {
        id: "ios-trust",
        content: (
          <>
            Enable full trust:{" "}
            <strong>
              Settings → General → About → Certificate Trust Settings
            </strong>{" "}
            → toggle ON <strong>{subject}</strong>.
          </>
        ),
      },
    ]}
  />
);

type MacosInstructionsProps = {
  subject: string;
  command: string;
};

const MacosInstructions = ({ subject, command }: MacosInstructionsProps) => (
  <>
    <CommandSnippet label="Fastest — run in Terminal" command={command} />
    <StepList
      steps={[
        {
          id: "mac-profile",
          content: (
            <>
              Or download the <strong>.mobileconfig</strong> profile and open{" "}
              <strong>System Settings → General → Device Management</strong> to
              install it.
            </>
          ),
        },
        {
          id: "mac-keychain",
          content: (
            <>
              In <strong>Keychain Access</strong>, open{" "}
              <strong>{subject}</strong> → <strong>Trust</strong> → set SSL to{" "}
              <strong>Always Trust</strong>.
            </>
          ),
        },
      ]}
    />
  </>
);

const AndroidInstructions = () => (
  <StepList
    steps={[
      {
        id: "android-download",
        content: (
          <>
            Tap <strong>Download root certificate (.crt)</strong>.
          </>
        ),
      },
      {
        id: "android-settings",
        content: (
          <>
            Open{" "}
            <strong>
              Settings → Security &amp; privacy → More security settings →
              Encryption &amp; credentials
            </strong>
            .
          </>
        ),
      },
      {
        id: "android-install",
        content: (
          <>
            Tap <strong>Install a certificate → CA certificate</strong>, confirm{" "}
            <strong>Install anyway</strong>, and select the downloaded{" "}
            <code>.crt</code> file.
          </>
        ),
      },
    ]}
  />
);

type CommandOnlyProps = {
  command: string;
};

const WindowsInstructions = ({ command }: CommandOnlyProps) => (
  <>
    <CommandSnippet
      label="Fastest — run in PowerShell (Admin)"
      command={command}
    />
    <StepList
      steps={[
        {
          id: "win-open",
          content: (
            <>
              Or double-click the downloaded <code>.crt</code> file and choose{" "}
              <strong>Install Certificate</strong>.
            </>
          ),
        },
        {
          id: "win-store",
          content: (
            <>
              Select <strong>Local Machine</strong> →{" "}
              <strong>Place all certificates in the following store</strong> →{" "}
              <strong>Trusted Root Certification Authorities</strong>.
            </>
          ),
        },
      ]}
    />
  </>
);

type PlatformInstructionsProps = {
  platform: ClientPlatform;
  subject: string;
  commands: InstallCommands;
};

const PlatformInstructions = ({
  platform,
  subject,
  commands,
}: PlatformInstructionsProps) => (
  <div className="flex flex-col gap-3 rounded-lg border border-border/50 bg-muted/20 p-3.5">
    {match(platform)
      .with("ios", () => <IosInstructions subject={subject} />)
      .with("macos", () => (
        <MacosInstructions subject={subject} command={commands.macos} />
      ))
      .with("android", () => <AndroidInstructions />)
      .with("windows", () => <WindowsInstructions command={commands.windows} />)
      .with("linux", () => (
        <div className="flex flex-col gap-3">
          <CommandSnippet
            label="Fedora / RHEL"
            command={commands.linuxFedora}
          />
          <CommandSnippet
            label="Debian / Ubuntu"
            command={commands.linuxDebian}
          />
        </div>
      ))
      .exhaustive()}
  </div>
);

type FingerprintRowProps = {
  subject: string;
  fingerprint: string;
};

function FingerprintRow({ subject, fingerprint }: FingerprintRowProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(fingerprint);
    if (!ok) {
      toast.error("Failed to copy fingerprint");
      return;
    }
    setCopied(true);
    toast.success("SHA-256 fingerprint copied");
    window.setTimeout(() => setCopied(false), 1800);
  }, [fingerprint]);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-muted-foreground uppercase tracking-wider">
          {subject} · SHA-256 fingerprint
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={handleCopy}
          className="h-6 gap-1 px-1.5 font-mono text-[10px]"
        >
          {copied ? (
            <Check className="size-3 text-status-healthy" aria-hidden />
          ) : (
            <Copy className="size-3" aria-hidden />
          )}
          Copy
        </Button>
      </div>
      <code className="break-all rounded-md border border-border/40 bg-muted/30 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground">
        {fingerprint}
      </code>
    </div>
  );
}

type TrustVerifyBarProps = {
  isHttps: boolean;
  httpsHomeUrl: string;
};

function TrustVerifyBar({ isHttps, httpsHomeUrl }: TrustVerifyBarProps) {
  const [probe, setProbe] = useState<TrustProbeState>("idle");

  const checkHttpsTrust = useCallback(async () => {
    if (isHttps) {
      setProbe("trusted");
      return;
    }
    setProbe("checking");
    try {
      await fetch(`${httpsHomeUrl}api/auth/get-session`, {
        mode: "no-cors",
        cache: "no-store",
      });
      setProbe("trusted");
    } catch {
      setProbe("untrusted");
    }
  }, [isHttps, httpsHomeUrl]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-border/50 border-t pt-4">
      <div className="flex items-center gap-2">
        {isHttps || probe === "trusted" ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-status-healthy">
            <CheckCircle2 className="size-3.5" aria-hidden />
            HTTPS certificate trusted
          </span>
        ) : probe === "untrusted" ? (
          <span className="font-mono text-[11px] text-status-active">
            Not trusted yet — finish steps above, then retry
          </span>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={checkHttpsTrust}
            disabled={probe === "checking"}
            className="font-mono text-xs"
          >
            <RefreshCw
              className={cn("size-3.5", probe === "checking" && "animate-spin")}
              aria-hidden
            />
            Test HTTPS trust
          </Button>
        )}
      </div>
      <Button
        render={<a href={httpsHomeUrl} />}
        variant="default"
        size="sm"
        className="font-mono text-xs"
      >
        Open RenkonOS
        <ExternalLink className="size-3.5" aria-hidden />
      </Button>
    </div>
  );
}

type TrustGuideProps = {
  cert: ConfiguredTlsCert;
  /** Render the live HTTPS probe + "Open RenkonOS" button (used on /trust). */
  showVerifyAction?: boolean;
};

export function TrustGuide({
  cert,
  showVerifyAction = false,
}: TrustGuideProps) {
  const [platform, setPlatform] = useState<ClientPlatform>("macos");
  const [nonSafariIos, setNonSafariIos] = useState(false);
  const [origin, setOrigin] = useState("http://localhost");
  const [isHttps, setIsHttps] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent;
    setPlatform(detectClientPlatform(ua, navigator.maxTouchPoints ?? 0));
    setNonSafariIos(isIosNonSafari(ua));
    setOrigin(window.location.origin);
    setIsHttps(window.location.protocol === "https:");
  }, []);

  const urls = useMemo(() => buildTrustUrls(origin), [origin]);
  const commands = useMemo(() => buildInstallCommands(urls), [urls]);
  const isApple = platform === "ios" || platform === "macos";

  return (
    <div className="flex flex-col gap-5">
      <PlatformTabs platform={platform} onSelect={setPlatform} />

      {platform === "ios" && nonSafariIos ? (
        <div className="flex items-start gap-2.5 rounded-md border border-status-active/40 bg-status-active/10 p-3 text-foreground text-xs leading-relaxed">
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-status-active"
            aria-hidden
          />
          <span>
            Open this page in <strong>Safari</strong> to install configuration
            profiles on iOS. Chrome and Firefox on iOS cannot install root
            certificates directly.
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          render={
            <a href={isApple ? cert.mobileconfigPath : cert.crtPath} download />
          }
          className="font-mono text-xs"
        >
          <Download className="size-3.5" aria-hidden />
          {isApple
            ? "Download Apple profile (.mobileconfig)"
            : "Download root certificate (.crt)"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          render={
            <a href={isApple ? cert.crtPath : cert.mobileconfigPath} download />
          }
          className="font-mono text-xs"
        >
          {isApple ? "Raw PEM (.crt)" : "Apple profile (.mobileconfig)"}
        </Button>
      </div>

      <PlatformInstructions
        platform={platform}
        subject={cert.subject}
        commands={commands}
      />

      <FingerprintRow
        subject={cert.subject}
        fingerprint={cert.fingerprintSha256}
      />

      {showVerifyAction ? (
        <TrustVerifyBar isHttps={isHttps} httpsHomeUrl={urls.httpsHomeUrl} />
      ) : null}
    </div>
  );
}
