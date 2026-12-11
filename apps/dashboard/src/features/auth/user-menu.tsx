import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renkonos/ui";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import { authClient } from "~/lib/auth-client";
import { getUserAvatarUrl } from "~/lib/avatar";

/** Header account chip: who is signed in + sign out. */
export function UserMenu() {
  const { auth } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  if (!auth.user) return null;

  const initial = (auth.user.name || auth.user.email).charAt(0).toUpperCase();
  const avatarUrl = getUserAvatarUrl(auth.user);

  const signOut = async () => {
    await authClient.signOut();
    await router.invalidate();
    await router.navigate({ to: "/login" });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Account menu"
            className="size-8 cursor-pointer rounded-full border border-border/60 p-0 transition-opacity hover:opacity-90"
          >
            <Avatar size="sm" className="size-full">
              <AvatarImage
                src={avatarUrl}
                alt={auth.user.name || "Account avatar"}
              />
              <AvatarFallback className="bg-primary font-mono text-xs text-primary-foreground">
                {initial}
              </AvatarFallback>
            </Avatar>
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center gap-2.5 py-2">
            <Avatar size="sm" className="size-8 shrink-0">
              <AvatarImage
                src={avatarUrl}
                alt={auth.user.name || "Account avatar"}
              />
              <AvatarFallback className="bg-primary font-mono text-xs text-primary-foreground">
                {initial}
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col">
              <div className="truncate text-sm font-medium">
                {auth.user.name}
              </div>
              <div className="truncate text-xs font-normal text-muted-foreground">
                {auth.user.email}
                {auth.user.role === "admin" ? " · admin" : ""}
              </div>
            </div>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => void signOut()}
          className="cursor-pointer"
        >
          <LogOut className="size-4 shrink-0" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
