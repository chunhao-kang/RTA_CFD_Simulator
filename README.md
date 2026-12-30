# RTA / RTP / FLA / LSA — 2D Coupled CFD Workbench · v93

[![Live Demo (GitHub Pages)](https://img.shields.io/badge/Live_Demo-GitHub_Pages-1d4ed8?style=flat-square)](https://chunhao-kang.github.io/amat-rtp-cfd-simulator/)

零外部相依（Zero-Dependency）純瀏覽器即時 2D 耦合計算流體力學（CFD）與多區輻射／雙面線性燈／氙氣閃光退火（FLA）／CO₂ 10.6 µm 雷射尖峰退火（LSA）／毫秒雷射／雙區電阻熱控模擬平台，涵蓋 **Applied Materials (AMAT) 300 mm Vantage® Vulcan®（常壓背照內嵌式 RTP）**、**Radiance®（真空／全壓正照式 RTP）**、**Vantage® Astra™ DSA（毫秒級連續波雷射動態表面退火）**、**Producer® Pyra® Anneal（Gershwin，MOL/BEOL 低中溫長溫電阻加熱退火）**、**Mattson Helios® XP（300 mm 雙面線性鹵素燈薄型石英腔常壓 RTP）**、**SCREEN LA-3000-F（300 mm 氙氣閃光燈退火 Flash Lamp Annealer, FLA）** 與 **Veeco LSA101®（300 mm 開放式常壓純單光束 Rofin CO₂ 10.6 µm 雷射尖峰退火 Laser Spike Anneal, LSA）** 共 7 台 300 mm 機型，支援同步剖面（`x–y`）與上視（`x–z`）流場求解、7 區 RTP PID、Helios® XP 雙面 DTEC 與 Ripple™ 主動放射率補償／MBC、SCREEN LA-3000-F 兩段式預熱＋毫秒氙氣閃光 1D 深度熱模型、Veeco LSA101® 開放常壓純單光束 Rofin CO₂ 10.6 µm 布魯斯特角 1D 深度熱模型（含雙迴路 L1/L2 PID 與 4 層加熱吸盤／水冷 Skirt 500／Lift Pins 700）、1D 深度解析毫秒雷射熱傳導與 Raster Scan、Pyra 雙區電阻加熱盤熱模型、真實切向旋流（`u_θ`）與無下腔吹掃的封閉下腔、統一物理時間軸、34 組原廠專利／製程配方、自訂多步驟 Recipe 編輯器與 RCA 異常／故障注入分析。

👉 **線上直接開啟模擬器**：https://chunhao-kang.github.io/amat-rtp-cfd-simulator/

## 本機啟動方式

1. **透過本機伺服器啟動（推薦）**：
   ```bash
   chmod +x start.sh
   ./start.sh
   ```
   隨後於瀏覽器開啟 `http://127.0.0.1:8765/`。
2. **直接開啟**：直接以 Chrome / Safari / Edge 開啟 `index.html` 亦可運行。
3. **離線單檔**：直接以瀏覽器開啟 `dist/RTA_CFD_Simulator.html`，已內嵌 CSS、全部 JS 與 4 張原廠機台照片，不需伺服器即可離線使用。

## 支援 300 mm 腔體架構與機台圖庫切換介面

側欄「1. 腔體幾何 · Geometry」採 **目前機台小卡（Active Tool Card）＋彈出式機台圖庫（Tool Gallery Modal，緊湊 4×2 格線一頁無捲軸呈現 7 台機型）** 設計，點擊小卡、「切換機台」按鈕或頂部平台標籤（`#platformBadge`）即可開啟機台圖庫，支援篩選標籤列（`全部`，以及由 `CHAMBERS` 自動產生之類別 `RTP` / `DSA` / `Anneal` / `FLA` / `LSA`、廠牌 `AMAT` / `Mattson` / `SCREEN` / `Veeco` 與加熱／壓力架構標籤 `背照`、`正照`、`雙面線性燈`、`氙氣閃光燈`、`CO₂ 10.6µm`、`雷射掃描`、`電阻加熱`、`常壓`、`開放常壓`、`真空`、`微減壓`），點擊機台卡片即可直接切換腔體幾何、預設配方與熱模型設定（支援點擊背景或按 `Esc` 關閉）。

* **資料驅動擴充架構（`js/constants.js`）**：圖庫內容、類別與架構篩選標籤完全由 `CHAMBERS` 中繼資料（`vendor`、`category`、`heatingTag`、`pressureTag`、`image`、`shortSpecs`、`summary`）動態生成；未來新增機台與圖片路徑至 `CHAMBERS` 即可自動顯示於圖庫，且會自動去重以排除相容別名（如 `mozart_300`）。
* **原廠機台照片路徑（`assets/tools/`）**：
  * Vantage® Vulcan®：`assets/tools/vulcan.jpg`
  * Radiance®：`assets/tools/radiance.jpg`
  * Vantage® Astra™ DSA：`assets/tools/astra_dsa.jpg`
  * Producer® Pyra® Anneal (Gershwin)：`assets/tools/producer_pyra.jpg`
  * Mattson Helios® XP：`assets/tools/mattson_helios.jpg`
  * SCREEN LA-3000-F：`assets/tools/screen_la3000.jpg`（圖庫採用 SCREEN LA 系列 LA-3100 官方產品主圖；LA-3000-F 原廠圖 URL 未公開）
  * Veeco LSA101®：`assets/tools/veeco_lsa101.jpg`
  * 圖片載入失敗時皆具備 `onerror` 優雅降級佔位圖。

| 腔體構型 | 操作壓力區間 | 加熱、支撐結構與測溫架構 | 進／排氣、Gas Insert 與傳片閥 | MWBC 套件 (`US9449858B2`) |
| :--- | :---: | :--- | :--- | :--- |
| **Vantage® Vulcan® (300 mm 常壓背照內嵌式)** | `700 – 800 Torr`（預設 `760 Torr`） | 下置內嵌式蜂巢燈頭（`106`）＋完整無穿孔下石英窗（`114`）與 3 支固定式石英頂針（`144`；固定式石英頂針立於下石英窗上方，晶圓交接靠旋轉支撐總成／磁浮轉子升降完成）置於**四層旋轉支撐結構**內徑中央——由下而上依序為 **Rotor（寬環磁浮轉子）→ Support Cylinder（旋轉石英支撐筒）→ Support Ring（階梯式外延支撐環，承載 Uni Ring 並向外延伸覆蓋整個外側區域至距腔壁 `3.0 mm` 旋轉間隙，無固定式外側遮板，且具向下遮光肩部套於支撐筒外緣）→ Uni Ring（均勻環，內側 `2.0 mm` 承載台階托住晶圓且上表面與晶圓齊平）**；上置全寬平齊水冷反射急冷板（`180`）含 7 點上視光管高溫計（`P1–P7`）與 **2 孔微量 He 急冷（`50–500 sccm`）**（參考 `US7414224B2`、`US6280183B1`、`US10128144B2`、`US8939760B2`、`US8980767B2`） | 左側多孔 Gas Insert（固定 30 孔、Ø1.0 mm、單端進氣）＋ L-Motion 獨立傳片閥箱（SVB）；右側對向 `Port 166` 接常壓節流閥；實機無下腔吹掃（Low Purge），下腔底面封閉 | 全寬平齊透明石英反射防護蓋板（`28`）＋陶瓷支撐柱間隙（`33/44`）＋背面介電反射膜（`35`）（**無 MWBC 排氣 Liner**） |
| **Radiance® (300 mm 真空正照式 · v78)** | `1 – 900 Torr`（主力 `4 – 100 Torr`） | 依 **`US10845249B2` FIG. 1** 繪製：上方 **高聳水冷蜂巢燈頭陣列（310/311/313/314）**＋水冷上石英窗（312）；下方 **凸起中央水冷反射台座與鍍鎳反射板（330/335）** 形成緊湊 **~5 mm 晶圓—反射板間距**（專利範圍 3–9 mm），並貫穿 7 點下視光管高溫計（`P1–P7`, 334）與 3×120° 頂針套筒；外側環形深槽（18 mm）容納 **單片階梯式 Edge Ring**、旋轉石英支撐筒、同心 **Rotor Cover** 與磁浮轉子（參考 `US10845249B2`、`US6897131B2`、`US6280183B1`、`US10128144B2`、`US5226632A`） | 左側多孔 Gas Insert（固定 30 孔、Ø1.0 mm、單端進氣）＋ Centura 45° 斜向閥座與波紋管推桿；右側 `Port 32` 下接 PCV 84 蝶閥與乾式真空幫浦；實機無下腔吹掃（Low Purge），下腔底面封閉 | 不適用；反射板直接對向晶圓背面，形成 **5 mm 反射腔** |
| **Vantage® Astra™ DSA (300 mm 毫秒雷射退火 · v79)** | 差壓控壓：環境大氣壓 `740 – 780 Torr`（預設 `760.0 Torr`）＋正壓差壓 `0.0 – +10.0 Torr`（預設 `+2.0 Torr`）→ 絕對腔壓 `762.0 Torr` | **腔外移動式 Gantry 垂直雷射掃描**：雷射光學頭位於頂部完整連續大寬度 **Quartz Window（316 mm，半寬 158 mm，覆蓋整個 300 mm 晶圓掃描寬度）** 正上方之腔體外部，由可移動 Gantry 在固定高度水平移動，連續波二極體線光束始終 **90° 垂直**穿透石英窗照射晶圓（`<1 ms` Dwell）；300 mm 晶圓平放並由 **Heated Vacuum Chuck（100–500°C 預熱、內嵌加熱元素、頂面真空吸附溝槽與抽氣通道，`Chuck Vac: ON (Clamped)`）** 均勻背面真空吸附於 **X-Y Scanning Stage** 上（`0 RPM` 不旋轉，無 Rotor / 支撐環 / 7 區燈頭 / 高溫計）；剖面中 Chuck 左右兩側與 Vacuum Chuck 頂面齊平為實體金屬腔底（無左右下凹槽死角）（參考 `US7494272B2`、Sharma et al. 2018、`US20230411183A1`；未公開細部尺寸與背面接觸熱導 $h_c$ 為文獻／工程可調參數） | **右側（門的對面，3 點鐘方向）主製程進氣（Gas Inlet）→ 左側 Door 端（傳片門側，9 點鐘方向）排氣（Door-side Exhaust）＋出口端多孔整流 Exhaust Insert**，平滑出口流速分佈並抑制邊角回流渦流，形成乾淨的右進左排層流場；**沒有 Shield Exhaust**，無上下兩層遮罩圓周進氣與外周對稱排氣；頂部由完整連續大寬度 Quartz Window 氣密封頂 | 不適用（自動隱藏） |
| **Producer® Pyra® Anneal (Gershwin, 300 mm MOL/BEOL 低中溫退火 · v93)** | 減壓 / 常壓：`18 – 760 Torr`（預設 `530 Torr`） | **Producer® Twin Chamber® (GT3) 完整 Twin Site：雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓**；每站各自配備下置 **雙區電阻式陶瓷加熱盤（Dual-Zone Resistive Heater Pedestal）**，分內區（`Inner Coil, r = 0–95 mm`）與外區（`Outer Coil, r = 95–155 mm`）獨立電阻加熱與中心陶瓷支撐軸（Pedestal Stem）；搭配 **Vacuum Chuck** 吸附固定（`0 RPM` 不旋轉）與雙站同步 **3×120° Lift Pins**（穿過加熱盤導孔升降）（參考 AMAT 公開產品頁與 `US20260028689A1`；未公開細部尺寸為文獻／工程可調參數，非實測機台尺寸） | 上方共用進氣總管（Common Gas Delivery）50%/50% 分流至 Site A 與 Site B 雙組頂部 **Matte Showerhead（Ø316 mm，工程可調參數）** 均勻垂直向下進氣（兩站晶圓上方皆 $v < 0$）；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管（各別位於 Heater 內側下方）於腔底下方 Y 形匯流後 **共用單一 PCV 蝶閥控壓排出至乾泵（Site A + Site B 排氣管匯流 → 共用單一 PCV → Pump）**；雙傳片口（Dual Slit Valves）位於正面，左右剖面外牆對稱無側邊傳片口（無 Gas Insert、無雙層 Emissive Liner） | 不適用（自動隱藏） |
| **Mattson Helios® XP (300 mm 雙面線性鹵素燈常壓 RTP · v90)** | 常壓 ATM：`740 – 780 Torr`（預設 `760 Torr`、`O₂ < 1 ppm`） | 依實機確認之 **`WO2009109896A1`（Fig. 1–6）** 與 **`US6752625B1`（6×60° 分片薄型 SiC 環）** 結構繪製：**上下單層、同方向平行排列線性鹵素燈陣列（上燈 18 與下燈 19）＋冷卻反射罩**（`200–1300°C`、`5–250 °C/s`）包覆**薄型透明石英反應腔（Upper / Lower Quartz Walls 6/7）**；上方配置 **開口環形 Collar Ring（38）＋多孔石英分氣板 / Liner Plate（36，中心多孔陣列 42/44＋外圈實心環緣 46）＋折彎壓扁矩形出口 TGF 進氣管（40/50/52/54，偏心斜插進入缺口 48 導入上氣室）**；下方 **Lower Quartz (7)** 正中央上方不貫穿中心軸承盲孔／凹座，內置 **Cage / Ball 軸承**承載 **Ø~10 mm Wafer Tray 中心軸心（32）**旋轉，下石英壁底面保持完整氣密；向上同步帶動透明石英 **Wafer Tray（22，預設 `90 rpm`）＋短支撐針（29/30）** 承載 300 mm 晶圓（2）；外圍採 **6 片各 60° 薄型 SiC Guide Ring / HotShield™**（`US6752625B1`，薄片與晶圓同級厚度、內緣以非接觸微間隙微幅覆蓋晶圓最外緣、薄片下方完全空開保留開放流道；重疊寬度與間隙採示意／離散化設定，**下方支撐結構未揭露，採懸空示意不臆測繪製**，不套用 AMAT Edge Ring / Uni Ring / 三頂針升降）；以 **DTEC 上／下燈功率比（預設 50%/50%）** 與 **Ripple™ Pyrometer（Wafer Pyro + Lamp Pyro，安裝位置未揭露）主動放射率補償＋MBC** 控溫 | 依實機確認之 **`WO2009109896A1`（Fig. 1–6）** 與 STEAG/AST 路線：約 **82%** 常壓主製程氣流經右側 **多層分區多孔石英側進氣板（26/60/61，上中下分區 66/67/68）** 水平掃過晶圓與托盤上下流道；另約 **18%** 經折彎壓扁 **TGF 管（40）** 導入上氣室均壓後，穿透 **多孔石英分氣板（36）** 中心孔陣（42/44）垂直均勻下吹晶圓表面，匯流後由左側 **門端（14）常壓背壓控制** 排出 | 不適用（自動隱藏） |
| **SCREEN LA-3000-F (300 mm 氙氣閃光燈退火 FLA · v71)** | 常壓低氧 N₂：`740 – 780 Torr`（預設 `760 Torr`；量產機腔壓與氣體流量未揭露，依 `US8229290B2` 採常壓低氧 N₂ 建模） | 兩段式加熱：**上方氙氣閃光燈陣列（Xenon Flash Lamp Array）＋鏡面反射板（Reflector）＋上方透明石英腔窗（Upper Quartz Window）** 觸發 `0.5–10 ms` 毫秒高能閃光（Single / Long / Soak Pulse），將表層瞬時加熱至 `850–1200°C` 後靠本體自淬冷；**下方輔助預熱（Assist Heating，200–600°C）** 預設繪製下方鹵素燈＋石英 Susceptor 與支撐針（`0 RPM` 靜止晶圓，不旋轉、無 AMAT 三頂針；早期 2003 報導與 `US7381928B2` 為加熱盤，實機配置待確認）；實機測溫配置未揭露（專利參考 `US20050063448A1` / `US20180337076A1`） | 依 **SCREEN `US8229290B2`** 建模：左側壁進氣緩衝區（Inlet Buffer）＋多孔供氣孔導入低氧 N₂ → 水平掃過晶圓表面與上方石英窗之間 → 右側對側常壓排氣口排出（非真空腔）；左側壁標示晶圓傳送閘閥（Gate Valve） | 不適用（自動隱藏） |
| **Veeco LSA101® (300 mm 開放式常壓純單光束 CO₂ 10.6 µm LSA · v89)** | Open ATM (`~760 Torr`) 虛線開放常壓邊界 | **純單光束 Rofin CO₂ 10.6 µm（無 Dual-Beam；實機 `7.6 mm × 60 µm` 線光束，79 道 Line-Arc-Line 弧形掃描軌跡，Step = `3.8 mm`、50% Overlap / 2X，`US8314360B2`）**：左側外部獨立光學模組框（`US8014427B1` FIG. 1A/1C：`Rofin CO₂ (20) → FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL`）於右牆出口處由 **`Turning Mirror (34)`** 轉成精準 **`74.5°` p 偏振布魯斯特角**斜向射出，並由 **`Turning Mirror (34)`** 上之弱繞射光柵 **`Grating (36G)` → 窄頻濾波片 `Filter (61)` → `HgCdTe (60)` 沿模組內構成內迴路 L1（`US8691598B1` FIG. 1）**；晶圓正上方對稱置中懸掛**太空梭狀梯形開放式 `Spaceship Sensor Head`**（`Open ATM Sensor · 開放式量測上座`），左側斜邊進光窗讓 `74.5°` CO₂ 雷射斜穿本體並由底部出光口聚焦至晶圓 `Line Image`、正中央搭載 **CMOS**（`US7767927B2`）垂直俯瞰、右側斜邊（雷射入射對面）搭載 **PMT**（光電倍增管）以 `65°–75°` 對側收光並銜接右側 **`P-polarizer → Relay Lens → Fiber Bundle → Emission Detector (10 kHz)` → `E/T Logic (120)` → `LPF (130)` → `PID`** 構成 **外迴路 L2（`US7744274B1` / `US8691598B1`）** 雙迴路抑噪控溫（`~±10°C`）；晶圓下方為 **4 層加熱 Chuck（`US7731798B2` FIG. 2：`Top Plate / Heater Module ~400–450°C / Insulator / Cooling Plate`）**、左右對稱 **`Lift Pins (700)`**（FIG. 7C 退火縮回狀態，穿過 Cooling Plate 孔位 `720`，頂端內伸小唇 `717` 收於 Top Plate 凹槽）與晶圓外緣 **雙層水冷 `Water-Cooled Skirt (500)`**（**Lower Skirt** 緊鄰晶圓外緣且上表面與晶圓完全齊平、向外延伸為寬平板水冷環；**Upper Skirt** 位於外圍上層呈階梯狀且略高於晶圓），搭載於 **`XY Scanning Stage (25–1000 mm/s)`**（`0.2–40 ms` 駐留、峰溫至 `1350°C`、`0 RPM`） | **開放式常壓周圍氣氛（Open ATM Boundary, ~760 Torr）受 4 層加熱 Chuck 浮力自然對流與 XY 平台掃描帶動**；上方配置對稱置中之太空梭狀梯形開放式 Spaceship 量測上座（左雷射斜穿本體／中 CMOS 垂直／右 PMT 65°–75° 對側收光），無密封腔體、無真空泵、無節流閥、無 LSA201 微腔與無主動氣簾 | 不適用（自動隱藏） |

## 物理與數值求解模型

### 1. 輻射熱平衡、7 點光管高溫計與多區 PID 閉迴路（`js/thermalModel.js`）
* **v93 更新重點（Producer Pyra 中央腔壁局部連通通道由 Heater 本體高度 `j = 26..39` 上移至 Heater／晶圓上方製程間隙 `j = 46..59`；其餘結構與 v92 相同）**：
  * **Side View 局部連通通道上移至 Heater／晶圓上方製程間隙（`js/solver.js`、`js/renderer.js`）**：依實際幾何（`ny = 74`、Heater `j = 25..40`、晶圓 `j = 41..43`、Showerhead `j = 67..73`）從 `jWaferTop` 與 `jShowerBot` 推導 `jPassBot = Math.max(jWaferTop + 3, jPedTop + 4) = 46`、`jPassTop = Math.min(jShowerBot - 3, jPassBot + 13) = 59`（維持 14 格，與晶圓頂面及 Showerhead 底面各保留隔牆）；中央 `i = 250..263` 僅 `j = 46..59` 為 `CELL_FLUID`，`j = 0..45` 與 `j = 60..73` 為 `CELL_WALL`；側視上下段斜線實體腔壁、通道留白、流線種子與向量判斷同步移位，並將完整「**Heater 上方局部連通通道 / Passage**」與「**中央腔壁**」標註移至通道下方長段中央腔壁區域並以引線指向上方通道（零重疊、不遮擋流場、懸停回報同步更新）。
  * **Top View 窄通道幾何維持 v92 不動＋標註與全站文案同步（`js/topRenderer.js`、`js/topSolver.js`、`js/constants.js`、`index.html`、`README.md`）**：保留 `js/topSolver.js` 網格幾何完全不變，僅同步更新上視懸停名稱與多行引線標註為「**Heater 上方局部連通通道（Inter-Site Passage）**」；保留無 Emissive Liner、底部雙支 Heater 內側下排氣管 Y 形匯流至單一共用 PCV 與 Pyra 上排第 4 格 KPI「氣體對流熱通量 1σ」，其餘 6 台完全不變。
* **v92 更新重點（Producer Pyra 恢復中央實體腔壁 Common Chamber Wall，並保留局部連通通道 Inter-Site Passage；Top View 改回雙圓腔＋中央隔牆＋窄連通通道；底部 Y 形匯流與單一共用 PCV 維持 v91；Pyra 上排第 4 格 KPI 標題改為「氣體對流熱通量 1σ」；其餘 6 台 30 組預設完全零差異）**：
  * **Side View 恢復中央實體腔壁 Common Chamber Wall＋局部連通通道（`js/solver.js`、`js/renderer.js`）**：修正 v91 將中央上下全開的過頭改動，將 `i = 250..263` 恢復為實體 `CELL_WALL`（上段 `j = 40..73` 區隔 Site A 與 Site B 上方 Showerhead 製程區、下段 `j = 0..25` 區隔下腔底側），僅於與加熱盤高度相當之下腔側邊 **`j = 26..39`**（14 格，約佔腔高 `18.9%`）保留局部連通通道 `CELL_FLUID`（兩側水平面維持可流通，實體牆段維持固體面；保留 Site A `i = 217..236` 與 Site B `i = 277..296` 底部排氣口，不加中央排氣口亦不重加雙層 Emissive Liner）；側視繪製上下兩段斜線實體牆並於通道處留白顯示流場／向量／流線，流線種子與追蹤改為僅經由局部通道互通，加註無重疊「**連通通道 / Passage**」與「**中央腔壁**」標示，懸停探針分別回報「**中央腔壁 (Common Chamber Wall)**」與「**連通通道 / Inter-Site Passage**」。
  * **Top View 改回雙圓腔＋中央實體隔牆＋窄連通通道（`js/topSolver.js`、`js/topRenderer.js`）**：取消 v91 寬口大通鋪（`0.56`），將正中央窄連通通道縮窄至 `bridgeHalfZ = rFluidMaxPyra * 0.18`（通道全高 `75.2 mm`、離散為 8 格 `80 mm`，約佔圓腔直徑 `18.0%`），其餘中央區域恢復 `TOP_WALL`，上視繪製上下兩段斜線中央實體隔牆與兩個清晰獨立圓腔以窄通道相連之輪廓，保留 Site A 3 點鐘與 Site B 9 點鐘之 Heater 內側下方排氣 sink。
  * **底部排氣維持 v91＋補齊 Pyra 上排第 4 格 KPI 標題（`js/app.js`、`js/constants.js`）**：完整保留底部雙支 Heater 內側下方排氣管、腔底下方 Y 形集管匯流與單一共用 PCV 蝶閥；於 `updateTelemetry()` 補入 `isPyraNow = isPyraChamber()` 至 `isConvFluxClarified`，讓 Pyra 上排第 4 格 KPI 標題同步顯示「**氣體對流熱通量 1σ**」；同步更新全站 Pyra 文案並升版至 `v92`，其餘 6 台 30 組預設完全零差異。
* **v91 更新重點（註：v91 移除中央隔牆成上下全開之改動已於 v92 修正為中央實體腔壁 Common Chamber Wall＋局部連通通道 Inter-Site Passage；底部兩支排氣管 Y 形匯流共用單一 PCV 蝶閥完整保留；其餘 6 台 30 組預設完全零差異）**：
  * **移除中央封死實體隔牆，改為左右連通共享腔體空間（`js/solver.js`、`js/renderer.js`、`js/topSolver.js`、`js/topRenderer.js`）**：Side View 求解器將中央 `i = 250..263`、全高 `j = 0..ny-1` 恢復為開放流體格 `CELL_FLUID` 與內部可流通面（維持 Site A `i = 217..236` 與 Site B `i = 277..296` 的 `j = 0` 底部排氣口，不重加中央排氣口亦不重加雙層 Emissive Liner），Side View 繪圖移除中央斜線實體隔牆並允許流線／向量自由穿越中央連通區；Top View 求解器於兩圓腔間建立 `TOP_FLUID` 中央連通通道（保留 Site A 3 點鐘與 Site B 9 點鐘之 Heater 內側下方排氣 sink），Top View 繪圖移除斜線隔牆並改繪平滑連續的雙腔連通外輪廓與連通區流場 clip，懸停探針名稱同步更新為「**Site A 與 Site B 中央連通共享腔體空間**」。
  * **底部兩支排氣管於腔底下方匯流並共用單一 PCV 蝶閥（`js/renderer.js`、`js/topRenderer.js`、`js/app.js`、`js/constants.js`）**：移除 Site A 與 Site B 各自 drop-leg 內的兩顆獨立 PCV，保留兩支自 Heater 內側下方排出的獨立垂直排氣管（管內僅繪製向下紫色流向箭頭），於腔底下方透過乾淨的 Y 形集管（Manifold）向正中央匯流為單一主排氣管，僅於匯流後主管中繪製 **一顆共用橘紅色 PCV 蝶閥** 並以向下箭頭排出至乾泵；全站標註統一同步為「**Site A + Site B 排氣管匯流 → 共用單一 PCV (xx%) → Pump**」，其餘 6 台 30 組預設完全零差異。
* **v90 更新重點（Mattson Helios® XP 移除薄型 SiC Guide Ring 下方的石英支撐結構，改為懸空示意，「下方支撐結構未揭露，採懸空示意不臆測繪製」；求解器同步移除對應固體格；其餘 6 台 30 組預設完全零差異）**：
  * **Side View 懸空示意與圖例整理（`js/renderer.js`）**：完全移除薄型 SiC Guide Ring / HotShield™ 下方不符 300 mm Helios® XP 實機之靜止石英支撐結構（原 v88 之 32/30/31 繪圖、引線標註與右側圖例列），僅保留左右兩側與晶圓同級厚度之 **6×60° 薄型 SiC Guide Ring / HotShield™** 乾淨懸空於晶圓最外緣上方、下方完全空開；完整保留 Lower Quartz (7)、Wafer Tray (22)、短支撐針 (29/30)、中心軸承與中心軸心 (32)，並於底部圖說、側欄說明與文件明確加註「**下方支撐結構未揭露，採懸空示意不臆測繪製**」。
  * **求解器清理與開放流道恢復（`js/solver.js`）**：完全移除 v88 新增之石英支撐固體遮罩（`6b` 區段與相關幾何索引）及 `CELL_HELIOS_QUARTZ_SUPPORT`，保留薄型 SiC 環 `CELL_HELIOS_HOTSHIELD`（`j = 39..40`），使薄片下方原本被石英支撐佔據之網格恢復為乾淨暢通的開放流體格，4 組 Helios 預設配方數值不變且穩定收斂（0 NaN）；Top View（`js/topRenderer.js`）完整保留 6 片各 60° 拼接薄型 SiC 環與 6 條接縫；其餘 6 台 30 組預設（含 v89 Veeco LSA101®）完全零差異。
* **v89 更新重點（Veeco LSA101® 實機光束尺寸 `7.6 mm × 60 µm` 全面校準、Dwell = `60 µm / vₓ` 掃速對齊，以及 Fig. 1(b) Top View 左右並排雙欄新增 `79-Scan Line-Arc-Line` 弧形掃描軌跡圖 `US8314360B2`；其餘 6 台 30 組預設完全零差異）**：
  * **光束尺寸修正為 `7.6 mm × 60 µm`（`js/lsaThermalModel.js`、`js/constants.js`、`js/renderer.js`、`index.html`）**：將 `DEFAULT_CONFIG.beamWidthUm` 由 `100.0` 校準為 `60.0 µm`（`clamp 30–200 µm`）、`DEFAULT_CONFIG.beamLengthMm` 由 `26.0` 校準為 `7.6 mm`（`clamp 4–45 mm`），並於 `getState()` 持續回傳 `beamLengthMm`。保持 1D 深度瞬態熱傳導求解公式完全不變，使預設 `0.40 ms` USJ 配方精準維持 `400→1308.4°C` 與 `15.44 J/cm² abs`。
  * **Dwell 與掃速嚴格對齊（`Dwell = 60 µm / vₓ`）**：4 組 Veeco LSA101® 預設配方（`lsa_usj_single`、`lsa_ultrashort_200us`、`lsa_nisi_contact`、`lsa_millisecond_soak`）之掃描速度全面對齊為 **`150 / 300 / 60 / 12 mm/s`**，同步更新 `js/constants.js`、`index.html`、`js/renderer.js`、`js/topRenderer.js` 與文件表格。
  * **Fig. 1(b) Top View 左右並排雙欄（不壓縮高度）與 79-Scan Line-Arc-Line 弧形軌跡圖（`js/topRenderer.js`，`US8314360B2` Fig. 4 / 10 / 11）**：左欄完整保留開放式常壓 CFD Top View（線光束視覺長度同步更新為 `7.6 mm`）；右欄新增獨立工程示意圖，繪製 300 mm 晶圓與 6 點鐘 Notch、Edge Exclusion 環（`w_E = 2.5 mm`）、全部 79 道帶曲率半徑 `R_arc = R − w_E` 之 Line-Arc-Line 水平左右擺動弧形路徑與晶圓外 U-turn 折返群（高密度防糊）、依模擬時間平滑高亮當前道次與移動中 `7.6 mm` 線光束及晶圓外 U-turn 折返、切線進出安全極角 `θ_C` 標示（防迎光側 Edge Burn），以及右下角 **`局部放大 · 50% Overlap (2X)`**（標註 `L = 7.6 mm` 與 `Step = 3.8 mm`）。
* **v88 更新重點（Mattson Helios® XP 依 `US6752625B1` 升級 6 片各 60° 薄型 SiC Guide Ring / HotShield™；註：v88 曾繪製之下方石英支撐結構 32/30/31 與對應固體格已於 v90 移除，改採懸空示意不臆測繪製；其餘 6 台 30 組預設完全零差異）**：
  * **6 片各 60° 薄型 SiC Guide Ring / HotShield™（`js/renderer.js`、`js/topRenderer.js`、`js/solver.js`）**：移除 v85 側視圖中向下延伸的厚實倒 L 形塊體，改繪與晶圓同級厚度（2 個垂直格）之薄型 SiC 環片，保留內緣以非接觸微間隙覆蓋晶圓最外緣約 7 mm，薄片下方空開為真實開放流道；上視圖重繪為 **6 片各 60° 拼接薄環（6 Segments，接縫位於 `0°/60°/120°/180°/240°/300°`）** 並標註 **`6-Segment Thin SiC Guide Ring (6×60°)`**。
  * **（已於 v90 移除）下方石英支撐與對應固體格**：v88 原參考早期專利圖面繪製之下方石英支撐及對應固體格，經檢視確認與 300 mm Helios® XP 實機不符且公開資料未揭露真實構型，已於 **v90** 完整移除，薄型 SiC 環改為乾淨懸空示意並將下方全數恢復為開放流體格。
* **v87 更新重點（AMAT Producer® Pyra® / Gershwin 實機結構修正：移除不存在之雙層 Emissive Liner，並將單一 Center Common Exhaust 改為雙站各別於 Heater 內側下方排氣；註：v87 原設之中央實體隔牆與兩顆獨立 PCV 已於 v91 依實機修正為中央連通共享腔體與下方匯流共用單一 PCV；其餘 6 台 30 組預設完全零差異）**：
  * **徹底移除雙層 Emissive Liner（`js/solver.js`、`js/renderer.js`、`js/topRenderer.js`、`js/constants.js`、`js/pyraThermalModel.js`）**：依實機確認移除側視圖左右橘／灰雙立板與上視圖雙層 liner 環，同步自側視流場網格中移除全部 `CELL_PYRA_LINER` 固體格恢復為流體域，移除側視圖例項目並更新全站文案（保留熱模型既有數值係數與配方溫度不變）。
  * **改為雙站各別於 Heater 內側下方排氣（`js/solver.js`、`js/renderer.js`、`js/topSolver.js`、`js/topRenderer.js`、`js/app.js`）**：移除夾在 Site A 與 Site B 正中央的單一垂直 Center Common Exhaust 通道、中央共用排氣橋與向上 tap duct，於 Site A（左站）Heater 內側（右側、靠中心側）下方與 Site B（右站）Heater 內側（左側、靠中心側）下方各自設置左右對稱之腔底排氣口（側視 `j = 0` 出口；上視 Site A 3 點鐘內側與 Site B 9 點鐘內側排氣 sink；v87 原繪之中央實體隔牆與雙顆獨立 PCV 已於 **v91** 進一步修正為中央連通共享腔體與下方匯流共用單一 PCV）；其餘 6 台 30 組預設完全零差異。
* **v86 更新重點（Veeco LSA101® 實機外型與內部三向配置改版：置中太空梭梯形 Spaceship＋左雷射斜穿本體／中 CMOS 垂直／右 PMT 對側收光；Turning Mirror (34) 與 Grating (36G) 回到左側光學模組出口；其餘 6 台 30 組預設完全零差異）**：
  * **置中太空梭狀梯形 Spaceship Sensor Head（`js/renderer.js`）**：移除 v84 偏左細長扁六角橫條，改繪對稱置中於晶圓 `Line Image` 正上方（`shipCx = focalX`）之上窄下寬太空梭狀（Space Shuttle）梯形金屬感測器上座（高度約為底寬 `0.35–0.42` 倍、中寬 `0.47–0.56` 倍，具立體金屬斜面、半透明外殼與懸掛支撐桿），清楚標示 **`Spaceship Sensor Head`** 與 **`Open ATM Sensor · 開放式量測上座`**。
  * **Turning Mirror (34) 與 Grating (36G) 回到左側光學模組出口＋74.5° 紅光束斜穿 Spaceship 本體（`js/renderer.js`）**：將 `Turning Mirror (34)` 與弱繞射光柵 `Grating (36G)` 移回左側獨立光學模組右牆出口處，由 `Rofin CO₂ (20) → FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL` 進入後直接轉成精準 **74.5°** Brewster 角斜向出射；內迴路 L1（`Grating (36G) → Filter (61) → HgCdTe (60) → Rofin CO₂ (20) PID`）於光學模組內垂直向下無交叉回授。斜射紅色 CO₂ 雷射經清楚可見之開放空氣外部段後，穿入 Spaceship 左側斜邊進光窗、沿內部光學通道可見穿透本體，再自底部出光口共線直達晶圓 `Line Image`（單視角與雙視角皆嚴格維持 `74.5°`）。
  * **Spaceship 內部左／中／右對稱三向元件配置（`js/renderer.js`）**：左側斜邊為 `74.5°` CO₂ 雷射斜穿通道（進光窗＋底部出光口）；正中央裝設 **CMOS**（`US7767927B2`）光學鏡筒與垂直向下紫色視角虛線直指 `Line Image`；右側斜邊（雷射入射正對面）裝設 **PMT**（光電倍增管），位於與左側雷射對稱之 `65°–75°` 收光軸上，由底部收光窗收光並經右側斜邊窗口連續銜接右側既有 `P-polarizer → Relay Lens → Fiber Bundle → Emission Detector (10 kHz · L2) → E/T Logic (120) → LPF (130) → PID` 外迴路 L2；完整保留既有雙層水冷 Skirt (500)、縮回 Lift Pins (700)、4 層加熱 Chuck、上方雙虛線錯開與 Top View，同步更新 `js/constants.js`、`index.html` 與 `README.md` 說明文案。
* **v85 更新重點（Mattson Helios® XP 兩項實機結構修正：Guide Ring / HotShield™ 內緣上唇覆蓋晶圓最外緣＋上下單層同方向平行線性鹵素燈 18/19；其餘 6 台 30 組預設完全零差異）**：
  * **Guide Ring / HotShield™ 階梯遮蔽覆蓋晶圓外緣（`js/solver.js`、`js/renderer.js`、`js/topRenderer.js`、`js/topSolver.js`、`js/constants.js`）**：
    * **Side View 與流場固體邊界**：徹底消除原本晶圓與環之間的直立貫穿空隙，改繪左右對稱階梯形剖面——主體外環緊貼晶圓外側面，內緣上唇向內伸出覆蓋晶圓最外緣上方，並於晶圓上表面與上唇底面之間保留清楚的非接觸水平微間隙（`js/solver.js` 同步於 `mattson_helios_300` 分支填實直立空隙並建立上唇固體，上唇與晶圓間保留 1 層流體格，繪圖與求解器共用匯出索引，重疊寬度與間隙為示意／離散化設定，不碰觸上方 Liner Plate）；畫布新增無重疊引線標註並將圖例統一為 **`Guide Ring / HotShield™`**。
    * **Top View**：調整繪製順序讓 **`Guide Ring / HotShield™`** 位於 300 mm 晶圓上方，內緣半徑小於晶圓半徑（`R < 150 mm`）清楚呈現覆蓋晶圓最外緣的層疊效果（輔以極淡虛線標示下方被覆蓋的晶圓外緣），並統一標註為 **`Guide Ring / HotShield™`**；`js/topSolver.js` 僅於 Helios 分支同步更新俯視區域判定。
  * **上下單層同方向平行線性鹵素燈管（依實機與 `WO2009109896A1` FIG. 1 確認）**：
    * **Side View（`js/renderer.js`）**：將上方燈陣列由原本錯誤的雙層橫管改為與下方燈陣列同方向、等大且等距排列之**單層圓形燈管端面**（上燈 18 與下燈 19 皆為單排等距圓形端面，保留反射板與 Ripple™ Pyrometer 視線；不更動熱模型物理參數與燈箱固體邊界）。
    * **Top View 與全站文案（`js/topRenderer.js`、`js/constants.js`、`index.html`、`README.md`）**：移除舊版「上下燈管上視正交 90° 假設」之交叉線與所有正交假設註記，改繪上下同方向平行垂直線性燈陣列（上燈實線黃、下燈錯位虛線橘）以與側視圓形端面 100% 幾何一致，並保留既有 v78 Lower Quartz (7) 不貫穿中心盲孔軸承座。
* **v84 更新重點（Veeco LSA101® 兩項實機結構修正：CO₂ 雷射直接穿過 Spaceship 本體並由其內 Turning Mirror (34) 轉向出光 + 雙層水冷 Skirt 下齊平上略高；其餘 6 台 30 組預設完全零差異）**：
  * **CO₂ 雷射直接穿過 Spaceship 本體（`js/renderer.js`）**：左側外部獨立光學模組移除重複的 `Turning Mirror (34)` 與 `Grating (36G)`，經 `Rofin CO₂ (20) → FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL` 後水平出射並直接穿入開放式 **Spaceship Sensor Head** 左側入口；Spaceship 採半透明／剖視機殼將 **`Turning Mirror (34)`** 與弱繞射光柵 **`Grating (36G)`** 整合於左側光學腔內，內部水平入射、轉向鏡與下方出光口皆清晰可見，經轉向後由下方出光口以精準 **74.5°**（`74.0°–75.5°`）Brewster 角斜射至晶圓 `Line Image`；內迴路 L1 由 `Grating (36G)` 沿主光束下方無交叉回授至左側光學模組內之 `Filter (61) → HgCdTe (60) → Rofin CO₂ (20) PID`；Spaceship 同時搭載向下 **CMOS**（`US7767927B2`）與 **PMT** 視角線垂直俯瞰 `Line Image`，完全不遮擋右側 `65°–75°` 收光光錐與外迴路 L2，並維持上方 `Outer Loop L2` 與 `Open ATM Boundary` 雙虛線錯開。
  * **雙層水冷 Skirt 尺寸與高度修正（`js/renderer.js`、`js/topRenderer.js`）**：側視圖徹底移除懸空藍色小塊與外側直立支柱，改繪左右對稱、位於晶圓平面高度的平坦階梯環雙層水冷 **Skirt (500)**——內圈 **Lower Skirt** 緊鄰晶圓外緣（留極小熱膨脹微隙）、上表面與晶圓完全齊平、厚度接近晶圓並向外延伸為寬平板水冷環；外圍上層 **Upper Skirt** 呈明顯低矮階梯狀且僅略高於晶圓（絕不遮擋左右光路），與對稱縮回之 **Lift Pins (700)** 及 4 層 Chuck 零衝突；上視圖同步調整為寬平板環比例，以不同藍色深淺與分界圓清楚區分內圈 **Lower Skirt** 與外圈階梯 **Upper Skirt** 並標註區分。
* **v83 更新重點（Veeco LSA101® 新增上方 Spaceship 感測器上座、精準 74°–75° Brewster 入射角與 Outer Loop L2 / Open ATM 雙虛線錯開；其餘 6 台 30 組預設完全零差異）**：
  * **上方開放式 Spaceship 感測器上座（`js/renderer.js`、`js/constants.js`、`README.md`）**：於 Side View Open ATM 正上方中央增繪固定懸掛之梯形／飛碟狀金屬感測器機殼（**`Spaceship Sensor Head`** · `Open ATM Sensor · 開放式量測`，明確區隔於密封腔體或氣簾微腔罩），機殼下緣配備向下 **`CMOS`**（高速相機／光偵測陣列，參考 `US7767927B2`）與 **`PMT`**（光電倍增管）兩組感測窗口及紫色／青綠細虛線視角線（sightlines）指向晶圓 `Line Image` 高溫帶，於流線與粒子之後繪製且絕不遮擋左側 CO₂ 紅光束與右側青色收光光錐；同步將 `Open ATM Boundary` 與 `Line Image` 標籤移位避免重疊或被視角線穿過，並於 `js/constants.js` 與 `README.md` 同步補上「晶圓正上方設有 Spaceship 感測器上座（搭載 CMOS 與 PMT 光電倍增管）」。
  * **精準 Brewster 入射角（`74.0°–75.0°`，目標 `74.5°`）**：移除 `Turning Mirror (34)` 出射高度之 `boxH * 0.27` 上限卡死並保持出射口與外部 CO₂ 紅光束嚴格共線，使紅光束與晶圓法線在寬畫布（`1600×1000` 單視角）與較窄雙視角下皆精準落在 `74.5°`，內迴路 L1、入射角弧線與標籤同步連動不重疊。
  * **錯開 Outer Loop L2 與 Open ATM Boundary 兩條虛線**：僅針對 `veeco_lsa101_300` 微調頂部留白（`padT = 84`）並將藍色 `Outer Loop L2` 回授虛線抬升至 `r.y - 25`（與灰色 `Open ATM Boundary` 上邊界虛線拉開 `25 px` 淨距），確保 `Outer Loop L2` 標籤膠囊、頂部紅色標題與右側 `Emission Detector` 垂直連接線皆完整連續、零重疊且不裁切。
* **v82 更新重點（Veeco LSA101® 第 2 輪高解析專利圖精修：CL2 順序更正、L1 移至 Turning Mirror (34)、L2 補標 E/T Logic/LPF、Skirt/Lift Pins 內外層對稱幾何與主引用專利更正；其餘 6 台 30 組預設完全零差異）**：
  * **CL2 位置更正回 `SF1` 與 `FM3` 之間（`US8014427B1` FIG. 1C）**：第 2 輪高解析重追 ray path 確認並已將 v81 誤置於 `FM3` 與 `FM4` 之間的 `CL2` 更正回 `SF1 → CL2 → FM3 → FM4`；左側光學模組連續光路與全專案文字（`js/renderer.js`、`js/constants.js`、`index.html`、`js/lsaThermalModel.js`、`README.md`）統一更新為 **`Rofin CO₂ (20) → FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL`**，並於每一段光路補齊方向箭頭。
  * **內迴路 L1 `Grating (36G)` 移至光束整形後之 `Turning Mirror (34)`（`US8691598B1` FIG. 1）**：移除早期 `FM2` 上的光柵刻痕與舊敘述，改於 `CRL / CFL` 整形之後、射向晶圓布魯斯特角出射前的最後轉向元件標示 **`Turning Mirror (34)`**，並引出 **`Grating (36G) → Filter (61) → HgCdTe (60)`** 沿底部獨立通道回授至 `Rofin CO₂ (20) PID`（零交叉、無遮擋）。
  * **外迴路 L2 補標 `E/T Logic (120) → LPF (130)`（`US8691598B1` FIG. 1）**：上方外迴路回授標籤完整標示 **`Outer Loop L2 · 10 kHz Emission → E/T Logic (120) → LPF (130) → PID → Rofin CO₂`**，並確保不與頂部狀態徽章重疊或不超出畫布。
  * **修正 `Water-Cooled Skirt (500)` 與 `Lift Pins (700)` 內外層關係與對稱幾何（`US7731798B2` FIG. 2 / 7C）**：側視與上視圖同步校正為「300 mm 晶圓 → 4 層 Chuck 核心 → **左右對稱 `Lift Pins (700)`**（底部中央驅動＋對稱橫臂＋穿過 Cooling Plate 孔位 `720`，退火縮回狀態頂端內伸小唇 `717` 收於 Top Plate 邊緣凹槽）→ 清楚徑向間隙 → **最外側薄平板環 `Water-Cooled Skirt (500)`**（晶圓平面高度 `planar member 501`＋下方冷卻通道）」，徹底避免頂針戳進 Skirt。
  * **主引用專利由 `US20060113290A1` 更正為 `US8014427B1`**：`US20060113290A1` 實為 Heated Chuck 專利 `US7731798B2` 的早期公開本；已將 `veeco_lsa101_300` 側欄敘述、預設配方 `lsa_usj_single`（含圖表右上角專利徽章）與 `README.md` 主引用更新為 **`US8014427B1`**，Chuck 結構保留 `US7731798B2`，並移除 LSA101 中多餘之 `US20060113290A1` 引用。
* **v81 更新重點（Veeco LSA101® 光路順序、內迴路 L1、Lift Pins/Skirt 幾何、上視細長線光束與 10.6 µm 大小寫精校；其餘 6 台 30 組預設完全零差異）**：
  * **CL2 折疊光路位置修正（`US8014427B1` FIG. 1C）**：將左側獨立光學模組中之 `CL2` 移至 `FM3` 與 `FM4` 之間，連續折疊光束嚴格依 `Rofin CO₂ (20) → FM1 → FM2 → CL1 → SF1 → FM3 → CL2 → FM4 → Knife-Edge (50) → CRL → CFL` 順序加上方向箭頭繪製，並全面同步修正 `js/constants.js`、`index.html`、`js/lsaThermalModel.js`、畫布底部副標與 `README.md` 光路敘述。
  * **內迴路 L1 完整元件（`US8691598B1` FIG. 1）與右側收光版面精校**：加寬左側光學模組並於 `FM2` 補齊弱繞射光柵 `Grating (36G) → 窄頻濾波片 Filter (61) → HgCdTe (60) → Rofin CO₂ PID` 回授虛線；右側收光光錐自 `Line Image` 連續接至 `P-polarizer → Relay Lens → Fiber Bundle → Emission Detector (10 kHz)` 且所有標籤均採不透明底框加引線於流線與粒子之後繪製，外迴路 L2 回授線完整接回 `Rofin CO₂ PID`。
  * **側視圖 Lift Pins (700) 與 Water-Cooled Skirt (500) 修正（`US7731798B2` FIG. 7C）**：於 Cooling Plate 與 XY Scanning Stage 之間拉開間隙完整繪製「底部中央驅動機構＋左右橫臂＋Chuck 外緣向上頂針與晶圓背面端點」，避免被 Chuck 或 XY 平台遮蔽；為 `Lift Pins (700)` 與 `Water-Cooled Skirt (500)` 補齊不透明底框引線標籤，杜絕左邊界裁切。
  * **上視圖線光束與標籤重排（JTG 2011 p.5）**：移除 `js/topRenderer.js` 焦點處誤導青色圓圈，將 `Line Beam` 重繪為等效 ~25 mm 細長亮白核心＋紅橘外緣垂直線段（嚴格 `⊥ vₓ`），並將 `Line Beam 25 mm × 100 µm ⊥ vₓ`、`Water-Cooled Skirt (500)`、`Brewster 10 kHz Emission →` 與掃描速度標籤重排至四角不重疊引線底框。
  * **側欄 `10.6 µm` 大小寫修正**：於 `styles.css` 新增 `.unit-preserve { text-transform: none; }` 並包裹 `index.html` LSA101 區段標題中之 `10.6 µm`，避免 `.section-title` 大寫規則將 `µm` 轉成 `MM`。
* **v80 更新重點（Veeco LSA101® 純單光束架構重構、原廠專利光路與能量密度校準，其餘 6 台 30 組預設完全零差異）**：
  * **徹底移除 Dual-Beam（純單光束 Rofin CO₂ 10.6 µm）**：移除 UI `#lsaDualBeamToggle` 切換開關及所有 Dual-Beam 預熱光路與邏輯，改為純單光束資訊徽章；將原 `lsa_dualbeam_lowtemp` 替換為純單光束實機低溫 **`lsa_nisi_contact`（NiSi / FinFET Contact 退火：Chuck 250°C → ~950°C, 1.0 ms）**，維持 4 組純單光束預設配方。
  * **側視圖依原廠專利全面重繪（`js/renderer.js`、`js/solver.js`）**：移除中間開放常壓區上方懸浮黑盒；於左側外部繪製獨立 **Optical Module Box**（`US8014427B1` FIG. 1A/1C 折疊光路）與 **內迴路 L1**（`US8691598B1` FIG. 1）；右側以 65°–75° 布魯斯特角繪製 **`P-polarizer → Relay Lens → Fiber Bundle → Emission Detector (10 kHz)`** 並沿畫布上方繪出 **外迴路 L2 PID** 回授線（`US7744274B1` FIG. 1）；晶圓下方依 `US7731798B2` FIG. 2 & 7C 繪製 **4 層加熱 Chuck（Top Plate / Heater Module ~400–450°C / Insulator / Cooling Plate）**、外圍 **`Water-Cooled Skirt (500)`**、底部中央驅動外緣伸出 **`Lift Pins (700)`** 與 **`XY Scanning Stage (25–1000 mm/s)`**（不含花崗岩基座或氣浮軸承細節），開放常壓流場區採清楚的 **虛線開放邊界（Open ATM Boundary）**。
  * **熱模型功率／能量密度校準與 KPI / 上視圖同步**：`js/lsaThermalModel.js` 將 `opticalCouplingFactor` 歸一化為 `1.0`，新增高斯 FWHM 吸收能量密度 `absorbedFluenceJCm2`（USJ 0.40 ms 入射 `58.5 kW/cm²` → 吸收 `~15.4 J/cm²`），滑桿校準為 `10–150 kW/cm²`，LSA KPI Strip 顯示 `kW/cm² · J/cm² abs`；`js/app.js` 將 `veeco_lsa101_300` 加入 `isConvFluxClarified` 明確標示「氣體對流熱通量 1σ」；上視圖（`js/topRenderer.js`）同步移除 Dual-Beam，補繪環狀 `Water-Cooled Skirt (500)`、虛線 `Open ATM Boundary`、單光束 `Rofin CO₂ 10.6 µm Line Beam` 與右側 `Brewster 10 kHz Emission`。
* **v79 更新重點（AMAT Vantage® Astra™ DSA 腔外移動式 Gantry 垂直雷射掃描修正）**：
  * **AMAT Vantage® Astra™ DSA（僅 `astra_dsa_300`）**：改為**腔外移動式 Gantry 垂直雷射掃描**——頂部石英視窗擴展為覆蓋整個 300 mm 晶圓掃描寬度的完整連續大寬度氣密 **Quartz Window**（寬 `316 mm`、半寬 `158 mm`）；Diode Laser Optics Head 位於腔體外部固定高度的水平 Gantry 龍門導軌上隨即時掃描位置水平移動，雷射光束始終 **90° 垂直**穿透完整連續大寬度 Quartz Window 直射晶圓表面（移除斜向光束）；其餘 6 台機型完全維持不變。
* **v78 更新重點（Mattson Helios® XP 中心軸承與 AMAT Radiance® 下腔修正）**：
  * 移除貫穿下石英壁與下燈區的長軸及底部驅動方塊。**Lower Quartz (7)** 正中央上方為不貫穿中心軸承盲孔／凹座，內置 Cage / Ball 軸承承載 Ø~10 mm Wafer Tray 中心軸心（32）旋轉，下石英壁底面保持完整氣密。Helios 的求解器與熱模型維持不變。
  * **AMAT Radiance®（僅 `radiance_300`）**：移除下腔 Purge 進氣口、繪圖與控制項，下腔底面封閉；移除 MWBC 蓋板與相關控制項，反射板直接對向晶圓背面，形成 **5 mm 反射腔**。
  * **AMAT Vulcan®**：同樣移除下腔 Purge 進氣口、繪圖與控制項，下腔底面封閉；保留原有 MWBC 功能。3 支固定式石英頂針立於下石英窗上方，晶圓交接靠旋轉支撐總成／磁浮轉子升降完成。
* **v77 更新重點（Mattson Helios® XP 上視圖升級為方形／矩形石英腔，其餘 6 台零回歸）**：
  * **方形／矩形石英反應腔（依實機確認之 `WO2009109896A1` Fig. 2 / Fig. 3）**：Mattson Helios® XP 上視流場（`js/topSolver.js`）與上視繪製（`js/topRenderer.js`）改為置中方形／矩形薄型石英外腔（保留微圓內角與可見四角餘裕），右側多層分區多孔側進氣板（26/60/61）沿方形右側壁全長垂直接合（維持 82% 側進氣 / 18% TGF 分流）、左側門端常壓背壓排氣（14）置中於方形左側壁、TGF 進氣管（40/50/52/54）自方形右壁上方引入並於右上角折彎壓扁斜插進 Collar Ring 缺口（48），內部晶圓、HotShield™、Wafer Tray（22）、中心軸承（32）、Collar Ring（38）與多孔石英分氣板（36）維持圓形配置。
  * **Table 1 規格統一與 MBC 穩態控溫精度精校**：`helios_usj_spike` 峰溫／有效峰寬規格統一為 `FWHM ~1.2 s`（`Soak 0s`）；修正 `js/heliosThermalModel.js` MBC 前饋熱平衡耦合實際 CFD 對流熱通量與石英壁加權輻射環境，將 1050°C 穩態晶圓均溫收斂至目標溫 `±1–2 °C` 內、徑向 ΔT 維持於 `1.5–3.0 °C`，其餘 6 台機型（30 組配方）完全零回歸。
* **v76 更新重點（全站 UI 修正 + AMAT Radiance® 依 `US10845249B2` FIG. 1 精校，其餘 6 台零回歸）**：
  * **全站 UI**：修正 `.kpi-label` 不強制大寫（保留 `1σ`、`10.6 µm` 正確符號）；時鐘依狀態清楚區分 `Recipe t =` 與 `CFD t = ...（穩態目標溫）`；吹掃指標補齊 `O₂ ... ppm` 單位；Radiance 與 Helios 同步顯示「氣體對流熱通量 1σ（對流熱通量，非退火 WiW 溫度均勻性）」。
  * **Radiance® 硬體幾何（`US10845249B2` FIG. 1）**：完整保留左側 Centura 45° 斜向閥座＋30 孔下吹 Gas Insert；導入高聳水冷蜂巢燈頭陣列（310/311/313/314）與凸起中央水冷反射台座（330/335）建立緊湊 ~5 mm 晶圓—反射板間距，並將 3×120° 頂針套筒、P1–P7 光管對齊凸起反射面，同時保留外側 18 mm 轉子深槽（MWBC 與下腔 Purge 已於 v78 依實機移除）。
  * **Radiance® 製程與熱模型**：USJ 尖峰配方（`us6897131`、`us6803297`）升級為零平頂尖峰（`Soak = 0 s`，FWHM 1.2–1.5 s）搭配 $T^4$ 輻射衰減降溫曲線；校準 Radiance 專屬 7 區燈管徑向功率梯度（內區 P1–P3 ~45–50%、中區 P4–P5 ~52–56%、外區 P6–P7 ~60–70%）、Edge Ring 穩態溫度（~1020–1040°C）與量產級徑向 ΔT（~0.8–2.0°C）；`us9117661` 高壓 H₂ 選擇性氧化配方明確註記 H₂/O₂ 嚴控於爆炸下限（LEL）以下／可燃區外。
* **7 區同心環狀矽晶圓＋支撐環節點**：沿 300 mm 晶圓半徑對應 AMAT `US20080025368A1` 7 點測溫位置（`P1–P7`，`r = 12.2 – 139.7 mm`）劃分 7 個環狀有限體積，外接 **Uni Ring（Vulcan）／Edge Ring（Radiance）** 熱節點，採溫度相依單晶矽比熱 $c_p(T)$ 與導熱係數 $k_{\text{Si}}(T)$、柱座標徑向傳導與外環接觸／輻射熱交換。
* **蜂巢燈頭與灰體反射腔輻射**：建立含一階鎢絲熱延遲（$\tau_{\text{lamp}}$）與鄰區光學串擾矩陣的多區燈頭模型，耦合灰體多次反射腔淨輻射散熱與 2D CFD 實時徑向對流熱通量（含 Vulcan 2 孔微量 He 急冷）。
* **近紅外光學高溫計（`P1–P7`）與虛擬黑體腔**：採 $\lambda = 0.95\ \mu\text{m}$ Planck 光譜輻亮度反演，支援獨立調整晶圓真實放射率 $\varepsilon_{\text{wafer}}$、高溫計補償放射率 $\varepsilon_{\text{pyro}}$ 與反射板反射率 $R_{\text{refl}}$，真實重現放射率失配偏移與虛擬黑體抑偏效應。
* **7 區獨立閉迴路 PID 與滑移線（Slip）風險監測**：內建物理前饋、量測微分（Derivative-on-Measurement）、抗積分飽和與 `0–100%` 飽和限制；可一鍵切換「閉迴路 PID」與「固定晶圓 T」，並依徑向最大溫差 $\Delta T$ 標示滑移線工程參考風險（`< 15°C` 低、`15–35°C` 注意、`> 35°C` 高風險）。

### 1b. 毫秒級雷射動態表面退火 1D 深度熱模型、Heated Vacuum Chuck 與差壓控壓（`js/dsaThermalModel.js`、`js/solver.js`、`js/topSolver.js`）
* **非均勻深度網格隱式求解與 Heated Vacuum Chuck 背面熱接觸**：在 `0–775 µm` 矽晶圓厚度上建立非均勻有限體積網格（表層 `0–150 µm` 高解析 46 格、底層 `150–775 µm` 延伸 26 格），底面耦合 **Heated Vacuum Chuck** 預熱邊界 $T_{\text{preheat}}$ 與背面接觸熱導 $h_c$（工程參數：`Chuck Vac: ON (Clamped)` 對應高均勻度背面接觸 $h_c = 8.0\ \text{kW/(m}^2\cdot\text{K)}$；`OFF (Unclamped)` 對應氣隙接觸 $h_c = 0.6\ \text{kW/(m}^2\cdot\text{K)}$），採無條件穩定隱式 Backward Euler 與 Thomas 三對角消去法求解溫度相依 $c_p(T)$、$k_{\text{Si}}(T)$ 非線性熱傳導方程（嚴格 M-matrix，不破壞毫秒熱曲線穩定性）。剖面圖清楚繪製加熱線圈／元素、頂面真空吸附溝槽、內部真空抽氣通道與 `VACUUM CHUCK` / `Chuck Vac: ON (Clamped)` 狀態標註。
* **右進左排實機進排氣架構、齊平腔底、左側出口端整流 Exhaust Insert 與腔外移動式 Gantry 垂直雷射掃描（無 Shield Exhaust）**：主製程進氣（Gas Inlet）設於右側（門的對面，3 點鐘方向），排氣（Door-side Exhaust）設於左側傳片門端（9 點鐘方向），剖面中 Heated Vacuum Chuck 左右兩側與 Chuck 頂面齊平填實為實體腔底（無左右下凹槽死角），流體區僅位於晶圓底面之上；左側 Door-side 出口端內側配置多孔整流 **Exhaust Insert**（剖面與上視皆具流向壓損與橫向阻尼整流效應），使出口流速分佈更平滑均勻並抑制出口邊角回流渦流。移除 Shield Exhaust、上下兩層遮罩圓周進氣與外周對稱排氣；頂部以覆蓋整個 300 mm 晶圓掃描寬度的完整連續大寬度 **Quartz Window（316 mm）** 氣密封頂，雷射光學頭位於腔體外部固定高度的水平移動式 **Gantry** 導軌上，光束始終 **90° 垂直**穿透石英窗照射晶圓。
* **相對大氣壓差壓控壓（`+2.0 Torr Gauge`）**：DSA 模式下獨立調整環境大氣壓 `ambientAtmTorr`（`740–780 Torr`，預設 `760.0 Torr`）與正壓差壓 `gaugePressureTorr`（`0.0–+10.0 Torr`，預設 `+2.0 Torr`），實際腔壓即時連動 `pressureTorr = ambientAtmTorr + gaugePressureTorr`（預設 `762.0 Torr Abs`），4 組 DSA 預設（`dsa_nisi`、`dsa_hkmg_nh3`、`dsa_usj_spike`、`dsa_oxy_dopant`）同步套用 `+2.0 Torr (Gauge) · 762.0 Torr Abs` 並於 KPI 與側欄清楚標示（Vulcan 與 Radiance 原有控壓維持不變）。
* **即時雷射與掃描指標**：可調 Heated Vacuum Chuck 預熱溫度（`100–500°C`）、真空吸附狀態（`ON/OFF`）、線光束功率密度（`50–350 kW/cm²`）、掃描速度（`30–500 mm/s`）、光束寬度（`30–200 µm`）與表層吸收率（`0.20–0.90`，文獻／工程可調參數），即時計算駐留時間 `dwellTimeMs`、表層峰溫 `peakTempC`、溫升 `jumpTempC`、最高升溫速率 `maxRampRateCPerS`（`~10⁵–2×10⁶ °C/s`）、50% 溫升熱擴散深度 `thermalDepthUm`（及 10% 輔助指標）與熱衝擊風險分級。
* **多道次 Raster Scan 與雙視角 CFD 耦合**：追蹤線光束於 300 mm 晶圓上的即時位置（`scanXMm`、`scanZMm`、`passIndex`），於剖面圖驅動跟隨焦點移動的高斯高溫熱羽流，於上視圖呈現亮光掃描帶與漸暗尾跡，並於下方圖表區同步繪製毫秒級表層 $T(t)$ 尖峰曲線（ms）與尖峰瞬間深度溫度剖面 $T(z)$（µm）。

### 1c. Producer® Pyra® Anneal (Gershwin · v93) 完整 Twin Site 中央腔壁＋Heater 上方局部連通通道、Heater 內側下排匯流共用單一 PCV 與雙區電阻加熱盤（`js/pyraThermalModel.js`、`js/solver.js`、`js/topSolver.js`）
* **完整 Twin Site（中央腔壁 Common Chamber Wall＋Heater 上方製程間隙高度局部連通通道 Inter-Site Passage）與下方匯流共用單一 PCV 控壓（Site A + Site B 排氣管匯流 → 共用單一 PCV → Pump）**：`producer_pyra_300` 完整支援 **Producer® Twin Chamber®（Site A 左站 + Site B 右站）** 雙視角模擬。剖面網格（`492 × 74`，Pyra 分支水平比例重新映射至 Twin Chamber 總寬約 `984 mm`）於中央 `i = 250..263` 建立實體中央腔壁（Common Chamber Wall，`j = 0..45` 與 `j = 60..73` 為 `CELL_WALL`），並於 **Heater／晶圓上方製程間隙高度（`j = 46..59`，14 格，高於 Heater 上表面 `j = 40` 與晶圓頂面 `j = 43`、低於 Showerhead 底部 `j = 67`）** 設局部連通通道（Inter-Site Passage，`CELL_FLUID`）；上視網格（`104 × 104`）繪製兩座獨立圓腔以中央實體隔牆區隔並由正中央窄連通通道（`bridgeHalfZ = rFluidMaxPyra * 0.18`）相連均壓。上方共用進氣總管 50%/50% 分流至兩組頂部 Matte Showerhead 均勻垂直向下進氣（兩站晶圓上方皆 $v < 0$），雙站各別由 Heater 內側（Site A 靠中心右側 / 3 點鐘內側；Site B 靠中心左側 / 9 點鐘內側）下方排出，兩支排氣管於腔底下方經 Y 形集管匯流成單一主排氣管後，**共用單一 PCV 蝶閥控壓排出至乾泵（Dry Pump）**（無雙層 Emissive Liner）。
* **1D 軸對稱徑向有限體積晶圓＋雙區陶瓷加熱盤耦合**：將 300 mm 晶圓劃分為 15 個等寬同心環狀控制體積（`r = 0–150 mm`，`Δr = 10 mm`，節點中心涵蓋中心 `r = 5 mm`、中環 `r = 75 mm`、邊緣 `r = 145 mm`），採無條件穩定隱式 Backward Euler 與 Thomas 三對角求解器（嚴格 M-matrix，零 NaN 風險），並以各站自身中心為半徑基準耦合 Site A 與 Site B 之對流熱通量、**內區（`r = 0–95 mm`）／外區（`r = 95–155 mm`）獨立電阻加熱線圈與閉迴路 PI 溫控**、**Vacuum Chuck 背面接觸熱傳導**（縮回 `ON (Clamped)` 高熱導 vs 頂起 `OFF (Released)` 氣隙低熱導）、**腔壁邊緣輻射交換** 與 **頂部 Matte Showerhead 氣體對流**（所有未公開幾何、熱容、熱導與增益皆標註為文獻／工程可調參數，非實測機台尺寸）。
* **Producer® Pyra® 4 組預設製程（`js/constants.js`）**：

| Preset ID | 製程名稱 | 溫度 (°C) | 腔壓 (Torr) | 氣氛 / 載氣流量 | 恆溫時間 | 應用與參考 |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `pyra_cu_reflow` | BEOL Cu/Co 金屬迴流退火 | `350°C` | `530 Torr` | `N₂ + 4% H₂`（主載氣 `N2`, `15 SLM`） | `120 s` | BEOL 銅／鈷金屬迴流填孔降低孔洞與線阻（預設配方） |
| `pyra_mp_cure` | 多重圖案化薄膜改質 | `150°C` | `530 Torr` | `N₂`（`12 SLM`） | `120 s` | MOL/BEOL 多重圖案化低溫薄膜改質穩定化（參考 `US20260028689A1`） |
| `pyra_mol_silicide` | MOL 接觸層低溫長溫退火 | `420°C` | `760 Torr` | `N₂`（`18 SLM`） | `90 s` | MOL 接觸介面低溫矽化物／金屬長溫退火 |
| `pyra_lowk_soak` | Low-k 介電層除氣穩定化 | `300°C` | `500 Torr` | `He/N₂`（主載氣 `He`, `14 SLM`） | `120 s` | BEOL Low-k 介電層微減壓除氣與結構固化 |

### 1d. Mattson Helios® XP（v90）依實機確認 WO2009109896A1（Fig. 1–6）與 US6752625B1（6×60° 分片薄型 SiC 環）重構上下單層平行燈陣列、6 片各 60° 薄型 SiC Guide Ring / HotShield™（懸空示意）、上方 TGF 總成、下方中心軸承、DTEC 與 Ripple™/MBC 模型（`js/heliosThermalModel.js`、`js/solver.js`、`js/topSolver.js`）
* **實機確認之硬體幾何（`WO2009109896A1` Fig. 1–6，剖面與上視 100% 幾何一致）**：
  * **上下單層同方向平行線性鹵素燈加熱（上燈 18 與下燈 19，200–1300°C、升溫速率 5–250 °C/s）**：依實機與 `WO2009109896A1` FIG. 1 確認，上下皆為**單層、同方向平行排列的線性鹵素燈管**與冷卻反射罩，配置於薄型透明石英反應腔（Upper / Lower Quartz Walls 6/7）上下外側（側視上下皆呈單排等距圓形端面，上視上下皆呈同方向垂直平行線），透過 **DTEC 上／下燈功率比（`dtecTopRatio`，預設 `50% / 50%`，範圍 `30%–70%`）** 控制上下輻射熱通量平衡（不虛構實體多區硬體）。
  * **上方 TGF 分配總成（件號 24 / 36 / 38 / 40）**：Upper Quartz Wall（6）下方由開口環形 **Collar Ring（38）** 側壁與 **多孔石英分氣板 / Liner Plate（36）** 圍成上方均壓分配氣室（plenum）。分氣板（36）外圈為實心環緣（46，CFD 真實固體邊界，杜絕氣流穿板），中心為規則多孔陣列（42/44，具真實孔口與多孔阻力）。約 **18%** TGF 氣體經由 **折彎壓扁 TGF 進氣管（40，圓管 50 → ~150°/145° 折彎 52 → 梯形過渡壓扁寬扁矩形出口 54）** 自右側偏心／切向斜插進入 Collar Ring 缺口（48）注入上氣室均壓後，再穿透中心孔陣垂直均勻下吹晶圓表面。
  * **右側多層分區多孔石英側進氣板（26 / 60 / 61）與左側門端常壓背壓排氣（14）**：約 **82%** 常壓主氣流（740–780 Torr ATM，預設 760 Torr、`O₂ < 1 ppm`）經右側直立多層分區多孔石英進氣板（上／中／下分區進氣口 66/67/68）水平掃過晶圓上下與托盤流道，匯流後經左側門端（14）常壓背壓控制排出。
  * **下方中心軸承旋轉總成（件號 7 / 32 / 22 / 29 / 30）與 6 片各 60° 薄型 SiC Guide Ring / HotShield™（懸空示意）**：**Lower Quartz (7)** 正中央上方不貫穿中心軸承盲孔／凹座，內置 **Cage / Ball 軸承**承載 **Ø~10 mm Wafer Tray 中心軸心（32）**旋轉，下石英壁底面保持完整氣密；向上同步帶動透明石英 **Wafer Tray（22，預設 `90 rpm`）** 與短支撐針（29/30）承載 300 mm 晶圓（2）；外圍 **Guide Ring / HotShield™** 依 **`US6752625B1`** 採 **6 片各 60° 薄型 SiC 環片**（與晶圓同級厚度，內緣以非接觸微間隙微幅覆蓋晶圓最外緣約 7 mm，上視圖具 6 條 60° 拼接接縫），薄片下方完全空開保留開放流道（同步建立於側視 CFD 固體邊界 `CELL_HELIOS_HOTSHIELD`，重疊寬度與微間隙採示意／離散化設定；**下方支撐結構未揭露，採懸空示意不臆測繪製**），**完全不套用 AMAT Edge Ring / Uni Ring / Rotor Cover / 三頂針升降**。
  * **Ripple™ Pyrometer（Wafer Pyro + Lamp Pyro，安裝位置未揭露）＋主動放射率補償＋MBC**：光學取光管由下燈管間隙穿入（避開中心軸心），透射下石英壁與透明石英托盤測溫；`js/heliosThermalModel.js` 在 1050°C 穩態與尖峰附近（HotShield™ + 90 RPM）將徑向 ΔT 收斂於 **1.5–3.0 °C**，並與頂部時間軸 `t` 及 Fig. 2 零平頂 Spike 曲線即時同步。
* **保留揭露說明**：
  1. **頂針數量與取放機構**：公開資料未揭露 Helios® XP 頂針取放機構，因此 `hasLiftPins: false` 並自動隱藏 Lift Pins 控制列，不套用 AMAT 三頂針升降。
  2. **Ripple™ Pyrometer（Wafer Pyro + Lamp Pyro）**：實機含 Wafer Pyro + Lamp Pyro，其確切安裝位置、光學波長與感測器數量未揭露，本模擬以主動放射率補償與 MBC 物理模型呈現。
* **Mattson Helios® XP 4 組預設製程（`js/constants.js`）**：

| Preset ID | 製程名稱 | 溫度 (°C) | 腔壓 (Torr) | 氣氛 / 轉速 / DTEC | 應用與風險說明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `helios_usj_spike` | USJ 雙面尖峰退火 | `1050°C` | `760 Torr ATM` | `N₂` · `90 rpm` · `DTEC 50/50` | 零平頂 Spike（Soak = 0 s，峰溫下 50°C 有效峰寬 FWHM ≈ 1.2 s，輻射衰減非線性降溫，預設配方） |
| `helios_nisi_lowt` | 超低溫 NiSi 矽化物退火 | `280°C` | `760 Torr ATM` | `N₂` · `60 rpm` · `DTEC 50/50` | 低溫測溫區間矽對近紅外半透明，需搭配 Low Temp Controller 與 Ripple™ 主動放射率補償 |
| `helios_hkmg_soak` | HKMG 高介電層均熱退火 | `950°C` | `760 Torr ATM` | `N₂` · `90 rpm` · `DTEC 50/50` | HKMG 薄膜緻密化均熱與 HotShield™ 邊緣補償 |
| `helios_uht_wafer` | 超高溫晶圓基材退火 | `1250°C` | `760 Torr ATM` | `N₂` · `120 rpm` · `DTEC 50/50` | 高溫使用 N₂ 具表面氮化（Nitridation）與高溫熱應力滑移（Slip）風險；實務基材高溫退火常用 Ar／H₂ |

### 1e. SCREEN LA-3000-F（v71）兩段式氙氣閃光燈退火（FLA）毫秒 1D 深度熱模型與流場（`js/flaThermalModel.js`、`js/solver.js`、`js/topSolver.js`）
* **一手專利與文獻依據**：
  * **上方氙氣閃光燈陣列＋反射板＋透光石英窗**：參考 SCREEN（Dainippon Screen）專利 `US7381928B2`、`US8229290B2`。上視圖繪製多支平行縱向（沿上下軸）管狀氙氣閃光燈，剖面圖（沿左右水平切開）垂直切過這些燈管呈現一排圓形管截面，兩視角 100% 幾何一致；並以藍白高能放電脈衝光暈呈現 `Preheat Hold → Flash Fire (0.5–10 ms) → Rapid Bulk Self-Quench` 週期（絕不繪製為連續點亮之鹵素燈）。
  * **常壓低氧 N₂ 水平跨晶圓氣流**：參考 `US8229290B2`，由左側進氣緩衝區（Inlet Buffer）＋多孔供氣孔導入常壓 N₂（~760 Torr），水平掃過晶圓表面與上方石英窗之間，由右側對側常壓排氣口排出（非真空腔、無真空幫浦）。
  * **Long Pulsed / Soak Pulse 波形技術**：參考 `US9437456B2`（Long Pulsed Technology，3–10 ms 長脈衝）與 SCREEN 2015 JTG 簡報（Soak Pulse 主脈衝＋維持段）。
  * **1D 矽晶圓深度（`0–775 µm`）瞬態熱傳導求解（`js/flaThermalModel.js`）**：採非均勻有限體積網格（表層 `0–150 µm` 高解析加密）與無條件穩定隱式 Backward Euler + Thomas 三對角求解器（保證 0 NaN），將下方預熱平台（`200–600°C`）與上方閃光毫秒尖峰（`>1000–1200°C`）分離建模，同時輸出表層 $T_{\text{surface}}(t)$ 與背面 $T_{\text{backside}}(t)$ 時間曲線，以及峰值時刻 `0–775 µm` 深度溫度剖面 $T_{\text{peak}}(z)$。
* **誠實揭露與未公開／假設項目註記**：
  1. **腔壓與氣體流量**：量產機腔壓與氣體流量未揭露，依 `US8229290B2` 以常壓低氧 N₂ 氣氛（~760 Torr）建模。
  2. **下方輔助預熱配置**：預設繪製下方鹵素燈輔助預熱＋石英 Susceptor（附支撐針，符合 2015 SCREEN 300mm 簡報與 `US20180337076A1`）；早期 2003 報導與專利（`US7381928B2`）為加熱盤，實機配置待確認。
  3. **實機測溫配置**：LA-3000-F 實機測溫配置未揭露（專利參考 `US20050063448A1` 導光棒熱量計 / `US20180337076A1` 背面輻射溫度計）。
  4. **產品圖庫來源**：圖庫採用 SCREEN LA 系列（LA-3100）官方產品主圖（`assets/tools/screen_la3000.jpg`）；LA-3000-F 原廠圖 URL 未公開。
  5. **靜止承載與無 AMAT 頂針**：`rotationSupported: false`（`0 RPM` 靜止晶圓，自動隱藏旋轉控制）且 `hasLiftPins: false`（自動隱藏 AMAT 三頂針切換）。
* **SCREEN LA-3000-F 4 組預設製程（`js/constants.js`）**：

| Preset ID | 製程名稱 | 預熱 → 表層峰溫 | 閃光模式與脈衝寬度 | 能量密度 / 氣氛 | 參考來源 |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `fla_usj_single` | USJ 超淺接面單脈衝閃光退火 | `450°C → ~1150°C` | `Single Pulse · 0.8 ms` | `25.15 J/cm²` · 常壓低氧 `N₂` | `US7381928B2`（預設配方） |
| `fla_deep_longpulse` | 深接面長脈衝退火（Long Pulsed） | `500°C → ~1100°C` | `Long Pulse · 5.0 ms` | `48.0 J/cm²` · 常壓低氧 `N₂` | `US9437456B2` |
| `fla_nisi_lowpre` | 低預熱矽化物／接觸層閃光退火 | `300°C → ~1020°C` | `Single Pulse · 1.2 ms` | `35.0 J/cm²` · 常壓低氧 `N₂` | `SCREEN · FLA` |
| `fla_ge_soakpulse` | Ge / 先進通道 Soak Pulse 退火 | `350°C → ~850°C` | `Soak Pulse · 1.4 + 4.0 ms` | `46.0 J/cm²` · 常壓低氧 `N₂` | `SCREEN 2015 JTG` |

### 1f. Veeco LSA101®（v89）開放式常壓純單光束 Rofin CO₂ 10.6 µm 雷射尖峰退火（LSA）1D 深度熱模型與流場（`js/lsaThermalModel.js`、`js/solver.js`、`js/topSolver.js`）
* **原廠專利硬體架構（依 `US8014427B1` FIG. 1A/1C、`US8314360B2` FIG. 4/10/11、`US7744274B1` FIG. 1、`US8691598B1` FIG. 1、`US7731798B2` FIG. 2/7C、`US7767927B2`）**：
  * **實機 `7.6 mm × 60 µm` 線光束與 79-Scan Line-Arc-Line 弧形掃描軌跡（`US8314360B2`）**：於晶圓表面聚焦形成長軸 `L = 7.6 mm`、短軸 `w = 60 µm` 之細長線光束（駐留時間嚴格遵循 `Dwell = 60 µm / vₓ`），以 79 道曲率半徑 `R_arc = R − w_E`（`w_E = 2.5 mm`）之 Line-Arc-Line 弧形路徑搭配 `Step = 3.8 mm`（50% Overlap / 2X）、晶圓外 U-turn 折返與切線進出安全極角 `θ_C`（防迎光側 Edge Burn）掃描整片 300 mm 晶圓，並於 Fig. 1(b) Top View 右欄以獨立並排雙欄完整視覺化。
  * **虛線開放式常壓掃描平台（Open ATM Boundary, ~760 Torr）與置中太空梭梯形 Spaceship Sensor Head**：晶圓正上方對稱置中懸掛上窄下寬之**太空梭狀梯形開放式 Spaceship Sensor Head**（`Open ATM Sensor · 開放式量測上座`，非密封腔體亦非氣簾微腔罩），內部採左右對稱三向配置——**左側斜邊**讓來自左側光學模組出口 `Turning Mirror (34)` 之精準 `74.5°` p 偏振布魯斯特角 CO₂ 雷射穿入進光窗、通過本體光學通道並由底部出光口共線射至晶圓 `Line Image`；**正中央**搭載 **CMOS**（`US7767927B2`）垂直向下俯瞰 `Line Image`；**右側斜邊**（雷射入射正對面）搭載 **PMT**（光電倍增管）以 `65°–75°` 對側收光並銜接右側外迴路 L2 收光鏈；無真空腔、無真空泵、無節流閥、無 LSA201 微腔與無主動氣簾，流場僅建模 4 層加熱 Chuck 浮力自然對流與 XY 平台掃描帶動。
  * **左側獨立光學模組與雙迴路抑噪控溫（純單光束、無 Dual-Beam）**：左側外部光學模組框內由 `Rofin CO₂ (20) (10.6 µm)` 經折疊長光程 `FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL` 後，於右牆出口處由 **`Turning Mirror (34)`** 轉成精準 `74.5°` 布魯斯特角斜向出射；`Turning Mirror (34)` 上之弱繞射光柵 `Grating (36G)` 於模組內垂直向下無交叉引出至窄頻濾波片 `Filter (61)` → `HgCdTe (60)` 功率偵測器構成 **內迴路 L1（`US8691598B1` FIG. 1）**；右側由 Spaceship 右側斜邊 PMT 對側 `65°–75°` 收光銜接 `P-polarizer → Relay Lens → Fiber Bundle → Emission Detector (10 kHz)` → `E/T Logic (120)` → `LPF (130)` → `PID` 構成 **外迴路 L2** 雙迴路控溫（`~±10°C`）。
  * **4 層加熱 Chuck＋左右對稱 Lift Pins (700)＋雙層水冷 Skirt (500)＋XY Scanning Stage**：晶圓下方為 4 層加熱吸盤（`Top Plate`、`Heater Module ~400–450°C`、`Insulator`、`Cooling Plate`，`US7731798B2` FIG. 2）；底部中央驅動＋左右對稱橫臂＋兩側垂直頂針之 **`Lift Pins (700)`**（FIG. 7C，穿過 Cooling Plate 孔位 `720`，退火畫面維持縮回狀態，頂端內伸小唇 `717` 貼齊收於 Top Plate 邊緣凹槽內，絕不與 Skirt 衝突）；晶圓外緣為左右對稱之 **雙層水冷 `Water-Cooled Skirt (500)`**——內圈 **Lower Skirt** 緊鄰晶圓外緣（留極小熱膨脹微隙）、上表面與晶圓完全齊平並向外延伸為寬平板水冷環，外圍上層 **Upper Skirt** 呈明顯階梯狀且略高於晶圓（保持開闊不遮擋左右光路）；整體搭載於 **`XY Scanning Stage (25–1000 mm/s)`**（駐留 `0.2–40 ms`、峰溫最高 `1350°C`、`0 RPM`）。
  * **功率密度與吸收能量密度歸一化校準**：`opticalCouplingFactor = 1.0`，直接由物理入射功率密度與布魯斯特有效吸收率計算吸收熱通量與高斯 FWHM 積分吸收能量密度 `absorbedFluenceJCm2`（`J/cm² abs`）。
* **Veeco LSA101® 4 組純單光束實機預設製程（`js/constants.js`）**：

| Preset ID | 製程名稱 | 入射功率 / 吸收能量 | Chuck → 表層峰溫 | 駐留時間 / 掃描速 | 參考來源 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `lsa_usj_single` | USJ 單光束 CO₂ 雷射尖峰退火 | `58.5 kW/cm²` · `~15.4 J/cm² abs` | `400°C → ~1300°C` | `0.4 ms` (`150 mm/s`) | `US8014427B1` / `US8314360B2`（預設配方） |
| `lsa_ultrashort_200us` | 超短 200 µs 低熱預算退火 | `91 kW/cm²` · `~12.0 J/cm² abs` | `350°C → ~1350°C` | `0.2 ms` (`300 mm/s`) | `US8014427B1` / Ultratech Datasheet |
| `lsa_nisi_contact` | 低溫單光束 NiSi / Contact 退火 | `37 kW/cm²` · `~21.8 J/cm² abs` | `250°C → ~950°C` | `1.0 ms` (`60 mm/s`) | `US7744274B1` |
| `lsa_millisecond_soak` | 毫秒級延伸退火 | `15 kW/cm²` · `~49.5 J/cm² abs` | `400°C → ~1200°C` | `5.0 ms` (`12 mm/s`) | `US7731798B2` / Semiconductor Digest |

### 2. 雙視角 MAC 流場、真實切向流 `u_θ` 與封閉下腔（`js/solver.js`、`js/topSolver.js`）
* **剖面視角 Side (`x–y`)（`492 × 74` 高解析網格，`dx = 1.00 mm`、`dy = 0.68–0.79 mm`，含傳片閥死區）**：於固體遮罩中直接解析 Vulcan 四層旋轉支撐結構（無固定式外側遮板、無 MWBC Liner）與 Radiance 單片 Edge Ring／同心 Rotor Cover 窄間隙；採 RK2 半拉格朗日對流、隱式紅黑高斯–賽德爾黏性擴散、各向異性壓力泊松投影（Red-Black SOR）、理想氣體 Boussinesq 熱浮力 $f_y = g (T - T_{\text{ref}})/T$、渦度約束（Vorticity Confinement）、熱傳與 $O_2$ 濃度／局部滯留時間傳輸。
* **真實切向速度場 $u_\theta$ 與離心體積力**：於剖面求解器對流體格點求解切向速度 $w = u_\theta$ 對流–擴散方程（所有旋轉固體施加無滑移邊界 $u_\theta = \omega r$，靜止壁面 $u_\theta = 0$），並將真實離心體積力 $F_r = +\operatorname{sign}(x - x_c)\,\rho u_\theta^2 / \max(r, r_{\min})$ 耦合回水平動量方程，同時以真實切向剪率與晶圓熱慣性推導物理基準旋轉熱通量均勻性（1σ WIWNU）。
* **下腔無吹掃（Low Purge）**：AMAT Vantage® Vulcan® 與 AMAT Radiance® 實機均無下腔吹掃，下腔底面封閉，KPI 顯示「無下腔吹掃」，側欄不提供下腔 Purge 控制項。
* **上視角度 Top-Down (`x–z`)（`104 × 104` 圓形腔體＋左側 SVB 凹槽）**：與剖面共用 `computeChamberGeometryMm` 單一幾何定義，求解深度平均 Navier–Stokes、Hele-Shaw 阻力、晶圓 Couette 旋流、離心泵送、360° 旋轉間隙（Vulcan 與 Radiance 均無下腔 Purge），並耦合 **1D 單端／雙端給氣分流歧管模型（Bajura–Jones 靜壓回復 ＋ Fanno 摩擦壓降）**。
* **統一物理時間軸（`1× / 2× / 5×`）**：CFD 剖面、上視流場、切向流、7 區熱控模型、$O_2$ 吹掃與 Recipe 溫度曲線共用同一條物理時間步進 `dt`，倍率按鈕僅調整物理時間播放倍率，無任何失真獨立加速。

### 2b. Lift Pins（頂針）結構與傳片升降狀態（適用 Radiance® / Vulcan® / Producer® Pyra®）
* **3×120° 均佈配置（工程可調參數，非實測機台尺寸）**：`radiance_300`、`vulcan_300` 與 `producer_pyra_300` 皆配置 3 根 `120°` 均佈（`90° / 210° / 330°`）石英／陶瓷 Lift Pins，分佈半徑（Pitch Circle Radius）`r ≈ 95 mm`：
  * **Radiance®（正照）**：3 根 Lift Pins 穿過底部反射板（Bottom Reflector Plate）與水冷底板之 3 組升降套筒／導管（Lift Pin Tubes）向上伸出。
  * **Vulcan®（背照）**：3 支固定式石英頂針立於下石英窗上方，晶圓交接靠旋轉支撐總成／磁浮轉子升降完成；下石英窗完整連續，無頂針穿孔或升降橫桿。
  * **Producer® Pyra® Anneal（Twin Site 雙站電阻加熱盤）**：Site A 與 Site B 各配置 3 根 Lift Pins 穿過雙區電阻式陶瓷加熱盤導孔同步升降；**縮回（Process）** 時雙片晶圓緊貼各自加熱盤並顯示 `Chuck Vac: ON (Clamped)`，**頂起（Load/Unload）** 時 Vacuum Chuck 自動釋放顯示 `Chuck Vac: OFF (Released)`，雙站頂針同步將兩片晶圓頂升對齊正面 Dual Slit Valves 傳片高度（原晶圓處僅留淡虛線 Process Seat，無殘影），上視圖雙站同步高亮 `PIN1▲ / PIN2▲ / PIN3▲`。
  * **Astra™ DSA（`astra_dsa_300`）**：採 Heated Vacuum Chuck 真空吸附固定，不適用 Lift Pins；切換至 `astra_dsa_300` 時側欄控制項自動隱藏，且剖面與上視圖均不繪製 Lift Pins。
* **縮回（Process，預設）與頂起（Load/Unload）雙狀態切換**：
  * **縮回（Process）**：Radiance 頂針齊平／略低於底部反射板，Vulcan 固定式石英頂針靜置於晶圓下方的下石英窗上表面，Pyra 頂針縮回於雙區加熱盤導孔內（`Chuck Vac: ON (Clamped)`）；上視圖標示 3 個 `120°` 導管孔位（`PIN1 / PIN2 / PIN3`），且完全不更動既有機型縮回時之 CFD 流場、網格邊界、旋轉或熱模型數值結果。
  * **頂起（Load/Unload）**：3 根頂針自底部導管／加熱盤導孔向上伸出至晶圓背面，將晶圓平穩頂離 Edge Ring（Radiance）或加熱盤（Pyra）並與左側 Slit Valve 傳片開口高度對齊；Vulcan 固定式石英頂針不動，晶圓交接靠旋轉支撐總成／磁浮轉子升降完成；頂起期間 Radiance 停止旋轉，Pyra 則同步釋放 Vacuum Chuck（`Chuck Vac: OFF (Released)`），剖面與上視圖同步顯示 `Transfer / Pins Up` 狀態提示。

### 3. 製程配方、自訂 Recipe 編輯器與故障注入（RCA）
* **34 組原廠專利與製程配方（`js/constants.js`、`js/charts.js`）**：依腔體架構自動篩選 6 組 Vulcan 常壓專利（`US7414224B2`、`US8939760B2`、`US8222574B2`、`US6828234B2`、`US6215106B1`、`US7700376B2`）、8 組 Radiance 真空專利（`US6897131B2`、`US6803297B2`、`US6927169B2`、`US9117661B2`、`US7112763B2`、`US7972441B2`、`US20230115130A1`、`US20230178365A1`）、4 組 Astra™ DSA 毫秒雷射配方（`dsa_nisi` NiSi 矽化物、`dsa_hkmg_nh3` Sharma et al. 2018 HKMG NH₃ 氮化、`dsa_usj_spike` US7494272B2 USJ 活化、`dsa_oxy_dopant` US20230411183A1 含氧毫秒退火）、4 組 Producer® Pyra® Anneal 配方（`pyra_cu_reflow`、`pyra_mp_cure`、`pyra_mol_silicide`、`pyra_lowk_soak`）、4 組 Mattson Helios® XP 配方（`helios_usj_spike`、`helios_nisi_lowt`、`helios_hkmg_soak`、`helios_uht_wafer`）、4 組 SCREEN LA-3000-F 氙氣閃光退火配方（`fla_usj_single`、`fla_deep_longpulse`、`fla_nisi_lowpre`、`fla_ge_soakpulse`），以及 4 組 Veeco LSA101® 純單光束 CO₂ 10.6 µm 雷射尖峰退火配方（`lsa_usj_single`、`lsa_ultrashort_200us`、`lsa_nisi_contact`、`lsa_millisecond_soak`）。
* **自訂 Recipe 步驟編輯器（Custom Recipe Editor）**：可於下方 Table 1 卡片一鍵展開／切換，編輯多步驟清單（步驟名稱、持續時間 `s`、目標溫度 `°C`、載氣流量 `SLM`、轉速 `RPM`、He 急冷 `sccm`），支援新增／刪除步驟、由目前預設載入範本、即時預覽 `T(t)` 曲線，並於統一物理時間軸下同步驅動閉迴路熱模型與流場致動器。
* **異常／故障注入面板（Fault Injection，RCA 分析用）**：側欄可收合面板（預設全關），支援一鍵「清除所有故障」與頂部醒目「故障注入中（Fault Active）」提示標籤，包含 5 項獨立物理故障：
  1. **單區燈管衰退／斷絲**：設定 `Zone 1–7` 輸出效率 `0%–100%`（`0%` 代表斷絲），直接乘於 `thermalModel.js` 燈管輻射輸出與外環耦合項，可重現邊緣失溫與 PID 飽和。
  2. **單支高溫計偏移**：設定 `P1–P7` 偏移量 `-50°C ~ +50°C`，直接疊加至 `T_pyro` 並回授至 PID，重現感測漂移導致之閉迴路真實溫度誤調。
  3. **反射板污染**：開關＋反射率扣減量 `ΔR`（`0.05–0.35`，預設 `0.25`），降低有效反射板反射率，使輻射散熱上升、多區燈管功率拉升。
  4. **O₂ 微漏（Slit Valve / O-ring Leak）**：於左側傳片閥 O-ring 區域注入 `0–500 ppm` 質量守恆額外 $O_2$ 源項，同步作用於剖面與上視流場使腔內殘氧升高。
  5. **PCV 卡滯（Stuck PCV）**：鎖定排氣蝶閥開度（`5%–100%`），以等效腔體儲氣體積（`V_eff = 12 L`，工程可調參數）即時積分進出流量不平衡之動態腔壓 ODE，使腔壓自然高壓或低壓飄移並觸發告警。
* **視覺化與匯出（`js/renderer.js`、`js/topRenderer.js`）**：提供等弧長 RK2 渦流流線、對數尺度速度向量（白色主流／黃色回流）、2D Q-criterion 渦核標記（`↺`/`↻`）、等溫線、6 種場域色階（`|V|`、`T`、`ΔP`、`O₂`、`ω`、`τ`）、$O_2$ 吹掃測試與高解析 PNG／徑向剖面 CSV 匯出。

## 免責聲明

本模擬器係依據公開美國專利文獻與經典傳輸現象方程式所建立之教學與工程分析視覺化工具，與 Applied Materials, Inc.、Mattson Technology, Inc.、SCREEN Semiconductor Solutions Co., Ltd. 或 Veeco Instruments Inc. 無任何官方隸屬或授權關係。
