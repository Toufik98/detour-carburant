# Is the detour worth the fill-up?

[Français](README.md)

This station is cheaper: how many kilometres of detour before you lose money?
This repository holds the import of official prices, the calculation and the API. The interface is still to be written.

## Start

Requires Docker with Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm detour-carburant-job-import
```

The API answers at http://localhost:18500/api/v1/meta. Stop with `docker compose --profile jobs down`; add `--volumes` to delete the data too.

## Test

`./test.sh` builds the image, runs its tests, then tries two imports and a rollback on the reference extract, without contacting the producer.
`./scan.sh` then looks for secrets and known vulnerabilities.

## Data

[French fuel prices](https://www.prix-carburants.gouv.fr/rubrique/opendata/), DGCCRF, Open Licence v2.0. Distances are straight lines: the road is at least as long.

## Restore

`docker compose run --rm detour-carburant-job-import python -m app.importer --restore` puts the previous snapshot back in service. `data.snapshot` in `/health` shows the change.

Architecture, endpoints and data rules are described in [README.md](README.md).
