# Workspace metadata and `workspace_id` column rename

ADR 0001 introduced the workspace registry but left domain columns named `profile_id` and stored only `name` on `workspaces`. Product language already uses **workspace**; keeping `profile_id` and discovery-style helpers (`listProfiles`) creates a permanent two-name tax.

We extend `workspaces` with flat nullable columns (`description`, `icon_type`, `icon_value`, `theme_id`, `embedding_provider`, `embedding_model`), rename every domain `profile_id` to `workspace_id` in one breaking migration, and delete legacy profile code paths in the same slice. Dashboard theme is hybrid: optional per-workspace `theme_id` override, global theme in the browser, effective theme = override ?? global. Icons are emoji, Lucide catalog name, or an image file under `RENKONOS_HOME` (dashboard upload only); MCP `workspace_create` / `workspace_update` accept emoji/Lucide and text fields, not file upload. Ingest embedding resolution adds workspace defaults before catalog/server fallbacks (not chat/completion/extraction).

**Considered:** `jsonb metadata` on `workspaces`; phased rename (DB first or code first); MCP base64/path for icons; full per-workspace inference mirroring global `Settings`; profile compatibility shims.

**Consequences:** Empty-database reset or new migration required; MCP clients must send `X-Workspace-Id` (not `X-Profile-Id`); icon files live beside settings under instance home; ADR 0001’s deferred column rename is superseded.
