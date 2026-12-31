# Game journal

A personal game journal, served as a static site by GitHub Pages. Day to day,
only the YAML files change; the site reads them as they are.

- `games.yaml`: every game, grouped by status. Its format is at the top of the file.
- `next.yaml`: three games to play next. Rewrite it every time `games.yaml` changes.

Pushing to `main` deploys the site. The deploy also looks every game up on IGDB
(covers, developer, genres, time to beat, Game of the Year wins), so new names
need nothing else.

## Updating games.yaml

- Move a game by cutting its entry and pasting it under another status.
- Moving to `playing`: add `started:` with today's date (YYYY-MM-DD).
- Moving to `played`: add `finished:`.
- Name the exact edition or bundle played, by its official title on IGDB (a bundle is one entry, added once every game in it is finished). Add `igdb_id` only if its cover or details come out wrong, or `cover` to show another IGDB picture as its cover.

## Refreshing next.yaml

Pick exactly three games.

- Candidates: anything in backlog or wishlist, or a released game that isn't in `games.yaml` at all (`from: new`).
- Never pick a game that is playing or played, or one that isn't out yet.
- Fit the player: their favourites (top of `games.yaml`), the studios and series they keep coming back to (Rockstar, CD Projekt Red, Sony), deep story-led single-player games played for the full story, mostly third person. First person is fine when the story is strong (Still Wakes the Deep), not mindless shooters.
- Avoid what puts them off: a slow, dragging pace, empty open worlds, a childish tone, turn-based combat (Clair Obscur was the exception), agenda-driven games unless exceptional, and Japanese-style games.
- Don't pick games that didn't click, or follow-ups that play the same way: Ghost of Tsushima, Horizon Zero Dawn, Marvel's Spider-Man, Metal Gear Solid V, A Plague Tale: Requiem, God of War (2018; Ragnarök did click), Cyberpunk 2077 (tried twice).
- They play on a PS5 Pro with PS Plus Deluxe, PlayStation Store Singapore. Pick games playable on PS5. Prefer games in the PS Plus Game Catalog (Extra and Deluxe) for Singapore when you can check it, and set `ps_plus: true` on those picks.
- Vary the three. Don't pick three of the same kind, and weigh length against what they're playing now. Quality over quantity: only the strongest fits.
- `why`: one sentence in double quotes (a bare `#` starts a YAML comment) that names games from their history.
- Set `updated:` to today's date.

## Commits

Write every commit message in [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), with only these four types:

- `feat`: something new on the site.
- `fix`: a bug fix.
- `docs`: README or CLAUDE.md.
- `chore`: everything else, including games.yaml and next.yaml updates, the workflow and dependencies.

Mark a breaking change with `!` after the type (`feat!: …`) or with a `BREAKING CHANGE: …` footer. Example: `chore: finish Hitman, refresh next up`.
