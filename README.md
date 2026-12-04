# CramSchool-Refactor

補習班校務管理系統：課程、選課、課表、點名、補課、學費、會議及教師日誌。第二版施工計畫將逐步擴充教師工作出勤、學生統計、教材庫存、營運支出及薪資。

> 本文件區分 ZIP 基準的現況與已確認的目標。文件建立不代表新功能已實作。每個業務修改保留獨立 Git Commit，可連續施工、分批交付，人工驗收逐項補做；正式上線及高風險操作仍需確認。

## 開發環境（現況）

- `.nvmrc`：Node.js 24.22.3；使用相容版本的 npm 與 `package-lock.json`。
- CommonJS、Express 5、Sequelize 6、MySQL、Handlebars、原生 JavaScript。
- MySQL 實際版本、既有 Schema、時區及 Migration 狀態須在本機驗證；不要以 ORM 定義推定實際 Schema。
- App 與 Sequelize CLI 改用 `config/runtime.js` 的環境變數設定；舊 `config/config.json` 不再讀取。請先核對原 DB 名稱、帳號、密碼及時區，勿直接改指向正式資料。
- 本機開發及測試使用獨立私有檔案 `.env.development`、`.env.test`（不得提交）。正式環境仍由部署平台注入環境變數，不由本機啟動器載入。

### Windows PowerShell 本機啟動

首次設定（已有檔案時不要覆蓋）：

```powershell
if (-not (Test-Path .env.development)) { Copy-Item .env.example .env.development }
notepad .env.development
```

請填入原本開發 DB 的 host、port、名稱、帳號、密碼及時區；範例的空密碼不可使用。保留兩個 development 標記。`SESSION_SECRET` 建議設定獨立、至少 32 bytes 的隨機值，避免重啟失去登入。可執行 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 在本機產生，不要分享輸出。設定完畢後：

```powershell
npm.cmd run dev
```

日後重開 PowerShell 無須再次設定 `$env:`。開發 Migration 及核心關聯檢查使用同一檔案：

```powershell
npm.cmd run db:dev:status
npm.cmd run db:dev:check-core
# 確認目標 DB、異常資料及完成備份後，才在隔離環境執行：
npm.cmd run db:dev:migrate
```

測試環境使用 `.env.test`、兩個 test 標記、獨立 DB、獨立 Session Secret、專案外獨立絕對 UPLOAD_DIR，搭配 `npm.cmd run db:test:status`、`db:test:check-core`、`db:test:migrate`。Linux/macOS 可將 `npm.cmd` 改為 `npm`。本機啟動器以私有檔案為唯一受管設定來源，不從 shell 補入缺少的 DB 或日曆設定；其他工具（如 `npm start`、`npm run admin:init`、直接 `npx sequelize-cli`）仍須自行明確注入對應環境變數。不可將任意 Node 選項或 Seeder 授權寫入本機設定檔。

私有設定檔不執行 shell 命令，使用 Node 原生 `util.parseEnv` 解析。含 # 或空白的密碼請正確加引號。系統無法證明不同 DB 名稱或帳號沒有指向同一實體資源，請人工核對；不自動建立 DB、不轉換歷史時區。開發預設仍使用原 upload/ 和 temp/，自訂目錄應為專用且非 symlink；其他環境須明確指定獨立絕對路徑。

現況服務固定在 `http://localhost:3000`，登入 `/signin`，校務總覽 `/cramschool`，舊管理員總覽 `/admin/cramschool`（導向校務總覽）。`npm start` 為一般啟動；`npm run dev` 讀取 `.env.development` 後使用 nodemon。已有管理員可直接進行登入驗收；空白 DB 完成 Migration 後，可使用下方 `admin:init`。禁止正式 DB 執行 Seeder。

`SESSION_SECRET` 正式及測試環境須至少 32 bytes；開發環境缺少時可產生隨機值，重啟會影響 Session。正式 cookie 為 secure，`TRUST_PROXY_HOPS=1` 僅在確定單層可信反向代理時使用。不要將開發服務暴露至公網。

## 初始管理員（已加入 CLI）

僅在 App/Worker 停止、確認已 Migration 且目標 DB 正確時執行。初始化不是帳號復原或密碼重設工具；已有管理員會安全跳過，有同 Email 的一般帳號也不會提升權限。現階段 User 尚無啟用欄位，下一階段會整合有效管理員判斷。

```bash
# Bash，已載入對應環境設定後，依實際目標填寫非機密名稱。
export CRAMSCHOOL_ADMIN_INIT_DB=cramschool_dev
export CRAMSCHOOL_ADMIN_NAME='校務管理員'
export CRAMSCHOOL_ADMIN_EMAIL='your-admin@example.com'
read -r -s -p 'Initial administrator password: ' admin_password; printf '\n'
printf '%s\n' "$admin_password" | npm run admin:init
unset admin_password
```

密碼使用至少 12 字元、UTF-8 不超過 72 bytes 的強密碼；不放在命令列參數或 Git。CLI 以同 DB named lock 防止多個初始化同時建立；非初始化的帳號操作不在此鎖範圍，故須停止 App/Worker。實際 MySQL 併發仍須驗收。

Seeder 僅用於可拋棄的 dev/test DB，須額外設定 `CRAMSCHOOL_ALLOW_DISPOSABLE_SEED=1`、`CRAMSCHOOL_SEED_DB` 等於實際 DB 名稱及私有 `CRAMSCHOOL_SEED_PASSWORD`，各目標表須為空。不能與初始管理員流程混用於同一已有 Users 的 DB。舊 seed 無歸屬標記，所有 `down()` 主動拒絕，不再整表刪除；測試資料改用全新隔離 DB 或還原測試備份。禁止在營運資料使用。

## 現況與限制

`npm test` 目前是故意回傳失敗的占位指令，不代表測試已通過。`npm run calendar:sync` 是既有手動同步入口；未經確認不得連正式日曆。既有 `scripts/school-backup.js` 須在隔離環境驗證還原後使用。詳細見維運文件。

## 工程文件

| 文件 | 用途 |
|---|---|
| [architecture](docs/architecture.md) | 現況、目標架構與相依性 |
| [development](docs/development.md) | 程式規範、Git 與逐次交付 |
| [authorization](docs/authorization.md) | 資源授權及個資政策 |
| [database](docs/database.md) | Schema、交易及 Migration |
| [requirements](docs/requirements.md) | 13 項已確認需求及待精確化事項 |
| [implementation-roadmap](docs/implementation-roadmap.md) | 14 階段、87 個候選 Commit、72 項健檢追蹤 |
| [testing](docs/testing.md) | 測試策略與驗收門檻 |
| [deployment](docs/deployment.md) | 現況操作及目標部署 |
| [learning-roadmap](docs/learning-roadmap.md) | 第 13、14 階段教學式施工 |

本次施工基準：使用者提供的 ZIP（333 個檔案），遠端 `refactor/backend` 的 SHA 尚未核對。不得將本地匯入快照的 SHA 當成遠端歷史。

ZIP SHA-256：`39815aaf6b46c1a3511fe294077a390aae83a68e36b66d16378e48c434d60be7`（本次匯入來源，非 Git SHA）。

### 背景程序（施工中）

`npm run worker:dev:once` 可檢查本機 Worker 入口。目前無註冊的業務工作，正常輸出 `no-jobs` 後結束，不產生資料。持續模式及環境隔離詳見 [開發規範](docs/development.md)。
