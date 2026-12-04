#!/usr/bin/env bash
# Сборка Linux-версии «Wynd Мастерская» (план 45, поставка как у Настольного).
#
# Требует GTK3/WebKit2GTK 4.1 и cgo:
#   sudo apt install build-essential pkg-config libgtk-3-dev \
#     libwebkit2gtk-4.1-dev libx11-dev nodejs npm
#
# Результат — dist/wynd-workshop (ELF). Если в корне есть signing-key.pub,
# открытый ключ вшивается в бинарник, и Мастерская может проверять
# самообновление (AppImage и .deb).

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

for tool in go npm pkg-config; do
	if ! command -v "$tool" >/dev/null 2>&1; then
		echo "ERROR: $tool не найден в PATH" >&2
		exit 1
	fi
done

if ! pkg-config --exists gtk+-3.0 webkit2gtk-4.1; then
	echo "ERROR: нужны libgtk-3-dev и libwebkit2gtk-4.1-dev (pkg-config gtk+-3.0 webkit2gtk-4.1)" >&2
	exit 1
fi

if [ ! -d web/node_modules ]; then
	echo "Устанавливаю зависимости web..."
	(cd web && npm ci --no-audit --no-fund)
fi
if [ ! -d cmd/wynd-workshop/frontend/node_modules ]; then
	echo "Устанавливаю зависимости окна..."
	(cd cmd/wynd-workshop/frontend && npm ci --no-audit --no-fund)
fi

# Общие компоненты окна берут типы из web/.svelte-kit — он генерируется.
echo "Готовлю общие компоненты web..."
(cd web && npx svelte-kit sync)

echo "Собираю окно Мастерской..."
(cd cmd/wynd-workshop/frontend && npm run build)

mkdir -p dist
SIGNING_KEY=""
if [ -f "$ROOT/signing-key.pub" ]; then
	SIGNING_KEY="$(tr -d '\r\n' < "$ROOT/signing-key.pub")"
fi
LDFLAGS="-s -w"
if [ -n "$SIGNING_KEY" ]; then
	echo "Ключ подписи выпуска: вшит, самообновление включено"
	LDFLAGS="$LDFLAGS -X gitea.mixdep.ru/mix/wynd/internal/workshop.SigningKey=$SIGNING_KEY"
else
	echo "Ключ подписи не найден: самообновление выключено" >&2
fi
echo "Собираю Linux-бинарник..."
CGO_ENABLED=1 GOOS=linux GOARCH=amd64 \
	go build -trimpath -buildvcs=false \
	-tags "desktop,production,gtk3" \
	-ldflags "$LDFLAGS" \
	-o dist/wynd-workshop ./cmd/wynd-workshop

ls -lh dist/wynd-workshop

# Отпечаток вшитого интерфейса (сторож check:workshop-embed): exe замораживает
# frontend/dist, маркер не даёт воротам пропустить окно со старым интерфейсом.
echo "Записываю отпечаток вшитого интерфейса..."
node "$ROOT/web/scripts/workshop-embed.mjs" --write
