# CramSchool-Refactor

補習班校務管理系統：課程、選課、課表、點名、補課、學費、會議及教師日誌。第二版施工計畫將逐步擴充教師工作出勤、學生統計、教材庫存、營運支出及薪資。

> 本文件區分 ZIP 基準的現況與已確認的目標。文件建立不代表新功能已實作。後續每次只交付一個業務完整的 Git Commit，人工驗收後再進行下一項。

## 開發環境（現況）

- `.nvmrc`：Node.js 24.22.3；使用相容版本的 npm 與 `package-lock.json`。
- CommonJS、Express 5、Sequelize 6、MySQL、Handlebars、原生 JavaScript。
- MySQL 實際版本、既有 Schema、時區及 Migration 狀態須在本機驗證；不要以 ORM 定義推定實際 Schema。
- `config/config.json` 已被 Git 忽略且不在 ZIP；需自行配置本機隔離的 development/test 資料庫，絕不可提交密碼。現有 `models/index.js` 讀取該 JSON 的 `NODE_ENV` 對應項目，預設 development；也支援該項目的 `use_env_variable`。環境變數重構為後續 Commit。

以下為 Bash 範例，須先準備本機 MySQL 與設定。`<...>` 是占位符，不可原樣執行。

```bash
nvm use
npm ci
export NODE_ENV=development
# 確認 config/config.json 指向隔離的開發 DB（已建立），備份後才遷移
npx sequelize-cli db:migrate:status --env development
npx sequelize-cli db:migrate --env development
npm run dev
```

現況服務固定在 `http://localhost:3000`，登入 `/signin`，校務總覽 `/cramschool`，管理員總覽 `/admin/cramschool`。`npm start` 為一般啟動；`npm run dev` 使用 nodemon。已有測試管理員可用才進行登入驗收；不得在正式 DB 執行舊 Seeder。安全 `admin:init` 尚未實作。

現況 `SESSION_SECRET` 正式環境須至少 32 bytes；開發環境缺少時可產生隨機值，重啟會影響 Session。正式 cookie 為 secure，`TRUST_PROXY_HOPS=1` 僅在確定單層可信反向代理時使用。不要將開發服務暴露至公網。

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
