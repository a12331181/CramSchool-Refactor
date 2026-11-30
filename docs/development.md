# 開發及交付規範

## 程式政策（目標，逐步導入）

CommonJS、英文識別與 Conventional Commits，繁體中文工程文件/必要註解。2 spaces、單引號、無分號、優先 const、camelCase；現有 generated/legacy 風格不全站自動改寫。ESLint flat config 及規則在品質工程階段驗證導入，這次不改 package。優先原生與既有工具，新增成熟套件需說明必要性及風險，鎖檔隨套件變更更新。

- Controller 驗證表單與資源、render/redirect；Service 接收明確 actor 和輸入，寫操作回傳 `{ok:true,data}` 或 `{ok:false,code,details?}`，查詢回傳資料；非預期例外向上拋出。交易內已寫入後的失敗必須 throw 以 rollback，交易外轉換 Result。
- Express 5 全域錯誤 middleware 在 routes 之後；成功表單 PRG 303；400/401/403/404/409/422/429/500 依情境，未授權敏感物件可 404，500 不回傳 stack/SQL/secret。Request ID 使用 `crypto.randomUUID()`，記入安全日誌及 AuditLog。必要輸入採白名單，ID 與金額驗證安全整數及 DB 範圍、真實日期和 enum；不能只靠前端或 regex 日期。
- 結構化 stdout 日誌與業務 AuditLog 分開，必要時評估 Pino，不記密碼、Token、學生個資或附件內容；稽核前後值最小化。操作權限由後端驗證，不信任 hidden field。
- 前端維持 HBS/原生 JS/既有 CSS，使用 workspace layout、SVG、文字加圖示、鍵盤/aria、角色導覽；返回保留允許的搜尋、月份、分頁，禁止外部 returnTo。不重複返回連結，但保留取消。列印獨立 CSS、無必要不加 PDF 套件。

## 連續施工、獨立 Commit、分批交付

1. 核對前次已執行測試、分支、乾淨工作樹、SHA、資料庫及本次範圍。人工驗收可延後逐項補做；失敗的必要測試、未確認商業規則或高風險操作不得略過。
2. 如有 Migration，先備份與檢查資料；完成相依 Model、Service、Controller、Route、View 及測試，不留不安全中間狀態。
3. 執行針對性測試、記錄實際命令、結果與未測限制。更新文件及需求追蹤。
4. 英文 Conventional Commit（如 `docs(project): establish development standards`）；不使用人工 Patch 流水編號。
5. 提供 diff/檔案、Migration、套件/設定異動、人工操作與預期、回復方式。每個 Commit 保留獨立人工驗收紀錄，可連續施工並依序分批交付；尚未人工驗收不等於通過。正式部署、破壞性操作及第13/14階段親自實驗仍需使用者參與。

ZIP 無 Git 歷史，只能先建立本地合成基準及 format-patch；本地 SHA 不等同遠端 SHA。使用者在實際分支檢查後套用。不要直接 push、merge、force push 或 reset --hard。共享歷史用 revert 或明確修正 Commit；未進共享分支可重新交付修正版。DB 回復獨立於 Git。

```bash
git status --short
git log -1 --oneline
# 確認工作樹乾淨、基準正確後，使用實際交付檔名
git apply --check /path/to/update.patch
git am /path/to/update.patch
git show --stat HEAD
```

若 am 發生衝突，先核對差異，必要時 `git am --abort`，不可強制覆蓋。分支是否另建由使用者決定。

## 驗收記錄模板

- Commit / SHA / 基準 / 需求與健檢識別
- 問題與設計、影響檔案、Schema、依賴與設定
- 已執行命令與實際結果、未測項目
- 人工驗收（操作、輸入、預期、實際）
- 風險、相依、Git/DB 回復、驗收狀態

計畫項目的狀態需分別記為待施工、待驗收、已驗收、保留相容、已存在、量測後決定或暫緩（附理由）。不可把文件完成視為功能完成。

## 已導入：HTTP 錯誤與追蹤

`requestContext` 在所有 HTTP middleware 前建立伺服器 UUID，回傳 `X-Request-Id`；AsyncLocalStorage 跨非同步操作保留識別，AuditLog 單筆 create hook 自動填入。非 HTTP 工作不虛構 request ID。既有業務 Result 與回傳訊息維持相容，後續依功能逐步統一。全域例外只記狀態與識別，不輸出原始例外，HTML 錯誤頁失敗時以純文字回應。完整 HTTP/DB 整合測試仍待驗證。

## 已導入：輸入驗證基礎

`readUnsignedInteger` 僅接受純數字字串且為安全整數；`readPositiveId` 限正整數及目前 signed INT 容量，`readNonNegativeInt32` 用於允許零的版本欄位。會議與日誌使用 `isTaipeiDateKey` 驗證真實日期，帳單草稿使用 `getTaipeiMonthRange`。此批只遷移已核對入口；其餘 ID、enum、欄位白名單及金額領域上限隨各功能逐步收斂，不表示全站驗證完成。

## 已導入：初始化與種子資料防護

`npm run admin:init` 需確認目標 DB、從 stdin 接收密碼、以 named lock 序列化初始化，既有管理員跳過、既有同 email 一般帳號拒絕，不重設密碼。舊 seed 缺少 ownership，全部禁止 undo，僅允許明確確認的空白 disposable dev/test 表建立測試資料，不推定歷史資料歸屬。真實 DB 與 CLI 整合測試待驗收。

## 本機環境載入補強

`npm run dev` 使用 `scripts/local-env.js` 讀取 `.env.development`，`db:dev:status/migrate/check-core` 使用相同設定；`db:test:*` 明確使用 `.env.test`。啟動器只允許已知設定欄位，清除繼承的受管環境變數（含 Windows 大小寫變體），拒絕缺少檔案、環境標記不一致、必要欄位缺漏及額外 CLI 參數。正式 `npm start`、既有維運 CLI 與直接 Sequelize CLI 不改變；需明確注入環境。無新增套件，使用 Node 原生解析，不執行私有檔案為 shell 腳本。`.gitignore` 已涵蓋 `.env.*` 並保留 `.env.example`，不重複修改。實際 Windows、nodemon、MySQL/CLI 整合須人工驗收；設定檔不得提交，資料庫與時區須核對。

### 共用背景 Worker（第 3 階段）

`npm run worker:dev:once` 載入 `.env.development`，單輪執行；`npm run worker:test:once` 使用隔離測試環境；`npm run worker:dev` 持續執行；部署環境注入設定後用 `npm run worker` / `npm run worker:once`。目前 `jobs/registry.js` 為空，安全地輸出 `no-jobs` 後結束（不連 DB、不生成業務資料），正式部署尚未啟用。後續只註冊已驗證的業務工作。各輪串行、最短 60 秒啟動間隔，單輪失敗不阻斷其他工作，SIGINT/SIGTERM 停止新工作並等待正在執行的工作結束；業務 handler 必須有時間上限與可合作取消策略。

每個工作以資料庫名稱及工作識別取得專用 MySQL 連線 named lock，忙碌則跳過；釋放失敗丟棄連線，不將殘留鎖交回 pool。鎖只降低重疊機率，網路中斷或重啟仍可能重複執行；每個後續業務 handler 必須用 DB 唯一鍵、交易及當期/歷史待處理資料實作持久化冪等與補建。只有明確確認可安全重試的 `RetryableJobError` 在同輪最多試三次；未知結果不立即重跑。未引入通用持久化 queue 或自動補建業務資料，待各模組實作。日誌目前只記 job 名稱、狀態、嘗試次數及 UTC 時間，不輸出 SQL/個資；監控、健康檢查與正式部署由後續階段補強。

## 工作台導覽（第 4 階段）

`config/workspace-pages.js` 統一頁名及可存取區域的麵包屑，桌機及手機均可讀取。`utils/workspaceNavigation.js` / `navHref` / `navBack` / `navPage` 只傳遞已知列表的 `navFrom`（根列表）及 `navParent`（同課程父列表）；以路徑白名單、欄位白名單、角色及同課程 ID 驗證。無 session 全域返回狀態、無 Referer 或 history.back 依賴；直接開頁有固定安全路徑。所有目的 Route 仍執行原資源授權；導覽不授予權限。不可將使用者輸入當作 helper 的目標網址。保留既有學生詳細頁查詢及帳務的 billingMonth/backUrl；不重新定義收退款流程。

已整合師生、課程、管理端編輯/選課/課堂行事曆、點名月份及會議/日誌的主要列表與表單。跨模組跳轉不擅自帶入別的列表條件；原帳務返回、課表調整及未改頁面保留原有行為，隨業務施工補齊。不在 URL 保存密碼、Token 或任意表單資料；既有學生搜尋字串仍使用原有查詢參數（勿將機密寫入搜尋欄）。瀏覽器渲染與手機實機驗收仍必要。

### 共用操作元件

新增 `workspace/action-link`（真正的連結）及 `workspace/action-button`（原生 button，依 submit/print 明確設定類型），保留可讀文字與既有 SVG；`ws-form-actions` 整合送出與取消。先遷移主要頁首、一般管理表單與列印工具，不全面改寫既有帳務、點名、批次排課或附件編輯器。`data-confirm` 於 submit 捕獲階段處理；後續非同步 handler 必須尊重 `defaultPrevented`。高風險刪除與關課增加操作確認，但 CSRF、授權、交易及業務判斷仍由後端處理，不用前端確認取代安全規則；不以通用鎖定按鈕阻止合法重試。手機共用操作提供 44px 高度、換行及鍵盤 focus；原列印樣式維持。第 13 階段覆蓋全站實際瀏覽器與無障礙驗收。
