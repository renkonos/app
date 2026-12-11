import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renkonos/ui";
import { Loader2, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { authClient } from "~/lib/auth-client";
import { AuthField } from "./auth-field";

type CreateUserDialogProps = {
  onCreated: () => void;
};

type AccountRole = "user" | "admin";

type RoleSelectProps = {
  value: AccountRole;
  onChange: (role: AccountRole) => void;
};

const RoleSelect = ({ value, onChange }: RoleSelectProps) => (
  <div className="space-y-2">
    <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
      Role
    </span>
    <Select value={value} onValueChange={(v) => onChange(v as AccountRole)}>
      <SelectTrigger className="w-full border-border/50 bg-background">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="user">User</SelectItem>
        <SelectItem value="admin">Admin</SelectItem>
      </SelectContent>
    </Select>
  </div>
);

export function CreateUserDialog({ onCreated }: CreateUserDialogProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<AccountRole>("user");
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const { error } = await authClient.admin.createUser({
      name,
      email,
      password,
      role,
    });
    setSubmitting(false);
    if (error) {
      toast.error(error.message ?? "Failed to create the account.");
      return;
    }
    toast.success(`Account created for ${email}`);
    setOpen(false);
    setName("");
    setEmail("");
    setPassword("");
    setRole("user");
    onCreated();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button type="button" variant="outline" size="sm" />}
      >
        <UserPlus /> New account
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New account</DialogTitle>
          <DialogDescription>
            Share the password with the user out-of-band; they can change it
            after signing in.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <AuthField
            id="new-user-name"
            label="Name"
            type="text"
            value={name}
            onChange={setName}
            autoFocus
          />
          <AuthField
            id="new-user-email"
            label="Email"
            type="email"
            value={email}
            onChange={setEmail}
          />
          <AuthField
            id="new-user-password"
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
          />
          <RoleSelect value={role} onChange={setRole} />
          <DialogFooter>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : null}
              Create account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
