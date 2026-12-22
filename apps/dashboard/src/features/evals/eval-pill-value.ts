import tw from "@styled-cva/react";

/** Value half of a "label: value" metric pill; the run's headline metric is bold. */
export const PillValue = tw.span("", {
  variants: {
    $highlight: {
      true: "font-semibold text-foreground",
      false: "text-foreground/90",
    },
  },
  defaultVariants: { $highlight: false },
});
