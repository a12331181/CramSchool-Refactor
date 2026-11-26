# 教學式施工：第13、14階段

使用者希望親自理解及操作效能工程、Backend、DevOps。學習單元不必與 Git Commit 一對一；每單元先原理、方案比較、隔離實驗（本人執行、解釋指令參數）、分析實際輸出/除錯、整合專案、工程文件及人工驗收。遇到需要深入時可停留，第13/14階段的實驗依實際操作結果逐項驗證；前期功能可連續施工、集中人工驗收。前期也可穿插 Transaction、Session、Migration、授權教學。

## 第13階段：效能與品質工程

| 主題 | 原理及實作 | 驗收成果 |
|---|---|---|
| ESLint | Static Analysis、flat config、風格、既有警告 | 合理規則，不大量無意義格式化 |
| Unit Test | node:test、assert、AAA、邊界 | 金額、日期、缺課率、分潤純函式 |
| API Integration | Supertest、Express、Session、HTTP | 登入、授權、排課、付款 |
| MySQL Transaction | ACID、Isolation、Row Lock、Deadlock，兩連線併發 | 觀察鎖等待、回滾、不超收 |
| Index/EXPLAIN | B-tree、複合索引、最左前綴、rows/access type | 前後計畫、寫入成本、相同結果 |
| N+1/Query | JOIN、GROUP BY、批次、分頁 | 排課/帳務/學生統計查詢數對比 |
| JMeter | Thread、Ramp-up、Throughput、p95/p99、Error Rate | 小中大資料集、可重複報告 |
| Node Profiling | Event Loop、CPU、Heap、Pool | 分辨 App/DB 瓶頸 |
| E2E/安全 | 瀏覽器、IDOR、CSRF、XSS、依賴 audit | 完整流程及安全回歸 |

先準備測試及 baseline 再優化，沒有瓶頸證據不加複雜基礎設施。學習成果可記錄實際 SQL、圖表、版本、命令及取捨。

## 第14階段：DevOps/GCP/SRE

| 主題 | 原理及實作 | 驗收成果 |
|---|---|---|
| Runtime | PORT、live/ready、SIGTERM | DB異常健康檢查及優雅關閉 |
| Worker | 排程、冪等、outbox、retry/backoff | 測試日曆新增/改/取消、重試 |
| Docker | Image layer、context、multi-stage、nonroot | 本人建置 Node Image |
| Compose | Service/network/volume/health/restart | App/MySQL/Worker/Nginx、重建持久化 |
| GCE | VM/Linux/disk/VPC/firewall/IAM | 隔離測試VM及網路理解 |
| Secret Manager/ADC | SA、最小權限、無長效金鑰 | 安全讀取機密 |
| Nginx/HTTPS | reverse proxy、DNS/TLS/header/cookie | HTTPS及可信代理 |
| Backup/Restore | mysqldump、checksum、GCS、RPO/RTO | 模擬故障並獨立還原 |
| GitHub Actions | jobs/runner/artifact/OIDC/WIF | CI、Image、Artifact Registry |
| CD/Rollback | immutable image、Migration、人工核准 | 測試部署失敗及回復 |
| Observability/SRE | logging/metrics/alert/SLI/SLO | 告警及問題排查 |

使用隔離環境練習，必要時才部署正式環境；官方工具版本、GCP功能及權限在實作當時核對，不在文件 Commit 安裝工具或建立雲端資源。詳細驗收見 testing、deployment 及 roadmap。
