#!/usr/bin/env bash
# 更新流程：匯出 CSV → 產生 data.json → 隱私檢查 → 提交並推送
# 用法： scripts/update.sh /path/to/export-device-inventory.csv
set -euo pipefail
CSV="${1:?請給 Jamf 匯出的 CSV 路徑}"
cd "$(dirname "$0")/.."
python3 scripts/make_data.py --csv "$CSV"
python3 scripts/check_privacy.py --csv "$CSV"
git add data.json history.json
if git diff --cached --quiet; then echo "資料沒有變化，不用提交。"; exit 0; fi
git -c user.name=linkinlth -c user.email=linkinlth@users.noreply.github.com commit -m "資料更新 $(TZ=Asia/Taipei date '+%Y-%m-%d %H:%M')"
git push origin HEAD
