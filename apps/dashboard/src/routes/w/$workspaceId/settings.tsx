import { AppearanceSettingsCard } from "@renkonos/ui";
import { createFileRoute, useRouteContext } from "@tanstack/react-router";
import { ListTree } from "lucide-react";
import { useMemo } from "react";
import { AccountsCard } from "~/features/auth/accounts-card";
import { AgentToolsCard } from "~/features/settings/agent-tools-card";
import { ApiKeysCard } from "~/features/settings/api-keys-card";
import { AudioSettingsCard } from "~/features/settings/audio-settings-card";
import { InfrastructureSettingsCard } from "~/features/settings/infrastructure-settings-card";
import { McpAccessCard } from "~/features/settings/mcp-access-card";
import { McpClientsCard } from "~/features/settings/mcp-clients-card";
import { ModelRoutingCard } from "~/features/settings/model-routing-card";
import { ProviderSettingsCard } from "~/features/settings/provider-settings-card";
import { SettingsNav } from "~/features/settings/settings-nav";
import { SettingsSaveBar } from "~/features/settings/settings-save-bar";
import { SidecarsCard } from "~/features/settings/sidecars-card";
import { useSettingsForm } from "~/features/settings/use-settings-form";
import { VoiceSettingsCard } from "~/features/settings/voice-settings-card";
import { HttpsTrustCard } from "~/features/tls-trust/https-trust-card";
import { WorkspacesSettingsCard } from "~/features/workspaces/workspaces-settings-card";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { PageHeader } from "~/layout/page-header";
import { useShellView } from "~/layout/shell/workbench-views";
import {
  getLlmProviderStatus,
  getSettings,
  getTlsCertInfo,
  getVoiceCapabilities,
} from "~/server/services";
import { listAgentTools } from "~/server/services/agent-tools";
import { listApiKeys } from "~/server/services/api-keys";
import {
  getSidecarControlStatus,
  getSidecarsStatus,
} from "~/server/services/sidecars";

export const Route = createFileRoute("/w/$workspaceId/settings")({
  // Full, secret-bearing settings live only here — the settings form edits
  // provider keys and the MCP key, so this page (unlike the app shell) needs
  // them. Fetched behind the root beforeLoad auth gate.
  loader: async () => ({
    settings: await getSettings(),
    apiKeys: await listApiKeys(),
    agentTools: await listAgentTools(),
    sidecars: await getSidecarsStatus().catch(() => []),
    sidecarControl: await getSidecarControlStatus().catch(() => ({
      available: false,
      details: "Docker controls are unavailable to the dashboard process.",
    })),
    llmProviderStatus: await getLlmProviderStatus().catch(() => []),
    voiceCapabilities: await getVoiceCapabilities(),
    tlsCert: await getTlsCertInfo(),
  }),
  component: SettingsRoute,
});

function SettingsRoute() {
  const { workspaces, llmModels } = useRootLoaderData();
  const {
    settings,
    apiKeys,
    agentTools,
    sidecars,
    sidecarControl,
    llmProviderStatus,
    voiceCapabilities,
    tlsCert,
  } = Route.useLoaderData();
  const { auth } = useRouteContext({ from: "__root__" });
  const form = useSettingsForm(settings);
  const isAdmin = auth.user?.role === "admin";

  const sectionsView = useMemo(
    () => ({
      title: "Sections",
      icon: <ListTree className="size-3.5 shrink-0" aria-hidden />,
      body: <SettingsNav isAdmin={isAdmin} />,
    }),
    [isAdmin],
  );
  useShellView("settingsNav", sectionsView);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Settings"
        description="Connection, inference provider, and runtime preferences."
      />

      <div className="min-w-0 flex-1 space-y-8">
        <section id="appearance" className="scroll-mt-6">
          <AppearanceSettingsCard />
        </section>

        <section id="workspaces" className="scroll-mt-6">
          <WorkspacesSettingsCard workspaces={workspaces} />
        </section>

        <section id="audio" className="scroll-mt-6">
          <AudioSettingsCard />
        </section>

        <section id="voice" className="scroll-mt-6">
          <VoiceSettingsCard ttsAvailable={voiceCapabilities.tts} />
        </section>

        {isAdmin && auth.user ? (
          <section id="accounts" className="scroll-mt-6">
            <AccountsCard currentUser={auth.user} />
          </section>
        ) : null}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            form.handleSubmit();
          }}
          className="space-y-8"
        >
          <section id="infrastructure" className="scroll-mt-6">
            <InfrastructureSettingsCard form={form} />
          </section>

          <section id="https" className="scroll-mt-6">
            <HttpsTrustCard cert={tlsCert} />
          </section>

          <section id="sidecars" className="scroll-mt-6">
            <SidecarsCard
              initialSidecars={sidecars}
              initialControl={sidecarControl}
              isAdmin={isAdmin}
            />
          </section>

          <section id="providers" className="scroll-mt-6">
            <ProviderSettingsCard
              form={form}
              llmModels={llmModels}
              initialProviderStatus={llmProviderStatus}
            />
          </section>

          <section id="routing" className="scroll-mt-6">
            <ModelRoutingCard form={form} llmModels={llmModels} />
          </section>

          <section id="agent-tools" className="scroll-mt-6">
            <AgentToolsCard form={form} tools={agentTools} />
          </section>

          <section id="mcp" className="scroll-mt-6">
            <McpAccessCard form={form} />
          </section>

          {/*
              Issued keys use their own mutations (type="button" throughout),
              so nesting inside the settings form is safe and keeps nav order
              aligned with SETTINGS_SECTIONS.
            */}
          <section id="api-keys" className="scroll-mt-6">
            <ApiKeysCard apiKeys={apiKeys} />
          </section>

          <section id="mcp-clients" className="scroll-mt-6">
            <McpClientsCard form={form} />
          </section>

          <SettingsSaveBar form={form} />
        </form>
      </div>
    </div>
  );
}
