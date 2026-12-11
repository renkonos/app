import {
  Alert,
  AlertDescription,
  AlertTitle,
  buttonVariants,
} from "@renkonos/ui";
import { Link } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { useAppState } from "~/providers/app-state";

type ModelGuardAlertProps = { message: string };

/**
 * Shown by both the single + batch ingest forms when the pre-flight readiness
 * check reports an unset embedding/extraction model. Links to inference
 * settings so the user can resolve it before (re)submitting.
 */
export const ModelGuardAlert = ({ message }: ModelGuardAlertProps) => {
  const { workspaceId } = useAppState();
  return (
    <Alert variant="destructive">
      <AlertCircle className="size-4" />
      <AlertTitle>Set ingestion models first</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <p className="text-sm">{message}</p>
        <Link
          to="/w/$workspaceId/settings"
          params={{ workspaceId }}
          className={buttonVariants({ size: "sm", variant: "outline" })}
        >
          Open inference settings
        </Link>
      </AlertDescription>
    </Alert>
  );
};
