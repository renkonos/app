"use client";

import { DEFAULT_WORKSPACE_ID } from "@renkonos/core";
import { useMatch, useNavigate } from "@tanstack/react-router";
import * as React from "react";
import { readCookie, subscribeToCookies, writeCookie } from "~/lib/cookies";
import { setPersistedWorkspace } from "~/lib/workspace-persistence";

const SIDEBAR_COOKIE_NAME = "sidebar_state";
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** Server snapshot for the cookie-backed sidebar store — unreadable during SSR. */
const getServerSidebarSnapshot = () => true;

type AppState = {
  workspaceId: string;
  setWorkspaceId: (workspaceId: string) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
};

const AppStateContext = React.createContext<AppState | null>(null);

export function useAppState(): AppState {
  const ctx = React.useContext(AppStateContext);
  if (!ctx) {
    throw new Error("useAppState must be used within AppStateProvider");
  }
  return ctx;
}

type AppStateProviderProps = {
  children: React.ReactNode;
};

export function AppStateProvider({ children }: AppStateProviderProps) {
  const navigate = useNavigate({ from: "/w/$workspaceId" });
  // Auth pages (/setup, /login) render outside the workspace tree — no
  // match exists there, so don't throw; fall back to the default id.
  const match = useMatch({ from: "/w/$workspaceId", shouldThrow: false });
  const workspaceId = match?.params.workspaceId ?? DEFAULT_WORKSPACE_ID;

  const setWorkspaceId = React.useCallback(
    (id: string) => {
      setPersistedWorkspace(id);
      void navigate({ params: { workspaceId: id } });
    },
    [navigate],
  );

  const sidebarOpen = React.useSyncExternalStore(
    subscribeToCookies,
    () => readCookie(SIDEBAR_COOKIE_NAME) !== "false",
    getServerSidebarSnapshot,
  );

  const setSidebarOpen = React.useCallback(
    (value: boolean | ((prev: boolean) => boolean)) => {
      const prev = readCookie(SIDEBAR_COOKIE_NAME) !== "false";
      const next = typeof value === "function" ? value(prev) : value;
      writeCookie(SIDEBAR_COOKIE_NAME, String(next), SIDEBAR_COOKIE_MAX_AGE);
    },
    [],
  );

  const value = React.useMemo<AppState>(
    () => ({
      workspaceId,
      setWorkspaceId,
      sidebarOpen,
      setSidebarOpen,
    }),
    [workspaceId, setWorkspaceId, sidebarOpen, setSidebarOpen],
  );

  return (
    <AppStateContext.Provider value={value}>
      {children}
    </AppStateContext.Provider>
  );
}
