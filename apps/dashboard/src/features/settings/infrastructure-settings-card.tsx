import { FieldGroup } from "@renkonos/ui";
import { Database } from "lucide-react";
import { SettingsCard } from "~/components/settings-card";
import { useRootLoaderData } from "~/hooks/use-root-loader-data";
import { LOG_LEVEL_OPTIONS } from "./constants";
import {
  DefaultWorkspaceField,
  SettingsSelectField,
  SettingsTextField,
} from "./infrastructure-settings-fields";
import { SettingsRow } from "./settings-row";
import type { SettingsFormApi } from "./use-settings-form";

type InfrastructureSettingsCardProps = {
  form: SettingsFormApi;
};

const InfraRow = ({
  name,
  blurb,
  children,
}: React.ComponentProps<typeof SettingsRow>) => (
  <SettingsRow name={name} blurb={blurb}>
    <FieldGroup className="gap-4">{children}</FieldGroup>
  </SettingsRow>
);

export const InfrastructureSettingsCard = ({
  form,
}: InfrastructureSettingsCardProps) => {
  const { workspaces } = useRootLoaderData();
  return (
    <SettingsCard
      icon={Database}
      title="Infrastructure"
      description="Core service endpoints and storage configuration."
    >
      <div className="divide-y divide-border/50">
        <InfraRow
          name="Database"
          blurb="PostgreSQL connection used by the dashboard and workers."
        >
          <SettingsTextField
            form={form}
            name="databaseUrl"
            label="Database URL"
            description="PostgreSQL connection string."
          />
        </InfraRow>
        <InfraRow
          name="MCP port"
          blurb="Local bind port for the Model Context Protocol server."
        >
          <SettingsTextField
            form={form}
            name="mcpPort"
            type="number"
            label="MCP Server Port"
            description="Local port for the Model Context Protocol server."
          />
        </InfraRow>
        <InfraRow
          name="Workspace"
          blurb="Fallback when the URL and cookie omit a selection."
        >
          <DefaultWorkspaceField form={form} workspaces={workspaces} />
        </InfraRow>
        <InfraRow name="Logging" blurb="Server log verbosity.">
          <SettingsSelectField
            form={form}
            name="logLevel"
            label="Log Level"
            placeholder="Select log level"
            description="Log verbosity."
            options={LOG_LEVEL_OPTIONS}
          />
        </InfraRow>
      </div>
    </SettingsCard>
  );
};
