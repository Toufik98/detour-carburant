#!/usr/bin/env bash
# Tests de l'image, puis essai de l'ensemble sur l'extrait de référence. Identique sur le poste et en CI.
# Remplace l'instance locale si elle tourne, avec ses données. E2E=1 ajoute le parcours dans un navigateur.
set -euo pipefail
cd "$(dirname "$0")"
export TAG=${TAG:-dev} PORT=${PORT:-18500}
# L'image embarque une copie de l'extrait et des attendus : elle doit rester identique à l'original.
for name in instantane quotidien; do cmp "analyse/reference/$name.xml" "api/app/sample/$name.xml"; done
cmp analyse/reference/attendus.json api/tests/reference/attendus.json
# Les formules Python et TypeScript doivent lire les mêmes cas.
cmp api/tests/detour_cases.json web/reference/detour_cases.json
for file in */Dockerfile; do
  part=${file%/*}
  docker build --target test "$part"
  docker build -t "ghcr.io/toufik98/detour-carburant-$part:$TAG" "$part"
done
trap 'docker compose --profile jobs down --volumes' EXIT
docker compose up -d --wait
get() { curl -fsS --retry 5 --retry-connrefused --retry-delay 1 "http://127.0.0.1:${PORT}/projects/detour-carburant$1"; }
job() { docker compose run --rm -T -e SOURCE_URL=sample detour-carburant-job-import "$@"; }

# Sans -q : grep fermerait le tube avant la fin de la page, et curl échouerait.
get / | grep 'Rentable sous 7,8' >/dev/null
get /en/ | grep 'Worth it under 7.8' >/dev/null
if get /absent.js 2>/dev/null; then echo "Un fichier absent doit répondre 404" >&2; exit 1; fi
get /health | grep -q "\"version\":\"$TAG\",\"data\":null"
get /api/openapi.json | grep -q '"openapi"'
# Deux imports de suite donnent les mêmes fichiers.
job; first=$(get /api/v1/departments/26/stations | sha256sum); one=$(get /health)
job; second=$(get /api/v1/departments/26/stations | sha256sum); two=$(get /health)
[ "$first" = "$second" ] && [ "$one" != "$two" ]
grep -q '"stale":false' <<<"$two"
if [ -n "${E2E:-}" ]; then (cd web && npx playwright test); fi
# Retour à l'instantané précédent, visible dans /health.
job python -m app.importer --restore
[ "$(get /health)" = "$one" ]
echo "Tests réussis"
