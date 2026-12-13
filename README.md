# 等一個家｜手機 Demo

香港貓狗領養資料專題的手機 Demo。可以滑卡探索、查閱領養指南、看中心地圖和統計，並從動物檔案追查照片、原始來源與兩期領養狀態。也可在本機註冊測試帳戶、收藏、分享和完成申請清單。

手機以全螢幕呈現，桌面以手機外框預覽。點選地圖上的中心可進入該中心的完整名單，再按年齡篩選。探索頁也支援動物名字、地區或機構搜尋及復原略過。數據頁的「生命流向」可直接打開 VERITY 的原始紀錄，「資料解讀」說明兩期快照的涵蓋範圍。

在「數據 → 等待」可以左右滑動瀏覽年齡組，雙指縮放至 50% 至 250%，點擊百分比回到 100%。點選紅點或灰點可查看對應的動物卡片、故事、起算依據及機構原文。只有月份的紀錄以估算範圍顯示。獲救至快照的時間可能包含醫療和暫養期。動物檔案預設顯示已收錄的機構介紹和記錄日期。支援更新的機構會另有按鈕，可查閱官網目前的文字。

## 啟動完整 Demo

1. 複製或下載此倉庫。從 [GitHub Release](https://github.com/Calm404Wind/waiting-for-home-mobile/releases/tag/demo-2026-11-23) 下載 `photos-01.zip` 至 `photos-06.zip`，放到專案根目錄的 `photo-packs/`。
2. 在專案根目錄執行以下指令。照片還原需要 Python 3.11 或以上，服務由 Docker Compose 啟動。

   ```sh
   python tools/install_photos.py
   docker compose up --build
   ```

3. 開啟 [手機 Demo](http://127.0.0.1:8047/)。首頁的 Verity 個案可查看 10 月 20 日待領養、11 月 23 日已領養的兩次觀察。數據頁可查看中心地圖和各中心的來源。

Compose 會啟動 MongoDB、匯入隨倉庫附上的兩期目錄，再啟動 FastAPI。照片程式會驗證每個壓縮檔的 SHA-256，並把檔案放到 `archive/`。只想核對資料與互動邏輯時，可先啟動 Compose，動物照片會在還原後供應。

中心地圖預設使用隨專案提供的香港海岸線、十八區邊界及區名，支援拖動、縮放與全螢幕。切換「全港／新界／九龍／港島」會聚焦區內中心並更新領養名單。「附近街景」會另開 Google Maps。

若要啟用 CARTO Positron 無字底圖，可將已限制網站網域的 CARTO 瀏覽器金鑰填入部署版 `static/index.html` 的 `<meta name="carto-basemaps-key" content="">`，然後重新部署。欄位留空即可使用本機地圖。CARTO 拒絕或無法提供圖磚時，會切換至本機行政區示意圖。[CARTO Basemaps 金鑰說明](https://carto.com/basemaps/apikey/)

若本機已有可用的 MongoDB，也可直接啟動 Python 服務。

```sh
python -m pip install -r requirements.txt
python tools/restore_catalogue.py
python -m backend
```

Python 服務預設使用 `mongodb://127.0.0.1:27017`，也可透過 `ADOPTION_MONGO_URI` 設定資料庫連線。測試帳戶在新環境建立。

在專案根目錄可安裝測試依賴並執行後端測試。

```sh
python -m pip install -r requirements-test.txt
python -m unittest discover -s backend -t .
```

## 小組固定測試網址（現有 Windows 主機）

在已部署 Demo 的 Windows 電腦上，可直接雙擊專案根目錄的啟動檔：

- **[Start-Local.cmd](Start-Local.cmd)** 開啟本機首頁，可離線使用本機名錄和已下載的動物照片。它不切換小組分享狀態。
- **[Start-Group.cmd](Start-Group.cmd)** 啟動本機服務、小組閘道及固定網址轉送，確認公開登入頁可用後開啟瀏覽器。組員使用原有帳戶和密鑰登入。

兩個入口都會在需要時啟動 Docker Desktop，預設啟動已安裝的版本。若容器內首頁與目前的原始碼不同，啟動時會提示。加上 `-NoBrowser` 可只檢查服務。

更新原始碼後，在專案目錄執行 `.\Start-Group.cmd -Update`，即可重建應用程式、沿用原本的 MongoDB 和唯讀照片目錄、更新小組閘道並核對兩端的映像。只更新本機時可用 `.\Start-Local.cmd -Update`。本機預覽位址 `127.0.0.1:8141` 與原本的本機連接埠共用同一個應用程式，僅限這台電腦存取。

組員以瀏覽器開啟主機管理者提供的 HTTPS 網址，再用小組帳戶和密鑰登入。MongoDB 與照片由主機提供。srv.us 以主機專用 SSH 金鑰和轉送編號決定網址。保留同一把金鑰和編號 `1`，斷線重連或重啟電腦後仍使用同一網址。[srv.us 固定網址說明](https://docs.srv.us/#exposing-services)

小組主機使用 `tools/group_host/` 內的 `Start-StableGroup.ps1`、`Run-StableRelay.ps1` 和 `wfh_stable_adapter.py`。該主機已安裝 Docker Desktop、Windows OpenSSH 和 curl，並以 Compose 專案 `waiting-home-ui-merge-qa` 運行主服務。管理者將這三個檔案複製到 `%LOCALAPPDATA%\WaitingForHome\stable-group\`。專用 SSH 私鑰和已核實的伺服器主機金鑰紀錄亦存放在這個私人目錄。群組登入沿用 `%LOCALAPPDATA%\WaitingForHome\group-key\config.json`。設定含帳戶名稱、用於核對密鑰的 scrypt 雜湊與 salt，以及工作階段簽名金鑰，由管理者在主機上保管。[登入設定格式](backend/group_access.py)

主機開機後，先登入持有這些檔案的 Windows 帳戶，讓 Docker Desktop 及主服務啟動。現有登入排程 `WaitingForHome-StableGroupRelay` 會執行 `Run-StableRelay.ps1 -PublicHost <固定主機名>`，在確認受保護的閘道就緒後轉送 `127.0.0.1:8062`，之後會自動重連。電腦需要保持開機、連網及清醒。

如已更新主服務映像，或需要手動恢復小組入口，可在這台已配置的主機執行以下 PowerShell 指令。第一步從本機上次運行的狀態取回網址。閘道會核對網址，沿用主服務的映像和照片目錄。

```powershell
$relayDir = Join-Path $env:LOCALAPPDATA 'WaitingForHome\stable-group'
$relayOrigin = (Get-Content -Raw -LiteralPath (Join-Path $relayDir 'relay-status.json') | ConvertFrom-Json).origin
& (Join-Path $relayDir 'Start-StableGroup.ps1') -Origin $relayOrigin
Start-ScheduledTask -TaskName 'WaitingForHome-StableGroupRelay'
Get-Content -Raw -LiteralPath (Join-Path $relayDir 'relay-status.json')
```

狀態為 `connected` 時，請用手機流動數據開啟該網址，登入後在「探索」打開一張動物照片。其他主機安裝時，須自行配置專用金鑰、登入設定及 Windows 登入排程。一般本機預覽可使用上面的 Docker Compose 步驟。

## 原始碼和資料

| 位置 | 內容 |
|---|---|
| `static/` | 完整手機前端，入口為 `index.html` |
| `backend/` | FastAPI、帳戶、領養名錄、統計與地圖 API |
| `data/catalogue.mongodb.zip` | 2026 年 10 月 20 日及 11 月 23 日領養資料，含 4,681 則刊登、6,302 筆觀察、14 個中心和 19,093 筆媒體關聯 |
| `backend/data/stories.json.gz` | 依快照日期、機構原文網址及動物檔案比對的官網故事，供動物檔案和等待圖查證來源 |
| `data/photos-manifest.json` | 原始照片的檔案路徑、完整性校驗及分包對照 |

本機服務同時提供前端與 `/api/`、`/media/`。要讓組員直接用網址操作，可將 FastAPI、資料庫和照片部署到可連線的環境。
