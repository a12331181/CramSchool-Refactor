# V3 集中驗收（第七批）

## 安全邊界
- 使用隔離的 `.env.test`、獨立 MySQL DB、測試帳號與上傳目錄，不使用正式資料或真實家長／教師帳號。
- 先核對第四批 Migration 已執行。新增檢查指令只讀，不會遷移、建立測試資料、修改薪資或啟動網站。
- 以固定到班、彈性到班、僅授課、尚未配置工作制度的測試教師及兩位測試管理員驗證。若只有一位管理員，維持禁止自審，不為測試放寬規則。

## 程式及資料檢查
1. `node --test`：必須全數通過。
2. `npm.cmd run db:test:status`：確認隔離測試 DB 遷移完成，特別是 `20261126014200-add-payroll-publication-status.js`。
3. `npm.cmd run db:test:check-core`：既有關聯檢查。
4. `npm.cmd run db:test:check-v3`：以實際安裝的 Handlebars 預編譯全部模板，並在 MySQL REPEATABLE READ 唯讀交易中檢查薪資公布欄位、所有薪資快照與帳務事件。`templates.invalid` 必須為空、`database.issues` 必須為空；非零 exit code 表示待處理。報表只含模板相對路徑及計數，不含個人資料、金額、密碼。
5. 尚未建立測試薪資資料時，`statements: 0` 不代表薪資流程已驗收，仍需下列操作驗收。

## 真實操作驗收（在隔離環境執行，尚未執行）
以既有 `.env.test` 設定啟動隔離測試 App：先停掉開發 App（同樣使用 3000 port）。於專案根目錄使用 PowerShell：

```powershell
node -e "const {spawnSync}=require('node:child_process');const {loadLocalEnvironment}=require('./scripts/local-env');const r=spawnSync(process.execPath,['app.js'],{env:loadLocalEnvironment('test'),stdio:'inherit',shell:false});process.exitCode=r.status??1"
```

使用兩個不同瀏覽器工作階段；不得使用正式資料庫。操作完停止測試 App，重新執行唯讀查核。

| ID | 身分及操作 | 預期 | 狀態 |
|---|---|---|---|
| V3-A01 | 未登入存取 /employee、/admin/hr、/admin/salary/statements | 不可取得私人資料 | 待實測 |
| V3-A02 | 教師直接存取 /admin/hr/requests、薪資管理 | 不可取得管理資料 | 待實測 |
| V3-A03 | 教師查看本人及他人的薪資單 ID | 本人已公布可見；其他或待公布不可見 | 待實測 |
| V3-A04 | 管理員兼教師開啟 /employee | 只顯示本人資料 | 待實測 |
| V3-A05 | 固定／彈性教師使用兩個打卡入口 | 保存伺服器時間、重送同 key 不重複新增 | 待實測 |
| V3-A06 | 僅授課／無生效制度教師操作舊、新打卡入口 | 拒絕寫入，仍可查閱歷史 | 待實測 |
| V3-A07 | 僅授課教師今日實際工時申報 | 已發生時間可送出，未來時間、重疊區間不可送出 | 待實測 |
| V3-A08 | 管理員審核今日申報、自己申請、他人前日申請 | 今日及自審被拒絕；合法他人申請可審核 | 待實測 |
| V3-A09 | 建立草稿、正式核對、公布 | 公布前本人不可見且不能發薪；公布後本人可見 | 待實測 |
| V3-A10 | 部分發薪、結清、重送同 key、沖銷 | 不重複付款、不超額、保留原始紀錄 | 待實測 |
| V3-A11 | 舊已核對薪資及舊部分發薪紀錄 | 已公布相容，剩餘金額正確 | 待實測 |
| V3-A12 | 修改正式薪資或撤銷公布後核對 | 後端拒絕，正式快照不覆寫 | 待實測 |
| V3-A13 | 課程、學生舊入口及返回列表 | 角色範圍不變，搜尋分頁保留 | 待實測 |
| V3-A14 | 390/768/1440px 導覽、表單、表格、列印 | 無整頁溢出，關鍵操作可達 | 待實測 |
| V3-A15 | 全站 Views 清冊（第六批）逐頁操作 | 依清冊確認真實渲染、空值、錯誤、正常資料 | 待實測 |

驗收紀錄應填入結果、測試資料代號、重現步驟、修正 Commit，不將實際密碼或薪資貼入報告。此文件不是已完成的整合驗收證明。
