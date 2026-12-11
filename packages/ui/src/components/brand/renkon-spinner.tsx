import { cn } from "../../lib/utils";
import { RenkonLogo } from "../icons/renkon-logo";

type RenkonSpinnerProps = Omit<
  React.ComponentPropsWithoutRef<"div">,
  "children"
>;

/**
 * Brand loading mark — lotus-root breath loop (staggered ink draw/undraw).
 * Prefer over Lucide `Loader2` for page/panel pending states.
 * Decorative when `aria-hidden`; otherwise exposes `role="status"`.
 */
export const RenkonSpinner = ({
  className,
  "aria-hidden": ariaHidden,
  ...props
}: RenkonSpinnerProps) => (
  <RenkonLogo
    $size="fill"
    $animate="loop"
    data-slot="renkon-spinner"
    className={cn("size-4 text-current", className)}
    {...(ariaHidden
      ? { "aria-hidden": true as const }
      : { role: "status" as const, "aria-label": "Loading" })}
    {...props}
  />
);
