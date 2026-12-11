import { Button, cn, MetaLabel } from "@renkonos/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { SettingsCard } from "~/components/settings-card";
import { authClient } from "~/lib/auth-client";
import type { AuthUserDto } from "~/server/services";
import { CreateUserDialog } from "./create-user-dialog";

type AccountsCardProps = {
  currentUser: AuthUserDto;
};

type ListedUser = {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  createdAt: Date;
};

const ACCOUNTS_QUERY_KEY = ["auth", "accounts"] as const;

const useAccounts = () =>
  useQuery({
    queryKey: ACCOUNTS_QUERY_KEY,
    queryFn: async (): Promise<ListedUser[]> => {
      const { data, error } = await authClient.admin.listUsers({
        query: { limit: 100, sortBy: "createdAt", sortDirection: "asc" },
      });
      if (error) throw new Error(error.message ?? "Failed to list accounts");
      return data.users as ListedUser[];
    },
  });

type UserRowProps = {
  user: ListedUser;
  isSelf: boolean;
  onRemove: () => void;
  removing: boolean;
};

const UserRow = ({ user, isSelf, onRemove, removing }: UserRowProps) => (
  <div className="flex items-center justify-between gap-3 py-3">
    <div className="min-w-0">
      <div className="flex items-baseline gap-2 text-sm text-foreground">
        <span className="truncate">{user.name}</span>
        <MetaLabel className={cn(user.role === "admin" && "text-primary")}>
          {user.role ?? "user"}
        </MetaLabel>
        {isSelf ? (
          <span className="text-xs text-muted-foreground">(you)</span>
        ) : null}
      </div>
      <div className="truncate font-mono text-xs text-muted-foreground">
        {user.email}
      </div>
    </div>
    {!isSelf && (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`Remove ${user.email}`}
        disabled={removing}
        onClick={onRemove}
      >
        <Trash2 className="text-destructive" />
      </Button>
    )}
  </div>
);

/**
 * Admin-only account management (open-webui style): the master account
 * creates further accounts here; public sign-up stays closed. All calls go
 * through better-auth's admin plugin, which re-checks the admin role
 * server-side — hiding this card is cosmetics, not the security boundary.
 */
export function AccountsCard({ currentUser }: AccountsCardProps) {
  const queryClient = useQueryClient();
  const { data: users, isPending, error } = useAccounts();

  const removeUser = useMutation({
    mutationFn: async (userId: string) => {
      const { error: removeError } = await authClient.admin.removeUser({
        userId,
      });
      if (removeError) {
        throw new Error(removeError.message ?? "Failed to remove account");
      }
    },
    onSuccess: () => {
      toast.success("Account removed");
      void queryClient.invalidateQueries({ queryKey: ACCOUNTS_QUERY_KEY });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <SettingsCard
      icon={Users}
      title="Accounts"
      description="Who can sign in to this instance. Public sign-up is closed — only admins create accounts."
      action={
        <CreateUserDialog
          onCreated={() =>
            void queryClient.invalidateQueries({
              queryKey: ACCOUNTS_QUERY_KEY,
            })
          }
        />
      }
      contentClassName="divide-y divide-border/50"
    >
      {error ? (
        <p className="py-3 text-xs text-destructive">{error.message}</p>
      ) : isPending ? (
        <p className="py-3 text-xs text-muted-foreground">Loading accounts…</p>
      ) : (
        (users ?? []).map((user) => (
          <UserRow
            key={user.id}
            user={user}
            isSelf={user.id === currentUser.id}
            removing={removeUser.isPending}
            onRemove={() => removeUser.mutate(user.id)}
          />
        ))
      )}
    </SettingsCard>
  );
}
