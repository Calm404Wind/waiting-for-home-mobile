#!/bin/bash
# Compatible with the Bash 3.2 shipped with macOS.
set -eo pipefail
cd "$(dirname "$0")"
export PATH="$PATH:$HOME/.docker/bin:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin"

fail() { echo "$*" >&2; exit 1; }
compose() { docker compose --project-name wfh-lite --file compose.lite.yaml "$@"; }
engine_ready() { docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; }

browser=yes
stop=no
up=(up -d)
for arg in "$@"; do
    case "$arg" in
        --no-browser) browser=no ;;
        --update) up+=(--build) ;;
        --stop) stop=yes ;;
        --help|-h)
            echo 'bash Start-macOS.command [--update] [--no-browser]'
            echo 'bash Stop-macOS.command'
            exit 0 ;;
        *) fail "未知參數 $arg。可用 --help 查看用法。" ;;
    esac
done

[[ -f compose.lite.yaml ]] || fail '請先完整解壓專案，保留啟動檔與 compose.lite.yaml 在同一目錄。'
command -v docker >/dev/null || fail '請先安裝並開啟 Docker Desktop，完成首次設定後重試。'
# Avoid making changes on a remote Docker host.
endpoint=$DOCKER_HOST
if [[ -n $DOCKER_CONTEXT || -z $endpoint ]]; then
    endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
fi
[[ $endpoint == unix://* ]] || fail '請切換至本機 Docker Desktop 後重試。'

if ! engine_ready; then
    [[ $stop == no ]] || fail 'Docker 未運行，無法確認輕量版服務狀態。'
    echo '正在啟動 Docker Desktop，首次使用請完成畫面上的設定。'
    open -g -a Docker || fail '無法啟動 Docker Desktop，請確認已安裝。'
    deadline=$((SECONDS + 180))
    until engine_ready; do
        (( SECONDS < deadline )) || fail '等待 Docker 逾時。請確認 Docker Desktop 已啟動後重試。'
        sleep 2
    done
fi
docker compose version >/dev/null || fail '請確認 Docker Desktop 已安裝 Docker Compose。'
if [[ $stop == yes ]]; then
    compose stop app mongo
    echo '輕量版已停止，本機資料已保留。'
    exit 0
fi

# Prefer an existing instance, otherwise find the first free loopback port.
binding=$(compose port app 8047 2>/dev/null || true)
if [[ $binding =~ ^127\.0\.0\.1:([0-9]+)$ ]]; then
    export DEMO_PORT=${BASH_REMATCH[1]}
else
    command -v nc >/dev/null || fail '找不到 macOS 的 nc，無法檢查連接埠。'
    for ((port=8047; port<=8146; port++)); do
        nc -z -w 1 127.0.0.1 "$port" >/dev/null 2>&1 || break
    done
    (( port <= 8146 )) || fail '8047 至 8146 均已使用，請釋放一個連接埠後重試。'
    export DEMO_PORT=$port
fi

echo '正在啟動《等一個家》輕量版，首次使用需要連網下載 Docker 映像。'
compose "${up[@]}" mongo app
[[ $(compose port app 8047) == "127.0.0.1:$DEMO_PORT" ]] || fail '無法確認本機連接埠。'
deadline=$((SECONDS + 180))
while (( SECONDS < deadline )); do
    health=$(curl --noproxy '*' -fs --max-time 4 "http://127.0.0.1:$DEMO_PORT/api/health" | tr -d '[:space:]') || health=
    if [[ $health == *'"ok":true'* && $health == *'"source":"mongodb"'* ]]; then
        url="http://localhost:$DEMO_PORT/#home"
        echo "輕量版已就緒 $url"
        if [[ $browser == yes ]]; then
            open "$url" || echo '請在瀏覽器中開啟上方網址。'
        fi
        exit 0
    fi
    sleep 2
done
fail '等待資料庫或應用程式逾時。請在 Docker Desktop 查看 wfh-lite 的服務紀錄。'
