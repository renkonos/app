import { Button, RenkonSpinner } from "@renkonos/ui";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AuthField } from "~/features/auth/auth-field";
import { AuthShell } from "~/features/auth/auth-shell";
import { useAuthSubmit } from "~/features/auth/use-auth-submit";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/setup")({
  component: SetupRoute,
});

const EMPTY_FORM = { name: "", email: "", password: "", confirm: "" };

const FIELDS = [
  { id: "name", label: "Name", type: "text", autoComplete: "name" },
  { id: "email", label: "Email", type: "email", autoComplete: "email" },
  {
    id: "password",
    label: "Password",
    type: "password",
    autoComplete: "new-password",
  },
  {
    id: "confirm",
    label: "Confirm password",
    type: "password",
    autoComplete: "new-password",
  },
] as const;

/**
 * First-launch onboarding: claims the instance by creating the master
 * account. The server enforces the rules (first sign-up becomes admin,
 * sign-up closes afterwards) — this form is just the front door.
 */
function SetupRoute() {
  const [form, setForm] = useState(EMPTY_FORM);
  const { submitting, onSubmit } = useAuthSubmit(async () =>
    form.password === form.confirm
      ? authClient.signUp.email({
          name: form.name,
          email: form.email,
          password: form.password,
        })
      : { error: { message: "Passwords do not match." } },
  );
  const mismatch = form.confirm.length > 0 && form.password !== form.confirm;
  const incomplete = FIELDS.some(({ id }) => form[id].length === 0);

  return (
    <AuthShell
      title="Claim this instance"
      description="Create the master account. It gets admin rights and can add further accounts from Settings."
      badge="Unclaimed instance"
      badgeTone="unclaimed"
    >
      {/* gap, not space-y: Field sets m-0, which beats space-y's :where() margins */}
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        {FIELDS.map((field, i) => (
          <AuthField
            key={field.id}
            {...field}
            autoFocus={i === 0}
            value={form[field.id]}
            onChange={(value) => setForm((f) => ({ ...f, [field.id]: value }))}
          />
        ))}
        {mismatch ? (
          <p className="text-destructive text-xs">Passwords do not match.</p>
        ) : null}
        <Button
          type="submit"
          className="h-10 w-full font-mono text-xs uppercase tracking-widest"
          disabled={submitting || mismatch || incomplete}
        >
          {submitting ? <RenkonSpinner /> : null}
          Create master account
        </Button>
      </form>
    </AuthShell>
  );
}
