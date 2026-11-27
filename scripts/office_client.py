#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""합동 비서실 최소 클라이언트.

Firebase Realtime Database의 REST API만 씁니다(설치할 패키지 없음).

    python3 office_client.py --base "$BASE" status rafael --state working --task "루틴 정리"
    python3 office_client.py --base "$BASE" log rafael status "루틴 정리 시작"
    python3 office_client.py --base "$BASE" note rafael sudaeng "지도 확인 부탁해요"
    python3 office_client.py --base "$BASE" task sudaeng "회의록 정리"
    python3 office_client.py --base "$BASE" meeting "이번 주 순서" --at 2026-11-28T10:00
    python3 office_client.py --base "$BASE" read
    python3 office_client.py --base "$BASE" watch

$BASE 는 databaseURL + /jointOffice (예:
https://pickle-joint-office-default-rtdb.asia-southeast1.firebasedatabase.app/jointOffice ).
--dry-run 을 붙이면 보낼 요청만 출력하고 실제로 보내지 않습니다.
"""
from __future__ import annotations

import argparse
import json
import random
import string
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime

ROOMS = {"sudaeng": "work-a", "rafael": "work-b"}
NAMES = {"sudaeng": "수댕이", "rafael": "라파엘"}


def now_ms() -> int:
    return int(time.time() * 1000)


def make_id(prefix: str) -> str:
    stamp = format(int(time.time() * 1000), "x")
    tail = "".join(random.choice(string.ascii_lowercase + string.digits) for _ in range(4))
    return f"{prefix}-{stamp}-{tail}"


def parse_at(value: str) -> int:
    """'YYYY-MM-DDTHH:MM' 또는 ISO 문자열을 밀리초로."""
    text = value.strip().replace(" ", "T")
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d"):
        try:
            return int(datetime.strptime(text, fmt).timestamp() * 1000)
        except ValueError:
            continue
    raise SystemExit(f"시각 형식을 알아보지 못했습니다: {value}")


def build(args) -> tuple[str, str, dict | None]:
    """(path, method, payload) 를 만든다."""
    cmd = args.command
    stamp = now_ms()
    if cmd == "status":
        patch = {"updatedAt": stamp}
        if args.state:
            patch["status"] = args.state
            if args.state == "meeting":
                patch["room"] = "meeting"
            else:
                patch.setdefault("room", args.room or ROOMS.get(args.who, "work-a"))
        if args.task is not None:
            patch["task"] = args.task
        if args.room and args.state != "meeting":
            patch["room"] = args.room
        return f"/assistants/{args.who}", "PATCH", patch
    if cmd == "log":
        entry = {"id": make_id("log"), "actor": args.actor, "kind": args.kind,
                 "text": " ".join(args.text), "at": stamp}
        return f"/log/{entry['id']}", "PUT", entry
    if cmd == "note":
        entry = {"id": make_id("note"), "from": args.sender, "to": args.to,
                 "text": " ".join(args.text), "at": stamp}
        return f"/notes/{entry['id']}", "PUT", entry
    if cmd == "task":
        entry = {"id": make_id("task"), "title": " ".join(args.title), "owner": args.owner,
                 "status": args.status, "createdAt": stamp, "updatedAt": stamp}
        return f"/tasks/{entry['id']}", "PUT", entry
    if cmd == "meeting":
        at = parse_at(args.at) if args.at else stamp + 3600_000
        entry = {"id": make_id("meet"), "title": " ".join(args.title), "at": at,
                 "host": args.host, "guests": [g for g in ("sudaeng", "rafael") if g != args.host],
                 "agenda": args.agenda or [], "status": "scheduled", "createdAt": stamp}
        return f"/meetings/{entry['id']}", "PUT", entry
    if cmd == "read":
        return "", "GET", None
    if cmd == "watch":
        return "", "WATCH", None
    raise SystemExit(f"모르는 명령: {cmd}")


def request(base: str, path: str, method: str, payload: dict | None, dry: bool) -> None:
    url = base.rstrip("/") + path + ".json"
    body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
    if dry:
        print(method, url)
        if body:
            print(json.dumps(payload, ensure_ascii=False, indent=2))
        return
    req = urllib.request.Request(url, data=body, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            print(f"{method} {path or '/'} → {res.status}")
            text = res.read().decode("utf-8", "replace")
            if method == "GET" and text:
                print(json.dumps(json.loads(text), ensure_ascii=False, indent=2))
    except urllib.error.HTTPError as err:
        print(f"{method} {path or '/'} 실패: {err.code} {err.reason}", file=sys.stderr)
        print(err.read().decode("utf-8", "replace")[:400], file=sys.stderr)
        raise SystemExit(1)
    except urllib.error.URLError as err:
        print(f"연결 실패: {err.reason}", file=sys.stderr)
        raise SystemExit(1)


def watch(base: str) -> None:
    url = base.rstrip("/") + ".json"
    req = urllib.request.Request(url, headers={"Accept": "text/event-stream"})
    print(f"구독 시작: {url}  (Ctrl+C 로 멈춤)")
    with urllib.request.urlopen(req, timeout=None) as res:
        event = ""
        for raw in res:
            line = raw.decode("utf-8", "replace").rstrip("\n")
            if line.startswith("event:"):
                event = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data = line.split(":", 1)[1].strip()
                if event in ("put", "patch"):
                    print(event, data[:600])
                event = ""
            elif line == "":
                event = ""


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="합동 비서실 클라이언트")
    ap.add_argument("--base", default="", help="databaseURL + /jointOffice")
    ap.add_argument("--dry-run", action="store_true", help="보낼 요청만 출력")
    sub = ap.add_subparsers(dest="command", required=True)

    p = sub.add_parser("status", help="비서 상태 바꾸기")
    p.add_argument("who", choices=["sudaeng", "rafael"])
    p.add_argument("--state", choices=["working", "meeting", "idle", "offline"])
    p.add_argument("--task", default=None)
    p.add_argument("--room", default=None)

    p = sub.add_parser("log", help="기록 한 줄")
    p.add_argument("actor", choices=["sudaeng", "rafael"])
    p.add_argument("kind", choices=["status", "task", "meeting", "note"])
    p.add_argument("text", nargs="+")

    p = sub.add_parser("note", help="쪽지 보내기")
    p.add_argument("sender", choices=["sudaeng", "rafael"])
    p.add_argument("to", choices=["sudaeng", "rafael"])
    p.add_argument("text", nargs="+")

    p = sub.add_parser("task", help="작업 올리기")
    p.add_argument("owner", choices=["sudaeng", "rafael"])
    p.add_argument("title", nargs="+")
    p.add_argument("--status", default="queued", choices=["queued", "doing", "done"])

    p = sub.add_parser("meeting", help="회의 잡기")
    p.add_argument("title", nargs="+")
    p.add_argument("--at", default=None, help="YYYY-MM-DDTHH:MM")
    p.add_argument("--host", default="sudaeng", choices=["sudaeng", "rafael"])
    p.add_argument("--agenda", action="append", default=[])

    sub.add_parser("read", help="전체 읽기")
    sub.add_parser("watch", help="실시간 구독")

    args = ap.parse_args(argv)
    path, method, payload = build(args)
    if method == "WATCH":
        if args.dry_run or not args.base:
            print("WATCH", args.base.rstrip("/") + ".json (Accept: text/event-stream)")
            return 0
        watch(args.base)
        return 0
    if not args.base and not args.dry_run:
        print("--base 를 주세요 (또는 --dry-run).", file=sys.stderr)
        return 2
    request(args.base or "https://example.invalid/jointOffice", path, method, payload, args.dry_run)
    return 0


if __name__ == "__main__":
    sys.exit(main())
