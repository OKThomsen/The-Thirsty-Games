#!/bin/sh
# A separate copy of the app for testing changes: http://localhost:8101, with its own database
# (localhost:5434) and volumes, as Docker Compose project "thirsty-test". The everyday local app
# (8100) and production are left alone.
#
#   scripts/test-env.sh            build and start it (first time: a test gamemaster + dummy data)
#   scripts/test-env.sh down       stop it (data kept)
#   scripts/test-env.sh reset      stop it and delete its data
#   scripts/test-env.sh <args>     any other docker compose command for it (logs -f app, ps, …)
#
# The test logins are written to .test-env/credentials (git-ignored).
set -eu
cd "$(dirname "$0")/.."

export APP_PORT=8101 DB_PORT=5434 COOKIE_SECURE=false
compose() { docker compose -p thirsty-test "$@"; }
CREDENTIALS=.test-env/credentials
GM_USER=test_gm

case "${1:-up}" in
  up)
    compose up -d --build
    printf 'Waiting for the app'
    until curl -fs "http://localhost:$APP_PORT/api/health" >/dev/null 2>&1; do
      printf '.'
      sleep 1
    done
    echo
    if [ ! -f "$CREDENTIALS" ]; then
      password=$(node -e "console.log(require('node:crypto').randomBytes(12).toString('hex'))")
      compose exec -T -e GM_PASSWORD="$password" app node apps/server/dist/cli/gm.js create "$GM_USER"
      compose exec -T app node apps/server/dist/cli/seed.js
      mkdir -p .test-env
      {
        echo "url=http://localhost:$APP_PORT"
        echo "gamemaster=$GM_USER"
        echo "gamemaster_password=$password"
        echo "players=dummy_* (password: DUMMY_PASSWORD in apps/server/src/cli/seed.ts)"
      } >"$CREDENTIALS"
    fi
    echo "Test app on http://localhost:$APP_PORT (logins in $CREDENTIALS)"
    ;;
  down) compose down ;;
  reset)
    compose down -v
    rm -f "$CREDENTIALS"
    ;;
  *) compose "$@" ;;
esac
