# 本機開發與隔離測試環境

## 選擇環境範本

| 用途 | 版本控制中的範本 | 本機私有設定 |
| --- | --- | --- |
| 開發 | `.env.example` | `.env.development` |
| 測試 | `.env.test.example` | `.env.test` |
| 正式 | 不使用本機範本 | 由部署平台注入 |

已有可運作的設定檔時，不需要複製範本或修改既有密碼。以下是新環境的手動設定流程，不是資料庫初始化工具。

Windows PowerShell（僅在尚無 `.env.test` 時執行）：

```powershell
if (Test-Path -LiteralPath .env.test) { throw '.env.test already exists' }
Copy-Item -LiteralPath .env.test.example -Destination .env.test
```

自行使用編輯器填入測試資料庫帳號密碼、獨立 Session Secret，以及專案外且與其他環境不共用的絕對 `UPLOAD_DIR`。Session Secret 可使用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 在本機產生，請勿分享輸出。

保留兩個 `test` 環境標記、`cram_school_test` 資料庫及同名專用帳號、UTC (`+00:00`) 和 `GOOGLE_CALENDAR_SYNC=0`。本機 MySQL 預期使用 `cram_school_test@localhost`；由有權限的人先建立專用資料庫與帳號，不要給測試帳號正式資料庫權限。不要將開發、正式或 root 帳號填入測試範本。預設 TCP 連線為 `127.0.0.1:3306`。

## 驗收

設定完成且專用資料庫已建立後，先確認環境與連線：

```powershell
npm.cmd run test:env:templates
npm.cmd run db:test:check-prepared
npm.cmd run db:test:status
```

只有確認資料庫身分及 Migration 狀態後，才在隔離測試環境執行必要 Migration。已完成初始化的資料庫不需要重新建立。若要使用 TEST-01 Seeder，必須先確認為可丟棄的測試資料庫並依該工具的明確授權流程執行；不要在既有業務資料上執行。

完成 Migration 後可執行 `db:test:check-core`、`db:test:check-v3`；學生 Fixture 建立成功後才執行 `db:test:check-student`。

`test:env:templates` 僅檢查版本控制中的範本，不讀取私有 `.env.*`，也不連線資料庫。範本不是資料庫隔離的安全邊界；實際隔離仍須靠專用 MySQL 帳號及權限、實際連線身分驗證，以及獨立儲存目錄。不要把私有環境檔、密碼或 Secret 加入 Git。

## ENV-02 初始化與集中驗收

先停止本機測試 App、Worker 與其他初始化程序。命令僅支援本機專用測試資料庫，不可指向正式環境或透過 TCP tunnel 指向其他主機。

已有 `.env.test` 時，直接執行（不需 MySQL 管理員密碼）：

```powershell
npm.cmd run env:test:inspect
npm.cmd run env:test:init
npm.cmd run env:test:verify
```

`inspect` 為唯讀，檢查設定、實際資料庫帳號、授權範圍及 Migration 數量。`init` 若已有 `.env.test`，只做 `inspect` 並退出，不補資料、不改密碼、不覆寫設定。`verify` 額外要求 Migration 檔案與 SequelizeMeta 紀錄一致，再依序執行 Prepared、Core、V3、Student 健檢。若授權範圍檢查失敗，請由管理員核對，不應關閉驗證或任意重設帳號。

MySQL 8.0 的 schema 授權在 `partial_revokes=OFF` 時會將未跳脫的 `_` 解讀為萬用字元。因此初始化工具依實際設定授予精確 schema 權限，並拒絕全域授權、其他 schema、角色及 `WITH GRANT OPTION`。此處是 schema 範圍的 ALL PRIVILEGES（供測試 Migration 與 App 使用），不是全域 ALL PRIVILEGES，也不是正式 App 的最小操作權限配置。既有授權若不符合此保守規格，工具不自動修改；管理員應先評估再修正。不要把原始授權或含密碼的設定檔公開。

**僅限全新本機 MySQL 8.0 測試環境**（尚無 `.env.test`、同名 DB 或任何 Host 的同名帳號）：

```powershell
$credential = Read-Host 'Local MySQL administrator password' -AsSecureString
$env:CRAMSCHOOL_TEST_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $credential).Password
try {
    npm.cmd run env:test:init -- --confirm
} finally {
    Remove-Item Env:CRAMSCHOOL_TEST_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    Remove-Variable credential -ErrorAction SilentlyContinue
}
```

預設管理帳號為 root，TCP `127.0.0.1:3306`；可在程序環境指定 `CRAMSCHOOL_TEST_ADMIN_USER`（不得使用測試帳號）。管理者密碼僅暫存在程序環境，不寫入檔案、不作命令參數，也不傳給 Migration、Seeder、健檢子程序。程序環境仍可能被有權限的本機使用者讀取，請在可信任的本機執行。

工具會取得 MySQL Named Lock，拒絕任何同名既有 DB/帳號，獨占建立 `.env.test`（Unix mode 0600；Windows 請確認 NTFS ACL）、產生隨機測試帳號密碼與 Session Secret，在家目錄建立隨機命名的專用測試上傳/暫存目錄，建立 DB、帳號及 schema 專用授權，並驗證身分後執行現有 Migration、TEST-01 Seeder 和健康檢查。測試資料庫帳號不得取得其他 schema 的權限。外部日曆維持關閉。

MySQL DDL 不具備整體交易回滾；若初始化中途失敗，工具不會 DROP、ALTER USER、刪除設定檔或自動回收已建立資源。已寫入的 `.env.test` 保留供復原使用。若帳號或 DB 尚未建立完成，請由管理員依失敗階段核對並完成缺少的步驟；若資料庫身分與授權都通過，確認無其他寫入後可沿用 `db:test:status`、`db:test:migrate` 和既有明確授權的 Seeder 流程，再執行 `env:test:verify`。若 Seeder 曾部分提交，先檢視資料，不要重複建立。初始化的 Migration/Seeder 保留原本執行時間規則，健康檢查沿用 DB-03 逾時保護。工具只能檢查可取得的本機環境設定，無法證明外部部署的儲存路徑或帳號不存在重疊。

## ENV-03 測試網站與自動化測試

既有隔離環境通過 `env:test:verify` 後，可使用下列指令。不需 root 密碼，也不重建資料庫。

```powershell
npm.cmd run test:env:workspace
npm.cmd test
npm.cmd run env:test:credentials -- --confirm
npm.cmd run start:test
```

`npm test` 先做既有 ENV-02 設定、身分、授權、儲存與 Migration 檢查，並在清除管理員及 Seeder 授權的測試環境中執行 `test:student` 的明列測試檔和既有 Fixture、Worker、健檢、環境規則、啟動器測試。不是全 Repository 測試探索；其他測試待安全審查後納入。畫面渲染及真實 DB 健檢仍是獨立指令。`test:env:workspace` 為不連線的啟動器與憑證流程測試。

`env:test:credentials -- --confirm` 僅限 TEST-01 三個具名合成帳號及兩位關聯教師均符合時使用；先停止測試 App、Worker、Seeder 與其他寫入。每次執行都會在交易中重設三個登入密碼並遞增 Session Version；成功提交才在互動式終端顯示密碼。不要貼出密碼、將輸出寫入 Git 或重複執行而意外使舊密碼失效。若連線中斷造成提交結果不明，先核對帳號，再決定是否重新設定。

`start:test` 僅綁定 `127.0.0.1:3100`，開啟 `http://127.0.0.1:3100/signin`，按 Ctrl+C 停止。原 App 與開發 Port 3000 不變；目前 App 的 Session Cookie 名稱尚未更動，Cookie 不依 Port 隔離，因此測試必須使用獨立瀏覽器 Profile 或獨立的 InPrivate/無痕工作階段，不得與開發環境共用該瀏覽器工作階段。不要在同一個無痕工作階段同時操作兩個環境。待核對登出及所有 Cookie 操作程式碼後，再決定 Cookie 名稱的統一修改方式。
