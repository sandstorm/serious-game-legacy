#!/usr/bin/env bash
# Runs the Playwright browser tests in e2e/ against a deployed environment.
# Usage: mise e2e [staging|production] [playwright args, e.g. --headed or tests/03-player-game.spec.ts]
#
# The admin credentials are asked for once per run (paste them from Bitwarden) and only passed to the
# test process, they are never written to disk. Set E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD to skip the prompts.
set -euo pipefail

source "$MISE_PROJECT_ROOT/.mise/tasks/_colors.sh"

ENVIRONMENT="${1:-staging}"
case "$ENVIRONMENT" in
    staging)
        E2E_BASE_URL="https://serious-game-staging.cloud.sandstorm.de"
        shift || true
        ;;
    production)
        E2E_BASE_URL="https://spiel.legacy-finanzbildung.de"
        # production is also served under a second hostname, see 06-second-hostname.spec.ts
        export E2E_ALT_BASE_URL="https://legacy-project.sandstorm.dev"
        shift || true
        ;;
    -*|*.ts)
        # no environment given, only playwright args
        ENVIRONMENT="staging"
        E2E_BASE_URL="https://serious-game-staging.cloud.sandstorm.de"
        ;;
    *)
        echo -e "${RED}Unknown environment '$ENVIRONMENT', use staging or production${RESET}" >&2
        exit 1
        ;;
esac

if [[ "$ENVIRONMENT" == "production" ]]; then
    echo -e "${YELLOW}${BOLD}Running against PRODUCTION ($E2E_BASE_URL).${RESET}"
    echo -e "${YELLOW}The tests create and delete courses, players and games prefixed with 'E2E' / 'e2e-'.${RESET}"
    read -r -p "Continue? [y/N] " confirm
    [[ "$confirm" == "y" || "$confirm" == "Y" ]] || exit 1
fi

if [[ -z "${E2E_ADMIN_EMAIL:-}" ]]; then
    read -r -p "Admin-E-Mail für $ENVIRONMENT: " E2E_ADMIN_EMAIL
fi
if [[ -z "${E2E_ADMIN_PASSWORD:-}" ]]; then
    read -r -s -p "Admin-Passwort für $ENVIRONMENT: " E2E_ADMIN_PASSWORD
    echo
fi
export E2E_BASE_URL E2E_ADMIN_EMAIL E2E_ADMIN_PASSWORD

cd "$MISE_PROJECT_ROOT/e2e"

# the admin session cookie and the generated player password must not stay on disk
trap 'rm -rf "$MISE_PROJECT_ROOT/e2e/.auth"' EXIT

yarn install --immutable
yarn playwright install chromium webkit

echo -e "${GREEN}Running e2e tests against $E2E_BASE_URL${RESET}"
yarn playwright test "$@"
