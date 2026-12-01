#!/usr/bin/env python3
"""Daily mesh activity for the landing page charts.

Every INTERVAL seconds this reads CoreScope's public API and writes OUT (JSON):
  - per local day: unique packets, receptions (observer copies) and packets by type
  - per local day: cumulative nodes discovered, by role
  - unique packets in the last 24 hours

Packets are counted once per transmission, not once per observer that heard them,
so adding an observer doesn't inflate the numbers.

CoreScope only keeps packets for a while (90 days by default), so the previous OUT
file is the long-term history: the first run backfills whatever CoreScope still has,
later runs only recount yesterday and today and keep older days as they were.

Standard library only. Days follow the container's TZ. Settings come from
environment variables (see below).
"""
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

API = os.environ.get("CORESCOPE_API", "http://corescope:3000").rstrip("/")
OUT = os.environ.get("OUT", "/out/activity.json")
INTERVAL = int(os.environ.get("INTERVAL", "600"))
BACKFILL_DAYS = int(os.environ.get("BACKFILL_DAYS", "90"))
PAGE = 5000

# MeshCore payload types, grouped for the traffic-mix chart.
TYPE_GROUPS = [
    ("messages", "Messages", {2, 5, 6}),        # TXT_MSG, GRP_TXT, GRP_DATA
    ("adverts", "Adverts", {4}),                # ADVERT
    ("requests", "Requests & ACKs", {0, 1, 3, 7}),  # REQ, RESPONSE, ACK, ANON_REQ
    ("routing", "Routing", {8, 9, 10}),         # PATH, TRACE, MULTIPART
    ("control", "Control", {11}),               # CONTROL (discovery etc.)
    ("other", "Other", set()),
]
TYPE_OF = {t: key for key, _, types in TYPE_GROUPS for t in types}
ROLES = ("repeater", "companion", "room")


def get(path):
    req = urllib.request.Request(API + path, headers={"User-Agent": "fwamesh-activity-stats"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def iso(t):
    return t.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def local_day(t):
    return t.astimezone().date().isoformat()


def local_midnight(day):
    """Start of a local calendar day (a date) as an aware datetime."""
    return datetime(day.year, day.month, day.day).astimezone()


def fetch_packets(since):
    """All packets first seen at or after `since`, de-duplicated by id.

    Pages run newest to oldest. Packets that arrive while paging push older ones to
    higher offsets, which can only cause repeats (dropped by id), never gaps.
    """
    seen = {}
    offset = 0
    while True:
        d = get(f"/api/packets?since={iso(since)}&limit={PAGE}&offset={offset}")
        pkts = d.get("packets") or []
        for p in pkts:
            seen[p["id"]] = p
        offset += len(pkts)
        if len(pkts) < PAGE or offset >= d.get("total", 0):
            return list(seen.values())


def fetch_nodes():
    nodes, offset = [], 0
    while True:
        d = get(f"/api/nodes?limit=1000&offset={offset}")
        page = d.get("nodes") or []
        nodes += page
        offset += len(page)
        if not page or not d.get("has_more"):
            return nodes


def empty_day():
    return {"packets": 0, "receptions": 0, "types": {k: 0 for k, _, _ in TYPE_GROUPS}}


def count_days(packets):
    days = {}
    for p in packets:
        if not p.get("first_seen"):
            continue
        d = days.setdefault(local_day(ts(p["first_seen"])), empty_day())
        d["packets"] += 1
        d["receptions"] += int(p.get("observation_count") or 1)
        d["types"][TYPE_OF.get(p.get("payload_type"), "other")] += 1
    return days


def node_growth(nodes, first_day, last_day, old):
    """Cumulative nodes by role at the end of each day. Totals from earlier runs are kept
    as a floor, so nodes CoreScope has since pruned stay counted."""
    new_by_day = {}
    for n in nodes:
        if not n.get("first_seen"):
            continue
        role = n.get("role") if n.get("role") in ROLES else "companion"
        day = max(local_day(ts(n["first_seen"])), first_day)
        new_by_day.setdefault(day, {r: 0 for r in ROLES})[role] += 1
    old_by_day = {g["date"]: g for g in old}
    out, total = [], {r: 0 for r in ROLES}
    carry = {r: 0 for r in ROLES}  # nodes counted on an earlier run that CoreScope has since pruned
    day = datetime.fromisoformat(first_day).date()
    end = datetime.fromisoformat(last_day).date()
    while day <= end:
        k = day.isoformat()
        for r in ROLES:
            total[r] += new_by_day.get(k, {}).get(r, 0)
        prev = old_by_day.get(k)
        row = {"date": k}
        for r in ROLES:
            if prev and k != last_day:
                carry[r] = max(carry[r], prev.get(r, 0) - total[r])
            row[r] = total[r] + carry[r]
        out.append(row)
        day += timedelta(days=1)
    return out


def load_previous():
    try:
        with open(OUT) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def build():
    now = datetime.now(timezone.utc)
    today = now.astimezone().date()
    prev = load_previous()
    old_days = {d["date"]: d for d in (prev or {}).get("days", [])}

    if old_days:
        # Recount yesterday and today; older days are final.
        since = local_midnight(today - timedelta(days=1))
    else:
        since = local_midnight(today - timedelta(days=BACKFILL_DAYS))
    packets = fetch_packets(min(since, now - timedelta(hours=24)))
    fresh = count_days(p for p in packets if ts(p["first_seen"]) >= since)
    last24h = sum(1 for p in packets if ts(p["first_seen"]) >= now - timedelta(hours=24))

    days = {k: v for k, v in old_days.items() if k < since.date().isoformat()}
    for k, v in fresh.items():
        days[k] = {"date": k, **v}
    if not days:
        raise RuntimeError("no packets yet")

    # Fill gaps with zero days so the chart's x axis is continuous.
    first = min(days)
    rows, day = [], datetime.fromisoformat(first).date()
    while day <= today:
        k = day.isoformat()
        rows.append(days.get(k) or {"date": k, **empty_day()})
        day += timedelta(days=1)

    # When history begins, so the chart can mark the first (partial) day.
    # Only a backfill can see it; files from before this field existed just leave it out.
    start = prev.get("start") if prev else iso(min(ts(p["first_seen"]) for p in packets))

    nodes = node_growth(fetch_nodes(), first, today.isoformat(), (prev or {}).get("nodes", []))

    return {
        "generated": iso(now),
        "tz": time.strftime("%Z"),
        "start": start,
        "last24h": last24h,
        "typeGroups": [{"key": k, "label": label} for k, label, _ in TYPE_GROUPS],
        "days": rows,
        "nodes": nodes,
    }


def write(data):
    tmp = OUT + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, OUT)


def main():
    once = "--once" in sys.argv
    while True:
        try:
            data = build()
            write(data)
            print(f"{data['generated']} wrote {len(data['days'])} days, last24h={data['last24h']}", flush=True)
        except Exception as e:  # keep the last good file and try again next round
            print(f"{iso(datetime.now(timezone.utc))} error: {e!r}", file=sys.stderr, flush=True)
            if once:
                sys.exit(1)
        if once:
            return
        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
