#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把 Jamf School 匯出的裝置清單 CSV 轉成公開用的 data.json（與 history.json）。

公開資料只含：車、格、標籤（如 A01）、遮蔽後的姓名（只蓋中間字，如 王○明）、最後回報時間、電量（未知為 null）、狀態、機型代別。
絕對不輸出：完整姓名、序號、UDID、擁有者欄位、IP、MAC。

用法：
  python3 scripts/make_data.py --csv /path/to/export-device-inventory.csv
可選：--out-dir（預設為 repo 根目錄）、--idmap（預設 ../private/idmap.json，放在 repo 外）、--now（測試用）
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Taipei")
ROOT = Path(__file__).resolve().parent.parent

PAT_TEACHER_CART = re.compile(r"^NSES-([A-F])-T(.+)$")
PAT_TEACHER = re.compile(r"^NSES-T-?(.+)$")
PAT_STUDENT = re.compile(r"^NSES-([A-F])-?(?:S)?-?(\d{2})-?(.+)$")
PAT_SUFFIX = re.compile(r"^(.+?)-[A-Za-z0-9]+$")  # 例如 -111GTES（班級代碼，不是姓名）


def mask_name(n: str) -> str:
    """姓名只蓋中間的字：2 字→王○；3 字→王○明；4 字以上→頭尾保留、中間全蓋。
    在這支腳本就先處理，完整姓名不會寫進 data.json 或 repo。"""
    n = n.strip()
    if len(n) <= 1:
        return n
    if len(n) == 2:
        return n[0] + "○"
    return n[0] + "○" * (len(n) - 2) + n[-1]


def parse_iso(s: str):
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def iso_z(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ") if dt else None


def short_model(m: str) -> str:
    m = m or ""
    if "8th" in m:
        return "iPad 第 8 代"
    if "9th" in m:
        return "iPad 第 9 代"
    return "iPad"


def battery_of(row):
    """Jamf 匯出目前沒有電量欄位；若之後匯出含 BatteryLevel 之類欄位，會自動使用。"""
    for key in ("BatteryLevel", "Battery", "BatteryPercent"):
        v = (row.get(key) or "").strip().rstrip("%")
        if v:
            try:
                f = float(v)
                if f <= 1.0 and "." in v:
                    f *= 100
                return int(round(f))
            except ValueError:
                pass
    return None


def in_low_battery_group(row, group_name: str) -> bool:
    """Jamf 的 MemberOf 是像 [群組A,群組B] 的字串；裝置在智慧群組「電池電量小於30%的設備」裡就算低電量。"""
    if not group_name:
        return False
    raw = (row.get("MemberOf") or "").strip().strip("[]")
    groups = [g.strip() for g in re.split(r"[,;]", raw)]
    return group_name in groups


def status_of(last, battery, now, th, low_group=False):
    if last is None or (now - last) > timedelta(hours=th["offlineHours"]):
        return "offline"
    if low_group or (battery is not None and battery < th["lowBattery"]):
        return "low"
    return "ok"


def key_hash(serial: str) -> str:
    return hashlib.sha256(("nses|" + serial).encode()).hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--out-dir", default=str(ROOT))
    ap.add_argument("--config", default=str(ROOT / "config.json"))
    ap.add_argument("--idmap", default=str(ROOT.parent / "private" / "idmap.json"))
    ap.add_argument("--now", default=None, help="ISO 時間，測試用")
    args = ap.parse_args()

    out = Path(args.out_dir)
    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    th = cfg["thresholds"]
    slots_per_cart = cfg.get("slotsPerCart", 20)
    now = parse_iso(args.now) if args.now else datetime.now(timezone.utc)
    low_group_name = (cfg.get("lowBatteryGroup") or "").strip()

    with open(args.csv, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f, delimiter=";"))

    students, teachers, unassigned = [], [], []
    for r in rows:
        name = (r.get("Name") or "").strip()
        serial = (r.get("SerialNumber") or "").strip() or name
        rec = {
            "k": key_hash(serial),
            "last": parse_iso(r.get("LastConnected") or ""),
            "battery": battery_of(r),
            "model": short_model(r.get("Model")),
            "sortname": name,
            "lowGroup": in_low_battery_group(r, low_group_name),
        }
        m = PAT_TEACHER_CART.match(name)
        if m:
            rec["sortkey"] = (0, m.group(2))
            rec["name"] = mask_name(m.group(2))
            teachers.append(rec)
            continue
        m = PAT_TEACHER.match(name)
        if m:
            rec["sortkey"] = (1, m.group(1))
            rec["name"] = mask_name(m.group(1))
            teachers.append(rec)
            continue
        m = PAT_STUDENT.match(name)
        if m and m.group(1) in cfg["carts"] and 1 <= int(m.group(2)) <= slots_per_cart:
            rec["cart"], rec["slot"] = m.group(1), int(m.group(2))
            person = m.group(3)
            sm = PAT_SUFFIX.match(person)
            rec["name"] = mask_name(sm.group(1) if sm else person)
            students.append(rec)
            continue
        unassigned.append(rec)

    # 教師機／未分配的編號固定存在 repo 外的 idmap（序號雜湊 -> 編號），之後匯出順序變了編號也不會跳。
    idmap_path = Path(args.idmap)
    idmap = {"teacher": {}, "unassigned": {}}
    if idmap_path.exists():
        idmap.update(json.loads(idmap_path.read_text(encoding="utf-8")))

    def assign(group, recs, order):
        mp = idmap.setdefault(group, {})
        nxt = max(mp.values(), default=0) + 1
        for rec in sorted(recs, key=order):
            if rec["k"] not in mp:
                mp[rec["k"]] = nxt
                nxt += 1
            rec["n"] = mp[rec["k"]]

    assign("teacher", teachers, lambda r: r["sortkey"] + ((r["last"] or datetime.min.replace(tzinfo=timezone.utc)).timestamp(),))
    assign(
        "unassigned",
        unassigned,
        lambda r: (-(r["last"].timestamp() if r["last"] else 0), r["model"], r["sortname"]),
    )
    idmap_path.parent.mkdir(parents=True, exist_ok=True)
    idmap_path.write_text(json.dumps(idmap, ensure_ascii=False, indent=1), encoding="utf-8")

    def dev(rec):
        return {
            "name": rec.get("name"),
            "lastSeen": iso_z(rec["last"]),
            "battery": rec["battery"],
            "status": status_of(rec["last"], rec["battery"], now, th, rec["lowGroup"]),
            "lowBattery": bool(rec["lowGroup"] or (rec["battery"] is not None and rec["battery"] < th["lowBattery"])),
            "model": rec["model"],
        }

    carts = {}
    for letter in cfg["carts"]:
        by_slot = defaultdict(list)
        for s in students:
            if s["cart"] == letter:
                by_slot[s["slot"]].append(s)
        slots = []
        for i in range(1, slots_per_cart + 1):
            devs = sorted(by_slot.get(i, []), key=lambda r: (r["last"] is None, r["last"]), reverse=True)
            slots.append({"slot": i, "label": f"{letter}{i:02d}", "devices": [dev(d) for d in devs]})
        carts[letter] = {"slots": slots}

    teacher_out = [
        {"label": f"教師機 {r['n']}", **dev(r)} for r in sorted(teachers, key=lambda r: r["n"])
    ]
    unassigned_out = [
        {"label": f"未分配 {r['n']}", **dev(r)} for r in sorted(unassigned, key=lambda r: r["n"])
    ]

    all_devs_pre = [d for c in carts.values() for sl in c["slots"] for d in sl["devices"]] + teacher_out + unassigned_out

    data = {
        "schema": 1,
        "generatedAt": iso_z(now),
        "totalDevices": len(rows),
        "batterySource": "group" if low_group_name else ("level" if any(d["battery"] is not None for d in all_devs_pre) else "none"),
        "carts": carts,
        "teachers": teacher_out,
        "unassigned": unassigned_out,
    }
    (out / "data.json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    # ---- 輕量歷史：每天一筆（當天最後一次更新為準），保留 90 天 ----
    all_devs = all_devs_pre
    cnt = {"ok": 0, "low": 0, "offline": 0}
    for d in all_devs:
        cnt[d["status"]] += 1
    low_flag = sum(1 for d in all_devs if d["lowBattery"])
    today = now.astimezone(TZ).strftime("%Y-%m-%d")
    snap = {
        "date": today,
        "at": iso_z(now),
        "total": len(all_devs),
        "ok": cnt["ok"],
        "low": cnt["low"],
        "offline": cnt["offline"],
        "lowBattery": low_flag,
    }
    hist_path = out / "history.json"
    hist = []
    if hist_path.exists():
        try:
            hist = json.loads(hist_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            hist = []
    hist = [h for h in hist if h.get("date") != today] + [snap]
    hist = sorted(hist, key=lambda h: h["date"])[-90:]
    hist_path.write_text(json.dumps(hist, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    print(f"data.json: {len(all_devs)} 台  正常 {cnt['ok']}  低電量 {cnt['low']}  沒回報 {cnt['offline']}")
    print(f"  低電量標記（含沒回報的）{low_flag} 台" + (f"  來源：Jamf 群組「{low_group_name}」" if low_group_name else ""))
    print(f"  學生機 {sum(len(s['devices']) for c in carts.values() for s in c['slots'])}  教師機 {len(teacher_out)}  未分配 {len(unassigned_out)}")


if __name__ == "__main__":
    main()
