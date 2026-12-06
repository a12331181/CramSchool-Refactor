# 學生模組 STU-19：驗收閘門（未正式結案）

基準：原始上傳 ZIP + STU-01～19。設計方向為確認過的 V6；正式驗收不得以 V6 原型或 Mock 測試替代。

## 可重複執行的驗收

在獨立測試 DB、獨立照片路徑及指定 Node 版本下執行；勿使用營運 DB。先備份並核對 `.env.test` 中資料庫名稱與環境標記，不要將機密放到測試紀錄。

```powershell
npm.cmd run test:student
$testFiles = @(Get-ChildItem .\tests\*.test.js | ForEach-Object { $_.FullName })
node --test $testFiles
npm.cmd run test:student:render
npm.cmd run db:test:status
npm.cmd run db:test:migrate
npm.cmd run db:test:check-core
npm.cmd run db:test:check-student
```

`test:student:render` 使用真正的 express-handlebars，合成資料渲染 22 種配置，檢查重要標記、文字逃逸、代課教師及禁止刪除表單。不是瀏覽器、HTTP 或 DB 測試。`db:test:check-student` 僅執行讀取，檢查四個新增欄位的型別與兩種學籍各一位測試學生的六個分頁，並比對逐課歷史與批次讀取結果；缺少任一學籍的 fixture 會回傳非零。請使用已建立且具有代表性選課、出缺席、補課、帳務的合成學生；不自動建立真實資料或修改 DB。這兩個命令在交付環境缺少依賴及 `.env.test`，未通過實際執行。

## 必須人工或真實整合驗收（全部待測）

| 閘門 | 必須驗收的結果 |
|---|---|
| Migration | 乾淨及既有測試 DB 升級成功、四欄位正確、既有歷史不改寫；另以拋棄式 DB 測回滾及再升級 |
| HTTP / 權限 | 使用管理員、負責、代課、無關、停用帳號及舊 Session。直接 URL、照片、非法 body、篩選、CSRF、跨站 Origin 及 XSS 均需實測；失敗不洩漏個資 |
| 寫入併發 | 同時更新同一學生、同時選課、退選／離校與補課及收款併發； stale/非法請求不得寫入。注入 audit 或第二筆補課失敗，核對 MySQL 所有業務紀錄均回滾 |
| 照片 | 真正檔案上傳／替換／移除、非法格式、過大、失敗清理、未授權 URL、共享引用 |
| VIEW-01～17 | 手機 390px、桌機，逐頁測操作及空資料、長資料、權限、分頁、返回、未儲存與過期表單；以 student-review-checklist.md 為基準 |
| 財務／歷史 | 正式帳單及收退款快照不變、草稿與應收區分、歷史及合法補課保留、折抵不可重複、退選及離校不自動減免 |
| 效能 | 代表性長歷史資料、SQL EXPLAIN、實際耗時及記憶體；STU-18 減少查詢次數並非 SQL 完整分頁或性能保證 |

## 未落實與跨模組追蹤

- 退回表單後照片需重新選取；未建立暫存圖片 API。
- 補課狀態篩選已提供，尚非 V6 同頁四區排序；統計只計已建立 pending/scheduled，不含未建立補課的缺課。
- 選課清單仍須透過確認頁及課表核對教師與場次；未做到逐列顯示完整排課。
- 出缺席／帳務仍在讀取必要歷史後由 Service 分頁。STU-18 消除逐課往返與候選資料冗餘，尚未進行真實 SQL 負載測試。
- VIEW-17 使用既有日／週／月曆；與 V6 視覺差異須人工確認。
- 課程關閉前完成補課、關閉結束 Enrollment、重開不自動恢復、逐人選取重新加入、排課與調課全站衝堂：課程模組須繼續驗收，不得標為已解決。
- FIN-01～09 價格／計費版本、個別價格、正式應收減免、退選結算、預收取消、歷史點名、退費規則及薪資調整等繼續追蹤；本模組不自行重寫計費引擎。FIN-10 未來日期選課不在施工範圍。

只有實際 DB、HTTP、瀏覽器驗收及使用者簽核都完成，才能結案。禁止單憑 Patch 交付數或單元測試數直接部署正式環境。
