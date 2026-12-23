import { SettingsSchema, toPublicSettings } from "@renkonos/core";
import {
  DASHBOARD_THEME_INIT_SCRIPT,
  DashboardThemeProvider,
  GOOGLE_FONTS_STYLESHEET_HREF,
  SonnerToaster as Toaster,
  TooltipProvider,
} from "@renkonos/ui";
import { TanStackDevtools } from "@tanstack/react-devtools";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  HeadContent,
  redirect,
  Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { useEffect } from "react";
import { ExtractionToastShelf } from "~/components/extraction-toast-shelf";
import { IngestionToastShelf } from "~/features/web-ingestion/ingestion-toast-shelf";
import { loadViewer, persistViewer } from "~/lib/viewer";
import { AppStateProvider } from "~/providers/app-state";
import { getQueryClient } from "~/providers/query-client";
import { fetchServerList } from "~/server/response";
import {
  getAuthStatus,
  getBuildInfo,
  getSettings,
  listLlmModels,
  listWorkspaces,
} from "~/server/services";

import appCss from "../styles.css?url";

/** Routes reachable without a session: the claim wizard and the login form. */
const PUBLIC_PATHS = ["/setup", "/login"];

/** Routes reachable both signed-out and signed-in (e.g. LAN cert onboarding). */
const OPEN_PATHS = ["/trust"];

const matchesAnyPath = (pathname: string, paths: readonly string[]): boolean =>
  paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));

const isPublicPath = (pathname: string): boolean =>
  matchesAnyPath(pathname, PUBLIC_PATHS);

const isOpenPath = (pathname: string): boolean =>
  matchesAnyPath(pathname, OPEN_PATHS);

export const Route = createRootRoute({
  /**
   * Session gate for the whole app. Unclaimed instance → /setup; signed
   * out → /login; signed in on an auth page → home. The resolved status
   * lands in router context so the loader and UI chrome reuse it instead
   * of re-fetching.
   */
  beforeLoad: async ({ location }) => {
    const auth = await getAuthStatus();
    if (isOpenPath(location.pathname)) {
      return { auth };
    }
    const onPublic = isPublicPath(location.pathname);
    if (auth.setupRequired) {
      if (location.pathname !== "/setup") throw redirect({ to: "/setup" });
      return { auth };
    }
    if (!auth.user && !onPublic) throw redirect({ to: "/login" });
    if ((auth.user || location.pathname === "/setup") && onPublic) {
      throw redirect({ to: "/" });
    }
    return { auth };
  },
  /**
   * Root-level data the layout shell needs everywhere: the workspace
   * list (header switcher), the model catalog (workspace create/edit
   * dialogs), and global settings (default embedding provider).
   * `router.invalidate()` re-runs this, so leaf routes read it via
   * `useRootLoaderData()` instead of re-fetching.
   *
   * Settings ship as a `PublicSettings` projection — the full payload carries
   * `databaseUrl`, the MCP `apiKey`, and provider keys, none of which the shell
   * reads. The settings page fetches the full object through its own loader.
   * Unauthenticated (login/setup pages) additionally returns empty list shells.
   */
  loader: async ({ context }) => {
    if (!context.auth.user) {
      return {
        workspaces: [],
        settings: toPublicSettings(SettingsSchema.parse({})),
        llmModels: [],
        buildInfo: await getBuildInfo(),
        viewer: loadViewer(),
      };
    }
    const [workspaces, settings, llmModels, buildInfo] = await Promise.all([
      fetchServerList(() => listWorkspaces()),
      getSettings(),
      fetchServerList(() => listLlmModels({ data: {} })),
      getBuildInfo(),
    ]);
    return {
      workspaces,
      settings: toPublicSettings(settings),
      llmModels,
      buildInfo,
      viewer: loadViewer(),
    };
  },
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1",
      },
      {
        name: "theme-color",
        content: "#2a2826",
      },
      {
        title: "RenkonOS",
      },
    ],
    links: [
      {
        rel: "icon",
        type: "image/svg+xml",
        href: "/favicon.svg",
      },
      {
        rel: "apple-touch-icon",
        href: "/logo192.png",
      },
      {
        rel: "manifest",
        href: "/manifest.json",
      },
      {
        rel: "preconnect",
        href: "https://fonts.googleapis.com",
      },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: GOOGLE_FONTS_STYLESHEET_HREF,
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
});

type RootDocumentProps = {
  children: React.ReactNode;
};

function RootDocument({ children }: RootDocumentProps) {
  useEffect(persistViewer, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  return (
    <html
      lang="en"
      className="dark"
      data-theme="renkon"
      style={{ colorScheme: "dark" }}
      suppressHydrationWarning
    >
      <head>
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: theme flash guard before CSS
          dangerouslySetInnerHTML={{ __html: DASHBOARD_THEME_INIT_SCRIPT }}
        />
        <HeadContent />
      </head>
      <body>
        <QueryClientProvider client={getQueryClient()}>
          <DashboardThemeProvider>
            <AppStateProvider>
              <TooltipProvider delay={200}>
                <div id="root">{children}</div>
                <Toaster position="top-center" closeButton />
                <ExtractionToastShelf />
                <IngestionToastShelf />
              </TooltipProvider>
            </AppStateProvider>
          </DashboardThemeProvider>
        </QueryClientProvider>
        {/* Dev only: the devtools panel polls `/__tsd/*`, which isn't a route,
            so every poll raises a notFound on `__root__` and logs a warning —
            forwarded server→client it compounds into an unbounded log flood. */}
        {import.meta.env.DEV && (
          <TanStackDevtools
            config={{
              position: "bottom-right",
            }}
            plugins={[
              {
                name: "Tanstack Router",
                render: <TanStackRouterDevtoolsPanel />,
              },
            ]}
          />
        )}
        <Scripts />
      </body>
    </html>
  );
}
