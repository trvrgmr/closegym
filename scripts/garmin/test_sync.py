import importlib.util
import pathlib
import unittest

SCRIPT = pathlib.Path(__file__).with_name("sync.py")
spec = importlib.util.spec_from_file_location("garmin_sync", SCRIPT)
sync = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(sync)


class GarminSyncTests(unittest.TestCase):
    def test_validate_api_base(self):
        self.assertEqual(sync.validate_api_base("https://gym.example.com/"), "https://gym.example.com")
        self.assertEqual(sync.validate_api_base("http://localhost:3001"), "http://localhost:3001")
        with self.assertRaises(ValueError):
            sync.validate_api_base("http://192.168.1.10:8080")

    def test_extractors(self):
        sleep = sync.extract_sleep({
            "dailySleepDTO": {
                "sleepTimeSeconds": 27000,
                "deepSleepSeconds": 4800,
                "remSleepSeconds": 5400,
                "lightSleepSeconds": 16800,
                "sleepScores": {"overall": {"value": 86}},
            }
        })
        self.assertEqual(sleep, {
            "sleepHours": 7.5,
            "sleepScore": 86,
            "sleepQuality": 4,
            "sleepDeepMin": 80,
            "sleepRemMin": 90,
            "sleepLightMin": 280,
        })
        self.assertEqual(sync.extract_hrv({"hrvSummary": {"lastNightAvg": 64.24}}), {"hrv": 64.2})
        self.assertEqual(
            sync.extract_stats({
                "restingHeartRate": 54,
                "totalSteps": 9850,
                "moderateIntensityMinutes": 35,
                "vigorousIntensityMinutes": 15,
            }),
            {"restingHr": 54, "steps": 9850, "activeMin": 50},
        )
        wis = sync.extract_weigh_ins(
            {"dateWeightList": [{"calendarDate": "2026-12-19", "weight": 78400, "timestampGMT": 1700000000000}]},
            "2026-12-19",
        )
        self.assertEqual(wis, [{"d": "2026-12-19", "kg": 78.4, "t": 1700000000000}])

    def test_merge_preserves_meals_and_handles_units_and_idempotency(self):
        state = {
            "_ts": 100,
            "unit": "lb",
            "nutritionLogs": {
                "2026-12-19": {
                    "_ts": 50,
                    "waterMl": 1500,
                    "meals": {"breakfast": [{"name": "Eggs", "kcal": 200}], "lunch": [], "dinner": [], "snacks": []},
                    "wellness": {"energy": 4},
                }
            },
            "bodyweight": [],
        }
        merged, summary = sync.merge_garmin_into_state(
            state,
            {"2026-12-19": {"sleepHours": 7.5, "sleepScore": 86, "hrv": 62, "restingHr": 53, "steps": 10200}},
            [{"d": "2026-12-19", "kg": 80.0, "t": 1234}],
            now_ms=999,
        )
        self.assertEqual(summary, {"wellnessDaysUpdated": 1, "weightsAdded": 1})
        day = merged["nutritionLogs"]["2026-12-19"]
        self.assertEqual(day["meals"]["breakfast"][0]["name"], "Eggs")
        self.assertEqual(day["waterMl"], 1500)
        self.assertEqual(day["wellness"]["energy"], 4)
        self.assertEqual(day["wellness"]["hrv"], 62)
        self.assertEqual(day["_ts"], 999)
        self.assertEqual(merged["bodyweight"][0]["w"], 176.4)
        self.assertEqual(merged["bodyweight"][0]["src"], "garmin")

        # Re-merging identical data should be a no-op
        _merged2, summary2 = sync.merge_garmin_into_state(
            merged,
            {"2026-12-19": {"sleepHours": 7.5, "sleepScore": 86, "hrv": 62, "restingHr": 53, "steps": 10200}},
            [{"d": "2026-12-19", "kg": 80.0, "t": 1234}],
            now_ms=1500,
        )
        self.assertEqual(summary2, {"wellnessDaysUpdated": 0, "weightsAdded": 0})

    def test_sync_retries_on_409(self):
        calls = []

        def fake_http(base, token, method, path, body=None):
            calls.append((method, path, body.get("baseRev") if isinstance(body, dict) else None))
            if method == "GET":
                rev = 1 if len([c for c in calls if c[0] == "GET"]) == 1 else 2
                return 200, {"_rev": rev, "_wid": f"w{rev}", "unit": "kg", "nutritionLogs": {}, "bodyweight": []}
            if method == "PUT":
                if body.get("baseRev") == 1:
                    return 409, {"error": "conflict"}
                return 200, {"ok": True}
            raise AssertionError(method)

        res = sync.sync_to_opengym(
            "https://gym.example.com",
            "tok_123",
            {"2026-12-19": {"hrv": 65}},
            [],
            http_fn=fake_http,
            now_ms=2000,
        )
        self.assertEqual(res, {"wellnessDaysUpdated": 1, "weightsAdded": 0, "pushed": 1})
        self.assertEqual([c[0] for c in calls], ["GET", "PUT", "GET", "PUT"])

    def test_wait_for_api_zero_timeout_returns_immediately(self):
        called = []
        ok = sync.wait_for_api(
            "http://localhost:8080",
            0,
            probe_fn=lambda base: called.append(base) or False,
        )
        self.assertTrue(ok)
        self.assertEqual(called, [])

    def test_wait_for_api_retries_until_ready(self):
        clock = {"t": 0.0}
        attempts = []
        sleeps = []

        def fake_probe(base):
            attempts.append(base)
            return len(attempts) >= 3

        def fake_sleep(sec):
            sleeps.append(sec)
            clock["t"] += sec

        ok = sync.wait_for_api(
            "http://localhost:8080/",
            15,
            interval_sec=3.0,
            probe_fn=fake_probe,
            sleep_fn=fake_sleep,
            monotonic_fn=lambda: clock["t"],
        )
        self.assertTrue(ok)
        self.assertEqual(attempts, ["http://localhost:8080"] * 3)
        self.assertEqual(sleeps, [3.0, 3.0])

    def test_wait_for_api_times_out(self):
        clock = {"t": 0.0}
        sleeps = []

        def fake_sleep(sec):
            sleeps.append(sec)
            clock["t"] += sec

        ok = sync.wait_for_api(
            "https://gym.example.com",
            7,
            interval_sec=3.0,
            probe_fn=lambda _base: False,
            sleep_fn=fake_sleep,
            monotonic_fn=lambda: clock["t"],
        )
        self.assertFalse(ok)
        self.assertEqual(sleeps, [3.0, 3.0, 1.0])


if __name__ == "__main__":
    unittest.main()
