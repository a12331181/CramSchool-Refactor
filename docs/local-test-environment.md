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
