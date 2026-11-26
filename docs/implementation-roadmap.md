# 第二版施工路線與追蹤

已核准：14 階段、87 個候選 Git Commit、13 項功能需求、8 項技術政策、72 項原始健檢候選。這是交付順序，非 Patch 流水號；合理拆合須先說明並取得同意。下表為計畫，實際交付及待人工驗收狀態另見交付紀錄（可連續施工，逐項補驗），每列的人工驗收是最低門檻，另遵循 testing/development。實際完成後補 SHA、證據及追蹤結論。

## 1. 工程基礎與環境（6）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `docs(project): establish development standards` | README、9 份工程文件 | 現況與目標區分、13/8/72/87 追蹤、程式不變 |
| `feat(config): isolate runtime environments` | env、DB、secret、附件、測試日曆隔離 | 缺必要正式設定拒啟動，環境互不污染 |
| `fix(backup): safeguard local backup and restore workflows` | 既有備份工具、校驗及回復 | 空測試 DB 還原、照片與附件一致 |
| `refactor(core): standardize errors and audit context` | 全域錯誤、Request ID、Result、稽核 | 500 不洩密、Request ID 可追蹤 |
| `refactor(validation): consolidate input validation` | 日期、月份、ID、整數、白名單 | 非法輸入拒絕、合法表單不變 |
| `fix(bootstrap): secure administrator provisioning` | admin:init、Seeder | 重跑不重建、不提升既有一般帳號、正式 Seeder 保護 |

## 2. 帳號、Session 及資訊安全（7）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(auth): enforce account lifecycle controls` | 啟停、離職、角色、最後 admin | 離職拒登入，併發不能停用最後管理員 |
| `feat(auth): enforce session expiration and revocation` | 閒置60分鐘、version | 超時、停用、改密碼及角色撤銷舊 Session |
| `feat(auth): secure invitations and password resets` | 雜湊、一次性、到期撤銷 | 舊/重送/過期 token 失效 |
| `fix(auth): add login abuse protection` | 帳號/IP 限流 | 失敗受限、無明文密碼日誌 |
| `fix(security): harden request and upload handling` | CSRF、multipart、CSP、no-store | 跨站/非法檔案拒絕、合法表單正常 |
| `fix(authorization): scope personal and schedule resources` | 師生、照片、搜尋、課表 | 直接 ID/統計/檔案不越權 |
| `fix(records): restrict records and attachment access` | 既有會議日誌附件及首頁保守授權 | 無關者拒讀下載、admin 日誌唯讀 |

## 3. 資料庫及共用業務基礎（5）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `fix(db): enforce core relationship constraints` | FK、Teacher/User unique、NULL | 異常先列出，非法關聯拒絕，不刪歷史 |
| `refactor(db): standardize transactional safeguards` | lock、version、key、retry | 回滾、舊版拒絕、重送不重複 |
| `fix(pricing): enforce domain-specific money rules` | 單價、免費、優惠、計費切換 | 0元課程、合法大額可用、超折抵拒絕 |
| `feat(teacher): add persistent teacher number prefix` | CHAR(11)、T前綴、counter | 新舊流水/ID 不變、異常停止 |
| `feat(jobs): add reliable background job execution` | 最小 Worker、鎖、重試、停止 | 重複執行不重複工作、失敗可追蹤 |

## 4. 前端共用架構（2）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(workspace): add contextual breadcrumb navigation` | Layout、階層、query 返回 | 搜尋/分頁/月保留、拒外部 URL |
| `refactor(workspace): standardize reusable action controls` | SVG、按鈕、RWD、partials | 手機及鍵盤可用、保留取消 |

## 5. 核心課程與排課（6）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(classroom): add classroom lifecycle management` | 啟停、曾使用證據 | 未來排課阻停用、使用後不改名/刪除 |
| `feat(course-prefix): add managed course numbering prefixes` | 前綴、counter | 兩大寫、原號不變、歷史無號保留 |
| `feat(schedule): enforce session duration rules` | 預設/實際時長 | 60/90/120、調課保留原時長 |
| `refactor(schedule): unify interval conflict detection` | 硬衝突、共用鎖、批次 | 全部衝突列出、整批拒、首尾相接可用 |
| `feat(enrollment): enforce effective session eligibility` | 精確生效、學生衝堂及放行 | 上課後加入不自動納入、原因可追蹤 |
| `fix(schedule): enforce substitute assignment permissions` | 實際教師、代課授權 | 安排/取消/課後權限正確、歷史保留 |

## 6. 教師排班及工作出勤（7）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(workforce): add effective teacher work policies` | 工作模式、生效期間 | 教師各自制度，歷史不變 |
| `feat(shifts): add recurring teacher shift generation` | 每週範本、月份產生 | 重跑不重複、停機補建 |
| `feat(shifts): support audited daily schedule adjustments` | 臨時、分段、休息 | 重疊拒、人工調整不覆蓋 |
| `feat(teacher-attendance): add secure clock events` | 上下班、休息、伺服器時間 | 重送不重複、未排班實際紀錄保留 |
| `feat(teacher-attendance): support audited corrections` | 補登、審核、代登 | 不覆蓋原始、缺卡非缺勤 |
| `feat(teacher-leave): integrate leave approval and scheduling` | 假別、全天/部分/多日、排課 | 核准/排課併發一致、待辦不漏 |
| `feat(teacher-attendance): add monthly attendance reviews` | 有效工時、異常、月核對及匯出 | 實際休息、時間可追溯、本人權限 |

## 7. 學生點名、缺課及補課（7）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `fix(makeup): enforce exclusive compensation eligibility` | 原缺課鎖、折抵互斥 | 併發只有一種補償成立 |
| `refactor(attendance): unify session roster eligibility` | 正式與補課名單、歷史 | 同生同場唯一，歷史不改 |
| `feat(attendance): enforce time windows and audited corrections` | 時窗、admin 代點及歷史更正 | 前後30分鐘、超時拒、原因及版本 |
| `feat(absence): add absence review and resolution workflows` | 缺課列表、例外及結案 | 未點名非曠課，曠課例外有原因 |
| `feat(makeup): support standalone and shared makeup sessions` | 多人獨立、跨班、衝堂、計費排除 | 同一場次多人、不重複學費 |
| `fix(makeup): preserve attempt and completion history` | attempt、再次缺席、取消、自動認列 | 出席且完成才認列，原缺課唯一 |
| `fix(course): enforce session completion and closure safeguards` | 完成、關課、重新開課 | 結束30分鐘且全點名、待處理阻關課 |

## 8. 核心學費及帳務（9）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `refactor(tuition): separate billing responsibilities` | 拆大型 Service | 純重構金額及行為一致 |
| `fix(billing): enforce unique course charge sources` | 結構化來源、場次與月費 | 不重複課堂/月費 |
| `feat(billing): consolidate monthly bill workflows` | 主單、補單、純額外費、草稿 | 唯一主單、合法優惠保留 |
| `fix(billing): strengthen issued bill and snapshot safeguards` | 快照、零元、作廢、關課 | 正式歷史不變、零元無付款 |
| `feat(payment): support partial payment allocations` | 部分付款、分項及方式 | 不超收、同項多付、重送安全 |
| `feat(payment): support cross-month grouped payments` | 跨月父子分配 | 同學生跨月、總額守恆、父一次 |
| `feat(refund): support partial refunds and payment corrections` | 正常退款、錯誤沖銷 | 未付清可退、正常不恢復欠費、更正恢復 |
| `feat(tuition): support deferred leave credits` | 延後、不拆分、資格互斥 | 不重複、可跨月、與補課互斥 |
| `feat(reports): consolidate tuition records and documents` | 課程報表、單據、歷史待核對 | 分項不重複、列印一致 |

## 9. 校務紀錄、首頁、課表及學生分析（11）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(meeting): add organizer and participant management` | 主辦、參與者、編輯、附件、邏輯刪除 | 主辦/admin編輯、僅admin刪除、移除撤權 |
| `feat(diary): add session-based diary management` | 每堂一篇、實際教師、課後、附件 | admin唯讀、關課唯讀、附件一致 |
| `feat(announcements): add school announcement management` | 標題內容日期、即時發布、邏輯刪除 | 登入可讀、admin管理 |
| `feat(dashboard): add authorized operational summaries` | 校務/後台、教師出勤及教務待辦 | 授權一致、跨日待辦 |
| `feat(timetable): add authorized monthly schedule views` | 月曆、手機、代課補課、取消 | 大小月跨年、預設隱藏取消、不越權 |
| `feat(timetable): add printable monthly schedules` | A4橫式、PDF、實際老師 | 不漏資料、不影響帳單直式 |
| `feat(calendar): add monthly filtering and legacy history views` | 月篩選、歷史唯讀、舊Route | 舊修改失效、保留歷史 |
| `feat(attendance): add student attendance analytics` | 個人、缺課率、完整率、補課 | 有效完成正式課堂、零分母無資料 |
| `feat(attendance): add course and school attendance reports` | 加權班級全校、趨勢、區間 | 人次加權、跨月補課正確 |
| `feat(dashboard): add student attendance alerts` | 門檻、連續曠課、提醒 | 20%/5堂及2堂預設可調、授權 |
| `feat(reports): support attendance report exports` | CSV、A4、PDF | 網頁一致、無非必要個資 |

## 10. 班級教材庫存（4）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(inventory): add course inventory and stock movements` | 主檔、單位、入出退盤、關課/刪除保護 | 初始 ledger、負庫存拒、本班唯讀 |
| `feat(inventory): support audited stock corrections` | 原異動、更正、歷史 | 不覆蓋、不重複沖銷、餘額守恆 |
| `feat(inventory): support atomic inter-course transfers` | 雙班移轉、鎖、共同識別 | 同時成功或回滾、總量不變 |
| `feat(dashboard): add course inventory reminders` | 選填安全庫存 | 門檻提醒、補充解除 |

## 11. 固定支出及營運財務（4）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(expense): add recurring and one-time obligations` | 固定/一次性、設定版本 | 月份獨立、未知非零、歷史保留 |
| `feat(expense): generate recurring monthly obligations` | 自動及停機補建 | 冪等、歷史設定、月底閏年 |
| `feat(expense): support transactional payments and refunds` | 部分付款、退款、沖銷及應付調整 | 不超額、真退款與更正分離 |
| `feat(cashflow): add operating expense reports and reminders` | 提醒、收支月報、CSV/A4 | 付清解除、實際收付、父一次 |

## 12. 教師薪資及學費分潤（7）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(salary): add effective compensation agreements` | 六種、費率、班級優先、月薪涵蓋 | 費率不衝突、歷史保留 |
| `feat(salary): calculate fixed and work-based compensation` | 月薪、堂、授課時、工作時、講師費 | 完成場次/有效工時、區間不重複 |
| `feat(salary): allocate tuition collections to sessions` | 場次、平均月費、部分比例、尾差 | 金額守恆、快照不被重分配 |
| `feat(salary): recognize revenue-share compensation` | 實際老師、原費率、認列月、退款差額 | 完成且收款、不重複、額外費排除 |
| `feat(salary): add verified monthly payroll statements` | 自動草稿、出勤Gate、核對、本人、列印 | 需出勤者先核對、主單唯一、教師本人 |
| `feat(salary): support payroll payments and audited adjustments` | 部分發放、獎金補發、合法調整、更正 | 不超額/重複、不自動扣薪、實付入報表 |
| `feat(finance): complete payroll reporting and reminders` | 發薪日、提醒、完整現金流 | 付清解除、薪資只計一次、匯出一致 |

## 13. 效能與品質工程（5；教學式）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `refactor(quality): consolidate lint rules and obsolete code` | ESLint、頁面規範、無用引用/腳本 | 不破壞動態引用、不任意刪歷史 |
| `test(system): establish automated regression coverage` | node:test、Supertest、MySQL、E2E、npm test | 隔離DB、授權/交易/併發通過 |
| `perf(database): optimize measured query bottlenecks` | EXPLAIN、索引、N+1、分頁、CSV | 前後量測、相同結果 |
| `test(performance): add repeatable workload benchmarks` | JMeter、資料集、p95/p99、profiling | 可重複、報告及瓶頸證據 |
| `chore(security): verify dependency and application hardening` | 漏洞、相容及安全回歸 | 每項漏洞處理結論、回歸通過 |

## 14. DevOps 與正式部署（7；教學式）

| Commit | 範圍 | 人工驗收 |
|---|---|---|
| `feat(runtime): add health checks and graceful shutdown` | PORT、live/ready、SIGTERM | DB失效ready失敗、交易安全結束 |
| `feat(calendar-sync): automate reliable calendar synchronization` | 每分鐘、CalendarExports、重試 | 新增/改/取消、無重複、失敗隔離 |
| `feat(deploy): containerize application and database services` | Docker、Compose、Nginx、Volume | 重建資料不丟、DB不外露 |
| `feat(deploy): configure secure gcp runtime infrastructure` | VM、磁碟、IAM、ADC、Secret、TLS | 最小權限、機密不入Git/Image、HTTPS |
| `feat(ops): automate offsite backup and recovery workflows` | 每日GCS、保留、還原 | 獨立環境還原、失敗可告警 |
| `ci(deploy): add staged build and release pipeline` | CI、測試部署、Registry、人工核准 | CI失敗阻部署、版本可追溯 |
| `feat(ops): add monitoring and production release safeguards` | Logging/Monitoring、Migration、回復 | 告警及回復演練、上線Gate |

## 相依與施工限制

先最小環境/備份及安全修正，再資料基礎、共用 UI、排課、教師出勤、學生點名、帳務、校務/統計、庫存、支出、薪資。第5階段建立共用排課檢查，第6階段加入請假/班次驗證，第7階段補課同規則。班表/支出/薪資 Worker 在功能 Commit 實作，正式日曆同步第14階段。第8階段保存計費場次及收退款分項來源，第12階段分潤直接重用。庫存第一個 Commit 加關課保護，教師出勤第一個可用入口即授權；任何安全及完整性保護不得延後到下一次。新 UI 自第一頁遵循共用規範。重大安全漏洞及必要的測試、測試 DB、量測基礎前置，不等第13階段。跨模組未定細節見 requirements。

## 13 項需求追蹤

| 需求 | 階段 |
|---|---|
| F1 金額 | 3、8 |
| F2 教室及序號 | 5 |
| F3 排課點名關課 | 5、6、7、10 |
| F4 缺課補課 | 7、8 |
| F5 學費帳務 | 8 |
| F6 會議日誌 | 2、9 |
| F7 首頁公告 | 9–12 |
| F8 課表介面 | 3、4、9、13 |
| F9 庫存 | 10 |
| F10 支出月報 | 11、12 |
| F11 薪資分潤（六種） | 8、12 |
| F12 教師出勤 | 6、9、12 |
| F13 學生統計 | 7、9 |

## 8 項技術政策追蹤

| 政策 | 階段 |
|---|---|
| T1 帳號/Session | 1、2 |
| T2 資源授權 | 2、5–12 |
| T3 工程規範 | 1、3、4、13 |
| T4 資料庫 | 3、各功能 |
| T5 Transaction | 3、5–12 |
| T6 重構與清理 | 4、5、7、8、13 |
| T7 效能 | 各功能、13 |
| T8 部署 | 1、3、14 |

## 72 項原始健檢追蹤

以下 ID 為既有健檢識別，不是新 Patch 流水號。每項完成後補實際 Commit SHA、證據及結論；本次不宣稱已修正。對已存在約束先核對實際 DB；待量測不等於必加索引。

| ID | 改善項目 | 階段 |
|---|---|---|
| 01 | 停用/離職帳號登入 | 2 |
| 02 | Session期限及撤銷 | 2 |
| 03 | 登入頻率 | 2 |
| 04 | 密碼安全 | 2 |
| 05 | 會議授權 | 2、9 |
| 06 | 日誌授權 | 2、9 |
| 07 | 附件授權 | 2、9 |
| 08 | 個資及照片授權 | 2 |
| 09 | CSRF | 2 |
| 10 | 角色及安全稽核 | 2 |
| 11 | Calendar.TeacherId FK | 3 |
| 12 | 金額驗證 | 3、8 |
| 13 | 補課與折抵互斥 | 7、8 |
| 14 | 點名時間及管理員更正 | 7 |
| 15 | 正式與補課名單 | 7 |
| 16 | 排課衝堂 | 5–7 |
| 17 | 交易鎖定順序 | 3、5–12 |
| 18 | 全域錯誤 | 1 |
| 19 | Helmet/CSP | 2 |
| 20 | No-store | 2 |
| 21 | 上傳資源限制 | 2 |
| 22 | Teacher.UserId unique | 3 |
| 23 | DB NULL/型態 | 3 |
| 24 | 索引（量測後決定） | 3、13 |
| 25 | 排課 N+1 | 5、13 |
| 26 | 衝堂放行稽核 | 5 |
| 27 | 補課完成驗證 | 7 |
| 28 | 關課歷史 | 7 |
| 29 | 取消補課一致性 | 7 |
| 30 | 付款退款更正 | 8 |
| 31 | 帳務 Service 拆分 | 8 |
| 32 | 試算批次查詢 | 8、13 |
| 33 | 報表分頁及CSV | 8、13 |
| 34 | 學生教師帳號分頁 | 2、13 |
| 35 | 搜尋 | 2、13 |
| 36 | 課表統計 | 9、13 |
| 37 | Result規範 | 1 |
| 38 | 共用驗證 | 1 |
| 39 | Controller互相引用 | 5 |
| 40 | 金額日期工具 | 1、3 |
| 41 | 編號 | 3、5 |
| 42 | Migration規範 | 1、3 |
| 43 | 無用引用及參數 | 13 |
| 44 | 舊Routes | 9、13 |
| 45 | 歷史欄位（保留至確認） | 3、13 |
| 46 | 檢查腳本 | 13 |
| 47 | Constants/Utils | 1、3、13 |
| 48 | 程式風格 | 1、13 |
| 49 | Handlebars/CSS | 4、13 |
| 50 | RWD/無障礙 | 4、13 |
| 51 | 安全初始管理員 | 1 |
| 52 | 環境隔離 | 1 |
| 53 | GCP機密及時區 | 1、14 |
| 54 | Health Check/PORT | 14 |
| 55 | Google Calendar同步 | 14 |
| 56 | 備份還原 | 1、14 |
| 57 | Docker | 14 |
| 58 | 套件安全掃描 | 2、13 |
| 59 | 自動測試 | 各功能、13 |
| 60 | CI/CD及監控 | 14 |
| 61 | 已完成課堂管理員更正矛盾 | 7 |
| 62 | Attend EnrollmentId/recordedBy FK | 3 |
| 63 | 教室Migration回復風險 | 3、5 |
| 64 | 邀請撤銷狀態清理 | 2 |
| 65 | 歷史缺少FK | 3 |
| 66 | NULL與Model差異（四欄既有Migration，待DB核對） | 3 |
| 67 | 補課狀態覆蓋及歷史 | 7 |
| 68 | Multipart CSRF | 2 |
| 69 | 日期regex驗證 | 1、9 |
| 70 | 不安全整數解析 | 1、3 |
| 71 | AuditLog Request ID | 1 |
| 72 | Seeder弱密碼及大量刪除 | 1 |

狀態：全部待核對/處理，已知現有保護見 database。每次驗收更新此追蹤或對應記錄，不以階段完成取代個別證據。

## 目前交付狀態（人工驗收尚未完成）

| 項目 | 已有證據 | 待驗收 |
|---|---|---|
| 工程文件 | 前次 patch 套用驗證 | 本機閱讀及確認 |
| 環境隔離 | Node 原生設定測試 5 項通過 | Node24、npm ci、App/CLI 真實 DB、隔離目錄與日曆 |
| 本地備份還原 | 模擬 CLI 測試 4 項通過 | 真實 MySQL、BLOB、照片及獨立空庫還原 |

本輪環境為 Node22.16.0，npm ci 離線快取缺少相依套件；上述不等同完整應用程式驗收。

### 第 2 階段交付紀錄（持續追加）

- `feat(auth): enforce account lifecycle controls`：已實作，待人工/真實 DB 及 HTTP 驗收；健檢 01、10，02 的版本撤銷基礎。Migration 20261126010000，針對性測試 `node --test tests/account-lifecycle.test.js`。閒置逾期及密碼重設仍由後續 Commit 處理。
- `feat(auth): enforce session expiration and revocation`：已實作閒置 60 分鐘、絕對 12 小時、活動租約、登出撤銷及版本核對，待真實 DB/HTTP 驗收；健檢 02。Migration 20261126010100；`node --test tests/session-lease.test.js`。密碼重設交易的版本提升於下一功能處理。
- `feat(auth): secure invitations and password resets`：已實作教師邀請狀態/撤銷/重發/消耗及管理員一次性重設，待真實 DB/HTTP 驗收；健檢 04、64（保留政策及清理尚待確認），02 的密碼變更撤銷。Migration 20261126010200；`node --test tests/password-reset.test.js`。舊邀請保留原期限。
- `fix(auth): add login abuse protection`：已實作單 process 帳號/IP 及註冊重設限流、429/Retry-After 與安全事件，待真實 HTTP/負載驗收；健檢 03。`node --test tests/auth-attempts.test.js`，無 Migration。單 VM 單 App 前提，重啟會清空計數。
- `fix(security): harden request and upload handling`：已實作限定 multipart 路徑/來源及 method override、動態 no-store、原生安全 header/CSP、inline script 移出與上傳限制；待 HTTP/瀏覽器驗收。健檢 09、19、20、21、68；`node --test tests/http-security.test.js`。無 Migration 或新增套件，未導入 Helmet 套件（原生替代），資源級照片/附件授權尚待後續。
- `fix(authorization): scope personal and schedule resources`：已實作師生欄位白名單、列表/搜尋/count、班級名單及直接 ID、課表篩選、代課個資時限、照片驗證；待真實 DB/HTTP 與瀏覽器驗收，健檢 08、20、34、36 部分及功能二/三/八相關授權。`node --test tests/resource-scope.test.js`。無 Migration；精確生效時間、完整點名名單與效能仍待後續。
- `fix(records): restrict records and attachment access`：已實作舊會議/日誌/首頁/附件一致作者範圍、附件 BLOB 前授權、管理員日誌唯讀及安全過渡建立；健檢 05、06、07、08、20、21、69 相關授權部分，待真實 DB/HTTP/瀏覽器驗收。`node --test tests/record-access.test.js`。無 Migration；舊格式實體刪除暫停，參與者、CalendarId 及邏輯刪除第 9 階段處理。

### 第 3 階段交付紀錄（持續追加）

- `fix(db): enforce core relationship constraints`：已交付唯讀 Schema/資料前置檢查、受保護 Migration 20261126010300、Model 關聯一致性；健檢 11、22、23、62、63、65、66 相關範圍。`node --test tests/core-relationships.test.js`；真實 MySQL 版本、Schema、升級與初始化待驗證。若發現歷史資料異常，先停止並核對；不自動清理。此 Migration 不提供破壞保護的直接 undo。其他業務交易及索引量測按後續計畫執行。
