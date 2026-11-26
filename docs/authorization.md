# 資源授權及安全政策

本文件為已確認目標，並非現況安全保證。現有 `authenticated`/`authenticatedAdmin` 檢查登入及 isAdmin，Passport deserialize 未檢查完整帳號啟用狀態；`/upload` 僅登入保護。逐步修正，未授權資源不回傳任何欄位或統計。

## 帳號

離職自動停用，管理員確認後重新啟用；留停由管理員決定帳號狀態；最後有效管理員受併發保護。管理員可以沒有 Teacher。教師人事 ACTIVE/ON_LEAVE/LEFT 與日常請假、帳號狀態分開。閒置 60 分鐘登出；絕對期限候選 12 小時；停用、改密碼、角色變更 Session Version 撤銷。使用既有 server-side Session，不引入 JWT。邀請與管理員產生一次性重設連結雜湊保存、有期限、單次使用、撤銷/重發；限流帳號及 IP，bcrypt 72 bytes 限制及弱密碼防護，不強制週期改密碼。管理員不能取得明文密碼。

## 目標權限矩陣

| 資源 | 管理員 | 教師 |
|---|---|---|
| 學生資料 | 管理全部 | 負責班級及正式代課相關學生；基本教學資料及電話，不含完整生日及地址 |
| 教師名單 | 管理全部 | 姓名、教師編號、電話、Email；本人資料依合法欄位管理 |
| 排課、選課、關課、缺課補償 | 管理 | 授權查閱；非管理員不異動 |
| 課表 | 全校 | 本人授課、全校教室課表（僅課程/老師/時間/教室）、授課相關學生課表 |
| 點名 | 代點名及稽核更正 | 實際授課者，在規定時間內；歷史唯讀及合法範圍 |
| 會議 | 查閱、編輯、邏輯刪除 | 主辦人編輯內容附件及參與者；參與者唯讀；其他禁止 |
| 日誌 | 唯讀（即使也授課） | 實際授課教師課後建立/修改/邏輯刪除本人有效日誌；關課唯讀 |
| 附件及照片 | 依父資源 | 先驗證父資源，再讀檔/BLOB；不能靠直接 URL 繞過 |
| 教材庫存 | CRUD/異動/移轉 | 僅班級負責教師唯讀（非代課） |
| 學費、支出、收支月報 | 管理全部 | 禁止 |
| 薪資 | 設定、核對、付款 | 本人已核對薪資與付款、列印；草稿不可讀；不顯示學生個別財務 |
| 工作班表、打卡、請假 | 管理、審核、代登記 | 本人班表/出勤/請假/補登/匯出，不可直接改原始事件 |
| 學生統計 | 全校與跨課程 | 本班學生及班級統計；代課只保留本人授課紀錄，不開放完整歷史分析 |
| 公告 | 建立/修改/刪除 | 登入者唯讀 |

正式安排代課後授予相關學生資料權限，課堂結束收回個資；保留實際授課歷史及結束後 30 分鐘合法點名所需最小名單。取消/改派即撤銷。歷史課程、退班或離職資料仍保存，只有合法授權才能查閱；離職帳號不能登入，必要資料由管理員提供。

所有列表、搜尋、分頁、count、摘要、下載、照片、列印、CSV 先套用同一資源授權及欄位白名單，不先查全校再前端隱藏。會議歷史沒有參與者資料時不可猜測；歷史日誌僅在唯一可靠關聯時補 CalendarId，未關聯原作者及管理員唯讀。邏輯刪除內容附件一般 URL 不再可取。

## HTTP 防護

CSRF token（含 multipart parser 後驗證）、Origin 輔助驗證、method override 限制、session secure cookie、可信代理；Helmet/CSP 漸進移除 inline script，禁止不必要快取（敏感頁 `private, no-store`），附件 nosniff/sandbox/安全 Content-Disposition。圖片與附件限格式、實際 magic、大小/數量；DOCX ZIP 解壓限制保留。權限驗證在讀取大檔/BLOB 前。CSV 公式注入防護，請假原因/健康資料不得出現在普通課表與預設匯出。稽核事件保存 actor、實際時間、原因、必要 before/after、Request ID；禁止記錄敏感秘密。資料保存期限依實際營運及法定義務確認。

## 已導入：帳號生命週期（待真實 DB/HTTP 驗收）

新增 Users.isActive、sessionVersion 及 AccountWrites 單列鎖；帳號啟停、角色、人事狀態異動共用交易，異動原因必填並保存最小稽核資料。離職停用；回任不自動啟用，留停可由管理員決定。重新啟用前拒絕仍關聯離職教師的帳號；停用帳號不可提升權限。最後有效管理員不可停用、降權或藉離職繞過。Passport 每次反序列化核對啟用及版本；舊 numeric Session 一律失效，停用/重新啟用或角色變更後舊 Session 不會恢復。登入已核對啟用狀態；閒置期限另於下一 Commit 實作。已進行的 HTTP 請求不保證被即時中止。其他模組的寫入交易授權依各功能逐步收斂。

Migration 20261126010000 須停寫、備份及確認有效管理員，所有既有管理員均關聯離職教師時停止。沒有管理員的全新 DB 允許初始化。若已有停用或版本變更，down 拒絕移除保護欄位。MySQL DDL 非原子；部分失敗需核對實際 Schema，不可直接重跑。部署舊版本會失去帳號防護，應停機前向修復。admin:init 仍不自動復權；異常鎖死需人工受控恢復。

## 已導入：Session 閒置與絕對期限（待真實 DB/HTTP 驗收）

沿用 SchoolSessions / express-session；另以 SessionLeases 暫存登入識別（UUID、帳號、版本、核發及最近活動時間），不保存密碼或 cookie。每次 Passport 反序列化先核對帳號版本，再鎖定租約檢查 60 分鐘閒置及 12 小時絕對期限（此前候選值採用），到達邊界即失效。鎖內更新最近活動時間，避免 session JSON 被平行回應覆蓋造成錯誤延長。一般 HTTP 請求視為活動，前置靜態 assets 不計；未加入輪詢保活。登出、重新登入前刪除舊租約，即使舊 session JSON 被事後回寫也無法恢復登入。登入時最多清除 100 筆過期租約，未清除資料亦無法認證；後續 Worker 可加定期清理。每次登入核對新增一次短 DB 交易，效能需量測。已在執行的請求不保證即時中止。所有不帶租約的舊 Session 一律失效。

Migration 20261126010100 新增 SessionLeases；down 會清空 SchoolSessions 使所有人重新登入，再移除租約；須停寫及明確驗證 DB，不回復到無帳號保護的舊版本。未來密碼重設必須在同一交易提升 Users.sessionVersion。

## 已導入：教師邀請與密碼重設（待真實 DB/HTTP 驗收）

教師邀請保留既有 48 小時、SHA-256 tokenHash，新增 usedAt/revokedAt、撤銷者；註冊在同一交易消耗邀請，重發替換 tokenHash。帳號管理顯示最近 50 筆狀態（完整分頁後續處理），撤銷只能作用於目前有效邀請，不保存明文 token。原先已刪除的歷史不補造。保留期限尚未定案，過期紀錄目前保留，不自動刪除；64 清理部分待保留政策確認。

管理員為有效帳號產生 30 分鐘一次性重設連結（本次實作選擇），可重發或撤銷，必填原因；須由管理員核對收件人身分後私下傳送，不寄送郵件。重設連結綁定發行時的 sessionVersion，停用、角色/人事異動或再次重設使舊連結失效；消耗在同一交易更新 bcrypt hash、版本、usedAt 及稽核，不自動啟用帳號、不自動登入。新增密碼與初始化政策一致（至少 12 Unicode 字元、最多 72 UTF-8 bytes、基本弱密碼檢查，不強制舊密碼輪替）；尚非完整外洩密碼字典。連結頁 no-store/no-referrer，正式反向代理不得記錄敏感 query string。密碼、token、hash 不寫入 AuditLog。全站限流在下一 Commit 處理。

Migration 20261126010200 新增邀請狀態欄位及 PasswordResetTokens；有撤銷/使用或重設紀錄時 down 拒絕，禁止回退至會接受已撤銷邀請的舊程式。

## 已導入：登入嘗試限制（待 HTTP/負載驗收）

單 App process 固定 15 分鐘窗口：登入每來源 IP 60 次、實際匹配帳號 5 次，註冊/重設 POST 共用每 IP 20 次；成功及失敗均計數，避免並行 bcrypt 繞過，超限 429 及 Retry-After。實際匹配帳號以 DB id 計數，不依輸入的大小寫/別名；未知帳號使用正規化輸入。來源採 Express req.ip，正式代理需確實覆寫 X-Forwarded-For，不可直接對外暴露 App。每組最多 10000 個有效 key，HMAC 記憶體暫存，不保存明文 IP 或帳號；容量滿拒絕新 key，不淘汰有效限制。重啟會清空限制，多 App process 不共享；目前單 App 部署適用，未來水平擴展需改共享限制。IP 限制可能影響共用 NAT、帳號限制可能遭惡意觸發短暫鎖定，實際門檻須負載驗證。未知/停用帳號使用 dummy bcrypt hash，失敗訊息一致；不宣稱完全消除時間側通道。安全事件僅 scope/Request ID，無密碼、token、email 或 IP。無新增依賴。

## 已導入：HTTP、CSRF 與 CSP（待瀏覽器/HTTP 驗收）

不新增套件，先使用原生 middleware 設定 CSP、nosniff、DENY、no-referrer、Permissions-Policy、正式 HTTPS HSTS；不等同已導入 Helmet。所有動態回應 no-store，公開 workspace assets 仍可正常快取。CSP script-src self / script-src-attr none；將現有四段 inline scripts 及確認/列印/自動提交 event handler 移至同源外部 JS，保留既有功能。課表 CSS custom properties 與 Bootstrap 仍需 style-src unsafe-inline，後續可再收斂。附件及照片沿用更嚴格的 sandbox 回應；真正資源授權仍在下一批。method override 僅 POST → PUT/DELETE；所有不安全 HTTP 方法驗證既有 CSRF token。multipart 必須同源、且限定五個已核對 parser + verifyForm 的 verb/path，不可用在其他寫入路由；照片上傳增加欄位數/大小/parts 上限、本人編輯先驗證 ID。非 multipart 有 Origin 時須同源。未測實際 multipart、瀏覽器 CSP 或反向代理，部署前必須驗證。新增上傳路由時必須同步更新允許清單並維持解析後 token 驗證。
