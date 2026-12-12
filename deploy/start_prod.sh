#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/stop_prod.sh"
cd "$deploy_dir/.."
lock_services

ready() {
    local status
    status=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 2 "$1") &&
        [[ "$status" == 200 ]]
}

ai_url=http://127.0.0.1:8001/tts/presets
java_url=http://127.0.0.1:8080/
if running ai_brain && running java && ready "$ai_url" && ready "$java_url"; then
    echo 'Both services are already running.'
    exit 0
fi
for service in ai_brain java; do
    if running "$service"; then
        echo "Partial deployment: $service is running. Run stop_prod.sh before restarting." >&2
        exit 1
    fi
done
for port in 8001 8080; do
    if (: >/dev/tcp/127.0.0.1/"$port") 2>/dev/null; then
        echo "Port $port is already in use." >&2
        exit 1
    fi
done

python=ai_brain/.venv/bin/python
[[ -x "$python" ]] || { echo "Missing $python; see deploy/DEPLOY.md." >&2; exit 1; }
command -v java >/dev/null && command -v curl >/dev/null || { echo 'java and curl are required.' >&2; exit 1; }
shopt -s nullglob
jars=()
for jar in build/libs/*.jar; do
    [[ "$jar" == *-plain.jar ]] || jars+=("$jar")
done
(( ${#jars[@]} == 1 )) || { echo 'Expected one bootJar in build/libs/. Run ./gradlew bootJar.' >&2; exit 1; }

start_service() {
    local name=$1 url=$2 pid stamp deadline
    shift 2
    nohup "$@" 9>&- </dev/null >>"$pid_dir/$name.log" 2>&1 &
    pid=$!
    if ! stamp=$(process_stamp "$pid") || ! printf '%s %s\n' "$pid" "$stamp" >"$pid_dir/$name.pid"; then
        kill "$pid" 2>/dev/null || true
        echo "Could not record $name PID." >&2
        return 1
    fi
    deadline=$((SECONDS + 60))
    while running "$name" && (( SECONDS < deadline )); do
        if ready "$url" && running "$name"; then
            echo "$name ready (PID $pid)"
            return 0
        fi
        sleep 0.25
    done
    echo "$name failed its startup check. See $pid_dir/$name.log." >&2
    return 1
}

# Both managed processes were absent before this invocation.
trap 'stop_services' EXIT
trap 'exit 1' INT TERM HUP
start_service ai_brain "$ai_url" "$python" -m uvicorn ai_brain.main:app --host 127.0.0.1 --port 8001
export AI_BRAIN_ENABLED="${AI_BRAIN_ENABLED:-true}" AI_BRAIN_BASE_URL="${AI_BRAIN_BASE_URL:-http://127.0.0.1:8001}"
start_service java "$java_url" java -jar "${jars[0]}" --server.address=127.0.0.1 --server.port=8080
if ! running ai_brain || ! ready "$ai_url"; then
    echo 'AI brain became unavailable while Java was starting.' >&2
    exit 1
fi
trap - EXIT
