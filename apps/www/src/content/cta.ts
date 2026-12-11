/** Production origin; Astro's `site` and the absolute links in llms.txt. */
export const SITE_URL = "https://renkonos.app";

export type CtaLink = {
  label: string;
  href: string;
  external?: boolean;
};

export type LinkAttributes = {
  href: string;
  target?: "_blank";
  rel?: "noopener noreferrer";
};

/** External links open in a new tab; internal ones stay in place. */
export const linkAttributes = ({ href, external }: CtaLink): LinkAttributes =>
  external ? { href, target: "_blank", rel: "noopener noreferrer" } : { href };

/** Swap primary/secondary here when the funnel changes. */
export const PRIMARY_CTA: CtaLink = {
  label: "Request access",
  href: "/request-access",
};

export const SECONDARY_CTA: CtaLink = {
  label: "Install",
  href: "/install",
};

/** One name for the product everywhere: tab title, meta, footer. */
export const TAGLINE = "Self-hosted memory for AI agents, with sources.";

/** Answers "can I use it today?" under every CTA pair. Keep it to facts. */
export const AVAILABILITY =
  "Private access. Runs on your own machine from a private image; access comes with a registry token.";
