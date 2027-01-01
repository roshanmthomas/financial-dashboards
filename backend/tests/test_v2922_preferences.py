"""v29.22: display preferences are stored but never change a financial figure."""


def test_preferences_round_trip_and_validation(client):
    assert client.get("/api/settings/preferences").json() == {}
    good = {"theme": "anime", "universe": "voyage", "art_intensity": 60, "characters": True, "reduce_motion": False, "glass_seen": True}
    r = client.put("/api/settings/preferences", json=good)
    assert r.status_code == 200
    assert client.get("/api/settings/preferences").json() == good
    for bad in ({"theme": "neon-pink"}, {"universe": "naruto"}, {"art_intensity": 140}, {"characters": "yes"}, {"api_key": "x"}):
        assert client.put("/api/settings/preferences", json=bad).status_code == 422, bad


def test_theme_change_does_not_change_any_figure(client):
    client.post("/api/accounts", json={"name": "Bank", "kind": "savings", "current_balance": 1000})
    before = [client.get(p).json() for p in ("/api/analytics/overview", "/api/analytics/position", "/api/money/monthly-expense")]
    for theme in ("glass", "glass-light", "midnight", "emerald", "emerald-light", "anime", "minimal", "private"):
        client.put("/api/settings/preferences", json={"theme": theme})
        after = [client.get(p).json() for p in ("/api/analytics/overview", "/api/analytics/position", "/api/money/monthly-expense")]
        assert after == before
