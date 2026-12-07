# Own bundles: agents and skills per project (plan)

Status: built (ADR-040). Bundle items are stored as a JSON list of install ids instead of a link table.

## Context

Today the agents and skills installed from the Store are always global: OpenCode and Claude Code load them in every
project. The user wants **own bundles**:

- **Creating:** a named group of agents and skills that can be installed globally, or only in chosen projects.
- **Managing:** each bundle has its own card in **Installed**.
- **MCP servers:** they stay global. They already have their own section in Installed (edit, enable, remove).

## Decisions taken with the user

- **Projects folder.** A new *projects folder* (for example `~/devel`) is mounted read-write in the backend container
  as `/projects`.
  - The installer asks for it, and `oc-manager setup` changes it.
  - The folder browser only shows what is inside it.
  - Changes in the dashboard are applied at once.
  - It is separate from the existing "folder to authorize" (`FAM_OPENCODE_ALLOWED_DIRS`), which only gives models
    permission and stays as it is.
- **Git.** Files written into a project are hidden with a marked block in that repo's `.git/info/exclude`.
  - `.gitignore` is never touched.
  - The block is removed when the bundle leaves the project.

## Data (Alembic migration 0011, applied by itself at start)

- `bundles`: id, name (unique), description, scope (`global` | `projects`), targets (`opencode`, `claude-code`),
  installed (bool), created_at.
- `bundle_items`: bundle_id and store_install_id, many to many. One agent or skill can be in several bundles.
- `bundle_projects`: bundle_id, path (relative to the projects folder), confirmed (bool), status
  (`ok` | `missing` | `conflict`), and `written`. `written` lists the files the app wrote, each with its sha256, and is
  what makes clean removal possible.
- `store_installs.general` (bool, default true): whether the item is also global, as it is today.
  - Existing rows stay general.
  - An item installed straight into a bundle starts with `general = false`.
- The encrypted backup already exports every table (`services/backup.py`), so bundles are included without changes.
  - After a restore, the next sync rewrites the files of each project.

## Backend

**`services/bundles.py`** (new):
- Create, edit and delete bundles.
- `global_rows(session, kind, target)`: the general rows plus the rows of installed global bundles.
- `library.installed()` is replaced by this in `write_folders` and `config_parts`, so a global bundle loads exactly
  like general items do today.

**`services/project_files.py`** (new): writes the files of project bundles.
- **Paths:** read them in the official documentation of OpenCode 1 and 2 and of Claude Code before coding, and write
  them down in ADR-039b. Expected:
  - OpenCode: `.opencode/agent(s)/<key>.md` and `.opencode/skill(s)/<key>/…`.
  - Claude Code: `.claude/agents/<key>.md` and `.claude/skills/<key>/…`.
- `plan(bundle, project)` returns the files to write. It reports a **conflict** for any file that already exists and
  was not written by the app (it is not in `written`).
- `apply(...)`:
  - Writes only the files without a conflict and records each sha256.
  - Before rewriting or deleting a file, it checks that the file still has the recorded hash. If the user edited it,
    the file is left alone and the card warns.
- `remove(...)`: deletes exactly the files in `written` and the folders left empty, then removes the git exclude
  block.
- **Paths are safe:**
  - realpath must stay inside `/projects`;
  - a symlink that points outside is rejected;
  - the folder must exist;
  - no `..` in paths.
- `apply_all(session, settings)` runs on every `_applied` (store changes), on sync and when the server starts.
  - A missing project gets status `missing` and nothing fails.

**`api/bundles.py`** (new, admin):

| Endpoint | What it does |
|---|---|
| `GET /api/bundles` | Bundles with their items, projects and status |
| `POST /api/bundles`, `PUT /api/bundles/{id}` | Create and edit: name, description, scope, targets, items |
| `DELETE /api/bundles/{id}` | Uninstalls, then deletes. Items that are also general stay; items only in this bundle are removed only if the user ticks it |
| `POST /api/bundles/{id}/install`, `POST /api/bundles/{id}/uninstall` | Install, or uninstall while keeping the bundle |
| `POST /api/bundles/{id}/projects/preview` with `{path}` | Files to write, conflicts, and how the path looks on Windows and WSL (`host_path`) |
| `POST /api/bundles/{id}/projects` with `{path, confirm: true}` | Adds the project |
| `DELETE /api/bundles/{id}/projects/{pid}` | Removes the project |
| `GET /api/bundles/browse?path=` | Subfolders of a folder inside the projects folder, with a "git repo" mark. A 404 explains how to set the projects folder when there is none |

**Store:** `library/install` gets an optional `bundle_id`.
- With a `bundle_id`, the item is installed with `general = false` and added to that bundle.

**Config:**
- `FAM_PROJECTS_DIR` is the host path, shown to the user.
- `/projects` is the path inside the container.
- `docker-compose.yml` mounts `${FAM_PROJECTS_DIR:-./data/no-projects}:/projects`.

## Installer and oc-manager

- A new step, **"Projects folder"** *(optional)*.
  - Default: the authorized folder if there is one, otherwise empty.
  - Same checks as the authorized folder: not the root, not home.
  - Written to `.env` as `FAM_PROJECTS_DIR`. The first time, the folder is created if missing.
- `describe` shows the projects folder.
- Changing it with `oc-manager setup` rebuilds the containers. Bundles whose projects are no longer reachable show as
  `missing`.

## Frontend (Installed page)

**"Own bundles" section** at the top, with a **New bundle** button.

**`BundleCard`:**
- Name, description, a Global or Projects tag with the number of projects, and an Installed or Not installed tag.
- Two columns, **Agents** and **Skills**, with one chip per name.
- Each column has a fixed height and hides what overflows.
- A ResizeObserver counts the chips that fit and shows **+N more**, so the card never grows or breaks.
- **View details** opens a modal with the full list: name, kind, apps, projects (with status) and description.
- Actions: **Install / Uninstall**, **Edit**, **Delete** (asks for confirmation).

**`BundleEditor` modal:**
- Name and description.
- Agents and skills to tick, from those installed. Each one has a "Keep it global too" switch (the `general` field).
- Apps: OpenCode and/or Claude Code.
- Scope: Global or Projects.
- Projects list:
  - add a project by typing a path, or with **Browse**, which opens the `FolderPicker` (breadcrumb, subfolders, git
    mark);
  - before saving, a preview of the files to write and any conflicts;
  - **Add** confirms it.

**Store (library install dialog):** an "Install into" choice: General (default) or one of the bundles.

**Also:**
- Help texts in `components/help.tsx`.
- Works on mobile: the cards stack, and modals reuse the existing ones.

## Docs

- `CHANGELOG.md`: 0.3.0.
- README: a short "Own bundles" note under What you can do, with details collapsed.
- ADR-040: bundles, the projects folder and the git exclude rule.

## Verification

**Backend (pytest)**, using a temp folder as `/projects`:
- create, edit and delete a bundle;
- a global bundle appears in `write_folders` and `config_parts`;
- a project bundle writes only to that project;
- uninstall removes exactly the written files and the exclude block;
- an existing file not written by the app is reported as a conflict and left untouched;
- a file edited by the user is not overwritten;
- `..`, absolute paths and symlinks outside the folder are rejected;
- a missing project gets status `missing`;
- backup and restore keep bundles;
- `bundle_id` in a Store install.

**Frontend (vitest):**
- a card with 30 names keeps its height and shows "+N more";
- View details lists everything;
- install, uninstall and delete call the API;
- the folder picker navigates;
- the editor previews conflicts.

**Scripts:** the installer test for the projects folder step.

**E2E in Edge (desktop and mobile)**, with a temp projects folder:
- create a bundle, add a project with Browse, then check the files and the exclude block in that folder;
- uninstall, then check that they are gone;
- take screenshots.

**Install:** `oc-manager setup` to set the projects folder, then `oc-manager start`.
