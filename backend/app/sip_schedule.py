"""SIP instalment dates with skip, pause and stop applied.

A SIP's instalments fall on ``day_of_month`` every month (or quarter). The user
can skip single instalments (``skipped_dates``), pause a range
(``paused_from``..``paused_until``; no end = until resumed) and stop the SIP
(``active`` False, ``end_date`` set). Nothing here writes to the database.
"""
from __future__ import annotations

import json
from datetime import date, timedelta

from . import models as m
from .analytics import FREQ_MONTHS


def skipped(s: m.Sip) -> set[date]:
    try:
        return {date.fromisoformat(x) for x in json.loads(s.skipped_dates or "[]")}
    except (TypeError, ValueError):
        return set()


def set_skipped(s: m.Sip, dates: set[date]) -> None:
    s.skipped_dates = json.dumps(sorted(d.isoformat() for d in dates)) if dates else None


def paused_on(s: m.Sip, d: date) -> bool:
    if not s.paused_from or d < s.paused_from:
        return False
    return s.paused_until is None or d <= s.paused_until


def is_paused(s: m.Sip, today: date) -> bool:
    """Paused now, or a pause has been set to start later."""
    if not s.paused_from:
        return False
    return s.paused_until is None or s.paused_until >= today


def scheduled_dates(s: m.Sip, start: date, end: date):
    """Every scheduled date in [start, end], before skips and pauses."""
    from .obligations import _monthly_dates

    step = FREQ_MONTHS.get(s.frequency, 1)
    lo = max(start, s.start_date) if s.start_date else start
    hi = min(end, s.end_date) if s.end_date else end
    if lo > hi:
        return
    yield from _monthly_dates(s.day_of_month, lo, hi, step, s.start_date)


def due_dates(s: m.Sip, start: date, end: date):
    """Instalments that will actually be debited: skips and pauses removed."""
    if not s.active:
        return
    skip = skipped(s)
    for d in scheduled_dates(s, start, end):
        if d not in skip and not paused_on(s, d):
            yield d


def next_scheduled(s: m.Sip, today: date, horizon_days: int = 800) -> date | None:
    return next(iter(scheduled_dates(s, today, today + timedelta(days=horizon_days))), None)


def next_due(s: m.Sip, today: date, horizon_days: int = 800) -> date | None:
    return next(iter(due_dates(s, today, today + timedelta(days=horizon_days))), None)


def status(s: m.Sip, today: date) -> str:
    if not s.active:
        return "stopped"
    if s.end_date and s.end_date < today:
        return "ended"
    if is_paused(s, today):
        return "paused" if paused_on(s, today) or (s.paused_from and s.paused_from <= today) else "pause_scheduled"
    return "active"


def extras(s: m.Sip, today: date) -> dict:
    nd = next_due(s, today)
    return {
        "status": status(s, today),
        "next_due": nd.isoformat() if nd else None,
        "skipped": sorted(d.isoformat() for d in skipped(s) if d >= today - timedelta(days=31)),
    }
