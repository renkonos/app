import { Button } from "@renkonos/ui/ui/button";
import tw from "@styled-cva/react";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { AGENT_SETUP_PROMPT } from "../content/agent-setup";
import { AgentLogo, type AgentLogoId } from "./agent-logos";

const PromptText = tw.pre(
  [
    "overflow-x-auto p-4 font-mono text-xs leading-relaxed",
    "whitespace-pre-wrap text-foreground/90",
  ],
  { variants: { $folded: "max-h-40 overflow-y-hidden" } },
);

type CopyPromptButtonProps = {
  variant?: "default" | "outline";
};

const AGENTS: readonly AgentLogoId[] = [
  "claude-code",
  "grok-build",
  "codex",
  "antigravity",
];

const useCopied = (value: string) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in insecure contexts.
    }
  };
  return { copied, copy };
};

export const CopyPromptButton = ({
  variant = "default",
}: CopyPromptButtonProps) => {
  const { copied, copy } = useCopied(AGENT_SETUP_PROMPT);
  return (
    <Button type="button" variant={variant} onClick={copy}>
      {copied ? (
        <Check data-icon="inline-start" />
      ) : (
        <Copy data-icon="inline-start" />
      )}
      <span aria-live="polite">
        {copied ? "Copied — paste into your agent" : "Copy setup prompt"}
      </span>
    </Button>
  );
};

/** The whole prompt, readable before it is copied: nothing runs unseen. */
export const AgentPromptCard = () => {
  const [open, setOpen] = useState(false);

  return (
    <section className="flex flex-col gap-5 rounded-lg border border-border/70 bg-card p-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2.5 text-muted-foreground">
          {AGENTS.map((id) => (
            <AgentLogo key={id} id={id} className="size-4" />
          ))}
        </div>
        <h2 className="font-display text-2xl font-medium tracking-tight">
          Let your agent set it up.
        </h2>
        <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
          Paste this into Claude Code, Grok Build, Codex, or Antigravity CLI. It
          clones RenkonOS, asks which models to run, starts the stack, and
          connects itself over MCP.
        </p>
      </div>

      <div className="relative overflow-hidden rounded-md border border-border/60 bg-background/60">
        <PromptText $folded={!open}>{AGENT_SETUP_PROMPT}</PromptText>
        {open ? null : (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-background to-transparent" />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <CopyPromptButton />
        <Button
          type="button"
          variant="ghost"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          {open ? "Hide prompt" : "Read the full prompt"}
        </Button>
      </div>
    </section>
  );
};
