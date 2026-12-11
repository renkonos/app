import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "~/server/middleware/session";

export type HostAddressesDto = {
  /** Non-internal IPv4 addresses of the machine running the dashboard. */
  lanIps: string[];
};

/**
 * LAN addresses MCP clients on other machines can reach. Inside docker this
 * yields the container's address, not the host's — the client-side list also
 * folds in the hostname the browser used, which covers that case.
 */
export const getHostAddresses = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<HostAddressesDto> => {
    const { networkInterfaces } = await import("node:os");
    const ips = Object.values(networkInterfaces())
      .flatMap((ifaces) => ifaces ?? [])
      .filter((iface) => iface.family === "IPv4" && !iface.internal)
      .map((iface) => iface.address);
    return { lanIps: [...new Set(ips)] };
  });
