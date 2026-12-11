import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@renkonos/ui";
import { Eye, EyeOff } from "lucide-react";
import type { ReactNode } from "react";

type SecretInputProps = {
  id: string;
  name?: string;
  value: string;
  reveal: boolean;
  onToggleReveal: () => void;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Extra controls in the trailing addon (e.g. copy). */
  trailing?: ReactNode;
};

/** Password/text input with reveal toggle — shared by provider + MCP secrets. */
export const SecretInput = ({
  id,
  name,
  value,
  reveal,
  onToggleReveal,
  onChange,
  onBlur,
  trailing,
}: SecretInputProps) => (
  <InputGroup className="border-border/50 bg-background">
    <InputGroupInput
      id={id}
      name={name}
      type={reveal ? "text" : "password"}
      value={value}
      onBlur={onBlur}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="off"
      spellCheck={false}
      className="font-mono text-xs"
    />
    <InputGroupAddon align="inline-end">
      <InputGroupButton
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={onToggleReveal}
        aria-label={reveal ? "Hide API key" : "Reveal API key"}
      >
        {reveal ? <EyeOff /> : <Eye />}
      </InputGroupButton>
      {trailing}
    </InputGroupAddon>
  </InputGroup>
);
