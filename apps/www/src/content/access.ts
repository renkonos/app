/** Waitlist routes; shared by the request-access pages and the Worker. */
export const ACCESS_PAGE = "/request-access/";
export const THANKS_PAGE = "/request-access/thanks/";
export const WAITLIST_ENDPOINT = "/api/waitlist";

/** Form field names; `trap` is a honeypot that people never see or fill. */
export const WAITLIST_FIELDS = {
  email: "email",
  note: "note",
  trap: "website",
} as const;

/** Why the form sent someone back, carried as `?error=` on ACCESS_PAGE. */
export type WaitlistError = "invalid" | "unavailable";

export const WAITLIST_ERRORS: Record<WaitlistError, string> = {
  invalid: "That email address doesn't look right. Check it and try again.",
  unavailable: "The waitlist is unavailable right now. Try again in a minute.",
};

export const accessPageWithError = (error: WaitlistError): string =>
  `${ACCESS_PAGE}?error=${error}`;
