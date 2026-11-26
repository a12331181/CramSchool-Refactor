# 部署及維運

## 現況及安全操作

尚未提供 Dockerfile、Compose、CI 或 GCP 資源。現有 `app.js` 固定3000、SchoolSessions、正式 secure cookie、可設定 TRUST_PROXY_HOPS=1；`utils/sessionConfig.js` 正式及測試 SESSION_SECRET 至少32 bytes，開發可隨機。DB、照片及暫存目錄改由 config/runtime.js 統一設定，見 README 及 .env.example。test/prod 需獨立路徑、Session Secret；日曆預設停用。不要將下列目標設定誤認為現有環境變數。

既有 `scripts/school-backup.js` 使用 MySQL CLI login-path（`CRAMSCHOOL_MYSQL_LOGIN_PATH` 預設 cramschool，`MYSQL_BIN`/`MYSQLDUMP_BIN` 可指定程式），mysqldump single-transaction/quick/hex-blob/no-tablespaces/set-gtid-purged=OFF、上傳目錄及 SHA-256 manifest。DB dump 包含 BLOB 附件，檔案另含頭像。以下只在隔離環境、確認資料庫/帳號且停止相互衝突寫入後執行，目錄須不存在且在 upload 以外：

```bash
node scripts/school-backup.js backup /safe/new-backup cramschool_dev
node scripts/school-backup.js restore /safe/new-backup cramschool_restore /safe/new-uploads
```

restore 需要已建立的空DB及不存在的新頭像目錄。可能發生 DB 已匯入、檔案複製失敗的部分結果；不能聲稱跨 DB/檔案原子。先驗證既有工具並於第1階段補強，正式異地自動化第14階段。不要直接還原覆蓋正式資料。

現有 `npm run calendar:sync` 使用 `GOOGLE_CALENDAR_SYNC=1`、`GOOGLE_CALENDAR_ID`、`GOOGLE_CALENDAR_NAMESPACE`；需獨立測試日曆、合法授權及 DB。手動指令未驗證前勿連正式日曆。既有 CalendarExports、穩定事件識別及 fingerprint、GET_LOCK 是改良基礎；每分鐘 worker、分批（候選100）、逐筆錯誤隔離、有限 backoff、DELETE 404/410、失敗待重試、鎖與 connection finally 釋放，Google API 不在主交易。避免學生個資進外部事件；驗證 ACL、scope 及實際授權方式。

## 目標架構（尚未部署）

單一 GCP Compute Engine VM + Docker Compose：Nginx TLS 入口，非 root Node App、Worker、MySQL container、資料庫/照片持久化磁碟，DB 不對外公開。dev/test/prod 分開 DB、帳號、Session secret、upload、日曆；UTC VM/container/MySQL/Sequelize/log，業務 Asia/Taipei，先查舊時區。Artifact Registry 版本化不可變 Image（commit SHA/digest）、npm ci、Node24相容且固定版本、migration runner、健康檢查 live/ready（ready檢查DB，不開session）、SIGTERM drain。VM service account ADC/最小權限、Secret Manager、避免長效 key，Calendar ACL/Workspace 授權及 impersonation 可行性須驗證。單一VM有SPOF；初期不引入K8s、Cloud SQL僅後續可評估。

每日備份、異地 GCS、重大更新前備份、定期還原演練；候選日30天/週12週/月12月、遷移前至驗收，依資料保存政策定案。候選 RPO24h、RTO4h，需實測。備份存取限制、checksum、獨立 restore、失敗告警；MySQL DDL 不保證原子，Git revert 不等同 schema rollback。

GitHub Actions：npm ci、lint/test/security、build、推 Registry，OIDC/WIF，測試環境部署及人工驗收後 workflow_dispatch 正式部署（reviewer 功能依方案查核）。正式發版記錄版本、備份、Migration、health、回復；不能只還原 Image 而忽略 Schema 相容。GCP Logging/Monitoring 及告警候選 CPU80%、mem85%、disk80%、5xx1%、health連3次、DB connections80%、備份超24h、TLS到期14天，實際閾值/視窗需量測。正式上線遵循 testing Gate。
