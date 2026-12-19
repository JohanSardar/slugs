# Extensions

An extension is a ZIP archive that adds files to one Rink: **skills** and a **Rink template** (`SOUL.md` and `AGENTS.md`). Rinkie also reads [Grok plugins](#grok-plugins). The owner installs, updates and removes each extension separately on each Rink, in **Connections → Plugins** or with the command line. These are the same files the owner edits in a Rink's settings and a Rink changes with `configure_rink`. Other extension kinds in the [plan](plan.md#installation-ownership-and-distribution) are not supported yet. See [What is not supported yet](#what-is-not-supported-yet).

## Format

Put `rinkie-extension.json` at the root of the archive or in its single top folder, the layout of a GitHub download.

```json
{
  "format": 1,
  "id": "acme.release-notes",
  "name": "Release notes",
  "version": "1.2.0",
  "description": "Writes release notes from merged pull requests.",
  "permissions": [],
  "files": ["skills/release-notes.md", "SOUL.md", "AGENTS.md"]
}
```

- `id` identifies the extension for updates and removal. Use lowercase letters, digits, dots and dashes.
- `files` lists the Rink files to install. Each file has the same path in the archive. Use `SOUL.md`, `AGENTS.md` or `skills/<name>`. Files must be non-empty UTF-8 text.
- `permissions` must be empty. Skills and templates are instructions only. They cannot use tools, accounts or Computers that the Rink was not already granted. Rinkie rejects an extension that requests permissions until it can show and grant them.
- `version` is shown to the owner. Rinkie does not compare versions. The owner chooses each source.

Create the archive from a Git checkout with `git archive --format=zip -o release-notes.zip HEAD`.

## Grok plugins

A Grok plugin has `.grok-plugin/plugin.json` (or `.cursor-plugin/plugin.json`) in its folder, the format of the [Grok plugin marketplace](https://github.com/xai-org/plugin-marketplace). Rinkie uses its `name` as the ID and reads two parts, as [Grok Bot](https://docs.x.ai/grok-bot/computer-and-apps#connect-an-app) does:

- **Skills.** Each `skills/<name>/SKILL.md` becomes the Rink file `skills/<name>.md`. A `skills` path in `plugin.json` replaces the default folder.
- **Supporting text.** A skill’s UTF-8 reference documents, templates and source files are stored under `skill-resources/<name>/` in Mind. The Rink sees one skill in its index. Opening the skill lists the accompanying paths. The same `find` tool can retrieve them by full path, relative path or filename. If names overlap, matches include their paths. Script files are stored as text. Installation never runs them. Updates and removal use the same edit checks as the main procedure.
- **MCP servers** from `mcpServers` or `.mcp.json`. Installing lists them and connects nothing. Connect a server in Connections and choose which Rinks may use it, like any account.

Rinkie lists, but doesn't install, hooks, commands, agents, LSP servers and binary resources.

A repository with several plugins needs a folder: `github:OWNER/REPO@COMMIT/plugins/NAME`. A repository with `.grok-plugin/marketplace.json` lists its plugins. Rinkie offers entries from the same repository and GitHub entries pinned to a commit.

## Saved marketplaces

A saved marketplace follows a GitHub repository: `github:OWNER/REPO`, optionally with `@BRANCH`, `@TAG` or `@COMMIT` and `/FOLDER`. Rinkie reads its `.grok-plugin/marketplace.json` at the commit that source points to and stores the listing in PostgreSQL. **Refresh** reads it again at the current commit. Every entry it offers stays pinned to a commit. Saving, browsing or refreshing installs nothing and grants no account access. Removing a marketplace keeps the plugins installed from it.

| Method and path                                 | Does                                                      |
| ----------------------------------------------- | --------------------------------------------------------- |
| `GET /api/extensions/marketplaces`              | Lists saved marketplaces with their commit and plugins    |
| `POST /api/extensions/marketplaces` `{source}`  | Reads and saves one                                       |
| `POST /api/extensions/marketplaces/:id/refresh` | Reads it again. Returns `changed` and the previous commit |
| `DELETE /api/extensions/marketplaces/:id`       | Forgets it                                                |

## From chat

In a lasting chat, a Rink can find plugins in saved marketplaces (`find_plugins`), read one at a pinned commit with its files, permissions, MCP servers and exact changes (`inspect_plugin`), and ask to install, update or remove one on itself (`propose_plugin`). The proposal is an approval card in the chat, whatever the Rink's mode. Approving applies exactly the reviewed files. If the Rink's files or plugins changed in the meantime, approval changes nothing and the Rink is told why. Installing from chat connects no MCP server and grants nothing.

## In the app

Open **Connections**, then **Add plugin** under Plugins. Choose the Rink, then enter a GitHub source or choose a ZIP file. **Review** shows the files each Rink gains, any conflict, the MCP servers and the parts Rinkie skips. Nothing changes until **Install**. Installing an extension that the Rink already has reviews an update.

Open an installed plugin to see its files, open a file in the Rink's Mind, connect its MCP servers, update it or remove it. Files edited after installation say so. Removal lists what it keeps.

## Install, update and remove from the command line

Run commands where the Instance runs. Find the Rink ID with `node scripts/backup.ts list-rinks`. Add `--preview` to any install, update or remove command to see the changes without making them.

```sh
node packages/extensions/cli.ts install release-notes.zip --rink RINK_ID --preview
node packages/extensions/cli.ts install release-notes.zip --rink RINK_ID
node packages/extensions/cli.ts update release-notes-1.3.zip --rink RINK_ID
node packages/extensions/cli.ts remove acme.release-notes --rink RINK_ID
node packages/extensions/cli.ts list
```

On Docker Compose, send a local archive on standard input:

```sh
docker compose exec -T rinkie node scripts/backup.ts list-rinks
docker compose exec -T rinkie node packages/extensions/cli.ts install - --rink RINK_ID < release-notes.zip
```

For the desktop app or `npm start`, run the commands from the checkout while Rinkie is running.

### Install from GitHub

Use `github:OWNER/REPO@COMMIT` with the full 40-character commit, followed by `/FOLDER` when the plugin is in a subfolder. A commit cannot change after you review it. Branches and tags can. The Instance downloads that commit from GitHub. No account or marketplace is involved. Update by reviewing a later commit and running `update` with it.

```sh
node packages/extensions/cli.ts install github:acme/rinkie-release-notes@0123456789abcdef0123456789abcdef01234567 --rink RINK_ID --preview
```

### What each command changes

Each change saves a new Rink revision with the actor `extension:<id>`, like any settings change. A running conversation sees the new files on its next turn.

| Command | Changes                                                                                       | Leaves alone                                                                                                |
| ------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| install | Adds the listed files                                                                         | Refuses if a listed file already exists. Install a template on a Rink that has no `SOUL.md` or `AGENTS.md`. |
| update  | Adds new files, replaces changed files and removes files that the new version no longer lists | Refuses if a file it would change or remove was edited after installation. Nothing changes.                 |
| remove  | Removes the files it installed                                                                | Keeps files edited after installation and lists them.                                                       |

To take an update over local edits, copy the edits elsewhere, remove the extension and install the new version. Rinkie records each installation in PostgreSQL in the same transaction as the Rink revision. Whole-Instance backups include these records. Run the CLI against the running Instance so it can read the registry.

## What is not supported yet

- **Themes** stay in each browser. Import a VS Code theme JSON in Settings → Appearance.
- **Connectors, harnesses, model providers, widgets, tools, Computer templates and automation triggers** run code or use accounts. They need permission review and grants in the app before an extension can supply them.
- **Update notices** are not built. Refresh a saved marketplace to see its current commit.
- **Command MCP servers** from a plugin. Rinkie shows the command. Connections adds remote MCP servers only.
- **Binary assets** in a skill folder. Mind stores text files only.
- **Signed releases.** Rinkie checks the commit you name, not who published it. Review the repository before installing.
