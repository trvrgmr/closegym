#!/usr/bin/env python3
"""Periodic Garmin Connect -> openGym biometric sync script.

Pulls Sleep (duration, score, stages), Nightly HRV, Resting HR, Daily Steps,
Active Minutes, and Body Weight from Garmin Connect using `garminconnect`
(caching OAuth tokens locally so login/MFA only happens once), then merges
them safely into your openGym profile via GET/PUT /api/data using a paired
Bearer token (from `node mcp/scripts/pair.mjs`).

Environment variables:
  OPENGYM_URL        https://gym.example.com (plain http allowed for localhost)
  OPENGYM_TOKEN      Paired session Bearer token
  GARMIN_EMAIL       Garmin Connect email (first login only)
  GARMIN_PASSWORD    Garmin Connect password (first login only)
  GARMIN_TOKEN_DIR   OAuth token cache dir (default: ~/.config/opengym-garmin/tokens)
"""

from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1", "[::1]"}
LB_PER_KG = 2.2046226218
MAX_CONFLICT_RETRIES = 3


def validate_api_base(raw_url: str) -> str:
    url = str(raw_url or "").strip()
    if not url:
        raise ValueError("OPENGYM_URL is required (e.g. https://gym.example.com)")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"OPENGYM_URL must be a valid http(s) URL, got: {url}")
    if parsed.scheme == "http" and (parsed.hostname or "").lower() not in LOOPBACK_HOSTS:
        raise ValueError("OPENGYM_URL must use https:// (plain http allowed only for localhost)")
    return (f"{parsed.scheme}://{parsed.netloc}{parsed.path}").rstrip("/")


def _pos_float(val: Any) -> float | None:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if not (num > 0) or num != num:
        return None
    return num


def _pos_int(val: Any) -> int | None:
    num = _pos_float(val)
    return int(round(num)) if num is not None else None


def score_to_quality(score: int | None) -> int | None:
    if score is None:
        return None
    if score >= 88:
        return 5
    if score >= 75:
        return 4
    if score >= 60:
        return 3
    if score >= 40:
        return 2
    return 1


def extract_sleep(raw: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    dto = raw.get("dailySleepDTO") if isinstance(raw.get("dailySleepDTO"), dict) else raw
    out: dict[str, Any] = {}

    sec = _pos_float(dto.get("sleepTimeSeconds"))
    if sec is not None:
        out["sleepHours"] = round(sec / 3600.0, 2)

    scores = dto.get("sleepScores") if isinstance(dto.get("sleepScores"), dict) else {}
    overall = scores.get("overall") if isinstance(scores.get("overall"), dict) else {}
    score = _pos_int(overall.get("value") if overall else dto.get("sleepScore"))
    if score is not None and 1 <= score <= 100:
        out["sleepScore"] = score
        q = score_to_quality(score)
        if q is not None:
            out["sleepQuality"] = q

    deep_s = _pos_float(dto.get("deepSleepSeconds"))
    rem_s = _pos_float(dto.get("remSleepSeconds"))
    light_s = _pos_float(dto.get("lightSleepSeconds"))
    if deep_s is not None:
        out["sleepDeepMin"] = int(round(deep_s / 60.0))
    if rem_s is not None:
        out["sleepRemMin"] = int(round(rem_s / 60.0))
    if light_s is not None:
        out["sleepLightMin"] = int(round(light_s / 60.0))
    return out


def extract_hrv(raw: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    summary = raw.get("hrvSummary") if isinstance(raw.get("hrvSummary"), dict) else raw
    val = _pos_float(summary.get("lastNightAvg"))
    if val is None:
        return {}
    return {"hrv": round(val, 1)}


def extract_stats(raw: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, Any] = {}
    rhr = _pos_int(raw.get("restingHeartRate"))
    if rhr is not None and 30 <= rhr <= 140:
        out["restingHr"] = rhr

    steps = _pos_int(raw.get("totalSteps"))
    if steps is not None and steps > 0:
        out["steps"] = steps

    mod_m = _pos_float(raw.get("moderateIntensityMinutes")) or 0.0
    vig_m = _pos_float(raw.get("vigorousIntensityMinutes")) or 0.0
    if mod_m + vig_m > 0:
        out["activeMin"] = int(round(mod_m + vig_m))
    return out


def extract_weigh_ins(raw: dict[str, Any] | None, target_date: str) -> list[dict[str, Any]]:
    if not isinstance(raw, dict):
        return []
    entries = []
    if isinstance(raw.get("dateWeightList"), list):
        entries = raw["dateWeightList"]
    elif isinstance(raw.get("dailyWeightSummaries"), list):
        for s in raw["dailyWeightSummaries"]:
            if isinstance(s, dict):
                latest = s.get("latestWeight")
                if isinstance(latest, dict):
                    entries.append(latest)

    out: list[dict[str, Any]] = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        grams = _pos_float(item.get("weight"))
        if grams is None:
            continue
        kg = grams / 1000.0 if grams > 500 else grams
        if not (20.0 <= kg <= 400.0):
            continue
        d_str = str(item.get("calendarDate") or target_date)[:10]
        ts = _pos_int(item.get("timestampGMT"))
        out.append({"d": d_str, "kg": round(kg, 2), "t": ts})
    return out


def _day_has_garmin_weight(existing_rows: list[dict[str, Any]], d_str: str, kg: float, unit: str) -> bool:
    expected_w = round(kg * LB_PER_KG, 1) if unit == "lb" else round(kg, 1)
    for row in existing_rows:
        if not isinstance(row, dict) or row.get("d") != d_str:
            continue
        if row.get("src") == "garmin":
            return True
        ins = row.get("ins")
        if isinstance(ins, list) and any(isinstance(i, dict) and i.get("src") == "garmin" for i in ins):
            return True
        rw = _pos_float(row.get("w"))
        if rw is not None and abs(rw - expected_w) < 0.05:
            return True
    return False


def merge_garmin_into_state(
    state: dict[str, Any],
    daily_payloads: dict[str, dict[str, Any]],
    weigh_ins: list[dict[str, Any]],
    now_ms: int | None = None,
) -> tuple[dict[str, Any], dict[str, int]]:
    """Merges extracted Garmin wellness & weigh-in records into openGym state cleanly.

    Preserves existing meals, waterMl, and manual fields when Garmin doesn't provide them,
    and stamps modified `nutritionLogs[date]._ts` for `STAMPED_MAPS` sync parity.
    """
    ts = int(now_ms if now_ms is not None else time.time() * 1000)
    out = copy.deepcopy(state)
    unit = "lb" if out.get("unit") == "lb" else "kg"

    logs = out.get("nutritionLogs")
    if not isinstance(logs, dict):
        logs = {}
        out["nutritionLogs"] = logs

    wellness_updated = 0
    for date_iso, incoming in sorted(daily_payloads.items()):
        if not incoming:
            continue
        existing = logs.get(date_iso) if isinstance(logs.get(date_iso), dict) else {}
        cur_w = existing.get("wellness") if isinstance(existing.get("wellness"), dict) else {}
        next_w = dict(cur_w)
        changed = False
        for k, v in incoming.items():
            if v is not None and next_w.get(k) != v:
                next_w[k] = v
                changed = True
        if changed:
            next_entry = dict(existing)
            if not isinstance(next_entry.get("meals"), dict):
                next_entry["meals"] = {"breakfast": [], "lunch": [], "dinner": [], "snacks": []}
            next_entry["wellness"] = next_w
            next_entry["_ts"] = max(ts, int(existing.get("_ts") or 0) + 1)
            logs[date_iso] = next_entry
            wellness_updated += 1

    bw = out.get("bodyweight")
    if not isinstance(bw, list):
        bw = []
        out["bodyweight"] = bw

    weights_added = 0
    for wi in weigh_ins:
        d_str = wi["d"]
        kg = wi["kg"]
        if _day_has_garmin_weight(bw, d_str, kg, unit):
            continue
        w_val = round(kg * LB_PER_KG, 1) if unit == "lb" else round(kg, 1)
        entry: dict[str, Any] = {
            "d": d_str,
            "w": w_val,
            "src": "garmin",
            "t": wi.get("t") or ts,
        }
        bw.append(entry)
        weights_added += 1

    if weights_added > 0:
        bw.sort(key=lambda r: (str(r.get("d") or ""), int(r.get("t") or 0)))

    if wellness_updated > 0 or weights_added > 0:
        out["_ts"] = max(ts, int(out.get("_ts") or 0) + 1)

    return out, {"wellnessDaysUpdated": wellness_updated, "weightsAdded": weights_added}


def _http_json(
    base: str,
    token: str,
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
    timeout: int = 20,
) -> tuple[int, dict[str, Any] | None]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        parsed = None
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = {"error": raw[:200]}
        if err.code == 409:
            return 409, parsed
        raise RuntimeError(f"openGym {method} {path} failed ({err.code}): {parsed}") from err


def sync_to_opengym(
    base_url: str,
    token: str,
    daily_payloads: dict[str, dict[str, Any]],
    weigh_ins: list[dict[str, Any]],
    *,
    dry_run: bool = False,
    http_fn: Callable[..., tuple[int, dict[str, Any] | None]] = _http_json,
    now_ms: int | None = None,
) -> dict[str, int]:
    base = validate_api_base(base_url)
    for attempt in range(MAX_CONFLICT_RETRIES):
        status, current = http_fn(base, token, "GET", "/api/data")
        if status != 200 or not isinstance(current, dict):
            raise RuntimeError(f"Unexpected GET /api/data response: status={status}")
        rev = current.get("_rev")
        wid = current.get("_wid")
        merged, summary = merge_garmin_into_state(current, daily_payloads, weigh_ins, now_ms=now_ms)
        if summary["wellnessDaysUpdated"] == 0 and summary["weightsAdded"] == 0:
            return {**summary, "pushed": 0}
        if dry_run:
            return {**summary, "pushed": 0, "dryRun": 1}
        payload = dict(merged)
        if rev is not None:
            payload["baseRev"] = rev
        if wid is not None:
            payload["baseWid"] = wid
        put_status, _put_body = http_fn(base, token, "PUT", "/api/data", payload)
        if put_status == 409 and attempt + 1 < MAX_CONFLICT_RETRIES:
            continue
        if put_status not in (200, 201, 204):
            raise RuntimeError(f"PUT /api/data failed with status {put_status}")
        return {**summary, "pushed": 1}
    raise RuntimeError("Exceeded conflict retry limit while saving Garmin data to openGym")


def fetch_garmin_data(days: int, token_dir: Path) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    try:
        from garminconnect import Garmin  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "Missing dependency 'garminconnect'. Install it with: pip install -r scripts/garmin/requirements.txt"
        ) from exc

    token_dir = token_dir.expanduser()
    token_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(token_dir, 0o700)
    except OSError:
        pass

    client = Garmin()
    logged_in = False
    if (token_dir / "oauth1_token.json").exists() or (token_dir / "oauth2_token.json").exists():
        try:
            client.login(str(token_dir))
            logged_in = True
        except Exception as err:
            print(f"[garmin-sync] Cached token login failed ({err}); falling back to credentials.", file=sys.stderr)

    if not logged_in:
        email = os.environ.get("GARMIN_EMAIL", "").strip()
        password = os.environ.get("GARMIN_PASSWORD", "").strip()
        if not email or not password:
            raise RuntimeError("Set GARMIN_EMAIL and GARMIN_PASSWORD for initial Garmin login.")
        client = Garmin(email, password)
        client.login()
        client.garth.dump(str(token_dir))

    today = dt.date.today()
    daily_payloads: dict[str, dict[str, Any]] = {}
    weigh_ins: list[dict[str, Any]] = []
    for i in range(days):
        d = today - dt.timedelta(days=i)
        d_iso = d.isoformat()
        merged: dict[str, Any] = {}
        try:
            merged.update(extract_sleep(client.get_sleep_data(d_iso)))
        except Exception as err:
            print(f"[garmin-sync] sleep {d_iso}: {err}", file=sys.stderr)
        try:
            merged.update(extract_hrv(client.get_hrv_data(d_iso)))
        except Exception as err:
            print(f"[garmin-sync] hrv {d_iso}: {err}", file=sys.stderr)
        try:
            merged.update(extract_stats(client.get_stats(d_iso)))
        except Exception as err:
            print(f"[garmin-sync] stats {d_iso}: {err}", file=sys.stderr)
        try:
            weigh_ins.extend(extract_weigh_ins(client.get_weigh_ins(d_iso, d_iso), d_iso))
        except Exception as err:
            print(f"[garmin-sync] weigh_ins {d_iso}: {err}", file=sys.stderr)
        if merged:
            daily_payloads[d_iso] = merged
    return daily_payloads, weigh_ins


def _probe_api_health(base_url: str, timeout: float = 5.0) -> bool:
    req = urllib.request.Request(
        f"{base_url}/api/health",
        headers={"Accept": "application/json"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if not (200 <= resp.status < 300):
                return False
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw) if raw else {}
            return isinstance(data, dict)
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        return False


def wait_for_api(
    base_url: str,
    timeout_sec: float,
    interval_sec: float = 3.0,
    probe_fn: Callable[[str], bool] | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
    monotonic_fn: Callable[[], float] = time.monotonic,
) -> bool:
    base = validate_api_base(base_url)
    if timeout_sec <= 0:
        return True
    probe = probe_fn or _probe_api_health
    deadline = monotonic_fn() + timeout_sec
    while True:
        if probe(base):
            return True
        now = monotonic_fn()
        if now >= deadline:
            return False
        remaining = deadline - now
        sleep_fn(min(interval_sec, remaining))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sync Garmin Connect biometrics into openGym via API")
    parser.add_argument("--days", type=int, default=7, help="Trailing days to pull (default: 7)")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and diff without writing to openGym")
    parser.add_argument(
        "--wait-api",
        type=int,
        default=0,
        help="Seconds to wait for openGym /api/health before syncing (default: 0)",
    )
    parser.add_argument(
        "--token-dir",
        default=os.environ.get("GARMIN_TOKEN_DIR", "~/.config/opengym-garmin/tokens"),
        help="Directory to cache Garmin OAuth tokens",
    )
    args = parser.parse_args(argv)

    base_url = os.environ.get("OPENGYM_URL", "").strip()
    token = os.environ.get("OPENGYM_TOKEN", "").strip()
    if not base_url or not token:
        print("Error: set OPENGYM_URL and OPENGYM_TOKEN environment variables.", file=sys.stderr)
        return 2

    try:
        base_url = validate_api_base(base_url)
    except ValueError as err:
        print(f"Error: {err}", file=sys.stderr)
        return 2

    if args.wait_api > 0 and not wait_for_api(base_url, args.wait_api):
        print(
            f"Error: openGym API at {base_url}/api/health did not become ready within {args.wait_api}s.",
            file=sys.stderr,
        )
        return 1

    daily_payloads, weigh_ins = fetch_garmin_data(max(1, min(args.days, 180)), Path(args.token_dir))
    summary = sync_to_opengym(base_url, token, daily_payloads, weigh_ins, dry_run=args.dry_run)
    print(json.dumps({"ok": True, "daysScanned": args.days, **summary}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
