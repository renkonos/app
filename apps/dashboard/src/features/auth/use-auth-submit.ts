import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

type AuthResult = { error?: { message?: string } | null };

/**
 * Shared submit plumbing for the auth forms: run a better-auth client call,
 * toast on failure, and re-run the root guard + loader on success so the
 * new session is picked up before navigating home.
 */
export function useAuthSubmit(action: () => Promise<AuthResult>) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const { error } = await action();
    setSubmitting(false);
    if (error) {
      toast.error(error.message ?? "Something went wrong.");
      return;
    }
    await router.invalidate();
    await router.navigate({ to: "/" });
  };

  return { submitting, onSubmit };
}
