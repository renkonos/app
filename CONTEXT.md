# RenkonOS

Knowledge-graph memory system: ingest sources, extract entities and relations, search and explore per isolated context. The dashboard is the **memory console** for inspection and management.

## Language

### Isolation

**Workspace**:
A named isolation boundary for all knowledge (artifacts, graph, chat, ingestion). Users choose among workspaces such as work, personal, or a single research project. Each workspace is a persisted registry row with a system-generated id and a human-chosen display name.

_Avoid_: Profile (in user-facing copy), tenant, namespace (display-only names are **workspace names**, not “namespaces”), project (unless we later split “project” as a different concept).

**Workspace ID**:
Opaque, system-assigned identifier for a workspace (UUID or DB serial—never derived from the display name). Stable for the life of the workspace; used to scope all stored knowledge.

_Avoid_: Slug, profile (as the user-visible id), workspace name (for isolation).

**Workspace name**:
Display-only label shown in the switcher and settings (e.g. “Research Paper X”, “Work”). Not used in queries, URLs, or MCP payloads. Duplicate names are allowed; the switcher flags duplicates with a warning indicator so users can tell rows apart (show workspace id suffix or similar when needed).

_Avoid_: Namespace, profile id, slug.

**Workspace description**:
Optional short note about what the workspace is for (e.g. “Q1 competitive research”). Display-only; shown in settings and optionally in the switcher. Not used for isolation or search in v1.

_Avoid_: Slug, bio, README (for the registry row).

**Workspace icon**:
Optional visual marker in the switcher and settings. Exactly one of: **emoji**, **Lucide icon name** (dashboard catalog), or **image** (uploaded picture). Unset icons fall back to a neutral default glyph.

**Workspace icon image**:
When the icon type is image, the file lives on the RenkonOS host under the instance home (not in Postgres bytes, not a user-pasted remote URL). The registry stores enough to resolve a stable served URL for the dashboard. Replacing the icon deletes or overwrites the previous file for that workspace.

_Avoid_: Hotlinked icon URL, avatar CDN, storing the image blob in the workspace row.

### Appearance (dashboard)

**Workspace theme override**:
Optional dashboard color theme bound to one workspace. When set, switching to that workspace applies this theme. When unset, the workspace does not impose a theme.

_Avoid_: Per-workspace theme as the only theme control, “vault theme” without saying workspace.

**Global dashboard theme**:
The user’s default palette when the active workspace has no theme override. Stored in the browser; edited in Settings → Appearance under a **Global default theme** block.

_Avoid_: Server-wide theme (one theme for all users on the instance), confusing with workspace theme override.

**Effective dashboard theme**:
The theme the UI uses now: workspace theme override if present, otherwise global dashboard theme. Switching workspace recomputes effective theme and applies it in the shell.

_Avoid_: “Current theme” without saying which layer won.

**Appearance settings (dashboard)**:
The Appearance card shows two blocks: **Global default theme** and **This workspace** (theme override for the active workspace, with clear/remove). Workspace overrides are also editable in create/edit workspace; the card makes the hybrid model explicit.

_Avoid_: A single theme picker with no indication whether it affects global or workspace only.

**Workspace embedding defaults**:
Optional per-workspace defaults for web ingest only in v1: **embedding provider** and **embedding model id**. Used when a job does not specify its own embedding override. Chat, completion, and graph-extraction models stay on global server settings until a later slice.

_Avoid_: Full inference profile, duplicating global Settings on every workspace.

**Effective embedding (ingest)**:
Resolution order for a queued or inline ingest: (1) explicit job/request override, (2) workspace embedding defaults if set, (3) enabled model catalog default for the resolved provider, (4) global server settings fallback.

_Avoid_: Workspace override replacing global Settings everywhere, “default model” without naming ingest vs chat.

**Workspace ID column** (`workspace_id`):
The foreign-key column on domain tables that scopes rows to one workspace registry id. Same UUID as **workspace id**. Renamed from legacy `profile_id` in one breaking migration; APIs and MCP use `workspaceId`, not `profileId`.

_Avoid_: `profile_id`, `profileId`, `X-Profile-Id`, account.

### Ingestion

**Artifact**:
A single ingested source stored in a workspace — its extracted text or markdown plus metadata (title, type, content hash). It is the unit that gets chunked, embedded, and mined for entities and relations. One artifact corresponds to one source.

_Avoid_: Document (overloaded), file (an artifact may originate from a URL or pasted text, not only a file), record.

**Ingest source**:
Where an artifact's content originates. v1 kinds: **web** (a fetched URL), **text** (a server-supplied string), and **manual upload**. All kinds converge on the same chunk → embed → extract pipeline.

_Avoid_: Importer, loader, connector.

**Manual upload**:
A user-initiated ingest in the dashboard where content is supplied directly — a file from disk (PDF, Markdown, or plain text in v1) or pasted text — rather than fetched from a URL. Distinct from **workspace icon image**, which is a workspace appearance asset, not knowledge content.

_Avoid_: Import, attachment, "file upload" unqualified (collides with workspace icon image upload).

### Operations (experimental phase)

**Greenfield schema**:
RenkonOS has no production users yet. Storage may use breaking migrations and empty-database resets rather than backfilling legacy isolation ids like `"default"`.

_Avoid_: Migration, backfill (when meaning legacy profile strings).

**Active workspace** (dashboard):
The workspace whose knowledge the console shows. **URL search param wins** when present (`workspace=<uuid>`); otherwise the **cookie** supplies the id (first visit, or routes not yet passing search). Switching workspace updates both. MCP and server calls still receive the workspace id explicitly, not from the URL.

_Avoid_: Profile (for the URL param name once renamed), cookie-only (as sole source of truth).

**Create workspace**:
User supplies a workspace name and may pick an icon (emoji, Lucide, or uploaded image). An optional **Advanced** section (`<details>` / summary) exposes description, workspace theme override, and embedding defaults without blocking quick create. The system assigns a new workspace id, registers the row, switches immediately (URL + cookie), and shows an empty workspace until ingest or chat.

_Avoid_: Create without switch, slug from name, requiring advanced fields before create.

**Workspace registry row**:
The `workspaces` table holds identity and preferences in flat columns: name, optional description, icon type/value, optional theme override, optional embedding provider/model. Domain data lives in other tables keyed by `workspace_id`.

_Avoid_: Storing icons as blobs in Postgres, discovering workspaces only from artifact rows.

**Delete workspace**:
Not offered in the first dashboard registry slice. Removal of a workspace and its scoped data is deferred.

_Avoid_: Orphan data by deleting registry only.

**Rename workspace**:
User may change the workspace name after creation. Workspace id does not change. Name edits are part of the full workspace edit flow, not a separate rename-only path.

_Avoid_: Rename by creating a new workspace (as substitute for edit).

**Edit workspace**:
One dialog (or equivalent) for name, description, icon, theme override, and embedding defaults. Opened from the workspace switcher and from Settings → Workspaces. Same fields as create, including an Advanced section when useful.

_Avoid_: Divergent edit UIs per entry point, settings-only edits after creating from the switcher.

**Workspace list** (dashboard):
The switcher lists rows from the workspace registry only—not ids discovered from existing artifacts. Empty workspaces appear after create.

_Avoid_: Discover workspaces from data alone (`listProfiles`-style).

**Unknown workspace id** (MCP, ingestion, APIs):
If the requested workspace id is not in the registry, the operation fails with a validation error. Callers must create the workspace first (dashboard or MCP). No auto-registration in v1.

_Avoid_: Auto-register, orphan data under unknown ids.

**Workspace MCP tools**:
`workspace_list`; `workspace_create` (name and optional metadata); `workspace_update` (patch name, description, icon, theme override, embedding defaults). Icon args on MCP are **emoji** or **Lucide name** only; **image** icons are set via the dashboard upload flow. Delete workspace deferred with dashboard delete.

_Avoid_: Ingest without a registered workspace id, MCP file upload for icons in v1.

**Workspace registry integrity**:
Domain tables reference `workspaces.id` via foreign key on `workspace_id`. Unknown ids fail at the database, not only in application code.

_Avoid_: Orphan rows under unregistered ids.

### Flagged ambiguities

**Profile** (product outline §4.4):
Removed. Was the same as **workspace**. The registry refactor renames database columns and deletes legacy code paths (`listProfiles`, `profileId` APIs, `X-Profile-Id`, deprecated dashboard aliases).

_Avoid_: Reintroducing profile as a separate concept or compatibility shim.

**Default workspace**:
The workspace seeded on database init (display name e.g. “Default”, opaque UUID). Server settings `defaultWorkspaceId` must reference a registry id; when URL/cookie omit a workspace, the dashboard uses that setting, or this seeded workspace if the setting is invalid (with a settings warning).

_Avoid_: `defaultProfile`, magic string `"default"` as an isolation id.

## Example dialogue

**Dev:** User picks “Research Paper X” in the switcher but hasn’t ingested anything yet. What do we show?

**Expert:** That’s a registered **workspace** with a generated **workspace id** and **workspace name** “Research Paper X”. The graph is empty; we prompt to ingest or chat. It appears in the list because it’s registered, not because artifacts exist yet.

**Dev:** MCP ingest—whose data is it?

**Expert:** Whatever **workspace id** the session passes (`X-Workspace-Id` or explicit tool args). Same value as the active workspace in the dashboard.
