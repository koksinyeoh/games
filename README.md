# Game journal

My game journal: what I'm playing, what I've played and what to play next.
It is a static site on GitHub Pages, and two YAML files hold all of its data.
Covers and game details come from [IGDB](https://www.igdb.com).

**Site:** https://koksinyeoh.github.io/games/

- **Library:** shows what I'm playing now, my favourites, wishlist games coming soon, and every game by status.
- **Next up:** three games to play next.
- **Rewind:** a road trip back through each year's games.

## Updating

1. Edit `games.yaml` (its format is described at the top of the file):
   - **New game:** add `- name:` under its status, using the game's official title on IGDB.
   - **Started:** move the game to `playing` and add `started: YYYY-MM-DD`.
   - **Finished:** move it to `played` and add `finished: YYYY-MM-DD`.
2. Refresh `next.yaml` with three new picks. Claude does this by following the rules in `CLAUDE.md`.
3. Commit and push to `main`, for example `chore: finish Hitman, refresh next up`.

The push deploys the site. During the deploy, any new game is looked up on IGDB, so a name is all a game needs. If a cover or its details come out wrong:

- Open **Actions → Deploy → Fetch game data from IGDB**. It lists the games it couldn't match exactly.
- Add `igdb_id:` to the game in `games.yaml`, or `cover:` with the image ID of another IGDB picture (`ar64tz` in `…/t_cover_big_2x/ar64tz.jpg`).

IGDB details are kept for 30 days and then fetched again. To redeploy without changing anything, go to **Actions → Deploy → Run workflow**.

## Setup

1. **Get IGDB access.** Register an app at https://dev.twitch.tv/console/apps with **Confidential** as the client type, then copy its Client ID and a new Client Secret.
2. **Add the secrets.** In this repo, open **Settings → Secrets and variables → Actions** and add `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`.
3. **Turn on Pages.** Open **Settings → Pages** and set **Source** to **GitHub Actions**.

Without the secrets the site still works, with generated cover art.

## Running it locally

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

To fetch IGDB data on this Mac, set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` in your environment, then run:

```sh
bun install
bun scripts/fetch-igdb.mjs    # writes data/igdb.json (not committed); add --refresh to fetch everything again
```

## Files

| Path | What it is |
| --- | --- |
| `games.yaml`, `next.yaml` | The journal and the next three picks |
| `index.html`, `assets/` | The site: `app.js` (library, cards, Next up), `road.js` (Rewind), `styles.css`, `icon.png` (the icon in Safari and on the iPhone Home Screen) |
| `scripts/fetch-igdb.mjs` | The IGDB lookup, run by the deploy |
| `.github/workflows/deploy.yml` | Deploys the site to GitHub Pages on every push to `main` |
| `CLAUDE.md` | Rules for Claude: updating the YAML files, Next up picks and commit messages |

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), using only `feat`, `fix`, `docs` and `chore`.
