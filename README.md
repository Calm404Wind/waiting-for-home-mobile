# 等一個家｜香港貓狗領養 Demo

## v43.0 輕量版 · Windows / macOS 一鍵啟動

**給老師和組員快速試用。** 輕量版包含完整前端、FastAPI 後端和兩期 MongoDB 名錄。首次啟動會自動建立資料庫、匯入資料、檢查服務並開啟瀏覽器。無需在電腦另裝 Python 或 MongoDB，也不用下載約 3.69 GB 的動物原圖。

1. 安裝 [Docker Desktop](https://www.docker.com/products/docker-desktop/)，開啟一次並完成初始設定。Windows 使用 Linux 容器。首次建置需要連網下載 Docker 映像和 Python 套件。
2. 把收到的 ZIP **完整解壓**到同一個資料夾，或使用含下表啟動檔的原始碼版本。保留 `compose.yaml`、`compose.lite.yaml`、`data/` 等檔案的相對位置。
3. 依照作業系統雙擊「啟動」檔。等視窗顯示就緒，瀏覽器會自動打開首頁。

| 系統 | 啟動或再次開啟 | 停止並保留資料 |
| --- | --- | --- |
| Windows | [Start-Windows.cmd](Start-Windows.cmd) | [Stop-Windows.cmd](Stop-Windows.cmd) |
| macOS | [Start-macOS.command](Start-macOS.command) | [Stop-macOS.command](Stop-macOS.command) |

預設網址為 [http://localhost:8047/#home](http://localhost:8047/#home)。如果連接埠已被佔用，啟動器會在 8047 至 8146 之間選擇可用的連接埠。**以啟動視窗顯示的網址為準**。已在執行的輕量版會沿用原來的連接埠。

關閉瀏覽器後，服務仍會運行。請使用上表的停止檔關閉服務。下次雙擊啟動檔即可，輕量版帳戶、收藏和自評會保留在這台電腦的 Docker 資料卷。

### 可以怎麼試

| 想查看的內容 | 操作及預期結果 |
| --- | --- |
| 名錄與探索 | 首頁應顯示 1,116 則待領養檔案，貓 488 則、狗 628 則。點貓或狗的相框可篩選物種。 |
| 檔案與來源 | 在探索搜尋 `6A`，打開檔案看機構介紹、官網原帖和觀察紀錄。 |
| 數據圖表 | 在「數據」切換地圖、等待、年齡、趨勢和流向。可在等待圖點選 Bailey 並查閱故事。 |
| 全部檔案 | 在「數據 → 等待」選「全部檔案」，按名錄版本、物種、機構或狀態查找。每次顯示 10 則，可按「顯示更多檔案」繼續。 |
| 我的 | 可用訪客身分瀏覽及自評。需要保存時，在輕量版建立本機測試帳戶。 |

統計來自 **2026 年 10 月 20 日和 11 月 23 日** 兩期收錄資料。首頁數字按 11 月名錄的待領養刊登計算。輕量版保留歷史紀錄與照片來源資料，**不掛載動物照片封存**。滑卡以貓狗圖示及有提供的介紹代替相片。「未載入本機相片」不代表機構沒有發佈照片。官網原帖、即時更新、部分中心圖片和網絡字體仍可能需要連網。

**如何核對兩期資料**

- 10 月名錄有 2,485 則貓狗刊登，11 月有 4,252 則。兩期按刊登 ID 去重共 4,618 則。同一刊登可能含多隻動物。名錄版本和實際觀察日期分開顯示，因為部分機構在 11 月沿用了 10 月的紀錄。
- 物種選「全部」，在「全部檔案」的狀態選單選「物種待核對」，可另查 10 月 60 則、11 月 62 則紀錄。兩期去重後共 63 則，與貓狗刊登合計 4,681 則。物種待核對的紀錄不列入貓狗圖表。
- 在「全部檔案」搜尋 `Verity`。切換到 10 月查看當時的待領養紀錄，再打開完整檔案核對 11 月的已領養狀態。僅見於舊版的刊登不提供申請入口。
- 等待圖只計入 11 月名錄中有可核實起算時間和年齡組別的待領養刊登。1,116 則中有 51 則符合。要查看「香港流浪狗之家」的 24 則相冊紀錄，先選「全部檔案」，再選機構。這些紀錄的領養狀態待核對，不計入等待圖。

**數據頁的機構篩選**

切換圖表或物種時，選單只列出有相應資料的機構。原來選中的機構若不再適用，會回到「全部機構」。物種選「全部」時，可在「全部檔案」查閱 20 家機構。

| 分頁 | 機構入選條件 | 全部物種 |
|---|---|---|
| 地圖 | 有已定位的實體中心，即使暫時沒有相連的待領養刊登也保留地址 | 8 家、14 個中心 |
| 等待 | 至少一則可繪圖的待領養刊登 | 香港愛護動物協會 35 則、毛守救援 16 則 |
| 年齡 | 至少一則待領養刊登能歸入幼年、成年或高齡 | 9 家、869 則年齡明確 |
| 趨勢 | 使用香港拯救貓狗協會月報，按月份及物種查看 | 無機構選單 |
| 流向 | 至少一則刊登可核對兩期狀態 | 6 家、410 則 |

年齡圖的紅色長條與「最多」標籤隨篩選結果更新，並列時同時標紅。成對／多隻及年齡未明的檔案保留在分布和百分比的分母中，不參與最高年齡組的比較。若三個年齡組都沒有資料，便不標紅。

### 更新、檢查及常見問題

以下命令在解壓後的專案根目錄執行。一般雙擊啟動會沿用現有映像。**更換原始碼或解壓新版後，請執行一次更新**，以目前資料夾的程式重新建置。更新不會自動從 GitHub 下載新程式。

| 操作 | Windows PowerShell | macOS 終端機 |
| --- | --- | --- |
| 啟動 | `.\Start-Windows.cmd` | `bash ./Start-macOS.command` |
| 啟動但不開瀏覽器 | `.\Start-Windows.cmd -NoBrowser` | `bash ./Start-macOS.command --no-browser` |
| 更新後啟動 | `.\Start-Windows.cmd -Update` | `bash ./Start-macOS.command --update` |
| 停止 | `.\Stop-Windows.cmd` | `bash ./Stop-macOS.command` |

- **macOS 雙擊沒有執行權限**。確認來源可信後，可直接用上表的 `bash` 命令。要恢復雙擊權限，可執行 `chmod +x Start-macOS.command Stop-macOS.command`。
- **Windows 不允許執行 PowerShell 腳本**。可在確認 Docker Desktop 已運行後使用下方的通用 Compose 命令，無需更改系統執行原則。
- **首次啟動失敗**。檢查 Docker Desktop 是否完成啟動及網絡是否可用。執行 `docker compose -p wfh-lite -f compose.lite.yaml logs --tail 40 app mongo` 查看日誌。
- **瀏覽器沒有開啟**。按啟動視窗的實際連接埠，在瀏覽器查看 [連線狀態](http://localhost:8047/api/health)。正常回應含 `"ok":true` 和 `"source":"mongodb"`。

通用指令適用於已啟動 Docker 的電腦。手動操作預設使用 8047，沒有自動避讓或開啟瀏覽器功能。請在服務就緒後手動開啟上方首頁。

```sh
docker compose -p wfh-lite -f compose.lite.yaml up -d --build
```

結束測試時執行下列命令。

```sh
docker compose -p wfh-lite -f compose.lite.yaml stop
```

輕量版只監聽本機，使用獨立的 `wfh-lite` 專案與 `wfh-lite_mongo-data` 資料卷。同一 Docker 環境中的輕量版副本共用這個專案。小組公開站的帳戶不會同步過來。請保留資料卷，刪除它會一併移除輕量版帳戶和收藏。

---

## 選用的完整版本與主機部署

香港貓狗領養資料專題的手機 Demo。可以滑卡探索、查閱領養指南、看中心地圖和統計，並從動物檔案追查照片、原始來源與兩期領養狀態。也可在本機註冊測試帳戶、收藏、分享和完成申請清單。

手機以全螢幕呈現，桌面以手機外框預覽。點選地圖上的中心可進入該中心的完整名單，再按年齡篩選。探索頁也支援動物名字、地區或機構搜尋及復原略過。數據頁的「生命流向」可直接打開 VERITY 的原始紀錄，「資料解讀」說明兩期快照的涵蓋範圍。

在「數據 → 等待」可以左右滑動瀏覽年齡組，雙指縮放至 50% 至 250%，點擊百分比回到 100%。點選紅點或灰點可查看對應的動物卡片、故事、起算依據及機構原文。只有月份的紀錄以估算範圍顯示。獲救至快照的時間可能包含醫療和暫養期。動物檔案預設顯示已收錄的機構介紹和記錄日期。支援更新的機構會另有按鈕，可查閱官網目前的文字。

### 選用完整照片版

只有需要查看動物照片時才需執行本節。若輕量版已佔用 8047，請先使用對應的停止檔。完整版與輕量版各自保存資料。

1. 複製或下載此倉庫。從 [GitHub Release](https://github.com/Calm404Wind/waiting-for-home-mobile/releases/tag/demo-2026-11-23) 下載 `photos-01.zip` 至 `photos-06.zip`，放到專案根目錄的 `photo-packs/`。
2. 在專案根目錄執行以下指令。照片還原需要 Python 3.11 或以上，服務由 Docker Compose 啟動。

   ```sh
   python tools/install_photos.py
   docker compose up --build
   ```

3. 開啟 [完整照片版](http://127.0.0.1:8047/)。首頁的 Verity 個案可查看 10 月 20 日待領養、11 月 23 日已領養的兩次觀察。數據頁可查看中心地圖和各中心的來源。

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

### 小組固定測試網址（只適用於已配置的 Windows 主機）

以下兩個舊入口需要原有的主機設定。首次安裝輕量版請用文首的 `Start-Windows.cmd` 或 `Start-macOS.command`。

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
