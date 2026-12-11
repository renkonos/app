import { isErr } from "@onrails/result";
import { logger } from "@renkonos/core";
import { createServerFn } from "@tanstack/react-start";
import { sessionMiddleware } from "~/server/middleware/session";
import {
  readConfiguredTlsCaCert,
  type TlsCertInfoDto,
  toTlsCertInfoDto,
} from "~/server/tls-cert";

/**
 * Returns public metadata about the configured LAN Root CA certificate (if any)
 * so /trust, /login, and Settings can render download links and fingerprints.
 * Unauthenticated by design — exposes only public CA certificate metadata.
 */
export const getTlsCertInfo = createServerFn({ method: "GET" })
  .middleware([sessionMiddleware])
  .handler(async (): Promise<TlsCertInfoDto> => {
    const result = await readConfiguredTlsCaCert();
    if (isErr(result)) {
      logger.warn({ err: result.error }, "tls-cert: failed to read CA cert");
      return { configured: false };
    }
    return toTlsCertInfoDto(result.value);
  });
