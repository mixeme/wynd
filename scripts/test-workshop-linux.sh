#!/usr/bin/env bash
# Linux-ворота «Wynd Мастерская» (план 45): проверки окна, сборка, тесты и
# smoke в Xvfb. Полные ворота контура (три окна) — scripts/test-desktop-linux.sh.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[workshop-linux] frontend check"
(cd web && npx svelte-kit sync)
(cd cmd/wynd-workshop/frontend && npm run check)

# go:embed требует готовый frontend/dist до go vet/test.
echo "[workshop-linux] build"
scripts/build-workshop-linux.sh

echo "[workshop-linux] go vet/test (desktop,gtk3, Мастерская)"
go vet -tags "desktop,gtk3" ./cmd/wynd-workshop ./internal/workshop
go test -tags "desktop,gtk3" ./internal/workshop ./cmd/wynd-workshop

if command -v xvfb-run >/dev/null 2>&1; then
	echo "[workshop-linux] smoke в Xvfb"
	xvfb-run -a timeout 20s ./dist/wynd-workshop --smoke-test
else
	echo "[workshop-linux] xvfb-run не установлен — smoke пропущен" >&2
fi

echo "[workshop-linux] OK"
