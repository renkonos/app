import tw from "@styled-cva/react";
import type * as React from "react";

const Empty = tw
  .div(
    `
    gap-4 rounded-lg border-dashed p-12 flex w-full min-w-0 flex-1
    flex-col items-center justify-center text-center text-balance
  `,
  )
  .withProps({
    "data-slot": "empty",
  });

const EmptyHeader = tw
  .div(
    `
    gap-2 flex max-w-sm flex-col items-center
  `,
  )
  .withProps({
    "data-slot": "empty-header",
  });

const StyledEmptyMedia = tw
  .div(
    [
      "mb-2 flex shrink-0 items-center justify-center",
      "[&_svg]:pointer-events-none [&_svg]:shrink-0",
    ],
    {
      variants: {
        $variant: {
          default: "bg-transparent",
          icon: `
            bg-muted text-foreground flex size-10 shrink-0
            items-center justify-center rounded-lg
            [&_svg:not([class*='size-'])]:size-6
          `,
        },
      },
      defaultVariants: {
        $variant: "default",
      },
    },
  )
  .withProps({
    "data-slot": "empty-icon",
  });

export type EmptyMediaProps = React.ComponentProps<typeof StyledEmptyMedia> & {
  variant?: "default" | "icon";
};

const EmptyMedia = ({
  variant,
  $variant = variant ?? "default",
  ...props
}: EmptyMediaProps) => <StyledEmptyMedia $variant={$variant} {...props} />;

const EmptyTitle = tw
  .div(
    `
    text-lg font-medium tracking-tight
  `,
  )
  .withProps({
    "data-slot": "empty-title",
  });

const EmptyDescription = tw
  .div(
    `
    text-sm/relaxed text-muted-foreground
    [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4
  `,
  )
  .withProps({
    "data-slot": "empty-description",
  });

const EmptyContent = tw
  .div(
    `
    gap-4 text-sm flex w-full max-w-sm min-w-0
    flex-col items-center text-balance
  `,
  )
  .withProps({
    "data-slot": "empty-content",
  });

export {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
};
