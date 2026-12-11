# Workspace registry with UUID ids and FK isolation

RenkonOS is experimental with no production users; we may reset the database rather than migrate legacy `profile_id` strings like `"default"`. Isolation was previously implied by distinct `profile_id` values discovered from artifacts, which broke empty workspaces and conflated display labels with technical ids.

We introduce a `workspaces` table (opaque UUID primary key, display-only `name`), treat `profile_id` on domain rows as that UUID, enforce referential integrity with foreign keys, and list workspaces from the registry only. The dashboard uses URL `workspace=<uuid>` with cookie fallback, supports create-and-switch with duplicate-name warnings, rename in the switcher and Settings, and rejects MCP/ingestion for unknown ids (`workspace_list` / `workspace_create` in v1). Server settings use `defaultWorkspaceId` instead of `defaultProfile`. Delete workspace and column rename to `workspace_id` are deferred.

**Considered:** profile-id-only discovery (no registry); slug-as-id (B1); auto-register unknown ids (M2/M3); cookie-only active workspace; switcher list from data (L3).

**Consequences:** Breaking schema migration + DB reset; all write paths must create registry rows first; product outline “Profiles” language shifts to “Workspace” in UI ([`CONTEXT.md`](../../CONTEXT.md)).
