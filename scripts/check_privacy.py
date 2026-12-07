#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""提交前檢查：公開檔案裡不能出現 CSV 內的姓名、序號、UDID、IP、MAC、擁有者資料。
用法： python3 scripts/check_privacy.py --csv /path/to/export.csv
"""
import argparse, csv, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git"}
TEXT_EXT = {".json", ".html", ".css", ".js", ".md", ".txt", ".py", ".gs", ".yml", ".yaml", ""}


def tokens(rows):
    toks = set()
    for r in rows:
        name = (r.get("Name") or "").strip()
        for part in re.findall(r"[\u4e00-\u9fff]{2,}|[A-Za-z]{4,}", name):
            if part not in ("NSES", "iPad", "GTES"):
                toks.add(part)
        for k in ("SerialNumber", "DeviceUDID", "WiFiMAC", "BluetoothMAC", "CurrentIPAddress",
                  "OwnerEmail", "OwnerFirstName", "OwnerLastName", "OwnerUsername", "ManagementID",
                  "ActivationLockBypassCode"):
            v = (r.get(k) or "").strip()
            if len(v) >= 5:
                toks.add(v)
    return toks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    args = ap.parse_args()
    with open(args.csv, newline="", encoding="utf-8") as f:
        toks = tokens(list(csv.DictReader(f, delimiter=";")))
    bad = []
    for p in ROOT.rglob("*"):
        if not p.is_file() or any(d in p.parts for d in SKIP_DIRS) or p.suffix.lower() not in TEXT_EXT:
            continue
        text = p.read_text(encoding="utf-8", errors="ignore")
        for t in toks:
            if t in text:
                bad.append((str(p.relative_to(ROOT)), "(已遮蔽)" if len(t) > 3 else t))
    if bad:
        print("發現可能的個資，請勿提交：")
        for b in bad[:30]:
            print("  ", b)
        sys.exit(1)
    print(f"隱私檢查通過：掃描 {len(toks)} 個敏感字串，公開檔案都沒有出現。")


if __name__ == "__main__":
    main()
