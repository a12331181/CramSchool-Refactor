# 資料庫、Transaction 與 Migration

## 現況與檢查基準

MySQL 版本及實際 DB 未取得。ZIP 有 Sequelize Migration 及 Model，不能證明已套用。`20261030110000-add-active-enrollment-unique-index.js` 與 `20261106020000-add-unique-calendar-student-to-attends.js` 已處理 Enrollment StudentId/CourseId、Attend CalendarId/StudentId 非空與唯一性；核對實際 Schema，不重複建立。`20261120100000-allow-supplemental-tuition-bills.js` 使用 generated activeMarker；`20261113010000-create-tuition-payment-allocations.js` 現有唯一 TuitionBillItemId，部分付款需替代約束；`20261120110000-create-tuition-payment-groups.js` 現有單一 billingMonth。`20261124010300-add-classrooms.js` 教室 FK 及時間索引，down 有歷史風險；`20261124010600-serialize-school-scheduling.js` 建立 ScheduleWrites id=1。已有 CalendarExports、ReferenceNumberCounters、UserNoCounters、RecordAttachments（BLOB）、AuditLogs。

## 目標 Schema 規範

- 新增必要 FK：Enrollments→Student/Course、Calendars→Course/Teacher、Attends→Calendar/Student/Enrollment/recordedBy、Diaries→Teacher/Course、Meetings→Teacher；Teacher.UserId 唯一，依實際資料修復，nullable 歷史關聯不得任意補值。核心歷史 RESTRICT；僅明確依附物件 CASCADE（如既有附件），必要快照 SET NULL；不全站 paranoid。RecordAttachments 恰一父資源；DB CHECK 支援度依版本確認。
- 保留已存在的 unique：有效選課 `(StudentId,CourseId,activeMarker)`、點名 `(CalendarId,StudentId)`、帳單主/補單 activeMarker、學生/教師/課程編號、email、MakeupLessons.AttendId、付款 requestKey、CalendarExports(destination,CalendarId)。新純額外補單及部分付款須在同 Commit 替換衝突約束。NULL unique 語意及跨列規則用交易驗證。
- PK 維持 INT，依容量證據調整；金額整數 TWD，折扣/調整需 signed，其他依 domain，避免 blanket unsigned/bigint。單價上限非交易總額上限；驗證 JS safe integer 與 DB 欄位範圍。DATEONLY 業務日、YYYY-MM CHAR(7)、完整 UTC DATETIME/時間戳，畫面 Asia/Taipei；先核對舊資料時區。教師號 CHAR(11) T+既有10碼，原流水保留；非教師或異常號停止遷移待確認，NULL 不自動補發。
- 歷史 `isAttend`、Calendar date/period/isActive、舊 Payment.TuitionId、Tuitions/FeeLists 等保留至有可靠映射及明確同意；不任意刪資料。關課、已核對、正式出帳及交易快照不因主檔更新改寫。

## 交易規範

Sequelize managed transaction，所有相關 query 明確傳 transaction；有寫入後失敗 throw 觸發 rollback，在外層轉 Result。重要稽核同一交易。悲觀鎖 + version + unique，requestKey 唯一與 canonical digest（同 key 同內容重放原結果、不同內容 409、重新驗證 actor 權限）；未知 commit 結果先核對 key 不盲重試。已回滾且可安全重試的 deadlock/lock timeout 整筆最多 3 次含 jitter；業務錯誤/版本衝突不重試。

以下為設計方向，不是已完成的全域鎖順序；相關 Commit 前核對所有呼叫鏈與 SQL：排課/選課/補課/班表/請假/關課等先鎖 ScheduleWrites，再依固定順序鎖課程、教師、教室、學生及場次等受影響列（同類 ID 排序）；既有順序差異需一併調整，不能只在某個新入口加鎖。補課/折抵共用原 Attend 保護。帳務同學生及帳單依固定 ID 鎖定；單筆與合併付款、退款、出帳及折抵採相容順序。庫存鎖課程及教材、跨班固定 ID 順序。出勤打卡/核對、費率及薪資依教師及月份來源序列化；核對前重驗來源版本。ReferenceNumberCounters/UserNoCounters 使用鎖定發號，不重用流水。

隔離層級按操作確認；既有現金流一致讀採 Repeatable Read（read-only 方向），一般寫操作可評估 READ COMMITTED，不全域盲改。外部 API 不在業務交易中；日曆採既有 CalendarExports 持久化待處理、穩定識別及 fingerprint；background job 以唯一來源/月份保護冪等。

### 共用寫入保護（第 3 階段）

`utils/writeTransaction.js` 集中管理 Result 型寫入：成功才 COMMIT，`ok:false` 或例外一律回滾；最多三次總嘗試（首次加兩次重試），以 25–50 / 50–75 ms 隨機退避。僅對 MySQL `ER_LOCK_DEADLOCK`、`ER_LOCK_WAIT_TIMEOUT` 且確認整筆已回滾的操作重試，重新建立 transaction、取得鎖及檢查最新版本。開始交易、回滾失敗、COMMIT 結果不明、業務拒絕及唯一性衝突均不由共用工具重試。一般操作仍採 managed transaction；此工具是為確認回滾結果而集中使用 unmanaged transaction 的例外。InnoDB deadlock 已回滾整筆交易，若 Sequelize 已標記 rollback，避免重複呼叫；lock timeout 預設只回滾失敗 statement，仍須完整 rollback 成功。此 ORM 行為需以專案版本及真實 MySQL 驗收。

首批套用 `saveCourseSessions`（單堂／批次建立及調整）、單筆收款、合併收款、退款。保留既有隔離層級及 lock/version 查詢；ScheduleWrites 鎖列缺失時停止寫入。合併收款保留既有 UUID v4 / SHA-256 digest 與唯一 key；`utils/writeRequest.js` 抽出相同序列化及 version 邊界規則，不改既有 key 格式及內容。callback 僅允許交易內 DB 操作、不得 DDL／外部 API／檔案寫入／自行結束交易、不得跨次保留可變 ORM instance。稽核須同交易。未知提交結果以 Request ID 追蹤，先查實際帳務、課堂、版本及既有 key 再決定是否補送；不得盲重送。

本次不新增 Schema，不全面改寫所有 transaction，也不新增單筆付款、退款等其他業務的 requestKey 資料表；其持久化冪等保護、權限再驗證及完整鎖定順序仍隨各功能階段落實。其他未改寫的 managed transaction 若已寫入後回傳業務失敗，仍須逐項審查。純 Node 模擬測試不代表真實 MySQL 併發結果，需在隔離 DB 驗收。

參考：MySQL 8.0 InnoDB Error Handling（https://dev.mysql.com/doc/refman/8.0/en/innodb-error-handling.html）；Sequelize 6 Transactions（https://sequelize.org/docs/v6/other-topics/transactions/）。

## Migration 驗收

1. 查 `SELECT VERSION()`、`@@session.time_zone`、`@@global.time_zone`，核對 `SequelizeMeta`、SHOW CREATE TABLE、索引/FK、NULL、重複及孤兒。異常列出並停下，不默默刪除。
2. 備份 DB 及必要檔案，停止相互衝突的寫入，先在隔離 DB 試驗。只新增 Migration，不改已套用歷史；Model/Service 相容改動同 Commit。
3. 驗證現有資料升級及空 DB 全新建立、業務資料不變、約束與合法寫入；回復僅在安全時測 down。MySQL DDL 可能隱含提交，不假設整個 Migration 原子。
4. 不使用 `sync({force:true})` 或 `sync({alter:true})` 作正式升級。down 若已有新資料可拒絕；Git revert 不等同 DB rollback，必要時前向修正或經核准還原。

新增索引先以 EXPLAIN 及負載量測決定；以範圍查詢、批次彙總、DB 分頁優先。資料保存與刪除依業務、稽核及合法期限，非無限保留。

### 核心關聯前置檢查（20261126010300）

本次新增唯讀 `npm run db:check-core`，以及 `20261126010300-enforce-core-relationship-constraints.js`。先在已套用至前一版帳號 Migration 的隔離測試資料庫執行，確認 NODE_ENV 與 DB 環境設定，停止 App/Worker 寫入並完成備份。MySQL 須支援 enforced CHECK（8.0.16 以上；MariaDB 尚未驗證）。工具查版本、Schema、既有索引/FK/CHECK、教師重複關聯、孤兒及不一致資料；異常樣本只列 ID，仍屬內部資料，勿公開分享。

無異常才執行 `npx sequelize-cli db:migrate --env test`，再執行相同環境的 `npm run db:check-core`，預期 issues 與 additions 均為空。新增至多 11 個 RESTRICT FK（Enrollments、Calendars、Attends、Diaries、Meetings）及 Teachers.UserId 唯一索引；既有等價約束保留，選課及點名已存在的 NOT NULL/unique 不重建。Model 同步宣告相關約束。保留可為 NULL 的歷史關聯，不刪除或自動補寫資料；RecordAttachments 既有 XOR CHECK 與 CASCADE 保留。

若 Schema 或歷史資料異常，停止並核對來源；不可關閉 foreign_key_checks 或強制清除孤兒。DDL 可能已部分提交，失敗後須先檢查實際 Schema，不盲目重跑。本 Migration 的 down 明確拒絕直接解除保護；採前向修復或停機後經驗證的整庫備份還原。純 Node 模擬測試不等同真實 MySQL 驗收。

### 金額與計費方式（第 3 階段）

課程單價 0–100,000、額外費用單價 1–100,000 元；額外費用數量維持 1–999。現有 `Payments.amount`、`TuitionPaymentGroups.amount`、`TuitionBillItems.amount` 為 signed INT，單筆正負明細絕對值、收退款及本階段新建/更新帳單淨額以 2,147,483,647 元為技術上限（整單付款仍需可儲存）。不是新的營運單價上限；第 8 階段部分付款及 Schema 實測時重新評估 unsigned 帳單總額的完整利用。折扣另受鎖定後可折抵淨額限制；舊正式帳單及交易不重新計價。計費方式切換須使用獨立新價格欄位，服務端依鎖定後課程類型判斷；免費須明確輸入 0。

### 教師編號（第 3 階段）

`Users.userNo` 從 CHAR(10) 擴為 CHAR(11)，現有合法十位數前加 `T`，保留唯一索引、原始數字及 `UserNoCounters` 高水位。NULL 保持 NULL，無教師身分的管理員不配號，已離職但原有合法編號的教師亦保留。舊稽核/帳務快照不更新。Migration 前停止所有寫入並備份；異常所有權、格式、轉換衝突或欄位/唯一索引漂移須先核對，不自動修復。DDL 隱含提交；資料更新在 AccountWrites 鎖與交易內完成，失敗後先查 Schema 與資料，不盲目 undo。新註冊仍在同一帳號交易中建立教師後配號；使用原計數器與已存在最大流水號。

### 第 5 階段首批：教室、編號及排課

- `20261126010500-add-classroom-lifecycle`：舊教室全部視為歷史使用未知，永久保留原名稱、禁止改名及刪除；新教室首次被排課即設 `hasBeenUsed=true`，調課不清除。教室異動先取得 ScheduleWrites，核對 version、課堂及稽核同交易；有未結束的 scheduled 場次不可停用。歷史教室仍可在課表查閱。
- `20261126010600-create-course-prefixes`：只由合法現有 courseNo 與 course counter 產生主檔，計數器取歷史最大值，NULL 編號保持 NULL，既有課程不重發。前綴代碼固定，可修改名稱、啟停用；新增課程鎖前綴後才鎖教師及計數器。這兩個 Migration 必須停機備份後在隔離 MySQL 試跑；不支援直接 down。
- 新場次實際時長 60/90/120 分鐘，批次同日；單堂允許跨日，調課保留原合法實際時長作預設。舊場次不重寫，若調整須符合新時長。
- `utils/scheduleInterval.js` 統一半開區間；`utils/scheduleWriteLock.js` 用於排課、教室、選退課、學生異動、課程刪除/關開課、補課安排、點名及日誌建立。學生衝堂以現有日期資格與已核准補課判斷，確認 key 綁定請求、衝突場次版本及調課版本，必填原因，同交易記錄稽核。硬衝突不允許確認略過。此處尚未實作精確選課生效時間、完整新增選課/補課時的學生衝堂確認或代課授權及獨立補課；後續功能需整合，不能視為全域排課/交易驗收完成。

## 精確選課期間（第 5 階段）

`Enrollments.startsAt/endsAt` 為 nullable DATETIME(3)，使用 UTC 儲存，顯示台北日期時間。Migration `20261126010700` 不回填、不改寫既有日期或點名/帳單；每個欄位獨立檢查以支援 DDL 部分成功後續跑。部署前停寫及備份；不允許直接 down 丟失精確歷史。新選課、退選、離校結束選課均在 ScheduleWrites 鎖後取伺服器實際時間；保留 startsOn/endsOn 台北日期，使用 `[startsAt, endsAt)`（開始邊界含、結束邊界不含）。已開始場次不因後來加入而自動納入；退選不移除已開始場次的資格。舊日期制邊界維持原有「開始日含、結束日不含」語意，不把比較用午夜視為真實時間。舊場次只有日期，碰到精確時間邊界的同日不得推定。缺失/矛盾/重疊資料待核對，不自動修補。

共用 `courseSessionEnrollmentRules` 供名單、點名新增/更正、關閉場次的完整性檢查、衝堂、學生歷史/課表、資源範圍、學費試算及月報使用。查詢先依日期縮小候選（包含結束當日），再按實際場次起點過濾。依月仍維持既有月份有有效期間即適用月費的規則；依堂取有效場次；不改已正式出帳快照。特殊情況人工補列課堂資格、已出帳後退選差異處理、補課與正常名單統一，仍待第 7/8 階段；不使用回填時間或直接改歷史點名規避。必須確認 DB_TIMEZONE=+00:00 及實際 MySQL DATETIME(3) 讀寫。

### 教師工作制度（第 6 階段）
`TeacherWorkPolicies` 以教師＋台北生效日唯一，最新且不晚於指定日的版本生效，下一版本生效日為前一版本的排他截止日。未設定不推定模式；第一筆可從今日開始，後續僅能新增晚於今日及最後版本的日期；不回填、不刪除、不覆蓋。未來版本的取消/更正另行設計。容許分鐘預設 0、技術上限 1440，僅提醒。管理員寫入先取 ScheduleWrites，再鎖帳號與教師，檢查 sessionVersion、最後版本及原因，稽核同交易。離職不可新增，留停可以預先設定制度；制度本身不變更人事、薪資或實際工時。Migration 需停寫、備份；不提供破壞性 down。

### 週範本與每日預定班表
每個工作制度版本一份 `ShiftTemplates`（週日=0 至週六=6；JSON 為同日、排序且不重疊的分鐘區間及內含休息區間）。固定到班至少一段，彈性可空，僅授課不建立範本；範本自實際設定日與制度起日較晚者開始，不補造未曾確認的舊範本。跨午夜暫拒，24:00 可作結束。`TeacherShifts` 教師＋台北日期唯一，包含零段日期、來源、制度與範本 ID、版本；既有班表永不由生成程序覆寫。制度不符顯示待核對，後續每日調整處理，不以舊班表自動核薪。當前非在職不生成；回任後補建的是預定班表，非出勤證據，歷史留停/離職區間仍需人工核對（既有教師狀態非有效期間表）。
Worker 每輪按教師交易取得 ScheduleWrites，按範本 cursor 補至下月月底，每範本每輪最多 62 日；寫入與 cursor 同交易提交，失敗回滾。手動指定月份不推進 cursor，重複執行不覆寫。範本不跨下一制度日期，已有日班表保留並標示制度差異；尚未設定範本不推定班次。系統生成保留來源與時間，不偽造 AuditLog.actorId；人工設定和手動新增保存真實操作者。Migration 完成後才啟動 Worker；尚未做真實 MySQL 併發驗收。每日班表與課程的時段提醒/請假衝突整合待後續 Commit。

### 每日班表人工調整
在職教師今日及未來日期可由管理員建立、分段、調整休息或清空班次（不刪日記錄）；先取 ScheduleWrites、驗證操作者 Session、教師狀態、有效制度及表單原 ID/version，成功後版本加一並同交易保存完整前後快照與原因。新人工日班表可不依賴範本；`source=manual`、`ShiftTemplateId=NULL`，原範本 ID 留在稽核快照。可將制度已變更的未來日重新對應正確制度；僅授課只能清空班次。Worker 永不覆蓋人工或既有日期。過去日期暫時唯讀；不改動正式課堂、原始打卡或薪資。正式授課時段與休息/請假提示將於請假整合 Commit 建立，現階段管理員須自行核對正式課表。

### 原始打卡與補登（第 6 階段）
`TeacherClockEvents` 只追加，由本人登入帳號及伺服器時間寫入，台北日期／UTC DATETIME(3)；每教師＋UUID requestKey 唯一，重送同一種類回原事件，重用 key 不同種類拒絕。先取得 ScheduleWrites、鎖帳號及教師、核對啟用與 sessionVersion；本人非在職不新增。順序異常仍保存，不自動修補、不拿排定班表當打卡。有效事件序列為上班、可有任意完整休息組合、下班，允許同日多組工作；跨午夜或缺卡兩日各保留事件，暫不推定跨日配對。只有完整、合法序列提供實際區間與毫秒總長，預定休息不扣除實際工時，未完整配對不回傳零工時。
`TeacherClockCorrections` 保存過去日期完整實際事件提案、原始證據 digest、申請人、審核人、原因及狀態；教師本人提出，管理員核准／退回或代登核准。每日期一筆待審、交易內驗證來源；已核准才覆蓋有效計算視圖，原始事件及歷次更正不修改。可輸入分鐘或秒與毫秒，原事件預填保留精度。若新的原始證據導致舊核准基礎不符，停止計算並要求新更正。核准後更正以新版本追加。

### 教師請假與課堂衝突
`TeacherLeaveTypes` 假別建立及啟停用（代碼以主鍵識別，不刪除）；`TeacherLeaveRequests` 保存假別名稱快照、UTC 起訖、狀態與版本，半開區間，全天可用當日 00:00 至次日 00:00；部分日及多日同一區間。教師本人或管理員代為提出，管理員核准／退回／撤銷；更正採撤銷後重申請，稽核同交易。拒絕重疊待審／核准區間、拒絕與已完成課堂衝突的核准（實際授課史不覆蓋）。核准可先於既有排定場次處置；現存衝突列待辦，新增單堂／批次／調課及完成課堂先取 ScheduleWrites 後查核准請假，硬性拒絕；待審、缺制度或班表、超班與預定休息重疊提示，管理員以同一個衝突 digest＋原因確認，與原學生衝堂確認合併。僅授課不要求一般班表。提醒／稽核不輸出請假原因給無關人員；本人或管理員查看請假細節。

### 每月出勤核對及待辦
`TeacherAttendanceReviews` 教師＋月份＋revision 唯一，每次核對保存當月有效實際區間、原始證據、班表、請假與課堂 ID／狀態等快照及 digest。月底前只查閱；月結後管理員明確填原因核對，仍有未解異常則 `reviewed_with_issues`，不能視為通過核薪。缺卡、缺制度、缺班表、待審、實際工時與請假重疊及待處置課堂均保留待核對；完整核准請假涵蓋全部預定工作區間可顯示已請假，並非實際工作或扣薪結論。遲到／早退容許分鐘只用於提醒（有核准請假不自動判斷遲到早退）；超預定工時及休息另提示，不自動算加班。分鐘顯示取整，原始及快照毫秒保留，核薪精度與合法工時處理留第 12 階段。來源改變時原快照不覆蓋，顯示待重新核對並追加新版本；核薪差額尚不自動產生。本人／管理員 CSV 為當前資料；全校月份核對頁及首頁提示跨日待審和核准請假課堂衝突，待辦每類最多列前 100 筆並顯示總數。全校月核對目前逐教師讀取，後續效能實測後再分頁／批次化。歷史未配置制度／班表不補造；此種月份可能維持待處理，需另外確認歷史工作制度及跨午夜處理後才能進入正式核薪。未實作假別額度、GPS、法定加班判定、自動扣薪、工作時段與授課時段計薪去重。五個新增表須先在隔離 MySQL 完成 Migration、備份還原及併發驗收；不提供破壞性 down。真實 MySQL、Windows 與瀏覽器未驗證。

### 第 7 階段第一批：缺課補償互斥

補課 pending/scheduled/completed（未知狀態也保守視為保留）與當前點名版本的折抵核准、有效折抵明細互斥。補課安排、折抵審核、加入草稿、正式出帳、點名更正均先鎖 ScheduleWrites，再重新讀取來源。加入折抵也先鎖學生再鎖來源及目的帳單。此為同一資料庫內程式寫入路徑的保護，不代表已加入跨表 SQL constraint；真實 MySQL 競態及鎖等待仍須驗收。作廢與移除草稿只釋放明細，不自動撤銷原核准；須另行審核才能改為補課。已列帳不得直接改核准或原點名。既有衝突只顯示待核對，不批次清除。

過渡期：補課安排需管理員、有效登入版本、理由、已結束原課堂、尚未開始且有效的目的課堂；原、目的課程須開課。已完成補課不覆寫，暫停直接標記完成，待實際出席與 attempt 歷史建立。舊有補課決定的調整保留 AuditLog，不等同完整 attempt 歷史。曠課例外、跨班內容確認、完整補課點名、再次缺課及延後折抵仍待後續 Commit。不要在未完成這些功能前將此批作為正式營運版本。

### 第 7 階段第一批：場次名單共用判斷

`sessionRosterRules` 統一正式選課、歷史點名與已排補課的學生 ID，保留兩種來源；補課不建立 Enrollment 或 Attend 正式點名。原缺課需有可核對的正式選課，目的場次同一學生已有正式/待核對選課、正式點名或另一原缺課補課時拒絕安排（不自行選定補償）。如後續選退課造成雙重資格，名單及正式點名更正拒絕寫入並提示核對。衝堂仍保守列入已排補課；取消場次、補課與其他課堂間的新增衝堂確認及跨班內容確認尚未完成。跨班既有安排仍可在上述資格條件下建立，不能視為已完成正式跨班補課流程。

教師與管理員使用同一名單查詢，保留實際授課者授權及管理員原缺課連結，避免控制器另查未授權名單。現有補課仍只能查閱安排狀態，不能直接登記出席；歷史手動完成不視為有效出席。含補課場次暫時阻擋完成（含歷史標記完成但場次未完成），待後續補課 attempt／點名與完成交易接入，不能藉改正式選課或強制完成繞過。原缺課、正式帳單及歷史資料未回填、未刪除。本批不宜單獨部署為正式營運版本。

### 第 7 階段最後一批：獨立免費補課

Migration `20261126011800-add-session-kind` 新增 `Calendars.sessionKind`（ENUM `regular` / `standalone_makeup`，非 NULL，預設 `regular`）。既有場次不重新分類，不虛構歷史補課；必須停寫、可還原備份、先在隔離 MySQL 確認 DDL、UTC 與預設值，不提供破壞性 down。既有 `CourseId` 作為原課程錨點（第一位補課學生的原課程），非虛設免費班級；不新增 Course/Enrollment/正式 Attend。未經確認不變更場次種類；原班級仍依原計價方式出帳，獨立場次排除在正式場次、歷史正式點名、學費試算、折抵來源及計費快照之外。後續薪資須以獨立種類和實際完成場次認列，不能因多人共用重複計薪，亦不產生學費分潤。

在缺課管理單筆建立新獨立場次並安排第一位學生，需管理員現行 Session、原缺課版本、合法正式選課資格、補償互斥、原因、未來 60/90/120 分鐘、實際在職教師、啟用教室及內容。先取 ScheduleWrites；硬性衝堂（含保守的原課程錨點衝突）、核准請假拒絕；教師工作提醒顯示實際資料、確認 key 綁定來源版本、操作者、時段和證據，再次交易核對並稽核。學生衝堂暫硬拒絕，不能略過。建場、教室已使用標記、原補償及 Attempt、稽核同交易；不建立空白場次作為第一步。其他學生透過目的日期選同一場次逐筆安排，跨原課程需明確確認內容；每位學生仍只允許一次有效資格，同一人不可用同一物理授課補多次缺課。普通排課與獨立補課相互檢查教師、教室、班級及實際學生，首尾相接可用。新增或取消其他學員不改原始出席；撤除最後一位學員後若形成空場次，管理員須取消，不得完成。

獨立場次只以 MakeupLesson/MakeupAttempt 名單與出席為準，正式點名與普通調課入口拒絕；若時間/教師須改，先取消再安排，保留 Attempt 歷史。實際教師按原點名時限查閱/登記補課，個資依實際安排及期限授權，不授予整個錨點班級名單。學生課表只顯示其已安排/已完成的合法補課，不因錨點課程選課而顯示其他補課。課表、課程行事曆、管理頁與 Google 日曆摘要區分獨立補課；教師月出勤仍含該物理場次。日誌沿用當日唯一已結束的實際授課教師及原課程入口，教師須註明補課；同日多堂拒絕猜測，正式 Diary.CalendarId 與編輯/刪除留第 9 階段。課堂完成須有至少一位合法補課學員，且全部有效出席證據，不能含普通 Attend；取消、再次缺席、成功補償仍用原 Attempt 狀態流程；關閉錨點課程前須處理該場次，其他原課程須完成各自缺課補償。原點名/正式帳單不自動覆寫。仍未實作已完成補課事後更正、無證據舊補課的正式復核及特殊選課例外；第 8 階段正式帳務、第 9 階段日誌/統計與第 12 階段核薪須明確維持此種類隔離。真實 MySQL、Windows、瀏覽器、Google API 及併發未驗收。


### 第 10 階段：班級教材庫存

- `CourseInventories` 每班獨立，`CourseId + nameKey` 唯一（名稱 trim、NFKC、lowercase，仍遵循 DB collation）；單位與名稱必填，數量為 0～2147483647 整數。主檔 quantity 是交易內維護的餘額，`InventoryMovements` 逐筆保存 signed delta、balanceAfter、名稱/單位快照、操作人、原因、UTC 時間。正數初始庫存必須寫 initial；初始為 0 不虛構異動。入庫、出庫、退回入庫及盤點分別追加 delta，盤點輸入實際餘額。version 防止過期表單與重複提交。
- 庫存異動與關課/刪課先取得 ScheduleWrites，再驗證管理員與 Session version、鎖課程及教材；跨班依 Course ID、Inventory ID 升冪。使用 runWriteTransaction，確認回滾後才有限重試。關課前所有教材餘額須為零；課程仍有任何教材主檔即阻擋刪課，FK RESTRICT 保護歷史。已關閉班級只讀，停用須零庫存；教材無異動且為零才可刪除。未使用教材才允許一般名稱/單位修改；已有異動只能明確錯字更正並稽核，不做單位換算。
- `CorrectsMovementId` 自關聯且唯一，普通異動以新增反向沖銷修正，餘額不得負數/溢位；原紀錄與快照不修改。不可重複沖銷、沖銷更正或單側沖銷移轉；需修正移轉時，以合法反向移轉另記原編號及原因。正確數量可沖銷後另行登記。
- `InventoryTransfers` 保存兩教材、數量、操作者、原因、requestKey 與 digest；同交易寫 transfer_out / transfer_in，共用 InventoryTransferId，唯一鍵防止同側重複。來源/目的須不同且皆啟用、單位字串相同、兩 version 正確、來源餘額足夠、目的不溢位。目的教材由管理員先建立並選取，名稱可因班級不同而異，必須自行確認為同一物品；不做單位換算或自動財務連動。相同 key + digest + actor 重送回原結果，不同內容拒絕。
- `safetyStock` NULL 是未設定，0 是有效門檻。管理員後台及校務總覽即時計算開課中班級啟用教材 quantity <= safetyStock；補貨超過門檻、取消設定、停用或關課後自動解除。不另建持久提醒表；首頁顯示總數及前 20 筆。教師依目前 Course.TeacherId 查閱本人班級（含已關閉），代課授權不延伸。
- 新增 4 個 Migration（20261126013100～20261126013400），不修改任何舊 Migration，不新增套件，不回填舊資料；down 刻意拒絕破壞性歷史回滾。需停寫及可還原備份後，在隔離 MySQL 驗證 DDL、FK、索引、併發與升級；MySQL DDL 非整批原子，失敗須檢查實際 schema / SequelizeMeta，不盲目重跑。自動化測試為規則及 mock transaction，不替代真實 DB 或瀏覽器驗收。
