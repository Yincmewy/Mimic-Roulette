#!/usr/bin/env bash
set -euo pipefail
deploy_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
pid_dir="$deploy_dir/.pids"

# Shared with start_prod.sh. Serialize launch and shutdown, including rollback.
lock_services() {
    umask 077
    mkdir -p -- "$pid_dir"
    exec 9>"$pid_dir/lock"
    flock -x 9
}

process_stamp() {
    local stat
    local -a fields
    [[ "$1" =~ ^[1-9][0-9]*$ && "$1" != 1 ]] || return 1
    IFS= read -r stat <"/proc/$1/stat" || return 1
    # Strip PID and parenthesized command; starttime is original field 22.
    read -ra fields <<< "${stat##*) }"
    [[ ${fields[0]} != Z ]] || return 1
    printf '%s:%s' "$(< /proc/sys/kernel/random/boot_id)" "${fields[19]}"
}

running() {
    local pid stamp
    [[ -f "$pid_dir/$1.pid" ]] && read -r pid stamp <"$pid_dir/$1.pid" &&
        [[ -n "$stamp" && $(process_stamp "$pid" 2>/dev/null) == "$stamp" ]]
}

stop_service() {
    local name=$1 pid stamp deadline
    if running "$name"; then
        read -r pid stamp <"$pid_dir/$name.pid"
        kill -TERM "$pid" 2>/dev/null || true
        deadline=$((SECONDS + 15))
        while running "$name" && (( SECONDS < deadline )); do sleep 0.2; done
        if running "$name"; then
            kill -KILL "$pid" 2>/dev/null || true
            deadline=$((SECONDS + 3))
            while running "$name" && (( SECONDS < deadline )); do sleep 0.2; done
        fi
        if running "$name"; then
            echo "Could not stop $name (PID $pid)." >&2
            return 1
        fi
        echo "$name stopped."
    fi
    rm -f -- "$pid_dir/$name.pid"
}

stop_services() {
    local failed=0
    stop_service java || failed=1
    stop_service ai_brain || failed=1
    return "$failed"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
    lock_services
    stop_services
fi
