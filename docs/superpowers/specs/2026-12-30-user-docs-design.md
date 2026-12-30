# User documentation for Mainbus: design

Date: 2026-12-30. Status: approved 2026-12-30.

Points marked **(call)** were decided by the agent, not the user, and are open to correction.

## Intent

Mainbus needs documentation, mainly for the people who use it, published on the website. Today the README is the only user documentation, and it mixes a feature list, install steps and contributor notes.

## Goals

- Someone new can go from installing Mainbus to a merged ticket using only the docs. **(call)**
- Every user-facing feature and setting has one page where it is explained.
- The docs are at `https://mainbus.app/docs/`, with a sidebar and search.
- A change to the app and the change to its docs can go in the same pull request.

## Non-goals

- A full contributor handbook. Contributing is three short pages that link to the existing developer docs.
- Publishing the internal plans, specs, spikes and investigations.
- Versioned docs, translations, a blog or comments. **(call)**
- Redesigning the marketing page.

## Failures even if it technically works (call)

- Pages that describe behavior the app doesn't have.
- Screenshots or examples that show a real board, path or name.
- Docs that fall behind the app because nobody is told to update them.

## Approaches

| Approach | Trade-off |
|---|---|
| **Markdown in the repo, built and published at mainbus.app/docs (picked)** | Search, a sidebar, and docs beside the marketing site. Adds a build step to a site that has none. |
| Markdown read on GitHub | Nothing to build or host, but weak navigation, inside a code repository. |
| Hand-written HTML in `site/` | Matches the site today, but a sidebar shared by 31 pages is tedious to keep consistent. |

The user picked publishing on the website. The Markdown source was the recommended way to do that.

### Generator (call)

**VitePress 1.6.4**, the current stable release. Its pages are plain Markdown that also reads well on GitHub, and it includes local search, so no search service is needed. It can be served under `/docs/`, take the site's colors, and be fixed to light mode as the site is.

- Its stable release uses Vite 5, while the app uses Vite 8. The docs are a separate package, so the two never mix.
- Starlight (0.43.4, on Astro 7) is the alternative. It is on a current Vite, but it is still pre-1.0 and brings in a second framework for pages that are only Markdown.

## How it fits together

- **Source:** `docs/guide/`, one Markdown file per page, in a folder per section. VitePress's config is in `docs/guide/.vitepress/`.
- **Output:** `site/docs/`, ignored by git. It is part of the folder that is already published, so the docs share the site's domain and deployment.
- **Package:** `docs/guide/` has its own `package.json` and lockfile. The root gets `pnpm docs:dev` for a live preview and `pnpm docs:build`, which call into it.
- **Look:** light only, using the colors and fonts in `site/styles.css`. The marketing page gets a **Docs** link in its navigation, and the docs link back to it.
- **Scripts on the page:** the marketing page keeps its rule of having none. The docs pages need JavaScript for search; their text must be readable without it.
- **Screenshots:** made by extending `pnpm site:screenshots`, which uses the fictional demo board. They are kept with the guide, not in `site/img/`, because each run deletes images it didn't make there.

### Deployment

Cloudflare publishes the site automatically through its connection to the GitHub repository. That stays. Cloudflare's connected builds have an optional **Build command** that runs before each deploy, so Cloudflare builds the docs itself, and what it publishes is still static files.

- **The setting:** in the Cloudflare dashboard, under the project's **Settings > Build**, the user sets a build command that installs the docs package and builds it into `site/docs/`. The exact command depends on the **Root directory** set there, probably `site` since `wrangler.jsonc` is in it; confirm this first. If **Build watch paths** are limited, add `docs/guide/*`.
- **A small install:** the docs have their own `package.json` and lockfile in `docs/guide/`, so the build command doesn't install Electron and the rest of the app.
- **The order is safe:** the docs are merged first and the build command is set after. Until it is set, Cloudflare publishes the marketing site as it does today, without docs. Set before the merge, the command would fail.
- **If a docs build fails,** the deploy step shouldn't run, so the live site stays as it was. Confirm this on a preview build before relying on it. CI builds the docs on pull requests to catch failures earlier.
- `.github/workflows/site.yml`, the unused GitHub Pages route, gets the same build step, and `site/README.md` is updated to describe all this.

The alternative is committing the built HTML, which needs no Cloudflare change. It was not picked because every docs edit would also change generated files, and tickets running side by side would conflict on them. It is the fallback if the build command can't be used.

The **Docs** link on the marketing page is added only once the docs are live, so it is never a dead link.

## Pages

★ marks the nine pages written first.

| Section | Pages |
|---|---|
| Start here | ★ What Mainbus is · ★ Install · ★ Your first ticket · ★ Core concepts |
| Working with tickets | The board · ★ Writing a good ticket · Following a ticket · ★ Answering agents · ★ Reviewing and merging · Investigate tickets · Organizing work |
| Running agents | Lineups, roles and presets · The orchestrator · Unattended mode · Concurrency and usage limits · Stuck agents and restart recovery |
| Safety and data | ★ Permissions and the guard · Your data and privacy |
| Workspaces and the app | Managing workspaces · Connect other agents · Window, tray and notifications · Voice dictation · Insights |
| Reference | Settings · CLI and MCP tools · Shortcuts, environment variables and file locations |
| Help | ★ Troubleshooting · Update and uninstall |
| Contributing | Build from source · Architecture · Testing and releasing |

The sidebar lists only pages that exist, so there are no "coming soon" pages.

## Writing rules (call)

- US English, in the second person, using the exact labels the app shows.
- A task page opens with what you'll get done, then gives the steps. Explanations come after.
- Every statement about behavior is checked against the code, not only the README. If the two disagree, the page follows the code and the README is corrected.
- Install commands use `@next` until the first full release, and are in as few places as possible so that switching is easy.
- Reference pages cover only what users need. Test-only environment variables are left out.

## Keeping it current (call)

`CLAUDE.md` gets a rule: a change to what users see updates its page in `docs/guide/` in the same branch. Mainbus's own agents read that file.

## Checks

- `pnpm docs:build` fails on a dead link between pages.
- `pnpm site:check` also covers the built docs: accessibility with axe, no sideways overflow at the widths it already tests, and light only.
- CI builds the docs on pull requests.
- The app's own dependencies and lockfile are unchanged.

## Order of work

1. The generator, look, checks and the nine ★ pages, with their screenshots.
2. The user sets the Cloudflare build command, and then the **Docs** link goes on the marketing page.
3. The other user pages, a section at a time.
4. Contributing, and then the README is cut to a short pitch, install steps and links to the docs. This comes last so that nothing is removed before it has a new home.

## Left to the builder

File names and URLs, the exact theme settings, which scenes to capture, and how `site:check` is split between the marketing page and the docs.
