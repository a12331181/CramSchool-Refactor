# 系統架構

## 現況（ZIP 靜態查閱）

`app.js` 建立 Express App，配置 Handlebars workspace、URL encoded 表單、Sequelize Session Store (`SchoolSessions`)、Passport、flash、method-override、上傳靜態路徑及表單防護，最後掛載 `routes/index.js`。直接執行時 listen 3000；require 時匯出 app。`models/index.js` 依 `config/runtime.js` 載入明確環境變數（CLI 共用），載入各 Model 並建立 association。Association 不等同實際 FK。

| 目錄 | 目前職責 |
|---|---|
| config / constants / utils | Passport、頁面描述、常數及共用工具 |
| routes / middlewares | HTTP 入口、登入、管理員及表單防護 |
| controllers | 解析請求、呼叫服務、render/redirect |
| services | 業務操作及查詢（已有分拆的學費付款、退款、日曆服務） |
| models / migrations / database | Sequelize Model、版本化 DDL 及遷移輔助工具 |
| views / public/workspace | HBS、共用 Layout、CSS、SVG、原生 JS |
| scripts / seeders | 日曆同步、備份、檢查工具及種子資料 |

已有課程、學生、教師、排課、選課、點名、補課、帳單、收退費、會議、日誌、附件等；無獨立庫存、營運支出、教師薪資、教師工作出勤模組。現有資源授權、歷史及交易限制需依 roadmap 逐步修正。

## 目標（未實作）

維持單體 MVC + Service + 必要 Resource Policy，CommonJS、Express 5、Sequelize 6、HBS。Route 負責 middleware；Controller 解析與呈現；Policy 驗證角色與資源範圍；Service 執行業務、交易與查詢；Model 與 Migration 保護資料。查詢可直接使用 Model，不強制 Repository 或通用狀態機。不要為形式建立空抽象層。Service 不依賴 Controller；共用查詢抽至適當 Service。大重構獨立，小而相關的整理隨功能。

```mermaid
flowchart TD
  A[帳號與資源授權] --> B[教室課程排課選課]
  B --> C[教師班表請假出勤]
  B --> D[學生點名與補課]
  C --> D
  D --> E[學費帳單與收退款分配]
  D --> F[學生出缺勤分析]
  C --> G[教師薪資]
  E --> G
  G --> H[完整現金流]
  I[營運支出] --> H
  J[班級庫存] --> K[關課保護]
```

教學場次以 `Calendar.TeacherId` 為實際授課人，`Course.TeacherId` 為班級負責人；教師工作班次與授課分開。學生統計不反向改帳單及薪資。月薪/工作時薪/授課計薪區間明確排除重複涵蓋。庫存與財務不自動連動。業務交易與現金流報表分離；合併付款只計父交易，修正沖銷不假裝實際現金流。所有提醒以業務狀態推導，無必要不建立提醒資料表。

目標 Worker：共用入口、每分鐘處理待同步日曆，班表、固定支出、薪資草稿按月份冪等產生、補建使用有效設定版本；業務交易內僅寫本地待同步來源，外部 API 在交易外。最終單一 GCP VM + Compose App/MySQL/Worker/Nginx、持久化磁碟及異地備份。詳細見 deployment；不先引入 Kubernetes、Redis、Kafka、ES 或微服務。
