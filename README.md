# AMAT Vantage® Vulcan® / Radiance® RTP — 2D Coupled CFD Workbench

[![Live Demo (GitHub Pages)](https://img.shields.io/badge/Live_Demo-GitHub_Pages-1d4ed8?style=flat-square)](https://chunhao-kang.github.io/amat-rtp-cfd-simulator/)

零外部相依（Zero-Dependency）純瀏覽器即時 2D 耦合計算流體力學（CFD）模擬平台，針對 **Applied Materials (AMAT) 300 mm Vantage® Vulcan®（常壓背照內嵌式）** 與 **Radiance®（真空／全壓正照式）** 快速熱製程（RTP）反應腔建置，支援同步剖面（`x–y`）與上視（`x–z`）流場求解、14 組原廠專利製程配方、Recipe 溫度曲線即時驅動與 MWBC 硬體套件比較。

👉 **線上直接開啟模擬器**：https://chunhao-kang.github.io/amat-rtp-cfd-simulator/

## 本機啟動方式

1. **透過本機伺服器啟動（推薦）**：
   ```bash
   chmod +x start.sh
   ./start.sh
   ```
   隨後於瀏覽器開啟 `http://127.0.0.1:8765/`。
2. **直接開啟**：直接以 Chrome / Safari / Edge 開啟 `index.html` 亦可運行。

## 支援 300 mm 腔體架構

| 腔體構型 | 操作壓力區間 | 加熱、支撐環與測溫架構 | 進／排氣與傳片閥 | MWBC 套件 (`US9449858B2`) |
| :--- | :---: | :--- | :--- | :--- |
| **Vantage® Vulcan® (300 mm 常壓背照內嵌式)** | `700 – 800 Torr`（預設 `760 Torr`） | 下置內嵌式蜂巢燈頭（`106`）＋下石英窗／3 頂針（`114/144`）置於四層旋轉支撐結構內徑中央——由下而上依序為 **Rotor（寬環磁浮轉子）→ Support Cylinder（旋轉石英支撐筒）→ Support Ring（階梯式外延支撐環，承載 Uni Ring 並向外延伸覆蓋整個外側區域至距腔壁 `3.0 mm` 旋轉間隙，無固定式外側遮板，且具向下遮光肩部套於支撐筒外緣）→ Uni Ring（均勻環，內側 `2.0 mm` 承載台階托住晶圓且上表面與晶圓齊平）**；上置全寬平齊水冷反射急冷板（`180`）含 7 點上視高溫計（`P1–P7`）與 **2 孔微量 He 急冷（`50–500 sccm`）**（參考 `US7414224B2`、`US6280183B1`、`US10128144B2`、`US8939760B2`、`US8980767B2`） | 左側 30×Ø1.0 mm 單端給氣 Gas Insert ＋ L-Motion 獨立傳片閥箱（SVB）；右側對向 `Port 166` 接常壓節流閥 | 全寬平齊透明石英反射防護蓋板（`28`）＋陶瓷支撐柱間隙（`33/44`）＋背面介電反射膜（`35`）（不含排氣 Liner） |
| **Radiance® (300 mm 真空正照式)** | `1 – 900 Torr`（主力 `4 – 100 Torr`） | 上置蜂巢燈頭與水冷石英窗；下置反射板與 7 點下視光管高溫計（`P1–P7`）；單片階梯式 Edge Ring 具內側 `2.0 mm` 承載台階與外側 `2.21 mm` 向下遮光肩部，套合 `4.0 mm` 旋轉石英支撐筒外側並與同心對稱 Rotor Cover 保留 `3.0 mm` 窄間隙（參考 `US6897131B2`、`US6280183B1`、`US10128144B2`、`US5226632A`） | 左側 30×Ø1.0 mm Gas Insert ＋ Centura 45° 斜向閥座與波紋管推桿；右側 `Port 32` 下接 PCV 84 蝶閥與乾式真空幫浦 | 下反射板上方透明石英反射防護蓋板（`28`）＋`P1–P7` 盲孔設計（不含排氣 Liner） |

## 物理與數值求解模型

* **雙視角同步 2D MAC 交錯網格求解器（`js/solver.js`、`js/topSolver.js`）**
  * **剖面視角 Side (`x–y`)（`492 × 74` 高解析網格，`dx = 1.00 mm`、`dy = 0.68–0.79 mm`，含傳片閥死區）**：於求解器固體遮罩中實體解析 Vulcan 四層旋轉支撐結構（`寬環 Rotor → Support Cylinder → 外延階梯式 Support Ring（距腔壁 3 mm 旋轉間隙，無固定式外側遮板）→ Uni Ring`）與 Radiance 單片階梯式 Edge Ring／支撐筒及同心 Rotor Cover 窄間隙；採 RK2 半拉格朗日動量對流、隱式紅黑高斯–賽德爾黏性擴散、各向異性壓力泊松投影（預計算係數 Red-Black SOR）、理想氣體 Boussinesq 熱浮力 $f_y = g (T - T_{\text{ref}})/T$、旋轉晶圓 Ekman 邊界層離心泵送、渦度約束（Vorticity Confinement）、熱傳與 $O_2$ 濃度／局部滯留時間傳輸。
  * **上視角度 Top-Down (`x–z`)（`104 × 104` 圓形腔體＋左側 SVB 凹槽）**：與剖面共用同一組 `computeChamberGeometryMm` 幾何參數，深度平均 Navier–Stokes、Hele-Shaw 壁面阻力、晶圓 Couette 切向旋流與離心泵送，完整耦合 **1D 單端給氣分流歧管模型（Bajura–Jones 靜壓回復 ＋ Fanno 摩擦壓降）**。
* **可變壓／變溫氣體物性與混合氣（`js/constants.js`）**：支援 `N₂`、`Ar`、`He`、`H₂`、`O₂`、`NH₃`（含 Vulcan 上反射板微量 He 急冷雙元混合導熱計算），採用 Sutherland 黏度公式、溫度相依熱導率與二元擴散係數。
* **渦流與滯留區視覺化（`js/renderer.js`、`js/topRenderer.js`）**：提供等弧長 RK2 渦流流線、對數尺度自適應速度向量（白色主流／黃色逆流回流）、2D Q-criterion 渦核方向標記（`↺`/`↻`）、等溫線與 6 種場域色階（`|V|`、`T`、`ΔP`、`O₂`、`ω`、滯留時間 `τ`）。
* **AMAT 原廠專利配方與 Recipe 曲線（`js/charts.js`）**：依腔體壓力等級自動篩選 6 組 Vulcan 常壓專利（`US7414224B2`、`US8939760B2`、`US8222574B2`、`US6828234B2`、`US6215106B1`、`US7700376B2`）與 8 組 Radiance 真空專利（`US6897131B2`、`US6803297B2`、`US6927169B2`、`US9117661B2`、`US7112763B2`、`US7972441B2`、`US20230115130A1`、`US20230178365A1`），支援一鍵播放 Recipe 溫度曲線（含 Vulcan 尖峰後自動觸發 2 孔微量 He 急冷）、$O_2$ 吹掃瞬態測試與高解析 PNG／徑向剖面 CSV 匯出。

## 免責聲明

本模擬器係依據公開美國專利文獻與經典傳輸現象方程式所建立之教學與工程分析視覺化工具，與 Applied Materials, Inc. 無任何官方隸屬或授權關係。
