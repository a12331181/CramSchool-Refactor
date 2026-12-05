# STU-01 — 學生模組回歸基準

基準：使用者提供的 CramSchool-Refactor-refactor-backend(4).zip。ZIP 不含 .git，不能獨立證實原始 HEAD。此批只建立測試入口與缺陷清冊，不更改業務邏輯。

`npm run test:student` 執行既有 11 個測試檔，涵蓋日期、有效選課期間、教師範圍、出缺席、衝堂、補課及帳務快照。原有 `npm test` 是預設失敗指令，本批保留，避免把子集偽裝成全站測試。

## Route 清冊（實際來源 routes/index.js、adminStudentRoutes.js、studentRoutes.js、enrollmentRoutes.js）

| Method | Path | 現有外層保護 |
|---|---|---|
| GET | /admin/students | authenticatedAdmin |
| GET | /admin/students/create | authenticatedAdmin |
| POST | /admin/students | authenticatedAdmin + upload + verifyForm |
| GET | /admin/students/:studentId | authenticatedAdmin |
| GET | /admin/students/:studentId/edit | authenticatedAdmin |
| PUT | /admin/students/:studentId | authenticatedAdmin + upload + verifyForm |
| DELETE | /admin/students/:studentId | authenticatedAdmin |
| GET | /admin/students/:studentId/enrolls | authenticatedAdmin |
| POST/DELETE | /admin/students/:studentId/courses/:courseId/enrolls | authenticatedAdmin |
| GET | /cramschool/students | authenticated |
| GET | /cramschool/students/:studentId | authenticated |
| GET | /cramschool/students/:studentId/courses/:courseId/attend | authenticated |

全域表單保護另見 middlewares/formSecurity.js；資源授權需於各查詢及寫入路徑驗證，不能從外層角色檢查推論完整安全性。

## 靜態缺陷／待重現（不是已通過的驗收）

- STU-04：resourceScope 將學生限制為在學，且負責與代課資料欄位未區分。
- STU-05：timetableController 的 ownOnly 在 studentId 存在時失效；需驗證所有模式。
- STU-03/06/13：studentService 同時寫入個資與學籍，缺少完整欄位驗證、表單版本及交易內授權稽核。
- STU-11：enrollmentService 新增選課缺少候選學生衝堂檢查。
- STU-12/14/15：退選與離校須預覽影響、保護補課及歷史帳務。
- STU-16/17：管理員列表預設及詳細頁與定案 Views 不一致。

## 環境與結果

Node v22.16.0，npm 10.9.2；專案 .nvmrc 指定 24.22.3。既有子集 96/96 通過，未安裝依賴、未接 MySQL，測試多為純規則或 mock。未驗證正式 HTTP、瀏覽器或 DB 交易。實機重現與整合驗收須在後續對應 Commit 補上。
