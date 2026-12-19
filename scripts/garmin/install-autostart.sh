#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SYNC_SCRIPT="${SCRIPT_DIR}/sync.py"
REQ_FILE="${SCRIPT_DIR}/requirements.txt"
SERVICE_TMPL="${SCRIPT_DIR}/opengym-garmin-sync.service.in"
TIMER_SRC="${SCRIPT_DIR}/opengym-garmin-sync.timer"
VENV_DIR="${SCRIPT_DIR}/.venv"
VENV_PYTHON="${VENV_DIR}/bin/python"

CONFIG_DIR="${HOME}/.config/opengym-garmin"
ENV_FILE="${CONFIG_DIR}/env"
TOKEN_DIR="${CONFIG_DIR}/tokens"
SYSTEMD_USER_DIR="${HOME}/.config/systemd/user"

DAYS=3
RENDER_ONLY=""
RECONFIGURE=0

usage() {
  cat <<'EOF'
Usage: bash scripts/garmin/install-autostart.sh [options]

Options:
  --days <N>            Trailing days to sync on each run (default: 3)
  --reconfigure         Re-prompt for OPENGYM_URL and OPENGYM_TOKEN
  --render-only <dir>   Render .service and .timer into <dir> and exit
                        (does not create venv, prompt, or touch systemd)
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --days)
      [[ $# -ge 2 ]] || { echo "Error: --days requires a number." >&2; exit 2; }
      DAYS="$2"
      shift 2
      ;;
    --reconfigure)
      RECONFIGURE=1
      shift
      ;;
    --render-only)
      [[ $# -ge 2 ]] || { echo "Error: --render-only requires a directory." >&2; exit 2; }
      RENDER_ONLY="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! [[ "$DAYS" =~ ^[0-9]+$ ]] || [[ "$DAYS" -lt 1 ]] || [[ "$DAYS" -gt 180 ]]; then
  echo "Error: --days must be an integer between 1 and 180." >&2
  exit 2
fi

render_units() {
  local target_dir="$1"
  local python_bin="$2"
  mkdir -p "$target_dir"

  python3 - "$SERVICE_TMPL" "$target_dir/opengym-garmin-sync.service" "$python_bin" "$SYNC_SCRIPT" "$DAYS" <<'PY'
import pathlib, sys

tmpl_path, out_path, py_bin, sync_path, days = sys.argv[1:6]

def systemd_quote(value: str) -> str:
    if any(ch in value for ch in (' ', '\t', '"', '\\', '%')):
        escaped = value.replace('\\', '\\\\').replace('"', '\\"').replace('%', '%%')
        return f'"{escaped}"'
    return value

content = pathlib.Path(tmpl_path).read_text(encoding="utf-8")
content = (
    content.replace("@PYTHON_BIN@", systemd_quote(py_bin))
    .replace("@SYNC_SCRIPT@", systemd_quote(sync_path))
    .replace("@DAYS@", days)
)
pathlib.Path(out_path).write_text(content, encoding="utf-8")
PY

  cp "$TIMER_SRC" "$target_dir/opengym-garmin-sync.timer"
}

if [[ -n "$RENDER_ONLY" ]]; then
  render_units "$RENDER_ONLY" "$VENV_PYTHON"
  echo "Rendered systemd units into: $RENDER_ONLY"
  exit 0
fi

command -v python3 >/dev/null 2>&1 || { echo "Error: python3 is required." >&2; exit 1; }
command -v systemctl >/dev/null 2>&1 || { echo "Error: systemctl is required." >&2; exit 1; }

echo "[1/4] Setting up Python virtual environment in ${VENV_DIR}..."
if [[ ! -x "$VENV_PYTHON" ]]; then
  python3 -m venv "$VENV_DIR"
fi
"$VENV_PYTHON" -m pip install --upgrade pip >/dev/null
"$VENV_PYTHON" -m pip install -r "$REQ_FILE"

echo "[2/4] Configuring ${ENV_FILE}..."
mkdir -p "$CONFIG_DIR" "$TOKEN_DIR"
chmod 700 "$CONFIG_DIR" "$TOKEN_DIR"

if [[ ! -f "$ENV_FILE" || "$RECONFIGURE" -eq 1 ]]; then
  read -r -p "OPENGYM_URL [http://localhost:8080]: " INPUT_URL
  OPENGYM_URL_VAL="${INPUT_URL:-http://localhost:8080}"
  read -r -p "OPENGYM_TOKEN (paired token from Settings -> Account -> Pair): " OPENGYM_TOKEN_VAL
  if [[ -z "$OPENGYM_TOKEN_VAL" ]]; then
    echo "Error: OPENGYM_TOKEN cannot be empty." >&2
    exit 1
  fi

  umask 077
  python3 - "$ENV_FILE" "$OPENGYM_URL_VAL" "$OPENGYM_TOKEN_VAL" "$TOKEN_DIR" <<'PY'
import pathlib, sys

out_path, url, token, token_dir = sys.argv[1:5]

def env_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "")

lines = [
    f'OPENGYM_URL="{env_escape(url)}"',
    f'OPENGYM_TOKEN="{env_escape(token)}"',
    f'GARMIN_TOKEN_DIR="{env_escape(token_dir)}"',
    "",
]
pathlib.Path(out_path).write_text("\n".join(lines), encoding="utf-8")
PY
  chmod 600 "$ENV_FILE"
else
  echo "Keeping existing ${ENV_FILE} (use --reconfigure to change it)."
fi

echo "[3/4] Checking Garmin OAuth token cache..."
if [[ ! -f "${TOKEN_DIR}/oauth1_token.json" && ! -f "${TOKEN_DIR}/oauth2_token.json" ]]; then
  read -r -p "GARMIN_EMAIL (password is NOT saved to disk): " GARMIN_EMAIL_INPUT
  read -r -s -p "GARMIN_PASSWORD: " GARMIN_PASSWORD_INPUT
  echo ""
  if [[ -n "$GARMIN_EMAIL_INPUT" && -n "$GARMIN_PASSWORD_INPUT" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$ENV_FILE"
    set +a
    echo "Logging in to Garmin Connect and backfilling last 30 days..."
    if ! GARMIN_EMAIL="$GARMIN_EMAIL_INPUT" GARMIN_PASSWORD="$GARMIN_PASSWORD_INPUT" \
      "$VENV_PYTHON" "$SYNC_SCRIPT" --days 30 --wait-api 15 --token-dir "$TOKEN_DIR"; then
      echo "Warning: initial sync failed (e.g. openGym API not running yet or MFA needed)." >&2
      echo "The systemd timer will still be installed; check logs or run sync.py manually once API is up." >&2
    fi
    unset GARMIN_EMAIL_INPUT GARMIN_PASSWORD_INPUT
  else
    echo "Skipping initial login (no credentials entered). Run sync.py once later to cache OAuth tokens."
  fi
else
  echo "Found existing Garmin OAuth tokens in ${TOKEN_DIR}."
fi

echo "[4/4] Installing and enabling systemd user timer..."
render_units "$SYSTEMD_USER_DIR" "$VENV_PYTHON"
systemctl --user daemon-reload
systemctl --user enable --now opengym-garmin-sync.timer

echo ""
echo "Done! openGym Garmin auto-sync is enabled."
echo "  Runs 45s after login/boot, then every 4 hours (oneshot, 0% idle CPU/GPU)."
echo "  Status:   systemctl --user list-timers opengym-garmin-sync.timer"
echo "  Logs:     journalctl --user -u opengym-garmin-sync.service -n 30"
echo "  Run now:  systemctl --user start opengym-garmin-sync.service"
echo "  Remove:   bash ${SCRIPT_DIR}/uninstall-autostart.sh"
