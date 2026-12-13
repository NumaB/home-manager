#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# No real keys, production data, or persistent Compose volume are used.
platform=${DOZ_PLATFORM:-linux/amd64}
origin=http://localhost:3000
public_key="pk_live_$(printf 'clerk.example.invalid$' | base64 | tr -d '\n=')"
secret_key=sk_live_container_smoke_placeholder
api_id= web_id= db_id= network=
tmp=$(mktemp -d)

cleanup() {
  local status=$? id
  for id in "$web_id" "$api_id" "$db_id"; do
    if [[ -n "$id" ]]; then
      if [[ "$status" != 0 ]]; then docker logs "$id" >&2 || true; fi
      docker rm -fv "$id" >/dev/null || true
    fi
  done
  if [[ -n "$network" ]]; then docker network rm "$network" >/dev/null || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

wait_for() {
  for ((attempt = 0; attempt < 30; attempt++)); do
    if "$@"; then return 0; fi
    sleep 1
  done
  printf 'Service indisponible : %s\n' "$*" >&2
  return 1
}

docker build --platform "$platform" -f apps/web/Dockerfile -t doz-manager-web:local \
  --build-arg VITE_CLERK_PUBLISHABLE_KEY="$public_key" \
  --build-arg VITE_API_BASE_URL=http://localhost:3001/api .
docker build --platform "$platform" -f apps/api/Dockerfile -t doz-manager-api:local .

network=$(docker network create "doz-manager-smoke-${tmp##*/}")
db_id=$(docker run -d --network "$network" --network-alias postgres \
  -p 127.0.0.1::5432 -e POSTGRES_DB=doz_smoke -e POSTGRES_USER=doz_smoke \
  -e POSTGRES_PASSWORD=local-smoke postgres:17.6-alpine)
wait_for docker exec "$db_id" pg_isready -q -h 127.0.0.1 -U doz_smoke -d doz_smoke
db_addr=$(docker port "$db_id" 5432/tcp)
DATABASE_URL="postgresql://doz_smoke:local-smoke@$db_addr/doz_smoke?schema=public" \
  pnpm --filter @home-manager/api db:migrate:deploy

api_id=$(docker run -d --platform "$platform" --network "$network" -p 127.0.0.1::8080 \
  -e DATABASE_URL='postgresql://doz_smoke:local-smoke@postgres:5432/doz_smoke?schema=public' \
  -e CLERK_SECRET_KEY="$secret_key" -e CLERK_AUTHORIZED_PARTIES="$origin" \
  -e WEB_ORIGINS="$origin" doz-manager-api:local)
web_id=$(docker run -d --platform "$platform" -p 127.0.0.1::8080 \
  -e CLERK_SECRET_KEY="$secret_key" doz-manager-web:local)
api="http://$(docker port "$api_id" 8080/tcp)/api"
web="http://$(docker port "$web_id" 8080/tcp)"
wait_for curl --fail --silent --max-time 3 "$api/health" -o "$tmp/health"
grep -q '"status":"ok"' "$tmp/health"
[[ $(curl --silent --max-time 3 -o /dev/null -w '%{http_code}' "$api/auth/me") == 401 ]]
[[ $(curl --silent --max-time 3 -o /dev/null -w '%{http_code}' "$api/docs") == 404 ]]

wait_for curl --fail --silent --max-time 3 "$web/" -o "$tmp/home"
grep -q '<title>Doz Manager' "$tmp/home"
curl --fail --silent --max-time 3 "$web/confidentialite" -o "$tmp/privacy"
grep -q '<title>Politique de confidentialité' "$tmp/privacy"
asset=$(grep -oE '/assets/[^" ]+\.js' "$tmp/home" | awk 'NR == 1 { print }')
[[ -n "$asset" ]]
curl --fail --silent --max-time 3 "$web$asset" -o "$tmp/asset"
[[ -s "$tmp/asset" ]]
[[ $(curl --silent --max-time 3 -o /dev/null -D "$tmp/headers" -w '%{http_code}' \
  "$web/calendar") == 307 ]]
grep -Eiq '^location: /sign-in[[:space:]]*$' "$tmp/headers"
printf 'OK : API health (200), auth/me (401), Swagger absent ; web SSR, asset et redirection du calendrier.\n'
