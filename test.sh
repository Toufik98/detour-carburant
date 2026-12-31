#!/usr/bin/env bash
# Tests de l'image, puis essai de l'ensemble sur l'extrait de référence. Identique sur le poste et en CI.
# Remplace l'instance locale si elle tourne, avec ses données.
set -euo pipefail
cd "$(dirname "$0")"
export TAG=${TAG:-dev} PORT=${PORT:-18500}
# L'image embarque une copie de l'extrait et des attendus : elle doit rester identique à l'original.
for name in instantane quotidien; do cmp "analyse/reference/$name.xml" "api/app/sample/$name.xml"; done
cmp analyse/reference/attendus.json api/tests/reference/attendus.json
for file in */Dockerfile; do
  part=${file%/*}
  docker build --target test "$part"
  docker build -t "ghcr.io/toufik98/detour-carburant-$part:$TAG" "$part"
done
trap 'docker compose --profile jobs down --volumes' EXIT
docker compose up -d --wait
get() { curl -fsS --retry 5 --retry-connrefused --retry-delay 1 "http://127.0.0.1:${PORT}$1"; }
job() { docker compose run --rm -T -e SOURCE_URL=sample detour-carburant-job-import "$@"; }

get /health | grep -q "\"version\":\"$TAG\",\"data\":null"
get /api/openapi.json | grep -q '"openapi"'
# Deux imports de suite donnent les mêmes fichiers.
job; first=$(get /api/v1/departments/26/stations | sha256sum); one=$(get /health)
job; second=$(get /api/v1/departments/26/stations | sha256sum); two=$(get /health)
[ "$first" = "$second" ] && [ "$one" != "$two" ]
grep -q '"stale":false' <<<"$two"
# Retour à l'instantané précédent, visible dans /health.
job python -m app.importer --restore
[ "$(get /health)" = "$one" ]
echo "Tests réussis"
