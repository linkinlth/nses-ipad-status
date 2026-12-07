# 南興國小 iPad 狀態儀表板

純靜態網站（GitHub Pages），不需要伺服器。首頁是儀表板：全校台數、要處理／沒回報／低電量／正常、各車狀況、立刻要處理清單；下面分頁有車格、低電量、AC2 重設清單、教師機、未分配、可列印的巡車單、歷史。

## 公開資料的規則

這個 repo 是**公開**的，所以只放：

- 車、格、標籤（如 `A01`）
- 姓名**只蓋中間字**：2 字 → `王○`；3 字 → `王○明`；4 字以上頭尾保留、中間全蓋（遮蔽在 `scripts/make_data.py` 完成，完整姓名不會寫進任何檔案）
- 最後回報時間、電量（未知為 `null`）、狀態、機型代別（第 8／9 代）

**永遠不放**：完整姓名、序號、UDID、擁有者資料、IP/MAC、Jamf 匯出的 CSV（`.gitignore` 已擋 `*.csv`）。保管老師與地點放在私密的 Google 試算表（見 `apps-script/` 的說明，在 repo 外）。

## 更新流程

1. 從 Jamf School 匯出裝置清單 CSV（唯讀匯出；不對裝置下任何指令，不呼叫 API）。
2. 產生資料：`python3 scripts/make_data.py --csv 匯出檔.csv`
   → 更新 `data.json`（全部裝置）與 `history.json`（每天一筆的台數紀錄，保留 90 天）。
3. 隱私檢查：`python3 scripts/check_privacy.py --csv 匯出檔.csv`
   → 掃描整個 repo，只要出現 CSV 裡的完整姓名、序號、UDID 等就失敗。
4. 提交並推送 `data.json`、`history.json`；GitHub Pages 會自動更新網站。

以上 2–4 步可一次執行：`scripts/update.sh 匯出檔.csv`。之後會交給排程（routine）定期執行。

規則細節：

- 裝置名稱格式 `NSES-車號＋兩位格號＋姓名`（連字號、`S`、`-111GTES` 之類的差異都能辨識）。
- 名稱無法辨識（例如還叫 `iPad`）的歸到「未分配」；`NSES-T…` 為教師機。
- 教師機與未分配的編號（教師機 1、未分配 1…）記在 repo 外的 `../private/idmap.json`（以序號雜湊對應），新增或移除裝置時編號不會亂跳。
- 同一格號有兩台會在格子上標紅色「重複」。
- 電量：目前匯出沒有電量，顯示「未知」。之後匯出若含 `BatteryLevel`（或 `Battery`、`BatteryPercent`）欄位，腳本會自動帶入，網站就會開始顯示低電量。

## 設定（config.json）

- `carts.X.class`：車對應的班級，會顯示成「D 車（一年一班）」。要改班級只要改這一行再提交。
- `thresholds.offlineHours`（預設 24）：超過幾小時沒回報算「沒回報」。
- `thresholds.acResetDays`（預設 3）：離線超過幾天進「AC2 重設清單」並計入「要處理」。
- `thresholds.lowBattery`（預設 20）：低於幾 % 算低電量。
- `thresholds.staleDataHours`（預設 3）：資料超過幾小時沒更新就顯示紅色警告。
- `privateUrl`：保管老師頁（Apps Script）網址；留空則不顯示按鈕。

網頁會用「現在的時間」重新計算沒回報，所以即使很久沒更新，畫面上的狀態也不會假裝正常；同時會顯示資料已多久沒更新。

## 狀態定義

| 狀態 | 條件 |
| --- | --- |
| 沒回報 | 最後回報超過 `offlineHours` |
| 離線太久（AC2） | 最後回報超過 `acResetDays` 天 |
| 低電量 | 有電量資料且低於 `lowBattery`（且仍有回報） |
| 正常 | 其餘 |
| 要處理（首頁） | 低電量 ＋ 離線太久 |

## 巡車單

每台車一張 A4（20 格，含上層 01–10、下層 11–20），另有 AC2 清單。在「巡車單」分頁或各車標題旁按列印；或直接用瀏覽器列印會輸出全部。

## 本機預覽

```
python3 -m http.server 8000
# 開啟 http://localhost:8000
```

## 部署（GitHub Pages）

Settings → Pages → Source 選 `main` 分支、`/ (root)`。網址：`https://<帳號>.github.io/nses-ipad-status/`。
