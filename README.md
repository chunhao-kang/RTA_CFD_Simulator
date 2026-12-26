# AMAT Vantage® Vulcan® / Radiance® RTP — 2D Coupled CFD Workbench

[![Live Demo (GitHub Pages)](https://img.shields.io/badge/Live_Demo-GitHub_Pages-1d4ed8?style=flat-square)](https://chunhao-kang.github.io/amat-rtp-cfd-simulator/)

零外部相依（Zero-Dependency）純瀏覽器即時 2D 耦合計算流體力學（CFD）與多區輻射熱控模擬平台，針對 **Applied Materials (AMAT) 300 mm Vantage® Vulcan®（常壓背照內嵌式）** 與 **Radiance®（真空／全壓正照式）** 快速熱製程（RTP）反應腔建置，支援同步剖面（`x–y`）與上視（`x–z`）流場求解、7 區輻射熱平衡與多區 PID 閉迴路控溫、真實切向旋流（`u_θ`）與下腔 Purge 防倒灌、統一物理時間軸、14 組原廠專利製程配方、自訂多步驟 Recipe 編輯器與 RCA 異常／故障注入分析。

👉 **線上直接開啟模擬器**：https://chunhao-kang.github.io/amat-rtp-cfd-simulator/

## 本機啟動方式

1. **透過本機伺服器啟動（推薦）**：
   ```bash
   chmod +x start.sh
   ./start.sh
   ```
   隨後於瀏覽器開啟 `http://127.0.0.1:8765/`。
2. **直接開啟**：直接以 Chrome / Safari / Edge 開啟 `index.html` 亦可運行。

## 支援 300 mm 腔體架構與機台圖庫切換介面

側欄「1. 腔體幾何 · Geometry」採 **目前機台小卡（Active Tool Card）＋彈出式機台圖庫（Tool Gallery Modal）** 設計，點擊小卡、「切換機台」按鈕或頂部平台標籤（`#platformBadge`）即可開啟機台圖庫，支援關鍵字即時搜尋（型號／廠牌／規格／說明）與篩選標籤列（`全部`、依 `CHAMBERS` 自動產生之廠牌標籤如 `AMAT`，以及 `背照`、`正照`、`常壓`、`真空`），點擊機台卡片即可直接切換腔體幾何、預設專利配方與熱模型設定（支援點擊背景或按 `Esc` 關閉）。

* **資料驅動擴充架構（`js/constants.js`）**：圖庫內容與廠牌篩選完全由 `CHAMBERS` 中繼資料（`vendor`、`category`、`heatingTag`、`pressureTag`、`image`、`shortSpecs`、`summary`）動態生成；未來新增機台與圖片路徑至 `CHAMBERS` 即可自動顯示於圖庫，且會自動去重以排除相容別名（如 `mozart_300`）。
* **原廠機台照片路徑（`assets/tools/`）**：
  * Vantage® Vulcan®：`assets/tools/vulcan.jpg`
  * Radiance®：`assets/tools/radiance.jpg`
  * 圖片載入失敗時皆具備 `onerror` 優雅降級佔位圖。

| 腔體構型 | 操作壓力區間 | 加熱、支撐結構與測溫架構 | 進／排氣、Gas Insert 與傳片閥 | MWBC 套件 (`US9449858B2`) |
| :--- | :---: | :--- | :--- | :--- |
| **Vantage® Vulcan® (300 mm 常壓背照內嵌式)** | `700 – 800 Torr`（預設 `760 Torr`） | 下置內嵌式蜂巢燈頭（`106`）＋下石英窗／3 頂針（`114/144`）置於**四層旋轉支撐結構**內徑中央——由下而上依序為 **Rotor（寬環磁浮轉子）→ Support Cylinder（旋轉石英支撐筒）→ Support Ring（階梯式外延支撐環，承載 Uni Ring 並向外延伸覆蓋整個外側區域至距腔壁 `3.0 mm` 旋轉間隙，無固定式外側遮板，且具向下遮光肩部套於支撐筒外緣）→ Uni Ring（均勻環，內側 `2.0 mm` 承載台階托住晶圓且上表面與晶圓齊平）**；上置全寬平齊水冷反射急冷板（`180`）含 7 點上視光管高溫計（`P1–P7`）與 **2 孔微量 He 急冷（`50–500 sccm`）**（參考 `US7414224B2`、`US6280183B1`、`US10128144B2`、`US8939760B2`、`US8980767B2`） | 左側多孔 Gas Insert（固定 30 孔、Ø1.0 mm、單端進氣）＋ L-Motion 獨立傳片閥箱（SVB）；右側對向 `Port 166` 接常壓節流閥；下腔底部設惰氣 Purge 進氣口 | 全寬平齊透明石英反射防護蓋板（`28`）＋陶瓷支撐柱間隙（`33/44`）＋背面介電反射膜（`35`）（**無 MWBC 排氣 Liner**） |
| **Radiance® (300 mm 真空正照式)** | `1 – 900 Torr`（主力 `4 – 100 Torr`） | 上置蜂巢燈頭與水冷石英窗；下置反射板與 7 點下視光管高溫計（`P1–P7`）；**單片階梯式 Edge Ring** 具內側 `2.0 mm` 承載台階與外側 `2.21 mm` 向下遮光肩部，套合 `4.0 mm` 旋轉石英支撐筒外側並與同心對稱 **Rotor Cover** 保留 `3.0 mm` 窄間隙（參考 `US6897131B2`、`US6280183B1`、`US10128144B2`、`US5226632A`） | 左側多孔 Gas Insert（固定 30 孔、Ø1.0 mm、單端進氣）＋ Centura 45° 斜向閥座與波紋管推桿；右側 `Port 32` 下接 PCV 84 蝶閥與乾式真空幫浦；下腔轉子井底部設惰氣 Purge 進氣口 | 下反射板上方透明石英反射防護蓋板（`28`）＋`P1–P7` 盲孔設計（**無 MWBC 排氣 Liner**） |

## 物理與數值求解模型

### 1. 輻射熱平衡、7 點光管高溫計與多區 PID 閉迴路（`js/thermalModel.js`）
* **7 區同心環狀矽晶圓＋支撐環節點**：沿 300 mm 晶圓半徑對應 AMAT `US20080025368A1` 7 點測溫位置（`P1–P7`，`r = 12.2 – 139.7 mm`）劃分 7 個環狀有限體積，外接 **Uni Ring（Vulcan）／Edge Ring（Radiance）** 熱節點，採溫度相依單晶矽比熱 $c_p(T)$ 與導熱係數 $k_{\text{Si}}(T)$、柱座標徑向傳導與外環接觸／輻射熱交換。
* **蜂巢燈頭與灰體反射腔輻射**：建立含一階鎢絲熱延遲（$\tau_{\text{lamp}}$）與鄰區光學串擾矩陣的多區燈頭模型，耦合灰體多次反射腔淨輻射散熱與 2D CFD 實時徑向對流熱通量（含 Vulcan 2 孔微量 He 急冷）。
* **近紅外光學高溫計（`P1–P7`）與虛擬黑體腔**：採 $\lambda = 0.95\ \mu\text{m}$ Planck 光譜輻亮度反演，支援獨立調整晶圓真實放射率 $\varepsilon_{\text{wafer}}$、高溫計補償放射率 $\varepsilon_{\text{pyro}}$ 與反射板反射率 $R_{\text{refl}}$，真實重現放射率失配偏移與虛擬黑體抑偏效應。
* **7 區獨立閉迴路 PID 與滑移線（Slip）風險監測**：內建物理前饋、量測微分（Derivative-on-Measurement）、抗積分飽和與 `0–100%` 飽和限制；可一鍵切換「閉迴路 PID」與「固定晶圓 T」，並依徑向最大溫差 $\Delta T$ 標示滑移線工程參考風險（`< 15°C` 低、`15–35°C` 注意、`> 35°C` 高風險）。

### 2. 雙視角 MAC 流場、真實切向流 `u_θ` 與下腔 Purge（`js/solver.js`、`js/topSolver.js`）
* **剖面視角 Side (`x–y`)（`492 × 74` 高解析網格，`dx = 1.00 mm`、`dy = 0.68–0.79 mm`，含傳片閥死區）**：於固體遮罩中直接解析 Vulcan 四層旋轉支撐結構（無固定式外側遮板、無 MWBC Liner）與 Radiance 單片 Edge Ring／同心 Rotor Cover 窄間隙；採 RK2 半拉格朗日對流、隱式紅黑高斯–賽德爾黏性擴散、各向異性壓力泊松投影（Red-Black SOR）、理想氣體 Boussinesq 熱浮力 $f_y = g (T - T_{\text{ref}})/T$、渦度約束（Vorticity Confinement）、熱傳與 $O_2$ 濃度／局部滯留時間傳輸。
* **真實切向速度場 $u_\theta$ 與離心體積力**：於剖面求解器對流體格點求解切向速度 $w = u_\theta$ 對流–擴散方程（所有旋轉固體施加無滑移邊界 $u_\theta = \omega r$，靜止壁面 $u_\theta = 0$），並將真實離心體積力 $F_r = +\operatorname{sign}(x - x_c)\,\rho u_\theta^2 / \max(r, r_{\min})$ 耦合回水平動量方程，同時以真實切向剪率與晶圓熱慣性推導物理基準旋轉熱通量均勻性（1σ WIWNU）。
* **下腔惰氣 Purge 與上下腔壓差防倒灌**：支援 `0–20 SLM` 下腔保護區惰氣 Purge（工程可調參數），於底部雙口進氣經旋轉間隙向上建立正壓屏障，KPI 即時顯示下腔對上腔平均壓差 $\Delta P = P_{\text{lower}} - P_{\text{upper}}$ 與防倒灌狀態（正壓防護中／弱正壓／可能倒灌）。
* **上視角度 Top-Down (`x–z`)（`104 × 104` 圓形腔體＋左側 SVB 凹槽）**：與剖面共用 `computeChamberGeometryMm` 單一幾何定義，求解深度平均 Navier–Stokes、Hele-Shaw 阻力、晶圓 Couette 旋流、離心泵送、360° 旋轉間隙下腔 Purge 上湧，並耦合 **1D 單端／雙端給氣分流歧管模型（Bajura–Jones 靜壓回復 ＋ Fanno 摩擦壓降）**。
* **統一物理時間軸（`1× / 2× / 5×`）**：CFD 剖面、上視流場、切向流、7 區熱控模型、$O_2$ 吹掃與 Recipe 溫度曲線共用同一條物理時間步進 `dt`，倍率按鈕僅調整物理時間播放倍率，無任何失真獨立加速。

### 3. 製程配方、自訂 Recipe 編輯器與故障注入（RCA）
* **14 組 AMAT 原廠專利配方（`js/constants.js`、`js/charts.js`）**：依腔體壓力等級自動篩選 6 組 Vulcan 常壓專利（`US7414224B2`、`US8939760B2`、`US8222574B2`、`US6828234B2`、`US6215106B1`、`US7700376B2`）與 8 組 Radiance 真空專利（`US6897131B2`、`US6803297B2`、`US6927169B2`、`US9117661B2`、`US7112763B2`、`US7972441B2`、`US20230115130A1`、`US20230178365A1`）。
* **自訂 Recipe 步驟編輯器（Custom Recipe Editor）**：可於下方 Table 1 卡片一鍵展開／切換，編輯多步驟清單（步驟名稱、持續時間 `s`、目標溫度 `°C`、載氣流量 `SLM`、轉速 `RPM`、He 急冷 `sccm`），支援新增／刪除步驟、由目前預設載入範本、即時預覽 `T(t)` 曲線，並於統一物理時間軸下同步驅動閉迴路熱模型與流場致動器。
* **異常／故障注入面板（Fault Injection，RCA 分析用）**：側欄可收合面板（預設全關），支援一鍵「清除所有故障」與頂部醒目「故障注入中（Fault Active）」提示標籤，包含 5 項獨立物理故障：
  1. **單區燈管衰退／斷絲**：設定 `Zone 1–7` 輸出效率 `0%–100%`（`0%` 代表斷絲），直接乘於 `thermalModel.js` 燈管輻射輸出與外環耦合項，可重現邊緣失溫與 PID 飽和。
  2. **單支高溫計偏移**：設定 `P1–P7` 偏移量 `-50°C ~ +50°C`，直接疊加至 `T_pyro` 並回授至 PID，重現感測漂移導致之閉迴路真實溫度誤調。
  3. **反射板污染**：開關＋反射率扣減量 `ΔR`（`0.05–0.35`，預設 `0.25`），降低有效反射板反射率，使輻射散熱上升、多區燈管功率拉升。
  4. **O₂ 微漏（Slit Valve / O-ring Leak）**：於左側傳片閥 O-ring 區域注入 `0–500 ppm` 質量守恆額外 $O_2$ 源項，同步作用於剖面與上視流場使腔內殘氧升高。
  5. **PCV 卡滯（Stuck PCV）**：鎖定排氣蝶閥開度（`5%–100%`），以等效腔體儲氣體積（`V_eff = 12 L`，工程可調參數）即時積分進出流量不平衡之動態腔壓 ODE，使腔壓自然高壓或低壓飄移並觸發告警。
* **視覺化與匯出（`js/renderer.js`、`js/topRenderer.js`）**：提供等弧長 RK2 渦流流線、對數尺度速度向量（白色主流／黃色回流）、2D Q-criterion 渦核標記（`↺`/`↻`）、等溫線、6 種場域色階（`|V|`、`T`、`ΔP`、`O₂`、`ω`、`τ`）、$O_2$ 吹掃測試與高解析 PNG／徑向剖面 CSV 匯出。

## 免責聲明

本模擬器係依據公開美國專利文獻與經典傳輸現象方程式所建立之教學與工程分析視覺化工具，與 Applied Materials, Inc. 無任何官方隸屬或授權關係。
