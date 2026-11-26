# CramSchool-Refactor

補習班校務管理系統：課程、選課、課表、點名、補課、學費、會議及教師日誌。第二版施工計畫將逐步擴充教師工作出勤、學生統計、教材庫存、營運支出及薪資。

> 本文件區分 ZIP 基準的現況與已確認的目標。文件建立不代表新功能已實作。每個業務修改保留獨立 Git Commit，可連續施工、分批交付，人工驗收逐項補做；正式上線及高風險操作仍需確認。

## 開發環境（現況）

- `.nvmrc`：Node.js 24.22.3；使用相容版本的 npm 與 `package-lock.json`。
- CommonJS、Express 5、Sequelize 6、MySQL、Handlebars、原生 JavaScript。
- MySQL 實際版本、既有 Schema、時區及 Migration 狀態須在本機驗證；不要以 ORM 定義推定實際 Schema。
- App 與 Sequelize CLI 改用 `config/runtime.js` 的環境變數設定；舊 `config/config.json` 不再讀取。請先核對原 DB 名稱、帳號、密碼及時區，勿直接改指向正式資料。
- 複製 `.env.example` 為獨立的 `.env.development`、`.env.test`、`.env.production`（不得提交）；設定 `NODE_ENV` 與 `CRAMSCHOOL_ENV` 一致，使用不同 DB、帳號、Session Secret、上傳目錄及日曆。系統可檢查環境標記與必要欄位，但無法證明不同設定沒有指向同一實體資源。

以下為 Bash 範例；先建立專用開發資料庫、填寫私有設定檔，並在新的 shell 載入，避免殘留另一環境的變數。

```bash
nvm use
npm ci
cp .env.example .env.development
chmod 600 .env.development
# 編輯 .env.development 後，在新的 shell 執行：
set -a
. ./.env.development
set +a
npx sequelize-cli db:migrate:status --env development
# 確認 DB 及備份後才遷移
npx sequelize-cli db:migrate --env development
npm run dev
```

不要直接使用不可信的 shell 設定檔。密碼需正確 shell quoting；不自動讀取 dotenv。`--env` 必須與 `NODE_ENV` 一致。test/prod 明確指定專案外獨立絕對 `UPLOAD_DIR`，暫存目錄為其 `-temp` 後綴；開發預設仍使用原 upload/ 和 temp/。自訂目錄應為專用且非 symlink，不放機密及其他檔案。實際路徑、DB 及日曆隔離須人工驗證。

現況服務固定在 `http://localhost:3000`，登入 `/signin`，校務總覽 `/cramschool`，管理員總覽 `/admin/cramschool`。`npm start` 為一般啟動；`npm run dev` 使用 nodemon。已有管理員可直接進行登入驗收；空白 DB 完成 Migration 後，可使用下方 `admin:init`。禁止正式 DB 執行 Seeder。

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
