#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
    echo 'Run this installer with sudo bash.' >&2
    exit 1
fi
if [[ ! -r /proc/device-tree/model ]] || ! grep -aq '^Raspberry Pi Zero 2 W' /proc/device-tree/model; then
    echo 'Run this command in your Raspberry Pi Zero 2 W terminal.' >&2
    exit 1
fi

source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
unit=vision-solver-leds.service
config=/etc/question-solver-led-bridge/connection
if [[ ! -f /opt/vision-solver/led_output.py || ! -f /opt/vision-solver/output_feed.py ]] ||
   [[ $(systemctl show -P LoadState "$unit") != loaded ]]; then
    echo 'This kit needs the Vision Solver lights already installed on this Pi.' >&2
    exit 1
fi

exec 9>/run/lock/question-solver-led-bridge.lock
if ! flock -n 9; then
    echo 'The answer lights are already being set up in another window.' >&2
    exit 1
fi

if [[ $# -eq 1 && $1 == --test-lights ]]; then
    if systemctl is-active --quiet "$unit"; then
        systemctl stop "$unit"
        trap 'systemctl start "$unit"' EXIT
    fi
    /usr/bin/python3 "$source_dir/receive.py" --test-lights
    exit 0
fi
stage=$(mktemp -d /tmp/question-solver-leds.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
umask 077
if [[ $# -eq 1 && $1 == --reuse-connection ]]; then
    if [[ ! -f $config ]]; then
        echo 'No saved relay connection. Run the installer without --reuse-connection.' >&2
        exit 1
    fi
    install -m 0600 "$config" "$stage/connection"
elif [[ $# -eq 0 && -t 0 ]]; then
    read -r -p 'Cloudflare relay URL: ' relay_url
    read -r -s -p 'Read key (hidden): ' read_key
    echo
    printf '%s\n%s\n' "$relay_url" "$read_key" > "$stage/connection"
    unset read_key
else
    echo 'Run the installer in an interactive Pi terminal, or use --reuse-connection.' >&2
    exit 1
fi
/usr/bin/python3 "$source_dir/receive.py" --check "$stage/connection"

dropin=/etc/systemd/system/vision-solver-leds.service.d/90-question-solver-relay.conf
receiver=/opt/question-solver-led-bridge/receive.py
managed_files=("$config" "$dropin" "$receiver")
previous_enablement=$(systemctl is-enabled "$unit" 2>/dev/null || true)
previous_active=$(systemctl is-active "$unit" 2>/dev/null || true)
mkdir "$stage/backup"
for file in "${managed_files[@]}"; do
    if [[ -e "$file" ]]; then
        cp -a --parents -- "$file" "$stage/backup"
    fi
done

restore_on_failure() {
    local status=$? file
    set +e
    if (( status != 0 )); then
        for file in "${managed_files[@]}"; do
            if [[ -f "$stage/backup$file" ]]; then
                cp -a -- "$stage/backup$file" "$file"
            else
                rm -f -- "$file"
            fi
        done
        systemctl daemon-reload
        if [[ $previous_enablement != enabled && $previous_enablement != enabled-runtime ]]; then
            systemctl disable "$unit"
        fi
        if [[ $previous_active == active ]]; then
            systemctl restart "$unit"
        else
            systemctl stop "$unit"
        fi
    fi
    rm -rf -- "$stage"
    exit "$status"
}
trap restore_on_failure EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cat > "$stage/relay.conf" <<'UNIT'
[Service]
ExecStart=
ExecStart=/usr/bin/python3 /opt/question-solver-led-bridge/receive.py
LoadCredential=relay-connection:/etc/question-solver-led-bridge/connection
UNIT
install -D -m 0600 "$stage/connection" "$config"
install -D -m 0644 "$source_dir/receive.py" "$receiver"
install -D -m 0644 "$stage/relay.conf" "$dropin"
systemctl daemon-reload
systemctl restart "$unit"
sleep 1
if ! systemctl is-active --quiet "$unit"; then
    echo 'The Pi could not start the receiver. Check the lights with --test-lights.' >&2
    exit 1
fi
systemctl enable "$unit"
echo 'Answer lights connected. They will start each time the Pi powers on.'
