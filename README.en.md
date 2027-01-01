# Is the detour worth the fill-up?

[Français](README.md)

This station is cheaper: how many kilometres of detour before you lose money?
The site opens on a real case, then lets you change the station, fuel, litres and kilometres.

## Start

Requires Docker with Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm detour-carburant-job-import
```

Open http://localhost:18500/projects/detour-carburant/en/. Stop with `docker compose --profile jobs down`; add `--volumes` to delete the data too.

## Test

`./test.sh` builds the image, runs its tests, then tries two imports and a rollback on the reference extract, without contacting the producer. **It replaces the local instance and deletes its data**: run the commands under “Start” again afterwards.
With Node 24 or later, `cd web && npm ci && npx playwright install chromium`, then `E2E=1 ./test.sh` adds the full browser journey.
`./scan.sh` then looks for secrets and known vulnerabilities.

## Data

[French fuel prices](https://www.prix-carburants.gouv.fr/rubrique/opendata/), DGCCRF, Open Licence v2.0. Distances are straight lines: the road is at least as long.
Typeface: Overpass 4.000, SIL Open Font License 1.1.

## Restore

`docker compose run --rm detour-carburant-job-import python -m app.importer --restore` puts the previous snapshot back in service. `data.snapshot` in `/health` shows the change.

A readable file that has lost too much (closures, shortages, positions, towns, price dates or station ids), or that suddenly lists more than 150% of the known closures or shortages, is refused: the one in service is kept, the other file moves on, and `/api/v1/meta` says `refused`. If the producer really changed, run `python -m app.importer --accept quotidien` (or `instantane`) the same way. Only one import runs at a time: a second one stops at once without changing anything.

Architecture, endpoints and data rules are described in [README.md](README.md).
