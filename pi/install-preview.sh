#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
    echo 'Run this installer with sudo bash.' >&2
    exit 1
fi
if [[ $# -gt 1 || ( $# -eq 1 && $1 != --zoom-encoder && $1 != --no-zoom-encoder ) ]]; then
    echo 'Usage: sudo bash install-preview.sh [--zoom-encoder|--no-zoom-encoder]' >&2
    exit 1
fi
if [[ ! -r /proc/device-tree/model ]] || ! grep -aq '^Raspberry Pi Zero 2 W' /proc/device-tree/model; then
    echo 'Run this command in your Raspberry Pi Zero 2 W terminal.' >&2
    exit 1
fi

unit=vision-solver-preview.service
connection=/etc/question-solver-led-bridge/connection
dropin=/etc/systemd/system/vision-solver-preview.service.d/90-question-solver-iphone.conf
if [[ ! -f /opt/vision-solver/waveshare_lcd.py || ! -f /etc/vision-solver/device.json ||
      $(systemctl show -P LoadState "$unit") != loaded || ! -c /dev/spidev0.0 ]]; then
    echo 'The Pi needs the existing Vision Solver Waveshare setup with SPI enabled.' >&2
    exit 1
fi
if [[ ! -f $connection || ! -f /opt/question-solver-led-bridge/receive.py ]]; then
    echo 'Connect the Pi answer lights to the Cloudflare relay first.' >&2
    exit 1
fi

exec 9>/run/lock/question-solver-pi-preview.lock
if ! flock -n 9; then
    echo 'The iPhone camera preview is already being set up in another window.' >&2
    exit 1
fi

source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
install_dir=/opt/question-solver-pi-preview
receiver=$install_dir/receive-preview.py
python=$install_dir/venv/bin/python
if [[ ! -x $python ]] || ! "$python" -c 'import aiortc; assert aiortc.__version__ == "1.14.0"' 2>/dev/null; then
    printf '%s\n' 'Installing the camera preview connection software.'
    if ! /usr/bin/python3 -m ensurepip --version >/dev/null 2>&1; then
        apt-get update
        apt-get install -y python3-venv
    fi
    /usr/bin/python3 -m venv --system-site-packages "$install_dir/venv"
    "$python" -m pip --disable-pip-version-check install --only-binary=:all: 'aiortc==1.14.0'
fi

"$python" "$source_dir/receive-preview.py" --check "$connection"

stage=$(mktemp -d /tmp/question-solver-preview.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
previous_enablement=$(systemctl is-enabled "$unit" 2>/dev/null || true)
previous_active=$(systemctl is-active "$unit" 2>/dev/null || true)
managed_files=("$dropin" "$receiver")
for file in "${managed_files[@]}"; do
    if [[ -f $file ]]; then
        cp -a --parents -- "$file" "$stage"
    fi
done

restore_on_failure() {
    local status=$? file
    set +e
    if (( status != 0 )); then
        for file in "${managed_files[@]}"; do
            if [[ -f "$stage$file" ]]; then
                cp -a -- "$stage$file" "$file"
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

cat > "$stage/iphone.conf" <<'UNIT'
[Unit]
Description=Question Solver iPhone camera on Waveshare
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
ExecStart=
ExecStart=/opt/question-solver-pi-preview/venv/bin/python /opt/question-solver-pi-preview/receive-preview.py
LoadCredential=relay-connection:/etc/question-solver-led-bridge/connection
TimeoutStartSec=15
TimeoutStopSec=12
UNIT
if [[ ${1:-} == --zoom-encoder ]] ||
   { [[ $# -eq 0 && -f $dropin ]] && grep -Fxq 'Environment=QUESTION_SOLVER_ZOOM_ENCODER=1' "$dropin"; }; then
    printf '%s\n' 'Environment=QUESTION_SOLVER_ZOOM_ENCODER=1' >> "$stage/iphone.conf"
fi
install -D -m 0644 "$source_dir/receive-preview.py" "$receiver"
install -D -m 0644 "$stage/iphone.conf" "$dropin"
systemctl daemon-reload
systemctl restart "$unit"
systemctl enable "$unit"
echo 'The Waveshare is ready for the iPhone. It will start each time the Pi powers on.'
