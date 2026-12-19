#!/usr/bin/env bash
set -euo pipefail

SYSTEMD_USER_DIR="${HOME}/.config/systemd/user"
SERVICE_FILE="${SYSTEMD_USER_DIR}/opengym-garmin-sync.service"
TIMER_FILE="${SYSTEMD_USER_DIR}/opengym-garmin-sync.timer"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user disable --now opengym-garmin-sync.timer 2>/dev/null || true
  systemctl --user stop opengym-garmin-sync.service 2>/dev/null || true
fi

rm -f "$SERVICE_FILE" "$TIMER_FILE"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user daemon-reload 2>/dev/null || true
fi

echo "Removed opengym-garmin-sync systemd timer and service."
echo "Your config and Garmin OAuth tokens in ~/.config/opengym-garmin were kept."
echo "Delete that folder manually if you want to remove them too."
