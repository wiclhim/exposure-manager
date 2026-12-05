# 個股盤中走勢與大小單買賣力

總覽持倉概況下方可展開一檔台股／ETF。沿用已配對的永豐連線，每 20 秒傳送有變動的分鐘資料；持倉價格原有 60 秒節奏不變。拖曳時間只讀取瀏覽器內資料，不發出行情請求。

預設大單門檻為單筆成交金額新臺幣 100 萬元，可用「萬元／筆」調整。Shioaji 一般逐筆 volume 為張，成交金額以 API amount 為準，歷史資料採價格 × 張數 × 1,000 股。tick_type 1 為外盤買進、2 為內盤賣出、0 無法判定；0 不計入買賣超。零股及試撮排除。圖表是成交大小分類估算，不能識別真實大戶／散戶，與各平台專有分類可能不同。

首次展開才以同一個已登入的 SDK 工作階段補取當日逐筆成交，之後使用訂閱回呼。全服務每天最多 8 次歷史補取、每檔最多 2 次，失敗至少間隔 5 分鐘；請求預算寫入私有設定目錄，重啟不能重置額度。重新分類、拖曳圖表皆不重抓歷史。資料未完整、服務中斷或達到補取限制時，畫面會明確標示。

原始逐筆暫存在私有 `.quote-relay/stock-flow/<代號>.json.gz`，每檔保留最近一個資料日，用於重連及門檻重算；此目錄不在 Git。完整收盤資料日可在服務重啟後直接使用。瀏覽器儲存每檔最近一次已接收的分鐘彙整與門檻，完整 JSON 備份會一併帶走；未連線時能查看已儲存資料，重新調整門檻須連回行情服務。

ngrok 與 Tailscale 共用 `/stream?symbols=...&flow=00631L&threshold=1000000`。只允許一個已訂閱股票代號；ngrok 保留原有 Origin、Bearer token 驗證。無任何下單或 Beta 自動調整功能。

驗證：`node test/stock-flow.test.js`、`python test/stock-flow.test.py`、`python test/shioaji-feed.test.py` 及 `npm test`。公開文件：

- https://sinotrade.github.io/zh/tutor/market_data/streaming/stocks/
- https://sinotrade.github.io/zh/tutor/market_data/historical/
- https://sinotrade.github.io/zh/tutor/limit/
