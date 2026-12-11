import { Button, RenkonSpinner } from "@renkonos/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { AuthField } from "~/features/auth/auth-field";
import { AuthShell } from "~/features/auth/auth-shell";
import { useAuthSubmit } from "~/features/auth/use-auth-submit";
import { authClient } from "~/lib/auth-client";
import { getTlsCertInfo } from "~/server/services";

export const Route = createFileRoute("/login")({
  loader: async () => ({
    tlsCert: await getTlsCertInfo(),
  }),
  component: LoginRoute,
});

function LoginRoute() {
  const { tlsCert } = Route.useLoaderData();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { submitting, onSubmit } = useAuthSubmit(() =>
    authClient.signIn.email({ email, password }),
  );

  return (
    <AuthShell
      title="Welcome back"
      description="Sign in to your memory console. Accounts are managed by this instance's admin."
      badge="Instance claimed"
      badgeTone="claimed"
    >
      {/* gap, not space-y: Field sets m-0, which beats space-y's :where() margins */}
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <AuthField
          id="email"
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          autoFocus
        />
        <AuthField
          id="password"
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        <Button
          type="submit"
          className="h-10 w-full font-mono text-xs uppercase tracking-widest"
          disabled={submitting}
        >
          {submitting ? <RenkonSpinner /> : null}
          Sign in
        </Button>
      </form>
      {tlsCert.configured ? (
        <div className="mt-5 flex justify-center lg:justify-start">
          <Button
            variant="link"
            size="sm"
            render={<Link to="/trust" />}
            className="h-auto gap-1.5 px-0 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          >
            <ShieldCheck className="size-3.5" aria-hidden />
            New device? Install LAN HTTPS certificate
          </Button>
        </div>
      ) : null}
    </AuthShell>
  );
}
