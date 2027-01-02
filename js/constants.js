/**
 * AMAT Vantage® Vulcan® / Centura® Radiance® RTP Chamber CFD Simulator (v95)
 * Physical constants, temperature-dependent gas properties,
 * chamber geometries (based on US7414224B2 Vulcan backside RTP, US10845249B2 FIG. 1 / US6280183B1 / US10128144B2 / US6897131B2 Radiance specs,
 * and WO2009109896A1 Fig. 1–6 confirmed Mattson Helios® XP structure),
 * and standard RTP process presets.
 */
(function (global) {
  'use strict';

  const R_UNIVERSAL = 8.314462618; // J / (mol·K)
  const TORR_TO_PA = 133.3223684;
  const STD_TEMP_K = 273.15;       // Standard temperature for SLM (0 °C)
  const STD_PRESS_TORR = 760.0;    // Standard pressure for SLM (1 atm)
  const GRAVITY = 9.80665;         // m/s^2
  const KB = 1.380649e-23;         // Boltzmann constant (J/K)

  /**
   * Gas thermodynamic & transport properties.
   * Dynamic viscosity via Sutherland's law:
   *   mu(T) = mu0 * (T / T0)^1.5 * (T0 + S) / (T + S)
   * Thermal conductivity scaled with temperature via power law:
   *   k(T) = k0 * (T / 300)^kExp
   */
  const GASES = {
    N2: {
      id: 'N2',
      name: 'N₂ (氮氣)',
      formula: 'N₂',
      molarMass: 0.0280134, // kg/mol
      mu0: 1.781e-5,        // Pa·s at T0
      T0: 300.55,           // K
      S: 111.0,             // Sutherland constant K
      cp: 1040.0,           // J/(kg·K)
      k0: 0.0259,           // W/(m·K) at 300 K
      kExp: 0.80,
      dMol: 3.64e-10,       // Kinetic diameter (m)
      D_O2_std: 2.05e-5     // Binary O2 diffusivity at 1 atm, 300 K (m^2/s)
    },
    Ar: {
      id: 'Ar',
      name: 'Ar (氬氣)',
      formula: 'Ar',
      molarMass: 0.039948,
      mu0: 2.27e-5,
      T0: 300.0,
      S: 144.4,
      cp: 520.3,
      k0: 0.0177,
      kExp: 0.72,
      dMol: 3.40e-10,
      D_O2_std: 1.95e-5
    },
    He: {
      id: 'He',
      name: 'He (氦氣)',
      formula: 'He',
      molarMass: 0.0040026,
      mu0: 1.99e-5,
      T0: 300.0,
      S: 79.4,
      cp: 5193.0,
      k0: 0.1553,
      kExp: 0.70,
      dMol: 2.60e-10,
      D_O2_std: 7.36e-5
    },
    H2: {
      id: 'H2',
      name: 'H₂ (氫氣)',
      formula: 'H₂',
      molarMass: 0.0020159,
      mu0: 8.95e-6,
      T0: 300.0,
      S: 72.0,
      cp: 14304.0,
      k0: 0.1869,
      kExp: 0.76,
      dMol: 2.89e-10,
      D_O2_std: 7.90e-5
    },
    O2: {
      id: 'O2',
      name: 'O₂ (氧氣)',
      formula: 'O₂',
      molarMass: 0.0319988,
      mu0: 2.07e-5,
      T0: 300.0,
      S: 127.0,
      cp: 918.0,
      k0: 0.0266,
      kExp: 0.82,
      dMol: 3.46e-10,
      D_O2_std: 2.08e-5
    },
    NH3: {
      id: 'NH3',
      name: 'NH₃ (氨氣)',
      formula: 'NH₃',
      molarMass: 0.017031,
      mu0: 1.02e-5,
      T0: 300.0,
      S: 370.0,
      cp: 2175.0,
      k0: 0.0247,
      kExp: 1.05,
      dMol: 2.90e-10,
      D_O2_std: 2.30e-5
    }
  };

  /**
   * Compute gas transport properties at chamber pressure (Torr) and temperature (K).
   */
  function computeGasProperties(gasId, pressureTorr, tempK) {
    const g = GASES[gasId] || GASES.N2;
    const T = Math.max(250, Math.min(1800, tempK));
    const P_pa = Math.max(1.0, pressureTorr * TORR_TO_PA);

    const rho = (P_pa * g.molarMass) / (R_UNIVERSAL * T);
    const mu = g.mu0 * Math.pow(T / g.T0, 1.5) * ((g.T0 + g.S) / (T + g.S));
    const nu = mu / rho;
    const k = g.k0 * Math.pow(T / 300.0, g.kExp);
    const alpha = k / (rho * g.cp);
    const Pr = nu / alpha;

    // Binary diffusion coefficient D ~ T^1.75 / P
    const D_species = g.D_O2_std * Math.pow(T / 300.0, 1.75) * (STD_PRESS_TORR / Math.max(0.5, pressureTorr));

    // Mean free path lambda = kB * T / (sqrt(2) * pi * d^2 * P)
    const meanFreePath = (KB * T) / (Math.SQRT2 * Math.PI * g.dMol * g.dMol * P_pa);

    return {
      gas: g,
      rho,
      mu,
      nu,
      k,
      cp: g.cp,
      alpha,
      Pr,
      D_species,
      meanFreePath
    };
  }

  /**
   * Compute binary gas mixture transport properties when Vulcan Upper Reflector He Quench is active.
   * Bulk density & viscosity follow exact bulk molar fraction (heMoleFrac), while upper-gap thermal
   * conductivity & diffusivity optionally account for localized low-MW He boundary-layer enrichment (heThermalFrac)
   * directly beneath the 2 upper reflector ports (US8980767B2 / US8939760B2).
   */
  function computeGasMixtureProperties(gasId, pressureTorr, tempK, heMoleFrac, heThermalFrac) {
    const xHe = Math.max(0, Math.min(1, heMoleFrac || 0));
    const xTh = Math.max(xHe, Math.min(1, heThermalFrac !== undefined ? heThermalFrac : xHe));
    const base = computeGasProperties(gasId, pressureTorr, tempK);
    if (xTh <= 1e-4 || gasId === 'He') return base;
    const he = computeGasProperties('He', pressureTorr, tempK);
    const x1 = 1 - xHe;
    const x1Th = 1 - xTh;

    const mMix = x1 * base.gas.molarMass + xHe * he.gas.molarMass;
    const rho = x1 * base.rho + xHe * he.rho;
    const cp = (x1 * base.gas.molarMass * base.cp + xHe * he.gas.molarMass * he.cp) / Math.max(1e-9, mMix);
    const mu = x1 * base.mu + xHe * he.mu;
    // Mason-Saxena / Wassiljewa blended thermal conductivity in wafer-reflector conductive gap
    const kArith = x1Th * base.k + xTh * he.k;
    const kHarm = 1 / (x1Th / Math.max(1e-6, base.k) + xTh / Math.max(1e-6, he.k));
    const k = 0.58 * kArith + 0.42 * kHarm;
    const nu = mu / Math.max(1e-12, rho);
    const alpha = k / Math.max(1e-12, rho * cp);
    const Pr = nu / Math.max(1e-12, alpha);
    const D_species = x1 * base.D_species + xHe * he.D_species;
    const meanFreePath = x1 * base.meanFreePath + xHe * he.meanFreePath;

    return {
      gas: base.gas,
      heMoleFrac: xHe,
      heThermalFrac: xTh,
      rho,
      mu,
      nu,
      k,
      cp,
      alpha,
      Pr,
      D_species,
      meanFreePath
    };
  }

  /**
   * Chamber geometries based on AMAT US7414224B2 (Backside-heated RTP / Vantage Vulcan),
   * US6280183B1 & US10128144B2 (stepped Edge Ring, downward light-seal outer shoulder & rotating quartz support cylinder),
   * and US6897131B2 (Radiance).
   * All dimensions in millimeters (mm).
   */
  const CHAMBERS = {
    vulcan_300: {
      id: 'vulcan_300',
      name: 'Vantage® Vulcan® (300 mm · 常壓背照內嵌式 · ~760T)',
      galleryTitle: 'AMAT Vantage® Vulcan®',
      shortName: 'Vulcan 300mm 常壓',
      platform: 'Vulcan',
      vendor: 'AMAT',
      category: 'RTP',
      heatingTag: '背照',
      pressureTag: '常壓',
      image: 'assets/tools/vulcan.jpg',
      shortSpecs: ['300 mm', '背照', '常壓'],
      summary: '下置內嵌式蜂巢燈頭消除圖案負載效應（PLE），搭配常壓四層旋轉支撐、多孔 MWBC 透明石英蓋板（孔數孔徑未揭露，示意）與上反射板 2 孔微量 He 急冷（經間隙與多孔蓋板擴散，推定）。',
      chamberArch: 'nested_backside', // US8939760B2 Fig. 1A / US8658947B2 Fig. 1 & 3: nested bottom lamphead inside enlarged levitated rotor & quartz support cylinder, stepped Support Ring extending to chamber wall (3 mm gap), external lead-screw stator lift
      isAtmospheric: true,   // Atmospheric-pressure RTP chamber (~740–780 Torr near 1 atm; NOT a low-P vacuum ISSG chamber!)
      minPressureTorr: 700,
      maxPressureTorr: 800,
      defaultPressureTorr: 760,
      defaultPresetId: 'us7414224',
      heatingSide: 'bottom', // Nested bottom honeycomb lamphead (106) + continuous lower quartz window (114) & fixed quartz pins (144); upper cooling/reflector plate (180) + P1-P7 pyrometers
      waferDiaMm: 300,
      chamberDiaMm: 430,     // Cylindrical chamber body (102)
      reflectorDiaMm: 294,   // Upper cooling/reflector plate (180) sensing/quench span
      nestedLampheadDiaMm: 288, // 可調參數，非實測機台尺寸（內嵌式下蜂巢燈頭外徑，與轉子／支撐筒內壁保留環狀間隙）
      upperGapMm: 22,        // Upper cross-flow & cooling plate cavity (Gr ∝ H³ reduced ~61% vs 30mm)
      waferThickMm: 0.78,    // Standard 300 mm silicon wafer thickness (780 µm = 0.78 mm, 1:1 physical ratio)
      lowerGapMm: 34,        // Vertical space for nested bottom honeycomb lamphead (106), lower quartz window (114) & lift-pin cavity
      // Vulcan 四層旋轉支撐結構（由下而上：Rotor -> Support Cylinder -> Support Ring -> Uni Ring；無固定式外側環狀遮板）
      uniRingWidthMm: 14.0,            // 可調參數，非實測機台尺寸（Uni Ring 晶圓外緣徑向寬度，r = 150–164 mm）
      uniRingLedgeOverlapMm: 2.0,      // 可調參數，非實測機台尺寸（Uni Ring 內側晶圓承載台階重疊寬度，r = 148–150 mm）
      uniRingLedgeThickMm: 1.6,        // 可調參數，非實測機台尺寸（Uni Ring 內側承載台階垂直厚度，上表面與晶圓齊平）
      supportRingThickMm: 2.4,         // 可調參數，非實測機台尺寸（Support Ring 內側承載區垂直厚度，位於 Uni Ring 下方）
      supportRingWallGapMm: 3.0,       // 可調參數，非實測機台尺寸（Support Ring 外緣與腔壁間之旋轉間隙，預設 3.0 mm，外徑 = chamberRadMm - 3.0 = 212 mm）
      supportRingOuterTopDropMm: 0.8,  // 可調參數，非實測機台尺寸（Support Ring 在 Uni Ring 外側向上延伸覆蓋區頂面，距晶圓／Uni Ring 上緣之階梯微差）
      supportRingShoulderDropMm: 3.2,  // 可調參數，非實測機台尺寸（Support Ring 外側往下延伸、套住 Support Cylinder 外緣之遮光肩部／light seal 高度）
      supportRingShoulderThickMm: 4.0, // 可調參數，非實測機台尺寸（Support Ring 向下遮光肩部徑向壁厚，套於 Support Cylinder 外側 r = 198–202 mm）
      supportCylInRadMm: 188.0,        // 可調參數，非實測機台尺寸（旋轉石英支撐筒 Support Cylinder 內半徑，實體承接於寬環 Rotor 上方與 Support Ring 下方）
      supportCylWallMm: 10.0,          // 可調參數，非實測機台尺寸（旋轉石英支撐筒 Support Cylinder 徑向壁厚，r = 188–198 mm）
      rotorInRadMm: 182.0,             // 可調參數，非實測機台尺寸（磁浮轉子 Rotor 內半徑，位於 Support Cylinder 底部之寬環磁浮轉子）
      rotorWidthMm: 20.0,              // 可調參數，非實測機台尺寸（磁浮轉子 Rotor 徑向寬度，r = 182–202 mm，距腔壁保留 13 mm 間隙）
      rotorBotMm: 3.0,                 // 可調參數，非實測機台尺寸（磁浮轉子 Rotor 底部距腔底懸浮高度）
      rotorTopMm: 20.5,                // 可調參數，非實測機台尺寸（磁浮轉子 Rotor 上緣／Support Cylinder 下緣交界高度）
      maxRpm: 240,
      defaultLowerPurgeSlm: 0,         // Vulcan 實機無下腔吹掃（Low Purge）
      inletSlitHeightMm: 11,
      exhaustMode: 'side',   // Opposite upper-right side exhaust (166, US8939760B2 Fig. 1A) down to atmospheric throttle valve (164)
      exhaustArcDeg: 16,     // ~118 mm exhaust flange width
      slitValveType: 'vulcan_lmotion',
      pyrometerCount: 7,
      pumpSpeedLps: 2.8,     // Atmospheric house/scrubber exhaust draw (~110 SLM @ 1 atm, 325 K)
      valveCmaxLps: 4.2,     // Calibrated atmospheric exhaust butterfly damper full-open conductance (L/s)
      mwbcCoverThickMm: 2.25,// US9449858B2 transparent quartz reflector cover + standoff gap thickness
      // Lift Pins（頂針）結構配置（工程可調參數，非實測機台尺寸）
      hasLiftPins: true,               // 工程可調參數，非實測機台尺寸（配置 3 根 120° 均佈石英／陶瓷頂針）
      liftPinCount: 3,                 // 工程可調參數，非實測機台尺寸（頂針數量）
      liftPinPcrMm: 95.0,              // 工程可調參數，非實測機台尺寸（頂針分佈半徑 Pitch Circle Radius ≈ 95 mm，位於晶圓 150 mm 與 Support Cylinder / Uni Ring 內側）
      liftPinDiaMm: 3.2,               // 工程可調參數，非實測機台尺寸（石英／陶瓷頂針桿徑）
      liftPinTubeDiaMm: 6.0,           // 工程可調參數，非實測機台尺寸（下石英窗／燈頭內側 Lift Pin 導管／套筒外徑）
      liftPinAnglesDeg: [90, 210, 330],// 工程可調參數，非實測機台尺寸（120° 均佈方位角，避開 P1–P7 與 2 孔 He 急冷口）
      description: '300mm AMAT Vantage® Vulcan® 常壓背照內嵌式 RTP（~760 Torr，US7414224B2 / US6280183B1 / US8939760B2）：下蜂巢燈頭（106）與完整無穿孔下石英窗（114）內嵌於四層旋轉支撐結構內徑中央——由下而上依序為寬環磁浮轉子（Rotor）→ 旋轉石英支撐筒（Support Cylinder）→ 外延階梯式支撐環（Support Ring，承載 Uni Ring 並一路向外延伸覆蓋整個外側環狀區域至距腔壁 3 mm 旋轉間隙，無固定式外側遮板，外側並具向下遮光肩部套住支撐筒外緣）→ 均勻環（Uni Ring，內側 2 mm 台階承載晶圓且上表面與晶圓齊平）；上置全寬平齊水冷反射急冷板（180）含 7 點上視高溫計、2 孔微量 He 急冷（50–500 sccm；He 孔僅開於反射板 180 底面，未貫穿 MWBC）與可選配 MWBC 多孔透明石英蓋板（28，孔數孔徑未揭露，示意，US9449858B2）——安裝 MWBC 時 He 出口落於反射板與 MWBC 間之支撐間隙（44），沿間隙橫向擴散後經 MWBC 多孔散出至晶圓上方（推定）；未安裝 MWBC 時 He 由反射板底面直出；實機無下腔吹掃（Low Purge）。3 支固定式石英頂針（144）立於下石英窗上方，晶圓交接靠旋轉支撐總成／磁浮轉子升降完成。'
    },
    radiance_300: {
      id: 'radiance_300',
      name: 'AMAT Centura® Radiance® (300 mm · 真空正照 · 1–760T)',
      galleryTitle: 'AMAT Centura® Radiance®',
      shortName: 'AMAT Centura® Radiance® 300mm 真空',
      platform: 'Centura® Radiance®',
      vendor: 'AMAT',
      category: 'RTP',
      heatingTag: '正照',
      pressureTag: '真空',
      image: 'assets/tools/radiance.jpg',
      shortSpecs: ['300 mm', '正照', '真空'],
      summary: '上置蜂巢燈頭搭配 1–760 Torr 真空／全壓反應腔與下置 7 點光管測溫，磁浮轉子置於腔體環形凹槽內並直接承載旋轉石英支撐筒，外部定子隔薄壁磁偶合驅動；無下腔吹掃（Low Purge）。',
      chamberArch: 'radiance_top',
      isAtmospheric: false,  // Full vacuum-to-atmospheric RTP chamber (1–760 Torr, primary 4–100 Torr USJ / ISSG / RTN)
      minPressureTorr: 1,
      maxPressureTorr: 760,
      defaultPressureTorr: 10,
      defaultPresetId: 'us6897131',
      heatingSide: 'top',    // Top honeycomb lamphead + upper quartz window; bottom reflector plate + P1-P7 pyrometers (US6897131B2)
      waferDiaMm: 300,
      chamberDiaMm: 430,     // 300mm Centura Radiance chamber with concentric rotor cover & maglev rotor
      reflectorDiaMm: 330,   // ~13 inches nickel-plated bottom reflector plate
      upperGapMm: 30,        // Wafer top to upper quartz window
      waferThickMm: 2.5,
      lowerGapMm: 5,         // Authentic US10845249B2 FIG. 1 compact wafer-to-reflector gap (patent range 3–9 mm)
      rotorWellDepthMm: 18,  // Outer annular groove depth below wafer for quartz Support Cylinder + Maglev Rotor
      edgeRingWidthMm: 14,   // 專利推估／可調參數，非實測機台尺寸（Edge Ring 晶圓外緣徑向寬度）
      edgeRingLedgeOverlapMm: 2.0,  // 專利推估／可調參數，非實測機台尺寸（參考 US6280183B1 / US7414224B2 內側承載台階重疊）
      edgeRingLedgeThickMm: 1.5,    // 專利推估／可調參數，非實測機台尺寸（Edge Ring 內側承載台階垂直厚度）
      edgeRingShoulderDropMm: 2.21, // 專利推估／可調參數，非實測機台尺寸（參考 US6280183B1 外側往下遮光肩部高度約 2.21 mm）
      edgeRingShoulderThickMm: 3.0, // 專利推估／可調參數，非實測機台尺寸（外側往下肩部徑向壁厚，套於旋轉石英筒外側形成 light seal）
      supportCylWallMm: 4.0,        // 專利推估／可調參數，非實測機台尺寸（旋轉石英支撐筒壁厚，位於外側肩部以內）
      rotorCoverGapMm: 3.0,         // 專利推估／可調參數，非實測機台尺寸（同心 Rotor Cover 與 Edge Ring／肩部間之窄間隙）
      rotorCoverThickMm: 6.2,       // 專利推估／可調參數，非實測機台尺寸（同心 Rotor Cover 垂直厚度，涵蓋晶圓至肩部下緣）
      maxRpm: 240,
      defaultLowerPurgeSlm: 0,         // Radiance 實機無下腔吹掃（Low Purge）
      inletSlitHeightMm: 12,
      exhaustMode: 'side',
      exhaustArcDeg: 14,     // ~104 mm Centura 300mm exhaust manifold port
      slitValveType: 'centura_45deg',
      pyrometerCount: 7,
      pumpSpeedLps: 185,     // Centura 300mm cluster dry vacuum pump class (~665 m^3/h)
      valveCmaxLps: 380,     // ISO63 butterfly PCV conductance (L/s)
      hasMwbc: false,
      mwbcEnabled: false,
      mwbcCoverThickMm: 0,   // Radiance 實機無 MWBC；反射板直接對向晶圓背面
      // Lift Pins（頂針）結構配置（工程可調參數，非實測機台尺寸）
      hasLiftPins: true,               // 工程可調參數，非實測機台尺寸（配置 3 根 120° 均佈石英／陶瓷頂針）
      liftPinCount: 3,                 // 工程可調參數，非實測機台尺寸（頂針數量）
      liftPinPcrMm: 95.0,              // 工程可調參數，非實測機台尺寸（頂針分佈半徑 Pitch Circle Radius ≈ 95 mm，位於晶圓 150 mm 與 Support Cylinder / Edge Ring 內側）
      liftPinDiaMm: 3.2,               // 工程可調參數，非實測機台尺寸（石英／陶瓷頂針桿徑）
      liftPinTubeDiaMm: 6.0,           // 工程可調參數，非實測機台尺寸（底部反射板與下腔升降套筒導管外徑）
      liftPinAnglesDeg: [90, 210, 330],// 工程可調參數，非實測機台尺寸（120° 均佈方位角，避開 P1–P7 光管孔位）
      description: '300mm AMAT Centura® Radiance® 真空／全壓正照式 RTP 腔體（1–760 Torr，主力 4–100 Torr 低壓 USJ / ISSG / RTN，US6157106A / EP1744356A1 / US20230107536A1 / US10845249B2 FIG. 1 / US6897131B2）：上方配置高聳水冷蜂巢燈頭陣列（310/311/313/314）與水冷上石英窗（312），左側保留 Centura 45° 斜向傳片閥座與 30 孔下噴式 Gas Insert；下方中央水冷反射基座（330/335）抬升至晶圓背面僅 ~5 mm 緊湊反射腔間隙（專利範圍 3–9 mm）並貫穿 7 點光管高溫計（P1–P7, 334）與 3×120° 頂針套筒；腔體底座於中央反射台座外圍加工形成 U 形環形轉子凹槽（Annular Rotor Groove 444），磁浮轉子（Magnetic Rotor 438）以非接觸磁浮間隙置於腔體凹槽內並直接承載旋轉石英支撐筒（432）與階梯式 Edge Ring（114），外部磁浮定子（Stator 130/448）容置於不鏽鋼薄壁（108）外側大氣側定子室（133）中跨壁磁偶合驅動；上方由坐落於腔體台階（134）的同心 Rotor Cover（132）遮蔽凹槽（3 mm 迷宮間隙底端零通量隔離）。實機無下腔吹掃（Low Purge）。'
    },
    astra_dsa_300: {
      id: 'astra_dsa_300',
      name: 'AMAT Vantage® Astra™ DSA (300 mm · 毫秒雷射退火)',
      galleryTitle: 'AMAT Vantage® Astra™ DSA',
      shortName: 'Astra™ DSA',
      platform: 'Astra™ DSA',
      vendor: 'AMAT',
      category: 'DSA',
      heatingTag: '雷射掃描',
      pressureTag: '常壓',
      image: 'assets/tools/astra_dsa.jpg',
      shortSpecs: ['300 mm', '雷射掃描', '常壓 +2T', '<1 ms Dwell'],
      summary: '腔外移動式 Gantry 垂直雷射掃描（光束 90° 垂直穿透連續 Quartz Window 照射 780 µm 晶圓），搭配 SiC Shadow Ring（邊緣遮蔽環，US7923280B2）、3× Shadow Pins（232）＋3× Wafer Lift Pins（230）兩段式升降、Heated Vacuum Chuck、右側主進氣與左側開放式河道狀透明石英導流槽（無多孔擋片）及 +2.0 Torr 差壓控制。',
      chamberArch: 'laser_dsa',
      isAtmospheric: true,
      isDifferentialPressure: true,  // 相對環境大氣壓正壓差壓控制（pressureTorr = ambientAtmTorr + gaugePressureTorr）
      minAmbientAtmTorr: 740.0,
      maxAmbientAtmTorr: 780.0,
      defaultAmbientAtmTorr: 760.0,
      minGaugePressureTorr: 0.0,
      maxGaugePressureTorr: 10.0,
      defaultGaugePressureTorr: 2.0,
      minPressureTorr: 740.0,
      maxPressureTorr: 790.0,
      defaultPressureTorr: 762.0,
      defaultPresetId: 'dsa_nisi',
      heatingSide: 'laser_top',      // 腔外移動式 Gantry 固定高度水平移動，90° 垂直雷射光束穿透頂部完整連續 Quartz Window＋右側主進氣（門對面 3 點鐘）→ 左側 Door-side Exhaust（9 點鐘）
      waferDiaMm: 300,
      chamberDiaMm: 430,             // 文獻／工程可調參數：300 mm 腔體外徑（非實測機台尺寸）
      reflectorDiaMm: 300,
      upperGapMm: 26,                // 文獻／工程可調參數：晶圓上表面至頂部完整連續 Quartz Window 間距
      waferThickMm: 0.78,            // 實機 300 mm 矽晶圓標準厚度 780 µm（0.78 mm；剖面流場網格、視覺比例與 1D 雷射熱模型全面對齊 780 µm）
      lowerGapMm: 24,                // 文獻／工程可調參數：Heated Vacuum Chuck 與 X-Y Scanning Stage 垂直總高
      chuckDiaMm: 324,               // 文獻／工程可調參數：Heated Vacuum Chuck 真空加熱承載台外徑（完整托住 300 mm 晶圓）
      chuckThickMm: 10.5,            // 文獻／工程可調參數：Heated Vacuum Chuck 垂直厚度（內嵌加熱元素與真空抽氣溝槽）
      stageWidthMm: 256,             // 文獻／工程可調參數：X-Y Scanning Stage 底座寬度
      laserWindowWidthMm: 316,       // 文獻／工程可調參數：頂部完整連續 Quartz Window 寬度（半寬 158 mm，覆蓋整個 300 mm 晶圓掃描寬度）
      laserWindowThickMm: 3.0,       // 文獻／工程可調參數：頂部完整連續 Quartz Window 厚度
      windowPurgeSlm: 1.5,           // 保留欄位，求解器已關閉且不當成進氣
      maxRpm: 0,                     // DSA 晶圓由 Heated Vacuum Chuck 真空吸附固定於 X-Y 平台，不旋轉
      defaultLowerPurgeSlm: 0,
      inletSlitHeightMm: 11,
      inletArcDeg: 26,               // 右側 3 點鐘方向（門對面）主進氣弧寬
      exhaustMode: 'door_side',      // 排氣位於左側 Door 端（9 點鐘方向傳片門側），無 Shield Exhaust
      exhaustArcDeg: 20,             // 左側 9 點鐘方向 Door-side Exhaust 排氣弧寬
      slitValveType: 'vulcan_lmotion',
      pyrometerCount: 0,
      pumpSpeedLps: 2.8,
      valveCmaxLps: 4.2,
      mwbcCoverThickMm: 0,
      hasLiftPins: true,             // AMAT US7923280B2 / US12020977B2: 3× Wafer Lift Pins (230) 穿過 Heated Vacuum Chuck + 3× 較長 Shadow Pins (232) 兩段式頂起 SiC Shadow Ring
      liftPinCount: 3,               // 3×120° 晶圓頂針 (Substrate Lift Pins 230)
      liftPinPcrMm: 95.0,            // 晶圓頂針分佈半徑 r = 95 mm（位於 300 mm 晶圓與 Heated Vacuum Chuck 內側）
      liftPinDiaMm: 3.0,             // 晶圓頂針桿徑 (mm)
      liftPinTubeDiaMm: 5.8,         // 晶圓頂針導套外徑 (mm)
      liftPinAnglesDeg: [90, 210, 330], // 120° 均佈方位角
      // SiC Shadow Ring (Energy Blocker 226/300) & 3× Shadow Pins (232) — US7923280B2 / US7754518B2 / US12486576B2
      hasShadowRing: true,
      shadowRingMaterial: 'SiC',     // 實機碳化矽 (SiC) 邊緣遮蔽環
      shadowRingOverlapMm: 3.0,      // US7923280B2: 內伸遮蔽唇覆蓋晶圓最外緣 <= 3 mm (r = 147–150 mm)
      shadowRingOutRadMm: 164.0,     // 外緣落座於 Heated Vacuum Chuck 周緣 (r = 152–164 mm)
      shadowRingThickMm: 4.1,        // US7923280B2: 本體最厚處 <= 5 mm
      shadowRingLipThickMm: 1.4,     // US7923280B2: 內緣切薄遮蔽唇 < 3 mm
      shadowRingClearanceMm: 1.4,    // US7923280B2: 製程態與晶圓表面非接觸間隙 < 2 mm
      shadowPinCount: 3,             // 3×120° 遮蔽環頂針 (Shadow Pins 232，較長並附限位止擋 242 與彈簧 244)
      shadowPinPcrMm: 158.0,         // 外圈頂針分佈半徑 r = 158 mm（位於晶圓外緣 150 mm 以外、Shadow Ring 耳片下方）
      shadowPinAnglesDeg: [30, 150, 270], // 120° 均佈方位角（與晶圓頂針錯開 60° 且避開進排氣口）
      shadowPinDiaMm: 3.0,
      // 預設 DSA 雷射、預熱與真空吸附參數
      defaultPreheatTempC: 350,
      defaultLaserPowerDensityKwCm2: 180,
      defaultScanSpeedMmS: 150,
      defaultBeamWidthUm: 75,
      defaultLaserAbsorptance: 0.55,
      defaultVacuumChuckClamped: true,
      description: '300mm AMAT Vantage® Astra™ DSA 毫秒級動態表面退火腔體（相對大氣壓 +2.0 Torr 正壓差壓控制，預設 762.0 Torr Abs，參考 US7494272B2 / US7923280B2 / US20110204045A1 / AMAT 0200-35018）：採腔外移動式 Gantry 垂直雷射掃描架構——雷射光學頭位於頂部完整連續 Quartz Window（覆蓋整個 300 mm 晶圓掃描寬度）正上方固定高度水平移動，光束 90° 垂直穿透石英窗照射 780 µm（0.78 mm）矽晶圓；晶圓由 100–500°C Heated Vacuum Chuck 均勻真空吸附並配置 X-Y 平台（0 RPM）；外圍配備 SiC Shadow Ring（碳化矽邊緣遮蔽環 226，內伸唇覆蓋晶圓最外緣 ≤ 3 mm、非接觸淨空 < 2 mm 以防雷射邊緣過燒，US7923280B2）與兩段式頂針機構（外圈 3× 較長 Shadow Pins 232 附限位止擋 242 與彈簧 244 先頂起 Shadow Ring 至高位，內側 3× Wafer Lift Pins 230 穿過 Chuck 頂起晶圓至傳片位）；右側主製程進氣（3 點鐘）掃過晶圓後經左側開放式河道狀塊狀石英導流槽（Quartz Flow-Guide Insert，排氣口正面完全無多孔擋片）平滑匯流至 Door-side Exhaust（9 點鐘）排出。'
    },
    producer_pyra_300: {
      id: 'producer_pyra_300',
      name: 'AMAT Producer® Pyra® Anneal (Gershwin)',
      galleryTitle: 'AMAT Producer® Pyra® Anneal',
      shortName: 'Producer® Pyra®',
      platform: 'Producer® Twin Chamber® (GT3)',
      vendor: 'AMAT',
      category: 'Anneal',
      heatingTag: '電阻加熱',
      pressureTag: '微減壓',
      image: 'assets/tools/producer_pyra.jpg',
      shortSpecs: ['300 mm', 'Twin Site', '雙區電阻加熱'],
      heatingMethodLabel: '雙區電阻加熱盤 (Dual-Zone Resistive · Twin Site)',
      pressureControlLabel: '減壓 / 常壓 (18–760 Torr · Site A + Site B 排氣管匯流 → 共用單一 PCV → Pump)',
      summary: 'Twin Site 雙區電阻加熱盤＋雙組頂部 Matte Showerhead 均勻向下進氣（50%/50% 分流）；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓＋Vacuum Chuck＋3×Lift Pins。',
      chamberArch: 'pyra_anneal',
      isTwinSite: true,
      isAtmospheric: false,          // 減壓／常壓 18–760 Torr（接真空泵＋控壓閥 PCV）
      minPressureTorr: 18,
      maxPressureTorr: 760,
      defaultPressureTorr: 530,
      defaultPresetId: 'pyra_cu_reflow',
      heatingSide: 'pedestal_bottom',// 雙區電阻式陶瓷加熱盤由下加熱晶圓（不觸發 RTP 燈頭與 He 急冷分支）
      rotationSupported: false,      // 晶圓固定於 Vacuum Chuck 上不旋轉
      maxRpm: 0,
      defaultLowerPurgeSlm: 0,
      waferDiaMm: 300,
      chamberDiaMm: 430,             // 文獻／工程可調參數，非實測機台尺寸（單站有效內徑）
      twinTotalWidthMm: 984,         // 文獻／工程可調參數，非實測機台尺寸（Twin Chamber 剖面全網域寬度，dx = 984 / 492 = 2.00 mm）
      centerExhaustWidthMm: 64,      // 保留舊鍵相容佔位（v93 中央為實體 Common Chamber Wall＋Heater 上方製程間隙高度局部連通通道 Inter-Site Passage，非中央排氣出口）
      twinSitePitchMm: 508,          // 文獻／工程可調參數，非實測機台尺寸（Site A 與 Site B 中心距）
      reflectorDiaMm: 316,           // 文獻／工程可調參數，非實測機台尺寸
      showerheadDiaMm: 316,          // 文獻／工程可調參數，非實測機台尺寸（頂部 Matte Showerhead 直徑 ~310–320 mm）
      showerheadThickMm: 5.0,        // 文獻／工程可調參數，非實測機台尺寸（Showerhead 面板厚度）
      pedestalDiaMm: 310,            // 文獻／工程可調參數，非實測機台尺寸（雙區電阻加熱盤外徑，r = 155 mm）
      pedestalInnerZoneRadMm: 95.0,  // 文獻／工程可調參數，非實測機台尺寸（內區電阻線圈半徑 r = 0–95 mm）
      pedestalOuterZoneRadMm: 155.0, // 文獻／工程可調參數，非實測機台尺寸（外區電阻線圈外緣半徑 r = 95–155 mm）
      pedestalThickMm: 12.0,         // 文獻／工程可調參數，非實測機台尺寸（陶瓷加熱盤垂直厚度）
      pedestalStemDiaMm: 76.0,       // 文獻／工程可調參數，非實測機台尺寸（中心支撐軸外徑）
      upperGapMm: 22,                // 文獻／工程可調參數，非實測機台尺寸（晶圓上表面至 Matte Showerhead 噴氣面間隙）
      waferThickMm: 2.5,             // 2D CFD 網格視覺厚度表示（熱模型採用標準 0.775 mm）
      lowerGapMm: 30,                // 文獻／工程可調參數，非實測機台尺寸（加熱盤、支撐軸與底部獨立排氣腔總高）
      linerInnerInRadMm: 184.0,      // 保留相容數值佔位（v87 依實機確認已徹底移除，不建立固體邊界亦不繪製）
      linerInnerOutRadMm: 188.0,     // 保留相容數值佔位（v87 已移除）
      linerOuterInRadMm: 200.0,      // 保留相容數值佔位（v87 已移除）
      linerOuterOutRadMm: 204.0,     // 保留相容數值佔位（v87 已移除）
      inletSlitHeightMm: 11,
      exhaustMode: 'dual_inner_bottom',
      exhaustArcDeg: 360,
      slitValveType: 'vulcan_lmotion',
      pyrometerCount: 0,
      pumpSpeedLps: 6.5,             // 文獻／工程可調參數，非實測機台尺寸（微減壓乾式幫浦等效抽速）
      valveCmaxLps: 10.5,            // 文獻／工程可調參數，非實測機台尺寸（控壓閥滿開導通率）
      mwbcCoverThickMm: 0,
      // Lift Pins（頂針）結構配置（文獻／工程可調參數，非實測機台尺寸）
      hasLiftPins: true,
      liftPinCount: 3,
      liftPinPcrMm: 95.0,
      liftPinDiaMm: 3.2,
      liftPinTubeDiaMm: 6.0,
      liftPinAnglesDeg: [90, 210, 330],
      description: '300mm AMAT Producer® Pyra® Anneal (Gershwin，Producer® Twin Chamber® GT3 完整 Twin Site，18–760 Torr 減壓／常壓，參考公開產品資訊與 US20260028689A1)：兩站各自配置雙區電阻式陶瓷加熱盤（Inner Zone r = 0–95 mm / Outer Zone r = 95–155 mm）、Vacuum Chuck 真空吸附（0 RPM）、3×120° 同步 Lift Pins 與正面 Dual Slit Valves；上方共用進氣總管 50%/50% 分流至雙組 Matte Showerhead（Ø316 mm）均勻垂直向下噴氣；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓排出至乾泵（Dry Pump）（未公開細部尺寸為文獻／工程可調參數，非實測機台尺寸）。'
    },
    mattson_helios_300: {
      id: 'mattson_helios_300',
      name: 'Mattson Helios® XP',
      galleryTitle: 'Mattson Helios® XP',
      shortName: 'Mattson Helios® XP',
      platform: 'Helios® XP',
      vendor: 'Mattson',
      category: 'RTP',
      heatingTag: '雙面線性燈',
      pressureTag: '常壓',
      image: 'assets/tools/mattson_helios.jpg',
      shortSpecs: ['300 mm', '雙面線性燈', '常壓 ATM', 'HotShield™', 'DTEC', 'Ripple™'],
      summary: '上下單層同方向平行線性鹵素燈 (18/19) RTP、薄型石英反應腔、上方多孔石英分氣板 / Liner Plate (36) + 開口 Collar Ring (38) + 折彎壓扁 TGF Tube (40)、右側多層分區多孔側進氣板 (26/60/61)、下方 Lower Quartz (7) 上表面不貫穿中心盲孔軸承座承載 Wafer Tray (22/32) 與 3× 尖端石英針 (58500053) 托載 780 µm 晶圓；外圍 6 片各 60° 薄型 SiC Guide Ring / HotShield™ 擺放於石英支撐件 (58600071 ＋ 石英釘 58500023) 上方，由左側門端上方 Tilt Cylinder 下壓帶動 Seesaw 翹翹板 (58600080) 繞中間支點 Fulcrum (58500059) 將腔內側端翹起頂高左側支撐件，讓 Robot 載著晶圓從支撐件下方進入放於 Pin 上、DTEC、Ripple™/MBC（WO2009109896A1 / US6752625B1）。',
      chamberArch: 'mattson_helios',
      isAtmospheric: true,
      pressureRangeTorr: [740, 780],
      minPressureTorr: 740,
      maxPressureTorr: 780,
      defaultPressureTorr: 760,
      o2SpecPpm: 1.0,
      minTempC: 200,
      maxTempC: 1300,
      rampRateRangeCS: [5, 250],
      defaultPresetId: 'helios_usj_spike',
      heatingSide: 'double_sided_linear', // Double-sided Upper + Lower Linear Halogen Lamp Banks (NOT single-sided honeycomb!)
      rotationSupported: true,
      defaultRpm: 90,
      maxRpm: 180,
      defaultDtecTopRatio: 0.50,
      dtecTopRatioRange: [0.30, 0.70],
      defaultLowerPurgeSlm: 0,
      waferDiaMm: 300,
      chamberDiaMm: 430,             // 薄型石英反應腔水平有效寬度（mm）
      reflectorDiaMm: 380,           // 上下冷卻反射罩與雙面線性鹵素燈陣列跨度
      upperLampBoxMm: 10.0,          // 上方線性鹵素燈與冷卻反射罩區高度（非流體區）
      lowerLampBoxMm: 10.0,          // 下方線性鹵素燈與冷卻反射罩區高度（非流體區）
      quartzWallThickMm: 3.0,        // 上／下薄型透明石英壁（6/7）厚度
      upperGapMm: 16.0,              // 薄型石英腔內晶圓上方流道＋上氣室／分氣板高度
      waferThickMm: 0.78,            // 實機 300 mm 矽晶圓標準厚度 780 µm（0.78 mm；剖面網格、視覺厚薄比例與熱模型全面對齊 780 µm）
      lowerGapMm: 16.0,              // 薄型石英腔內晶圓下方流道高度（容納短支撐針＋Wafer Tray＋中央軸心與軸承）
      hotShieldGapMm: 0.8,           // 6 片各 60° 薄型 SiC Guide Ring / HotShield™ 底面與晶圓上表面之水平非接觸微間隙（US6752625B1，1 格開放流體）
      hotShieldLipOverlapMm: 7.0,    // 6 片各 60° 薄型 SiC Guide Ring / HotShield™ 內緣向內覆蓋晶圓最外緣之徑向重疊寬度
      hotShieldWidthMm: 26.0,        // 6 片各 60° 薄型 SiC Guide Ring / HotShield™ 自晶圓外緣向外延伸之徑向寬度（r = 143–176 mm，外半段坐落於靜止石英支撐釘與 Ring Basement 上）
      ringBasementInRadMm: 166.0,    // 可傾斜透明石英環托盤 Ring-Tilt Tray / Ring Basement (PN 58600071 / US6752625B1 件號 30) 內半徑（與 90 RPM 旋轉 Wafer Tray r=162 mm 保留 4 mm 徑向淨空）
      ringBasementOutRadMm: 179.0,   // 可傾斜透明石英環托盤 Ring-Tilt Tray 外半徑（右側以 Quartz Fulcrum 58500059/58500029 為支點，左側門端由單邊升降機構 22/27 帶動上下傾斜讓位）
      segmentRestNailPcrMm: 172.5,   // 12× 石英環片支撐釘 Nail, Quartz, Segment Rest (PN 58500023 / 32，每片 60° 環片 2 支，隨 Ring-Tilt 托盤同步傾斜) 分佈半徑
      sharpPinPcrMm: 105.0,          // 固定於旋轉 Wafer Tray 上之 3× 尖端 10° 石英晶圓支撐針 (PN 58500053 / 件號 29/30) 分佈半徑
      // 上方 TGF 總成（依實機確認之 WO2009109896A1 Fig. 1–3, 6 結構）
      heliosLinerRadMm: 178.0,       // 多孔石英分氣板 / Liner Plate (36) 外半徑（大於晶圓、近 HotShield 外緣，不觸及左右腔壁）
      heliosLinerPorousRadMm: 146.0, // 分氣板中心多孔陣列 (42/44) 半徑；外圈 146–178 mm 為實心環緣 (46)
      heliosLinerHoleCount: 14,      // 剖面多孔陣列 (42/44) 開孔數
      heliosCollarInRadMm: 166.0,    // 開口環形 Collar Ring (38) 內半徑
      heliosCollarOutRadMm: 174.0,   // 開口環形 Collar Ring (38) 外半徑（於右上方 1–2 點鐘留缺口 48）
      heliosCollarNotchDegStart: 22, // Collar Ring 缺口 (48) 起始角（上視圖自 3 點鐘逆時針計，度）
      heliosCollarNotchDegEnd: 54,   // Collar Ring 缺口 (48) 結束角（1–2 點鐘方向）
      // 下方中心軸承旋轉總成（依實機確認之 WO2009109896A1 Fig. 1 結構）
      heliosTrayRadiusMm: 162.0,     // 旋轉透明石英托盤 Wafer Tray (22) 外半徑
      heliosTrayThickMm: 2.4,        // 透明石英托盤厚度
      heliosShaftDiaMm: 10.0,        // Wafer Tray 中央短軸心 (32) 直徑（約 10 mm，向下座落於下石英壁 7 上表面不貫穿中心盲孔／凹座內）
      heliosBearingOutRadMm: 14.0,   // 下石英壁上表面不貫穿中心盲孔內 Cage / Ball 軸承外半徑
      heliosBearingBallCount: 10,    // 中央軸承滾珠數量
      inletSlitHeightMm: 24,
      inletArcDeg: 28,
      exhaustMode: 'door_side',
      exhaustArcDeg: 24,
      slitValveType: 'vulcan_lmotion',
      pyrometerCount: 0,             // 不虛構感測器數量或波長（採用 Ripple™ Wafer Pyro + Lamp Pyro，安裝位置未揭露）
      pumpSpeedLps: 2.8,
      valveCmaxLps: 4.2,
      mwbcCoverThickMm: 0,
      hasLiftPins: false,            // 不套用 AMAT 三頂針垂直升降晶圓；傳片採實機 Guide Ring 單邊傾斜機構 (hasRingTilt)
      hasRingTilt: true,             // 實機 Guide Ring 單邊上下傾斜機構 (Ring-Tilt Tray 58600071 + 右側 Fulcrum 支點 58500059/58500029 + 左側門端單邊升降機構 22/27)，讓 Wafer 進出不撞環
      ringTiltMaxDeg: 4.5,           // 傳片時單邊上移傾斜角示意（以右側 Fulcrum 為支點，左側門端上移讓出 Robot 傳片通道）
      description: '300mm Mattson Helios® XP 雙面線性鹵素燈常壓 RTP（ATM 740–780 Torr、預設 760 Torr、O₂ < 1 ppm、200–1300°C、升溫 5–250 °C/s），依實機確認之 WO2009109896A1（Fig. 1–6）、US6752625B1（6×60° 分片薄型 SiC 環）與 Mattson Helios OEM 備品架構繪製：採薄型石英反應腔（上／下石英壁 6/7）與上下單層、同方向平行排列線性鹵素燈陣列（上燈 18 與下燈 19）；上方配置由開口環形 Collar Ring (38) 與多孔石英分氣板 / Liner Plate (36，中心多孔陣列 42/44＋外圈實心環緣 46) 圍成之上分配氣室，由右側引入經折彎壓扁成寬扁矩形出口之 TGF Tube (40/50/52/54) 偏心斜插進缺口 (48) 均壓後經孔陣垂直向下吹拂晶圓（約 18% 流量）；右側配置多層分區多孔石英主進氣板 (26/60/61，上中下分區 66/67/68，約 82% 流量) 水平掃過晶圓流向左側門端 (14) 常壓背壓控制排氣；下方採 Lower Quartz (7) 正中央上方不貫穿中心軸承盲孔／凹座，內置 Cage / Ball 軸承承載 Ø~10 mm Wafer Tray 中心軸心 (32) 旋轉，下石英壁底面保持完整氣密，以 90 RPM 帶動透明石英 Wafer Tray (22) 與 3× 尖端 10° 石英針 (PN 58500053 / 29/30) 托載 780 µm (0.78 mm) 300 mm 晶圓 (2)；外圍 6 片各 60° 薄型 SiC Guide Ring / HotShield™（r = 143–176 mm，製程時水平覆蓋晶圓最外緣且留 < 1 mm 非接觸微間隙）擺放於石英支撐件（Ring Basement / Ring-Tilt Tray, PN 58600071 ＋ 12× 石英支撐釘 PN 58500023，右側後支點 PN 58500029）上方；腔外左側門端上方裝有氣壓 Tilt Cylinder，傳片時由氣缸下壓帶動 Seesaw 翹翹板（Lever Deflection, PN 58600080）繞中間支點（Fulcrum, PN 58500059）將腔內側端翹起、頂高左側石英支撐件與 Guide Ring，讓 Robot 載著晶圓從支撐件下方進入並平放於 3× 石英針 (Pin) 上不撞環；並以 DTEC（預設 50%/50%）與 Ripple™ Pyrometer（Wafer Pyro + Lamp Pyro，安裝位置未揭露）主動放射率補償／MBC 控溫。'
    },
    screen_la3000_300: {
      id: 'screen_la3000_300',
      name: 'SCREEN LA-3000-U',
      galleryTitle: 'SCREEN LA-3000-U',
      shortName: 'SCREEN LA-3000-U',
      platform: 'LA-3000-U',
      vendor: 'SCREEN',
      category: 'FLA',
      heatingTag: '氙氣閃光燈',
      pressureTag: '正壓 +0.2kPa',
      image: 'assets/tools/screen_la3000.jpg',
      shortSpecs: ['300 mm', '氙氣閃光燈', '正壓 +0.2kPa', '0.5–10 ms'],
      summary: '300mm SCREEN LA-3000-U 氙氣閃光燈毫秒退火：正壓差壓控壓（+0.2 kPa / +1.5 Torr vs Atm → 761.5 Torr Abs）＋固定不動之石英凸點承載板（Quartz Bump Plate，表面微凸點托住晶圓背面）＋Bump Plate 外側 360° 閉合金屬多孔導流 Gas Ring（與晶圓齊平、座落於 Lower Quartz 上；腔壁 10 點與 4 點對角無外管進氣孔直吹金屬氣環外側後穿孔均勻吹拂晶圓）＋12 點鐘位置單側 Lift Arm（頂起晶圓越過 Gas Ring）＋9 點 Gate Valve 側排氣，下方 200–600°C 預熱＋上方 >1000°C 脈衝閃光。註：圖庫採用 SCREEN LA 系列（LA-3100）官方產品主圖；LA-3000-U 原廠圖 URL 未公開。',
      chamberArch: 'screen_fla',
      isAtmospheric: true,
      isDifferentialPressure: true,   // 實機正壓差壓控壓（預設 +0.2 kPa = +1.50 Torr vs Atm → 761.5 Torr Abs）
      minAmbientAtmTorr: 740.0,
      maxAmbientAtmTorr: 780.0,
      defaultAmbientAtmTorr: 760.0,
      minGaugePressureTorr: 0.0,
      maxGaugePressureTorr: 10.0,
      defaultGaugePressureTorr: 1.5,  // +0.2 kPa 正壓控壓 (0.2 kPa × 760 / 101.325 = +1.50 Torr)
      pressureRangeTorr: [740, 790],
      minPressureTorr: 740,
      maxPressureTorr: 790,
      defaultPressureTorr: 761.5,
      defaultPresetId: 'fla_usj_single',
      heatingSide: 'xenon_flash_top', // Upper Xenon Flash Lamp Array (Pulse) + Lower Assist Heating (200–600°C)
      rotationSupported: false,       // 靜止 300 mm 晶圓，不旋轉 (0 RPM)
      defaultRpm: 0,
      maxRpm: 0,
      defaultLowerPurgeSlm: 0,
      waferDiaMm: 300,
      chamberDiaMm: 430,              // 工程可調參數（非實測機台尺寸）
      reflectorDiaMm: 370,            // 上方鏡面反射板與氙氣閃光燈陣列跨度
      upperFlashBoxMm: 13.5,          // 上方氙氣閃光燈室＋鏡面反射板區高度（非流體區）
      upperQuartzWinMm: 3.5,          // 上方透光石英腔窗厚度
      upperGapMm: 22.0,               // 晶圓表層至上方透光石英腔窗之 N₂ 掃氣通道高度
      waferThickMm: 0.78,             // 實機 300 mm 矽晶圓厚度 780 µm (0.78 mm，與 1D FLA 熱模型同步)
      lowerGapMm: 11.5,               // 晶圓下方石英凸點板（Bump Plate）與單側 Lift Arm 空間高度
      lowerQuartzSepMm: 2.5,          // 下方輔助加熱隔離石英窗厚度
      lowerAssistBoxMm: 12.0,         // 下方鹵素燈輔助預熱室高度（200–600°C，非流體區）
      susceptorDiaMm: 318.0,          // 石英凸點板（Quartz Bump Plate）外徑
      inletSlitHeightMm: 16,
      inletArcDeg: 28,
      exhaustMode: 'gate_valve_side', // 上方環形 Gas Ring 兩側對稱 180° 雙進氣點導入 N₂ → 左側 Gate Valve 側常壓排氣
      exhaustArcDeg: 26,
      slitValveType: 'vulcan_lmotion',
      pyrometerCount: 0,              // LA-3000-U 實機測溫配置未揭露
      pumpSpeedLps: 2.8,
      valveCmaxLps: 4.2,
      mwbcCoverThickMm: 0,
      hasLiftPins: false,             // 不使用 AMAT 三頂針（改採實機單側 Lift Arm）
      hasLiftArm: true,               // SCREEN LA-3000-U 實機單側 Lift Arm 升降交接機構（與左側 Gate Valve 配合）
      // FLA 預設熱模型參數
      defaultPreheatTempC: 450,
      defaultPulseMode: 'single',
      defaultPulseWidthMs: 0.8,
      defaultSoakDurationMs: 4.0,
      defaultEnergyDensityJcm2: 25.15,
      description: '300mm SCREEN LA-3000-U 氙氣閃光燈毫秒退火機（Flash Lamp Annealer, FLA；參考 US7381928B2 / US9437456B2 / US12751237 / JP6438330 / US12219670 / US20180337076A1 與實機配置）：採分離式兩段加熱——上方平行管狀氙氣閃光燈陣列＋鏡面反射板＋透光石英腔窗（附金屬 Window Frame 壓框固定，0.5–10 ms Single / Long / Soak 脈衝將 780 µm 晶圓表層瞬時加熱至 >1000–1200°C 後靠矽本體極速自淬冷）；下方 Lower Quartz Window 之下配置不透明石英 Louver 百葉光路整流、雙層正交輔助預熱鹵素燈陣列（2-Tier Lamp Array, 200–600°C）、底部反射板，並於腔體下側配置對角兩支皆由下斜向上量測晶圓背面之放射溫度計——Pyro 1（220，~11 點鐘對應 Bump Plate 槽 78，斜上測背面）與 Pyro 2（230，~5 點鐘對應 Bump Plate 槽 73，斜上測背面）（US9390947B2 FIG. 4 / US12751237）；晶圓（0 RPM 靜止）背面由固定不動、表面帶微凸點的透明石英凸點板（Quartz Bump Plate）托住，並於 12 點鐘位置配置 US20230047855A1 FIG. 5 雙側對稱弧形擺臂式 Lift Arm（驅動座 13 ＋ 雙弧形臂 11 ＋ 4× 支撐針 12；Bump Plate 固定不動，製程時雙臂向外擺開退避、傳片時向內旋入並頂起晶圓越過 Gas Ring 對齊 9 點鐘左側 Gate Valve）；Bump Plate 外側座落於 Lower Quartz 上方之 360° 閉合、與晶圓表面齊平之金屬多孔導流環（Metallic Porous Gas Ring），由腔壁 10 點鐘與對角 4 點鐘兩個無突出外管的進氣孔（各 50% 常壓低氧 N₂）直接吹向金屬 Gas Ring 外側均壓繞流、穿透環上均壓孔水平掃過晶圓，再統一自 9 點鐘 Gate Valve 側正壓控壓排氣口（+0.2 kPa / +1.5 Torr vs Atm → 761.5 Torr Abs）排出。圖庫採用 SCREEN LA 系列（LA-3100）官方產品主圖。'
    },
    veeco_lsa101_300: {
      id: 'veeco_lsa101_300',
      name: 'Veeco LSA101®',
      galleryTitle: 'Veeco LSA101®',
      shortName: 'Veeco LSA101®',
      platform: 'LSA101®',
      vendor: 'Veeco',
      category: 'LSA',
      heatingTag: 'CO₂ 10.6µm',
      pressureTag: '開放常壓',
      pressureRangeLabel: 'Open ATM (~760T)',
      image: 'assets/tools/veeco_lsa101.jpg',
      shortSpecs: ['300 mm', 'Rofin CO₂ 10.6µm', '0.2–40 ms', 'L1/L2 10 kHz'],
      summary: '300mm 開放式常壓純單光束 Rofin CO₂ 10.6 µm 布魯斯特角雷射尖峰退火（實機 7.6 mm × 60 µm 線光束，79 道 Line-Arc-Line 弧形掃描軌跡，Step = 3.8 mm、50% Overlap / 2X，US8314360B2）：左側獨立折疊光路經出口 Turning Mirror (34)／Grating (36G) 轉成 74.5° 後斜穿進入置中太空梭狀梯形 Spaceship Sensor Head 左側本體並從底部出光口射至 Line Image（同時由 Grating 36G 引出內迴路 L1 至 Filter 61 → HgCdTe 60）；Spaceship 正中央搭載 CMOS 垂直俯瞰、右側斜邊搭載 PMT 於雷射對側 65°–75° 收光並銜接右側 10 kHz 熱發射外迴路 L2（E/T Logic 120 → LPF 130 → PID）；下方為 4 層加熱吸盤、對稱外緣 Lift Pins (700) 與雙層水冷 Skirt (500：Lower Skirt 與晶圓齊平、Upper Skirt 外圍略高)。',
      chamberArch: 'veeco_lsa',
      isAtmospheric: true,
      isOpenAmbient: true,
      pressureRangeTorr: [760, 760],
      minPressureTorr: 760,
      maxPressureTorr: 760,
      defaultPressureTorr: 760,
      defaultPresetId: 'lsa_usj_single',
      heatingSide: 'co2_laser_top',    // Left independent Rofin CO2 10.6 µm optical module + 4-layer heated chuck on XY scanning stage
      rotationSupported: false,        // 0 RPM (XY raster scanning stage, no wafer rotation)
      defaultRpm: 0,
      maxRpm: 0,
      defaultLowerPurgeSlm: 0,
      waferDiaMm: 300,
      chamberDiaMm: 520,               // 開放式常壓掃描域寬度（工程視覺域，容納 300 mm 晶圓與外圍水冷 Skirt 500 往復掃描）
      chuckDiaMm: 318,                 // 4 層移動式加熱晶圓吸盤直徑（US7731798B2 FIG. 2）
      chuckThickMm: 16.0,              // 4 層加熱吸盤剖面厚度（Top Plate / Heater Module / Insulator / Cooling Plate）
      skirtInRadMm: 166.0,             // 外圍薄平板環水冷保護裙 Water-Cooled Skirt (500) 內半徑（明確位於 Lift Pins 700 更外側）
      skirtOutRadMm: 186.0,            // 外圍薄平板環水冷保護裙 Water-Cooled Skirt (500) 外半徑
      xyStageThickMm: 10.0,            // XY Scanning Stage (25–1000 mm/s) 底座高度
      waferThickMm: 2.5,               // 2D CFD 網格視覺厚度（1D LSA 熱模型採用精確 775 µm）
      openAirGapMm: 46.0,              // 晶圓表層上方開放式常壓空氣流場域高度（虛線開放邊界，無上方遮擋黑盒）
      upperGapMm: 46.0,                // 等效上開放空氣域高度（供無因次 Ra/Gr/Kn 計算）
      lowerGapMm: 26.0,                // 等效 4 層加熱吸盤＋XY 掃描平台高度
      opticsHeadBoxMm: 0.0,            // v80：光學模組移至左側獨立外框，開放常壓流場區正上方完全無懸浮黑盒
      opticsHeadWidthMm: 0.0,
      inletSlitHeightMm: 0,
      inletArcDeg: 0,
      exhaustMode: 'open_ambient',     // 開放式常壓周圍氣氛（Open ATM Ambient, ~760 Torr），無真空泵與無主動氣簾
      exhaustArcDeg: 0,
      slitValveType: 'vulcan_lmotion',
      pyrometerCount: 0,               // 採用右側 Brewster 10 kHz Thermal Emission Detector 外迴路 L2 閉迴路測溫（~±10°C）
      pumpSpeedLps: 0,
      valveCmaxLps: 0,
      mwbcCoverThickMm: 0,
      hasLiftPins: false,              // 隱藏 AMAT 三頂針切換（Veeco LSA101 採 Chuck 外緣 Lift Pins 700 示意）
      // Veeco LSA101 純單光束預設熱模型參數（opticalCouplingFactor = 1.0 校準後）
      defaultChuckTempC: 400,
      defaultDwellTimeMs: 0.4,
      defaultLaserPowerDensityKwCm2: 58.5,
      description: '300mm Veeco LSA101®（純單光束 Rofin CO₂ 10.6 µm 開放式常壓雷射尖峰退火平台；依 US8014427B1 FIG. 1A/1C、US8314360B2 FIG. 4/10/11、US7744274B1 FIG. 1、US8691598B1 FIG. 1、US7731798B2 FIG. 2/7C、US7767927B2）：開放式常壓周圍氣氛（Open ATM Ambient, ~760 Torr，虛線開放邊界），無真空腔與無 LSA201 微腔。實機於晶圓表面聚焦形成 7.6 mm × 60 µm 線光束（長軸 L = 7.6 mm、短軸 w = 60 µm，Dwell = w / vₓ），並以 79 道 Line-Arc-Line 弧形掃描軌跡（Step = 3.8 mm、50% Overlap / 2X，切線進出 θ_C 防迎光側 Edge Burn、晶圓外 U-turn 折返，US8314360B2）掃過整片 300 mm 晶圓。左側外部獨立光學模組框（Rofin CO₂ (20) 10.6 µm → FM1 → FM2 → CL1 → SF1 空間濾波器 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL）於右牆出口處由 Turning Mirror (34) 轉成精準 74.5° p 偏振布魯斯特角斜向出射，並由 Turning Mirror (34) 上之弱繞射光柵 Grating (36G) 沿模組內引出內迴路 L1 至 Filter (61) → HgCdTe (60) → Rofin CO₂ (20) PID。晶圓正上方對稱置中懸掛太空梭狀梯形開放式 Spaceship Sensor Head（Open ATM Sensor）：74.5° CO₂ 雷射斜穿進入 Spaceship 左側斜邊進光窗、穿過內部光學通道後由底部出光口射至晶圓 Line Image；正中央裝設 CMOS（US7767927B2）垂直俯瞰 Line Image；右側斜邊（雷射入射對面）裝設 PMT 光電倍增管以對稱 65°–75° 角度收光並銜接右側 P-polarizer → Relay Lens → Fiber Bundle → 10 kHz Emission Detector → E/T Logic (120) → LPF (130) → PID 構成外迴路 L2 雙迴路抑噪控溫（~±10°C）。晶圓下方為 4 層加熱 Chuck（Top Plate / Heater Module ~400–450°C / Insulator / Cooling Plate）、底部中央驅動左右對稱外緣伸出之 Lift Pins (700)（穿過 Cooling Plate 孔位 720，退火縮回收於 Top Plate 邊緣凹槽），晶圓外緣為雙層水冷 Skirt (500)（Lower Skirt 緊鄰晶圓外緣且上表面與晶圓完全齊平、向外延伸為寬平板水冷環；Upper Skirt 位於外圍上層呈階梯狀且略高於晶圓），整體搭載於 XY Scanning Stage (25–1000 mm/s)。'
    }
  };

  // Backward-compatible non-enumerable alias so legacy 'mozart_300' lookups never fail
  // while keeping Object.values(CHAMBERS) cleanly showing only Vulcan and Radiance.
  Object.defineProperty(CHAMBERS, 'mozart_300', {
    value: CHAMBERS.vulcan_300,
    enumerable: false,
    configurable: true
  });

  function normalizeChamberId(chamberId) {
    if (chamberId === 'mozart_300') return 'vulcan_300';
    if (chamberId && Object.prototype.hasOwnProperty.call(CHAMBERS, chamberId)) {
      return CHAMBERS[chamberId].id;
    }
    return 'vulcan_300';
  }

  function normalizeSlitValveType(svType, fallback) {
    if (svType === 'mozart_lmotion' || svType === 'vantage_lmotion') return 'vulcan_lmotion';
    return svType || fallback || 'vulcan_lmotion';
  }

  function getChamber(chamberId) {
    return CHAMBERS[normalizeChamberId(chamberId)] || CHAMBERS.vulcan_300;
  }

  /**
   * Return deduplicated list of physical chambers for the data-driven Tool Gallery.
   * Ensures legacy aliases (e.g. mozart_300) never appear as duplicate gallery entries.
   */
  function getGalleryChambers() {
    const seen = new Set();
    const list = [];
    for (const ch of Object.values(CHAMBERS)) {
      if (!ch || !ch.id || seen.has(ch.id)) continue;
      seen.add(ch.id);
      list.push(ch);
    }
    return list;
  }

  /**
   * Single-source-of-truth physical chamber geometry derivation (in millimeters)
   * shared by Side x-y Solver, Top-Down x-z Solver, Side Renderer, and Top-Down Renderer.
   *   - Vulcan (isFourLayer = true): 4-layer rotating support stack (bottom -> top), NO stationary outer baffle:
   *       Enlarged Rotor -> Support Cylinder -> Extended stepped Support Ring (covers outer annulus to 3 mm wall gap + downward light-seal shoulder sleeving Support Cylinder) -> Uni Ring (inner wafer bearing ledge, top flush with wafer)
   *   - Radiance (isFourLayer = false): single-piece stepped Edge Ring (inner ledge + outer downward shoulder) + Support Cylinder + Rotor Cover
   */
  function computeChamberGeometryMm(chamber) {
    const ch = typeof chamber === 'string' ? getChamber(chamber) : (chamber || CHAMBERS.vulcan_300);
    const isVeecoLsa = ch.chamberArch === 'veeco_lsa';
    const isScreenFla = ch.chamberArch === 'screen_fla';
    const isMattsonHelios = ch.chamberArch === 'mattson_helios';
    const isPyraAnneal = ch.chamberArch === 'pyra_anneal';
    const isLaserDsa = ch.chamberArch === 'laser_dsa';
    const isNested = ch.chamberArch === 'nested_backside';
    const isFourLayer = isNested;
    const chamberRadMm = ch.chamberDiaMm * 0.5;
    const waferRadMm = ch.waferDiaMm * 0.5;

    if (isVeecoLsa) {
      // Veeco LSA101® (300 mm Open Atmospheric Pure Single-Beam Rofin CO2 10.6 µm LSA):
      //   - Open Atmospheric Ambient (~760 Torr, dashed Open ATM Boundary): NO overhead floating black box!
      //   - Left external Independent Optical Module (US8014427B1 + US8691598B1 L1) + Right Brewster 10 kHz Emission (US7744274B1 L2)
      //   - 4-Layer Heated Wafer Chuck (US7731798B2 FIG. 2) + peripheral Water-Cooled Skirt (500) + Lift Pins (700) on XY Scanning Stage
      const xyStageThickMm = ch.xyStageThickMm !== undefined ? ch.xyStageThickMm : 10.0;
      const chuckThickMm = ch.chuckThickMm !== undefined ? ch.chuckThickMm : 16.0;
      const waferThickMm = ch.waferThickMm !== undefined ? ch.waferThickMm : 2.5;
      const openAirGapMm = ch.openAirGapMm !== undefined ? ch.openAirGapMm : 46.0;
      const opticsHeadBoxMm = ch.opticsHeadBoxMm !== undefined ? ch.opticsHeadBoxMm : 0.0;
      const opticsHeadHalfWidthMm = (ch.opticsHeadWidthMm || 0.0) * 0.5;
      const chuckRadMm = (ch.chuckDiaMm || 318.0) * 0.5;
      const skirtInRadMm = ch.skirtInRadMm !== undefined ? ch.skirtInRadMm : 166.0;
      const skirtOutRadMm = ch.skirtOutRadMm !== undefined ? ch.skirtOutRadMm : 186.0;

      const stageBotMm = 0.0;
      const stageTopMm = xyStageThickMm;
      const chuckBotMm = stageTopMm;
      const chuckTopMm = chuckBotMm + chuckThickMm;
      const waferBotMm = chuckTopMm;
      const waferTopMm = waferBotMm + waferThickMm;
      const opticsBotMm = waferTopMm + openAirGapMm;
      const totalHeightMm = opticsBotMm + opticsHeadBoxMm;

      return {
        isVeecoLsa: true,
        isScreenFla: false,
        isMattsonHelios: false,
        isPyraAnneal: false,
        isTwinSite: false,
        isLaserDsa: false,
        isNested: false,
        isFourLayer: false,
        hasOuterBaffle: false,
        chamberRadMm,
        waferRadMm,
        ledgeOverlapMm: 0,
        ledgeInRadMm: waferRadMm,
        edgeOutRadMm: chuckRadMm,
        shoulderThickMm: 0,
        shoulderInRadMm: chuckRadMm,
        shoulderOutRadMm: chuckRadMm,
        supportCylOutRadMm: 0,
        supportCylWallMm: 0,
        supportCylInRadMm: 0,
        outerGapMm: chamberRadMm - chuckRadMm,
        outerBaffleInRadMm: chamberRadMm,
        outerBaffleOutRadMm: chamberRadMm,
        nestedLampheadRadMm: 0,
        reflectorRadMm: waferRadMm,
        totalHeightMm,
        waferBotMm,
        waferTopMm,
        ledgeThickMm: 0,
        ledgeBotMm: waferBotMm,
        shoulderDropMm: 0,
        shoulderBotMm: chuckBotMm,
        outerBaffleThickMm: 0,
        outerBaffleTopMm: 0,
        outerBaffleBotMm: 0,
        // Veeco LSA101 specific dimensions (mm)
        xyStageThickMm,
        stageBotMm,
        stageTopMm,
        chuckRadMm,
        chuckThickMm,
        chuckBotMm,
        chuckTopMm,
        skirtInRadMm,
        skirtOutRadMm,
        openAirGapMm,
        opticsHeadBoxMm,
        opticsBotMm,
        opticsHeadHalfWidthMm,
        // Safe numeric placeholders for shared consumers
        uniRingWidthMm: 0,
        uniRingLedgeOverlapMm: 0,
        uniRingLedgeInRadMm: waferRadMm,
        uniRingOutRadMm: chuckRadMm,
        uniRingLedgeThickMm: 0,
        uniRingBotMm: waferBotMm,
        uniRingTopMm: waferTopMm,
        supportRingInRadMm: waferRadMm,
        supportRingOutRadMm: chuckRadMm,
        supportRingWallGapMm: chamberRadMm - chuckRadMm,
        supportRingThickMm: 0,
        supportRingTopMm: waferBotMm,
        supportRingBotMm: chuckBotMm,
        supportRingOuterTopDropMm: 0,
        supportRingOuterTopMm: waferBotMm,
        supportRingShoulderDropMm: 0,
        supportRingShoulderThickMm: 0,
        supportRingShoulderInRadMm: chuckRadMm,
        supportRingShoulderOutRadMm: chuckRadMm,
        supportRingShoulderBotMm: chuckBotMm,
        supportCylBotMm: 0,
        supportCylTopMm: 0,
        rotorInRadMm: 0,
        rotorOutRadMm: 0,
        rotorWidthMm: 0,
        rotorWallGapMm: chamberRadMm,
        rotorBotMm: 0,
        rotorTopMm: 0,
        hasLiftPins: false,
        liftPinCount: 0,
        liftPinPcrMm: 0,
        liftPinDiaMm: 0,
        liftPinTubeDiaMm: 0,
        liftPinAnglesDeg: []
      };
    }

    if (isScreenFla) {
      // SCREEN LA-3000-U (300 mm Xenon Flash Lamp Annealer, FLA — v102):
      //   - Upper Xenon Flash Lamp Chamber + Mirror Reflector (non-fluid)
      //   - Upper Transparent Quartz Window + Upper Annular Gas Ring with TWO 180° diagonal Gas Entry Points (10 o'clock & 4 o'clock)
      //   - Left Gate-Valve-Side ATM Exhaust (9 o'clock) + Sealed Gate Valve
      //   - Stationary 780 µm 300 mm Silicon Wafer (0 RPM) resting on FIXED transparent Quartz Bump Plate (small surface bumps supporting backside)
      //   - 12 o'clock Single-Side Lift Arm underneath fixed Bump Plate lifting wafer up to 9 o'clock Gate Valve transfer plane
      //   - Lower Assist Heating Chamber (200–600°C Lower Halogen Assist Lamps)
      const lowerAssistBoxMm = ch.lowerAssistBoxMm !== undefined ? ch.lowerAssistBoxMm : 12.0;
      const lowerQuartzSepMm = ch.lowerQuartzSepMm !== undefined ? ch.lowerQuartzSepMm : 2.5;
      const lowerGapMm = ch.lowerGapMm !== undefined ? ch.lowerGapMm : 11.5;
      const waferThickMm = ch.waferThickMm !== undefined ? ch.waferThickMm : 0.78;
      const upperGapMm = ch.upperGapMm !== undefined ? ch.upperGapMm : 22.0;
      const upperQuartzWinMm = ch.upperQuartzWinMm !== undefined ? ch.upperQuartzWinMm : 3.5;
      const upperFlashBoxMm = ch.upperFlashBoxMm !== undefined ? ch.upperFlashBoxMm : 13.5;

      const lowerQzBotMm = lowerAssistBoxMm;
      const lowerQzTopMm = lowerQzBotMm + lowerQuartzSepMm;
      const waferBotMm = lowerQzTopMm + lowerGapMm;
      const waferTopMm = waferBotMm + waferThickMm;
      const upperQzBotMm = waferTopMm + upperGapMm;
      const upperQzTopMm = upperQzBotMm + upperQuartzWinMm;
      const totalHeightMm = upperQzTopMm + upperFlashBoxMm;
      const susceptorRadMm = (ch.susceptorDiaMm || 318.0) * 0.5;

      return {
        isScreenFla: true,
        isMattsonHelios: false,
        isPyraAnneal: false,
        isTwinSite: false,
        isLaserDsa: false,
        isNested: false,
        isFourLayer: false,
        hasOuterBaffle: false,
        chamberRadMm,
        waferRadMm,
        ledgeOverlapMm: 0,
        ledgeInRadMm: waferRadMm,
        edgeOutRadMm: susceptorRadMm,
        shoulderThickMm: 0,
        shoulderInRadMm: susceptorRadMm,
        shoulderOutRadMm: susceptorRadMm,
        supportCylOutRadMm: 0,
        supportCylWallMm: 0,
        supportCylInRadMm: 0,
        outerGapMm: chamberRadMm - susceptorRadMm,
        outerBaffleInRadMm: chamberRadMm,
        outerBaffleOutRadMm: chamberRadMm,
        nestedLampheadRadMm: 0,
        reflectorRadMm: (ch.reflectorDiaMm || 370) * 0.5,
        totalHeightMm,
        waferBotMm,
        waferTopMm,
        ledgeThickMm: 0,
        ledgeBotMm: waferBotMm,
        shoulderDropMm: 0,
        shoulderBotMm: waferBotMm,
        outerBaffleThickMm: 0,
        outerBaffleTopMm: 0,
        outerBaffleBotMm: 0,
        // SCREEN LA-3000-F specific dimensions (mm, 工程可調參數)
        lowerAssistBoxMm,
        lowerQuartzSepMm,
        lowerGapMm,
        upperGapMm,
        upperQuartzWinMm,
        upperFlashBoxMm,
        lowerQzBotMm,
        lowerQzTopMm,
        upperQzBotMm,
        upperQzTopMm,
        susceptorRadMm,
        // Safe numeric placeholders for shared consumers
        uniRingWidthMm: 0,
        uniRingLedgeOverlapMm: 0,
        uniRingLedgeInRadMm: waferRadMm,
        uniRingOutRadMm: susceptorRadMm,
        uniRingLedgeThickMm: 0,
        uniRingBotMm: waferBotMm,
        uniRingTopMm: waferTopMm,
        supportRingInRadMm: waferRadMm,
        supportRingOutRadMm: susceptorRadMm,
        supportRingWallGapMm: chamberRadMm - susceptorRadMm,
        supportRingThickMm: 0,
        supportRingTopMm: waferBotMm,
        supportRingBotMm: waferBotMm,
        supportRingOuterTopDropMm: 0,
        supportRingOuterTopMm: waferBotMm,
        supportRingShoulderDropMm: 0,
        supportRingShoulderThickMm: 0,
        supportRingShoulderInRadMm: susceptorRadMm,
        supportRingShoulderOutRadMm: susceptorRadMm,
        supportRingShoulderBotMm: waferBotMm,
        supportCylBotMm: 0,
        supportCylTopMm: 0,
        rotorInRadMm: 0,
        rotorOutRadMm: 0,
        rotorWidthMm: 0,
        rotorWallGapMm: chamberRadMm,
        rotorBotMm: 0,
        rotorTopMm: 0,
        hasLiftPins: false,
        liftPinCount: 0,
        liftPinPcrMm: 0,
        liftPinDiaMm: 0,
        liftPinTubeDiaMm: 0,
        liftPinAnglesDeg: []
      };
    }

    if (isMattsonHelios) {
      // Mattson Helios® XP (Double-Sided Linear Halogen Lamp Thin-Quartz ATM RTP):
      //   - Upper & Lower Linear Halogen Lamp Banks + Cooled Reflectors (non-fluid outer zones)
      //   - Thin Quartz Chamber Walls (Upper Quartz Wall + Lower Quartz Wall) enclosing horizontal process channel
      //   - Rotating 300 mm Wafer supported on Sharp Quartz Pins + non-contact HotShield™ edge guard ring with micro-gap
      //   - Right-side ATM Gas Inlet -> flows over & under wafer -> Left Door-side Exhaust (STEAG/AST US5965047A route)
      //   - NO AMAT Edge Ring / Uni Ring / Rotor Cover / 3-Lift-Pin Assembly
      const upperLampBoxMm = ch.upperLampBoxMm !== undefined ? ch.upperLampBoxMm : 10.0;
      const lowerLampBoxMm = ch.lowerLampBoxMm !== undefined ? ch.lowerLampBoxMm : 10.0;
      const quartzWallThickMm = ch.quartzWallThickMm !== undefined ? ch.quartzWallThickMm : 3.0;
      const upperGapMm = ch.upperGapMm !== undefined ? ch.upperGapMm : 16.0;
      const waferThickMm = ch.waferThickMm !== undefined ? ch.waferThickMm : 2.5;
      const lowerGapMm = ch.lowerGapMm !== undefined ? ch.lowerGapMm : 16.0;

      const lowerQzBotMm = lowerLampBoxMm;
      const lowerQzTopMm = lowerQzBotMm + quartzWallThickMm;
      const waferBotMm = lowerQzTopMm + lowerGapMm;
      const waferTopMm = waferBotMm + waferThickMm;
      const upperQzBotMm = waferTopMm + upperGapMm;
      const upperQzTopMm = upperQzBotMm + quartzWallThickMm;
      const totalHeightMm = upperQzTopMm + upperLampBoxMm;

      // 6-Segment Thin SiC Guide Ring / HotShield™ + Stationary Quartz Support Stack
      // (US6752625B1 Fig. 1 & Fig. 4 + Mattson Helios OEM Quartz BOM: 58500023 / 58600071 / 58500059):
      //   - 6×60° thin wafer-scale SiC annular segments (r = 143 .. 176 mm) hovering across <1 mm micro-gap above 780 µm wafer edge
      //   - Cradled by 12× slender vertical Quartz Segment Rest Nails (PN 58500023 / 32) on Stationary Quartz Ring Basement
      //     (PN 58600071 / 30, r = 166..179 mm, 4 mm clear of rotating 162 mm Wafer Tray) seated on Lower Quartz Wall (7) via Quartz Fulcrum Base (PN 58500059 / 31)
      const hotShieldGapMm = ch.hotShieldGapMm !== undefined ? ch.hotShieldGapMm : 0.8;
      const hotShieldLipOverlapMm = ch.hotShieldLipOverlapMm !== undefined ? ch.hotShieldLipOverlapMm : 7.0;
      const hotShieldWidthMm = ch.hotShieldWidthMm !== undefined ? ch.hotShieldWidthMm : 26.0;
      const hotShieldBodyInRadMm = waferRadMm;
      const hotShieldInRadMm = Math.max(waferRadMm - 12.0, waferRadMm - hotShieldLipOverlapMm);
      const hotShieldOutRadMm = Math.min(chamberRadMm - 16.0, hotShieldBodyInRadMm + hotShieldWidthMm);
      const sharpPinPcrMm = ch.sharpPinPcrMm !== undefined ? ch.sharpPinPcrMm : 105.0;
      const ringBasementInRadMm = ch.ringBasementInRadMm !== undefined ? ch.ringBasementInRadMm : 166.0;
      const ringBasementOutRadMm = ch.ringBasementOutRadMm !== undefined ? ch.ringBasementOutRadMm : 179.0;
      const segmentRestNailPcrMm = ch.segmentRestNailPcrMm !== undefined ? ch.segmentRestNailPcrMm : 172.5;

      // Upper TGF Assembly (WO2009109896A1 Fig. 1–3, 6) & Lower Central Bearing Assembly (Fig. 1)
      // 依實機確認之 WO2009109896A1 結構，剖面與上視共用同一組參數
      const heliosLinerRadMm = Math.min(chamberRadMm - 26.0, ch.heliosLinerRadMm !== undefined ? ch.heliosLinerRadMm : 178.0);
      const heliosLinerPorousRadMm = Math.min(heliosLinerRadMm - 18.0, ch.heliosLinerPorousRadMm !== undefined ? ch.heliosLinerPorousRadMm : 146.0);
      const heliosLinerHoleCount = Math.max(10, Math.min(18, Math.round(ch.heliosLinerHoleCount || 14)));
      const heliosCollarOutRadMm = Math.min(heliosLinerRadMm - 2.0, ch.heliosCollarOutRadMm !== undefined ? ch.heliosCollarOutRadMm : 174.0);
      const heliosCollarInRadMm = Math.max(heliosLinerPorousRadMm + 6.0, ch.heliosCollarInRadMm !== undefined ? ch.heliosCollarInRadMm : 166.0);
      const heliosCollarNotchDegStart = ch.heliosCollarNotchDegStart !== undefined ? ch.heliosCollarNotchDegStart : 22;
      const heliosCollarNotchDegEnd = ch.heliosCollarNotchDegEnd !== undefined ? ch.heliosCollarNotchDegEnd : 54;
      const heliosLinerHoleXMm = [];
      const holeSpanRad = heliosLinerPorousRadMm - 8.0;
      for (let hk = 0; hk < heliosLinerHoleCount; hk++) {
        const frac = heliosLinerHoleCount > 1 ? (hk / (heliosLinerHoleCount - 1)) : 0.5;
        heliosLinerHoleXMm.push(+((-holeSpanRad) + frac * (2.0 * holeSpanRad)).toFixed(2));
      }
      const heliosTrayRadiusMm = Math.min(chamberRadMm - 24.0, ch.heliosTrayRadiusMm !== undefined ? ch.heliosTrayRadiusMm : 162.0);
      const heliosTrayThickMm = ch.heliosTrayThickMm !== undefined ? ch.heliosTrayThickMm : 2.4;
      const heliosShaftDiaMm = ch.heliosShaftDiaMm !== undefined ? ch.heliosShaftDiaMm : 10.0;
      const heliosBearingOutRadMm = ch.heliosBearingOutRadMm !== undefined ? ch.heliosBearingOutRadMm : 14.0;
      const heliosBearingBallCount = Math.max(8, Math.min(14, Math.round(ch.heliosBearingBallCount || 10)));

      return {
        isMattsonHelios: true,
        isPyraAnneal: false,
        isTwinSite: false,
        isLaserDsa: false,
        isNested: false,
        isFourLayer: false,
        hasOuterBaffle: false,
        chamberRadMm,
        waferRadMm,
        ledgeOverlapMm: 0,
        ledgeInRadMm: waferRadMm,
        edgeOutRadMm: hotShieldOutRadMm,
        shoulderThickMm: 0,
        shoulderInRadMm: hotShieldOutRadMm,
        shoulderOutRadMm: hotShieldOutRadMm,
        supportCylOutRadMm: 0,
        supportCylWallMm: 0,
        supportCylInRadMm: 0,
        outerGapMm: chamberRadMm - hotShieldOutRadMm,
        outerBaffleInRadMm: chamberRadMm,
        outerBaffleOutRadMm: chamberRadMm,
        nestedLampheadRadMm: 0,
        reflectorRadMm: (ch.reflectorDiaMm || 380) * 0.5,
        totalHeightMm,
        waferBotMm,
        waferTopMm,
        ledgeThickMm: 0,
        ledgeBotMm: waferBotMm,
        shoulderDropMm: 0,
        shoulderBotMm: waferBotMm,
        outerBaffleThickMm: 0,
        outerBaffleTopMm: 0,
        outerBaffleBotMm: 0,
        // Mattson Helios® XP specific dimensions (mm, WO2009109896A1 Fig. 1–6)
        upperLampBoxMm,
        lowerLampBoxMm,
        quartzWallThickMm,
        upperGapMm,
        lowerGapMm,
        lowerQzBotMm,
        lowerQzTopMm,
        upperQzBotMm,
        upperQzTopMm,
        hotShieldGapMm,
        hotShieldLipOverlapMm,
        hotShieldWidthMm,
        hotShieldBodyInRadMm,
        hotShieldInRadMm,
        hotShieldOutRadMm,
        sharpPinPcrMm,
        ringBasementInRadMm,
        ringBasementOutRadMm,
        segmentRestNailPcrMm,
        heliosLinerRadMm,
        heliosLinerPorousRadMm,
        heliosLinerHoleCount,
        heliosLinerHoleXMm,
        heliosCollarInRadMm,
        heliosCollarOutRadMm,
        heliosCollarNotchDegStart,
        heliosCollarNotchDegEnd,
        heliosTrayRadiusMm,
        heliosTrayThickMm,
        heliosShaftDiaMm,
        heliosBearingOutRadMm,
        heliosBearingBallCount,
        // Safe numeric placeholders for shared consumers
        uniRingWidthMm: 0,
        uniRingLedgeOverlapMm: 0,
        uniRingLedgeInRadMm: waferRadMm,
        uniRingOutRadMm: hotShieldOutRadMm,
        uniRingLedgeThickMm: 0,
        uniRingBotMm: waferBotMm,
        uniRingTopMm: waferTopMm,
        supportRingInRadMm: waferRadMm,
        supportRingOutRadMm: hotShieldOutRadMm,
        supportRingWallGapMm: chamberRadMm - hotShieldOutRadMm,
        supportRingThickMm: 0,
        supportRingTopMm: waferBotMm,
        supportRingBotMm: waferBotMm,
        supportRingOuterTopDropMm: 0,
        supportRingOuterTopMm: waferBotMm,
        supportRingShoulderDropMm: 0,
        supportRingShoulderThickMm: 0,
        supportRingShoulderInRadMm: hotShieldOutRadMm,
        supportRingShoulderOutRadMm: hotShieldOutRadMm,
        supportRingShoulderBotMm: waferBotMm,
        supportCylBotMm: 0,
        supportCylTopMm: 0,
        rotorInRadMm: 0,
        rotorOutRadMm: 0,
        rotorWidthMm: 0,
        rotorWallGapMm: chamberRadMm,
        rotorBotMm: 0,
        rotorTopMm: 0,
        hasLiftPins: false,
        liftPinCount: 0,
        liftPinPcrMm: 0,
        liftPinDiaMm: 0,
        liftPinTubeDiaMm: 0,
        liftPinAnglesDeg: []
      };
    }

    if (isPyraAnneal) {
      // AMAT Producer® Pyra® Anneal (Gershwin) — Producer® Twin Chamber® (Twin Site v93: Common Chamber Wall + Heater-Above Local Inter-Site Passage, Converged Single PCV)
      // （未公開細部尺寸為文獻／工程可調參數，非實測機台尺寸）：
      //   - 上方共用進氣 50%/50% 分流至 Site A / Site B 兩組頂部 Matte Showerhead (Ø316 mm) 均勻垂直向下進氣
      //   - 兩站各自具雙區電阻式陶瓷加熱盤 (Inner r=0–95 mm, Outer r=95–155 mm) + Vacuum Chuck + 中心支撐軸 + 3×Lift Pins
      //   - 雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓排出至乾泵
      const totalHeightMm = ch.upperGapMm + ch.waferThickMm + ch.lowerGapMm;
      const waferBotMm = ch.lowerGapMm;
      const waferTopMm = waferBotMm + ch.waferThickMm;
      const twinTotalWidthMm = ch.twinTotalWidthMm !== undefined ? ch.twinTotalWidthMm : 984.0;
      const centerExhaustWidthMm = ch.centerExhaustWidthMm !== undefined ? ch.centerExhaustWidthMm : 64.0;
      const twinSitePitchMm = ch.twinSitePitchMm !== undefined ? ch.twinSitePitchMm : 508.0;
      const showerheadDiaMm = ch.showerheadDiaMm || 316.0;
      const showerheadRadMm = showerheadDiaMm * 0.5;
      const showerheadThickMm = ch.showerheadThickMm !== undefined ? ch.showerheadThickMm : 5.0;
      const pedestalRadMm = (ch.pedestalDiaMm || 310.0) * 0.5;
      const pedestalInnerZoneRadMm = ch.pedestalInnerZoneRadMm !== undefined ? ch.pedestalInnerZoneRadMm : 95.0;
      const pedestalOuterZoneRadMm = ch.pedestalOuterZoneRadMm !== undefined ? ch.pedestalOuterZoneRadMm : pedestalRadMm;
      const pedestalThickMm = ch.pedestalThickMm !== undefined ? ch.pedestalThickMm : 12.0;
      const pedestalTopMm = waferBotMm;
      const pedestalBotMm = Math.max(6.0, pedestalTopMm - pedestalThickMm);
      const pedestalStemRadMm = (ch.pedestalStemDiaMm || 76.0) * 0.5;
      const linerInnerInRadMm = ch.linerInnerInRadMm !== undefined ? ch.linerInnerInRadMm : 184.0;
      const linerInnerOutRadMm = ch.linerInnerOutRadMm !== undefined ? ch.linerInnerOutRadMm : 188.0;
      const linerOuterInRadMm = ch.linerOuterInRadMm !== undefined ? ch.linerOuterInRadMm : 200.0;
      const linerOuterOutRadMm = ch.linerOuterOutRadMm !== undefined ? ch.linerOuterOutRadMm : 204.0;

      return {
        isPyraAnneal: true,
        isTwinSite: true,
        twinTotalWidthMm,
        centerExhaustWidthMm,
        twinSitePitchMm,
        isLaserDsa: false,
        isNested: false,
        isFourLayer: false,
        hasOuterBaffle: false,
        chamberRadMm,
        waferRadMm,
        ledgeOverlapMm: 0,
        ledgeInRadMm: waferRadMm,
        edgeOutRadMm: pedestalRadMm,
        shoulderThickMm: 0,
        shoulderInRadMm: pedestalRadMm,
        shoulderOutRadMm: pedestalRadMm,
        supportCylOutRadMm: pedestalStemRadMm,
        supportCylWallMm: 0,
        supportCylInRadMm: 0,
        outerGapMm: chamberRadMm - pedestalRadMm,
        outerBaffleInRadMm: linerInnerInRadMm,
        outerBaffleOutRadMm: linerOuterOutRadMm,
        nestedLampheadRadMm: 0,
        reflectorRadMm: showerheadRadMm,
        totalHeightMm,
        waferBotMm,
        waferTopMm,
        ledgeThickMm: 0,
        ledgeBotMm: waferBotMm,
        shoulderDropMm: 0,
        shoulderBotMm: pedestalBotMm,
        outerBaffleThickMm: 0,
        outerBaffleTopMm: 0,
        outerBaffleBotMm: 0,
        // Pyra-specific geometry (mm, 文獻／工程可調參數，非實測機台尺寸)
        showerheadDiaMm,
        showerheadRadMm,
        showerheadThickMm,
        upperGapMm: ch.upperGapMm,
        pedestalRadMm,
        pedestalInnerZoneRadMm,
        pedestalOuterZoneRadMm,
        pedestalThickMm,
        pedestalTopMm,
        pedestalBotMm,
        pedestalStemRadMm,
        linerInnerInRadMm,
        linerInnerOutRadMm,
        linerOuterInRadMm,
        linerOuterOutRadMm,
        // Safe numeric placeholders for shared consumers
        uniRingWidthMm: 0,
        uniRingLedgeOverlapMm: 0,
        uniRingLedgeInRadMm: waferRadMm,
        uniRingOutRadMm: pedestalRadMm,
        uniRingLedgeThickMm: 0,
        uniRingBotMm: waferBotMm,
        uniRingTopMm: waferTopMm,
        supportRingInRadMm: waferRadMm,
        supportRingOutRadMm: pedestalRadMm,
        supportRingWallGapMm: chamberRadMm - pedestalRadMm,
        supportRingThickMm: 0,
        supportRingTopMm: waferBotMm,
        supportRingBotMm: pedestalBotMm,
        supportRingOuterTopDropMm: 0,
        supportRingOuterTopMm: waferBotMm,
        supportRingShoulderDropMm: 0,
        supportRingShoulderThickMm: 0,
        supportRingShoulderInRadMm: pedestalRadMm,
        supportRingShoulderOutRadMm: pedestalRadMm,
        supportRingShoulderBotMm: pedestalBotMm,
        supportCylBotMm: 0,
        supportCylTopMm: pedestalBotMm,
        rotorInRadMm: 0,
        rotorOutRadMm: 0,
        rotorWidthMm: 0,
        rotorWallGapMm: chamberRadMm,
        rotorBotMm: 0,
        rotorTopMm: 0,
        // Lift Pins（3 根 120° 均佈頂針，文獻／工程可調參數，非實測機台尺寸）
        hasLiftPins: !!ch.hasLiftPins,
        liftPinCount: ch.hasLiftPins ? (ch.liftPinCount || 3) : 0,
        liftPinPcrMm: ch.hasLiftPins ? (ch.liftPinPcrMm !== undefined ? ch.liftPinPcrMm : 95.0) : 0,
        liftPinDiaMm: ch.hasLiftPins ? (ch.liftPinDiaMm !== undefined ? ch.liftPinDiaMm : 3.2) : 0,
        liftPinTubeDiaMm: ch.hasLiftPins ? (ch.liftPinTubeDiaMm !== undefined ? ch.liftPinTubeDiaMm : 6.0) : 0,
        liftPinAnglesDeg: ch.hasLiftPins && Array.isArray(ch.liftPinAnglesDeg)
          ? ch.liftPinAnglesDeg.slice()
          : (ch.hasLiftPins ? [90, 210, 330] : [])
      };
    }

    if (isLaserDsa) {
      // AMAT Vantage® Astra™ DSA:
      //   - Heated Vacuum Chuck (full 300mm wafer vacuum clamping) + X-Y Stage
      //   - Continuous wide top Quartz Window (316 mm, covering full 300mm wafer scan width) + external moving Gantry 90° vertical laser scan
      //   - Right-side (3 o'clock, opposite Door) Main Process Gas Inlet -> Left-side (9 o'clock) Door-side Exhaust
      //   - NO Shield Exhaust, NO dual-layer shield circumferential inlets.
      const totalHeightMm = ch.upperGapMm + ch.waferThickMm + ch.lowerGapMm;
      const waferBotMm = ch.lowerGapMm;
      const waferTopMm = waferBotMm + ch.waferThickMm;
      const chuckRadMm = (ch.chuckDiaMm || 324) * 0.5;
      const chuckThickMm = ch.chuckThickMm !== undefined ? ch.chuckThickMm : 10.5;
      const chuckTopMm = waferBotMm;
      const chuckBotMm = Math.max(4.0, chuckTopMm - chuckThickMm);
      const stageHalfWidthMm = (ch.stageWidthMm || 256) * 0.5;
      const laserWindowHalfWidthMm = (ch.laserWindowWidthMm || 316) * 0.5;
      const laserWindowThickMm = ch.laserWindowThickMm !== undefined ? ch.laserWindowThickMm : 3.0;

      return {
        isLaserDsa: true,
        isNested: false,
        isFourLayer: false,
        hasOuterBaffle: false,
        chamberRadMm,
        waferRadMm,
        ledgeOverlapMm: 0,
        ledgeInRadMm: waferRadMm,
        edgeOutRadMm: chuckRadMm,
        shoulderThickMm: 0,
        shoulderInRadMm: chuckRadMm,
        shoulderOutRadMm: chuckRadMm,
        supportCylOutRadMm: stageHalfWidthMm,
        supportCylWallMm: 0,
        supportCylInRadMm: 0,
        outerGapMm: chamberRadMm - chuckRadMm,
        outerBaffleInRadMm: chamberRadMm,
        outerBaffleOutRadMm: chamberRadMm,
        nestedLampheadRadMm: 0,
        reflectorRadMm: waferRadMm,
        totalHeightMm,
        waferBotMm,
        waferTopMm,
        ledgeThickMm: 0,
        ledgeBotMm: waferBotMm,
        shoulderDropMm: 0,
        shoulderBotMm: chuckBotMm,
        outerBaffleThickMm: 0,
        outerBaffleTopMm: 0,
        outerBaffleBotMm: 0,
        // DSA-specific geometry (mm, 文獻／工程可調參數)
        chuckRadMm,
        chuckThickMm,
        chuckTopMm,
        chuckBotMm,
        stageHalfWidthMm,
        stageTopMm: chuckBotMm,
        stageBotMm: 0,
        laserWindowHalfWidthMm,
        laserWindowThickMm,
        // Safe numeric placeholders for shared consumers
        uniRingWidthMm: 0,
        uniRingLedgeOverlapMm: 0,
        uniRingLedgeInRadMm: waferRadMm,
        uniRingOutRadMm: chuckRadMm,
        uniRingLedgeThickMm: 0,
        uniRingBotMm: waferBotMm,
        uniRingTopMm: waferTopMm,
        supportRingInRadMm: waferRadMm,
        supportRingOutRadMm: chuckRadMm,
        supportRingWallGapMm: chamberRadMm - chuckRadMm,
        supportRingThickMm: 0,
        supportRingTopMm: waferBotMm,
        supportRingBotMm: chuckBotMm,
        supportRingOuterTopDropMm: 0,
        supportRingOuterTopMm: waferBotMm,
        supportRingShoulderDropMm: 0,
        supportRingShoulderThickMm: 0,
        supportRingShoulderInRadMm: chuckRadMm,
        supportRingShoulderOutRadMm: chuckRadMm,
        supportRingShoulderBotMm: chuckBotMm,
        supportCylBotMm: 0,
        supportCylTopMm: chuckBotMm,
        rotorInRadMm: 0,
        rotorOutRadMm: 0,
        rotorWidthMm: 0,
        rotorWallGapMm: chamberRadMm,
        rotorBotMm: 0,
        rotorTopMm: 0,
        hasLiftPins: false,
        liftPinCount: 0,
        liftPinPcrMm: 0,
        liftPinDiaMm: 0,
        liftPinTubeDiaMm: 0,
        liftPinAnglesDeg: []
      };
    }

    const ringWidthMm = isFourLayer
      ? (ch.uniRingWidthMm !== undefined ? ch.uniRingWidthMm : 14.0)
      : (ch.edgeRingWidthMm !== undefined ? ch.edgeRingWidthMm : 14.0);
    const ledgeOverlapMm = isFourLayer
      ? (ch.uniRingLedgeOverlapMm !== undefined ? ch.uniRingLedgeOverlapMm : 2.0)
      : (ch.edgeRingLedgeOverlapMm !== undefined ? ch.edgeRingLedgeOverlapMm : 2.0);
    const ledgeInRadMm = waferRadMm - ledgeOverlapMm;
    const edgeOutRadMm = waferRadMm + ringWidthMm;

    const nestedLampheadRadMm = (ch.nestedLampheadDiaMm || 288) * 0.5;
    const reflectorRadMm = (ch.reflectorDiaMm || 330) * 0.5;

    const isRadianceTop = ch.chamberArch === 'radiance_top';
    const domainLowerDepthMm = isRadianceTop
      ? (ch.rotorWellDepthMm !== undefined ? ch.rotorWellDepthMm : 18)
      : ch.lowerGapMm;
    const totalHeightMm = ch.upperGapMm + ch.waferThickMm + domainLowerDepthMm;
    const waferBotMm = domainLowerDepthMm;
    const waferTopMm = waferBotMm + ch.waferThickMm;
    const reflectorGapMm = isRadianceTop ? (ch.lowerGapMm !== undefined ? ch.lowerGapMm : 5) : ch.lowerGapMm;
    const reflectorPedestalTopMm = isRadianceTop ? Math.max(2, waferBotMm - reflectorGapMm) : 0;

    const ledgeThickMm = isFourLayer
      ? (ch.uniRingLedgeThickMm !== undefined ? ch.uniRingLedgeThickMm : 1.6)
      : (ch.edgeRingLedgeThickMm !== undefined ? ch.edgeRingLedgeThickMm : 1.5);
    const ledgeBotMm = waferBotMm - ledgeThickMm;

    // Vulcan 4-layer stack heights (bottom -> top: Rotor -> Support Cylinder -> Support Ring -> Uni Ring)
    const uniRingTopMm = waferTopMm;
    const uniRingBotMm = ledgeBotMm;
    const uniRingOutRadMm = edgeOutRadMm;
    const uniRingLedgeInRadMm = ledgeInRadMm;

    const supportRingThickMm = isFourLayer
      ? (ch.supportRingThickMm !== undefined ? ch.supportRingThickMm : 2.4)
      : 0;
    const supportRingTopMm = uniRingBotMm;
    const supportRingBotMm = isFourLayer ? (supportRingTopMm - supportRingThickMm) : ledgeBotMm;
    const supportRingInRadMm = waferRadMm;
    const supportRingWallGapMm = isFourLayer
      ? (ch.supportRingWallGapMm !== undefined ? ch.supportRingWallGapMm : 3.0)
      : 0;
    const supportRingOutRadMm = isFourLayer
      ? Math.max(edgeOutRadMm + 4.0, chamberRadMm - supportRingWallGapMm)
      : edgeOutRadMm;
    const supportRingOuterTopDropMm = isFourLayer
      ? (ch.supportRingOuterTopDropMm !== undefined ? ch.supportRingOuterTopDropMm : 0.8)
      : 0;
    const supportRingOuterTopMm = isFourLayer
      ? Math.max(supportRingTopMm + 0.5, waferTopMm - supportRingOuterTopDropMm)
      : supportRingTopMm;

    const shoulderDropMm = isFourLayer
      ? (ch.supportRingShoulderDropMm !== undefined ? ch.supportRingShoulderDropMm : 3.2)
      : (ch.edgeRingShoulderDropMm !== undefined ? ch.edgeRingShoulderDropMm : 2.21);
    const shoulderBotMm = supportRingBotMm - shoulderDropMm;
    const shoulderThickMm = isFourLayer
      ? (ch.supportRingShoulderThickMm !== undefined ? ch.supportRingShoulderThickMm : 4.0)
      : (ch.edgeRingShoulderThickMm !== undefined ? ch.edgeRingShoulderThickMm : 3.0);

    let supportCylInRadMm, supportCylOutRadMm, supportCylWallMm;
    let shoulderInRadMm, shoulderOutRadMm;
    let rotorInRadMm, rotorOutRadMm, rotorWidthMm, rotorWallGapMm;
    let hasOuterBaffle, outerGapMm, outerBaffleInRadMm, outerBaffleOutRadMm, outerBaffleThickMm, outerBaffleTopMm, outerBaffleBotMm;

    if (isFourLayer) {
      // Vulcan: enlarged wide-ring Rotor + coaxial Support Cylinder beneath extended stepped Support Ring;
      // Support Ring downward shoulder sleeves tightly around Support Cylinder outer radius.
      // NO stationary outer baffle / rotor cover (CELL_ROTOR_COVER count = 0).
      rotorInRadMm = ch.rotorInRadMm !== undefined ? ch.rotorInRadMm : 182.0;
      const rawRotorW = ch.rotorWidthMm !== undefined ? ch.rotorWidthMm : 20.0;
      rotorOutRadMm = Math.min(supportRingOutRadMm - 2.0, rotorInRadMm + rawRotorW);
      rotorWidthMm = Math.max(6.0, rotorOutRadMm - rotorInRadMm);
      rotorWallGapMm = chamberRadMm - rotorOutRadMm;

      supportCylWallMm = ch.supportCylWallMm !== undefined ? ch.supportCylWallMm : 10.0;
      supportCylInRadMm = ch.supportCylInRadMm !== undefined
        ? ch.supportCylInRadMm
        : (rotorInRadMm + Math.max(2.0, (rotorWidthMm - supportCylWallMm) * 0.5));
      supportCylOutRadMm = Math.min(rotorOutRadMm, supportCylInRadMm + supportCylWallMm);
      supportCylWallMm = Math.max(4.0, supportCylOutRadMm - supportCylInRadMm);

      shoulderInRadMm = supportCylOutRadMm;
      shoulderOutRadMm = Math.min(supportRingOutRadMm, shoulderInRadMm + shoulderThickMm);

      hasOuterBaffle = false;
      outerGapMm = supportRingWallGapMm;
      outerBaffleInRadMm = chamberRadMm;
      outerBaffleOutRadMm = chamberRadMm;
      outerBaffleThickMm = 0;
      outerBaffleTopMm = 0;
      outerBaffleBotMm = 0;
    } else {
      // Radiance: single-piece stepped Edge Ring + Support Cylinder inside outer shoulder + concentric Rotor Cover
      shoulderOutRadMm = edgeOutRadMm;
      shoulderInRadMm = edgeOutRadMm - shoulderThickMm;
      supportCylOutRadMm = shoulderInRadMm;
      supportCylWallMm = ch.supportCylWallMm !== undefined ? ch.supportCylWallMm : 4.0;
      supportCylInRadMm = supportCylOutRadMm - supportCylWallMm;

      hasOuterBaffle = true;
      outerGapMm = ch.rotorCoverGapMm !== undefined ? ch.rotorCoverGapMm : 3.0;
      outerBaffleInRadMm = edgeOutRadMm + outerGapMm;
      outerBaffleOutRadMm = chamberRadMm;
      outerBaffleThickMm = ch.rotorCoverThickMm !== undefined ? ch.rotorCoverThickMm : (waferTopMm - shoulderBotMm);
      outerBaffleTopMm = waferTopMm;
      outerBaffleBotMm = Math.max(2.0, waferTopMm - outerBaffleThickMm);

      rotorOutRadMm = chamberRadMm - 5.0;
      rotorInRadMm = Math.max(outerBaffleInRadMm, supportCylOutRadMm + 5.0);
      rotorWidthMm = Math.max(0, rotorOutRadMm - rotorInRadMm);
      rotorWallGapMm = chamberRadMm - rotorOutRadMm;
    }

    const rotorBotMm = isFourLayer
      ? (ch.rotorBotMm !== undefined ? ch.rotorBotMm : 3.0)
      : 1.4;
    const rotorTopMm = isFourLayer
      ? (ch.rotorTopMm !== undefined ? ch.rotorTopMm : 20.5)
      : Math.min(shoulderBotMm - 2.0, waferBotMm * 0.45);
    const supportCylBotMm = isFourLayer ? rotorTopMm : 0;
    const supportCylTopMm = supportRingBotMm;

    const geomOut = {
      isNested,
      isFourLayer,
      hasOuterBaffle,
      chamberRadMm,
      waferRadMm,
      ledgeOverlapMm,
      ledgeInRadMm,
      edgeOutRadMm,
      shoulderThickMm,
      shoulderInRadMm,
      shoulderOutRadMm,
      supportCylOutRadMm,
      supportCylWallMm,
      supportCylInRadMm,
      outerGapMm,
      outerBaffleInRadMm,
      outerBaffleOutRadMm,
      nestedLampheadRadMm,
      reflectorRadMm,
      totalHeightMm,
      waferBotMm,
      waferTopMm,
      ledgeThickMm,
      ledgeBotMm,
      shoulderDropMm,
      shoulderBotMm,
      outerBaffleThickMm,
      outerBaffleTopMm,
      outerBaffleBotMm,
      // Explicit Vulcan 4-layer coordinates (mm)
      uniRingWidthMm: ringWidthMm,
      uniRingLedgeOverlapMm: ledgeOverlapMm,
      uniRingLedgeInRadMm,
      uniRingOutRadMm,
      uniRingLedgeThickMm: ledgeThickMm,
      uniRingBotMm,
      uniRingTopMm,
      supportRingInRadMm,
      supportRingOutRadMm,
      supportRingWallGapMm,
      supportRingThickMm,
      supportRingTopMm,
      supportRingBotMm,
      supportRingOuterTopDropMm,
      supportRingOuterTopMm,
      supportRingShoulderDropMm: shoulderDropMm,
      supportRingShoulderThickMm: shoulderThickMm,
      supportRingShoulderInRadMm: shoulderInRadMm,
      supportRingShoulderOutRadMm: shoulderOutRadMm,
      supportRingShoulderBotMm: shoulderBotMm,
      supportCylBotMm,
      supportCylTopMm,
      rotorInRadMm,
      rotorOutRadMm,
      rotorWidthMm,
      rotorWallGapMm,
      rotorBotMm,
      rotorTopMm,
      // Lift Pins（頂針）工程可調參數（僅 Radiance / Vulcan 支援）
      hasLiftPins: !!ch.hasLiftPins,
      liftPinCount: ch.hasLiftPins ? (ch.liftPinCount || 3) : 0,
      liftPinPcrMm: ch.hasLiftPins ? (ch.liftPinPcrMm !== undefined ? ch.liftPinPcrMm : 95.0) : 0,
      liftPinDiaMm: ch.hasLiftPins ? (ch.liftPinDiaMm !== undefined ? ch.liftPinDiaMm : 3.2) : 0,
      liftPinTubeDiaMm: ch.hasLiftPins ? (ch.liftPinTubeDiaMm !== undefined ? ch.liftPinTubeDiaMm : 6.0) : 0,
      liftPinAnglesDeg: ch.hasLiftPins && Array.isArray(ch.liftPinAnglesDeg)
        ? ch.liftPinAnglesDeg.slice()
        : (ch.hasLiftPins ? [90, 210, 330] : [])
    };
    if (isRadianceTop) {
      geomOut.rotorWellDepthMm = domainLowerDepthMm;
      geomOut.reflectorGapMm = reflectorGapMm;
      geomOut.reflectorPedestalTopMm = reflectorPedestalTopMm;
    }
    return geomOut;
  }

  /**
   * Verified Applied Materials (AMAT) RTP patent presets, strictly matched by chamber pressure class:
   *   - Vantage® Vulcan® (6 Atmospheric ~760 Torr backside-heated RTP patents)
   *   - Centura® Radiance® (8 Vacuum / Low-Pressure 4–450 Torr frontside-heated RTP patents)
   */
  const PRESETS = {
    // --- VULCAN 300mm ATMOSPHERIC RTP PATENTS (~760 Torr) ---
    us7414224: {
      id: 'us7414224',
      patentId: 'US7414224B2',
      year: 2008,
      patentTitle: 'Backside rapid thermal processing of patterned wafers',
      patentUrl: 'https://patents.google.com/patent/US7414224B2/en',
      tag: 'US7414224B2',
      name: '常壓背照 Spike (760T · N₂)',
      chamberId: 'vulcan_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 15,
      o2SetPpm: 50,
      waferTempC: 1050,
      windowTempC: 60,
      rpm: 240,
      note: 'Vulcan 背照式 RTP 奠基專利（760 Torr 常壓）：下置燈頭照射無圖案晶圓背面消除 PLE，晶圓置於 Uni Ring（均勻環）內側 2 mm 承載台階且由下方 Support Ring 與支撐筒承托，上反射板（180）構成黑體腔並於尖峰後由反射板 2 孔注入微量 He（裝 MWBC 時出口於反射板—MWBC 間隙並經多孔石英蓋板擴散至晶圓上方，推定）加速降溫。'
    },
    us8939760: {
      id: 'us8939760',
      patentId: 'US8939760B2',
      year: 2015,
      patentTitle: 'Spike anneal residence time reduction in rapid thermal processing chambers',
      patentUrl: 'https://patents.google.com/patent/US8939760B2/en',
      tag: 'US8939760B2',
      name: '常壓快冷 Spike (760T · 10 SLM)',
      chamberId: 'vulcan_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 10,
      o2SetPpm: 0,
      waferTempC: 1050,
      windowTempC: 55,
      rpm: 240,
      note: '常壓 760 Torr 背照式快冷尖峰退火：上置水冷反射急冷板（180）搭配峰溫後切換 10 SLM 高流與反射板 2 孔微量 He 急冷（裝 MWBC 時由反射板底面注入支撐間隙並經多孔石英蓋板擴散至晶圓上方，推定），大幅縮短 T_peak−50°C 尖峰停留時間。'
    },
    us8222574: {
      id: 'us8222574',
      patentId: 'US8222574B2',
      year: 2012,
      patentTitle: 'Temperature measurement and control of wafer support in thermal processing chamber',
      patentUrl: 'https://patents.google.com/patent/US8222574B2/en',
      tag: 'US8222574B2',
      name: '常壓高溫均熱 (760T · 1150°C)',
      chamberId: 'vulcan_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 20,
      o2SetPpm: 0,
      waferTempC: 1150,
      windowTempC: 60,
      rpm: 240,
      note: '常壓 760 Torr、1150°C 高溫退火（< 1°C 3σ 均勻性）：同步監控晶圓與 Uni Ring 溫度補償邊緣熱損失，展現常壓高溫下的浮力對流與 240 RPM 旋轉勻場。'
    },
    us6828234: {
      id: 'us6828234',
      patentId: 'US6828234B2',
      year: 2004,
      patentTitle: 'RTP process chamber pressure control',
      patentUrl: 'https://patents.google.com/patent/US6828234B2/en',
      tag: 'US6828234B2',
      name: '正壓高流防漏 (775T · 80 SLM)',
      chamberId: 'vulcan_300',
      gasId: 'N2',
      pressureTorr: 775,
      carrierFlowSlm: 80,
      o2SetPpm: 500,
      waferTempC: 950,
      windowTempC: 50,
      rpm: 240,
      note: '常壓微正壓（775 Torr，高於大氣壓 +15 Torr）搭配 50–100 SLM 高流量惰氣氣簾防止傳片時大氣倒灌；可清楚觀察高流剪力渦流與常壓排氣節流閥開度。'
    },
    us6215106: {
      id: 'us6215106',
      patentId: 'US6215106B1',
      year: 2001,
      patentTitle: 'Thermally processing a substrate',
      patentUrl: 'https://patents.google.com/patent/US6215106B1/en',
      tag: 'US6215106B1',
      name: '常壓氦氣快冷 (760T · He)',
      chamberId: 'vulcan_300',
      gasId: 'He',
      pressureTorr: 760,
      carrierFlowSlm: 20,
      o2SetPpm: 0,
      waferTempC: 800,
      windowTempC: 40,
      rpm: 240,
      note: '常壓 760 Torr 切換高導熱氦氣 He（9–20 SLM）加速降溫至 800°C 以下，縮減熱預算且因 He 分子量極低，常壓下仍完全不產生熱浮力捲曲。'
    },
    us7700376: {
      id: 'us7700376',
      patentId: 'US7700376B2',
      year: 2010,
      patentTitle: 'Edge temperature compensation in thermal processing particularly useful for SOI wafers',
      patentUrl: 'https://patents.google.com/patent/US7700376B2/en',
      tag: 'US7700376B2',
      name: '常壓 SOI 退火 (760T · 1200°C)',
      chamberId: 'vulcan_300',
      gasId: 'Ar',
      pressureTorr: 760,
      carrierFlowSlm: 25,
      o2SetPpm: 0,
      waferTempC: 1200,
      windowTempC: 60,
      rpm: 240,
      note: '常壓 760 Torr、240 RPM、1200°C Ar 氛圍 SOI 表面平滑退火；重氣體 Ar 於常壓超高溫下會激發劇烈熱浮力對流渦胞，凸顯 22 mm 緊密間距之抑制價值。'
    },

    // --- RADIANCE 300mm VACUUM / LOW-PRESSURE RTP PATENTS (4–450 Torr) ---
    us6897131: {
      id: 'us6897131',
      patentId: 'US6897131B2',
      year: 2005,
      patentTitle: 'Advances in spike anneal processes for ultra shallow junctions',
      patentUrl: 'https://patents.google.com/patent/US6897131B2/en',
      tag: 'US6897131B2',
      name: '低壓 USJ Spike (10T · N₂)',
      chamberId: 'radiance_300',
      gasId: 'N2',
      pressureTorr: 10,
      carrierFlowSlm: 10,
      o2SetPpm: 500,
      waferTempC: 1050,
      windowTempC: 60,
      rpm: 240,
      note: 'Radiance 真空腔 10 Torr / 5–10 SLM N₂ / 1050°C 低壓尖峰退火：Grashof 數大幅下降、完全抑制熱浮力捲曲，並於 3 秒內將 O₂ 吹掃至 < 5 ppm。'
    },
    us6803297: {
      id: 'us6803297',
      patentId: 'US6803297B2',
      year: 2004,
      patentTitle: 'Optimal spike anneal ambient',
      patentUrl: 'https://patents.google.com/patent/US6803297B2/en',
      tag: 'US6803297B2',
      name: '控氧 Spike (100T · 1.5% O₂)',
      chamberId: 'radiance_300',
      gasId: 'N2',
      pressureTorr: 100,
      carrierFlowSlm: 8,
      o2SetPpm: 15000,
      waferTempC: 1050,
      windowTempC: 55,
      rpm: 120,
      note: 'Centura Radiance 5–100 Torr（100T）、5–10 SLM N₂ 搭配 10,000–25,000 ppm O₂（1.5%）控氧退火，吹掃速度較大氣壓快約 4 倍。'
    },
    us6927169: {
      id: 'us6927169',
      patentId: 'US6927169B2',
      year: 2005,
      patentTitle: 'Method and apparatus to improve thickness uniformity of surfaces for integrated device manufacturing',
      patentUrl: 'https://patents.google.com/patent/US6927169B2/en',
      tag: 'US6927169B2',
      name: '300mm ISSG (14T · 40 SLM)',
      chamberId: 'radiance_300',
      gasId: 'O2',
      pressureTorr: 14,
      carrierFlowSlm: 40,
      o2SetPpm: 0,
      waferTempC: 1100,
      windowTempC: 65,
      rpm: 240,
      note: 'Radiance 真空腔 300mm ISSG 實機配方（Table I）：14 Torr（遠低於 150 Torr 爆震限）、1100°C、40 SLM O₂/H₂，獲得極低膜厚不均勻度。'
    },
    us9117661: {
      id: 'us9117661',
      patentId: 'US9117661B2',
      year: 2015,
      patentTitle: 'Method of improving oxide growth rate of selective oxidation processes',
      patentUrl: 'https://patents.google.com/patent/US9117661B2/en',
      tag: 'US9117661B2',
      name: '富氫選擇氧化 (450T · H₂)',
      chamberId: 'radiance_300',
      gasId: 'H2',
      pressureTorr: 450,
      carrierFlowSlm: 20,
      o2SetPpm: 0,
      waferTempC: 950,
      windowTempC: 55,
      rpm: 240,
      note: 'Radiance / RadOx 減壓富氫（>65% H₂）選擇氧化：250–600 Torr（最佳 450T）、950°C，只氧化矽而不氧化金屬閘極；H₂ 極低密度亦大幅抑制浮力。（安全註記：依半導體晶圓廠安全實務，製程中嚴格控管 H₂/O₂ 混合濃度低於爆炸下限 LEL 或位於可燃性包絡線之外，並搭配氣體互鎖吹掃確保安全。）'
    },
    us7112763: {
      id: 'us7112763',
      patentId: 'US7112763B2',
      year: 2006,
      patentTitle: 'Method and apparatus for low temperature pyrometry useful for thermally processing silicon wafers',
      patentUrl: 'https://patents.google.com/patent/US7112763B2/en',
      tag: 'US7112763B2',
      name: '低溫矽化物 (280°C · 40T)',
      chamberId: 'radiance_300',
      gasId: 'N2',
      pressureTorr: 40,
      carrierFlowSlm: 15,
      o2SetPpm: 1,
      waferTempC: 280,
      windowTempC: 45,
      rpm: 240,
      note: 'Radiance RTP 1–160 Torr（40T）、<500°C（280°C）Ni/Co/Ti 金屬矽化物低溫退火，導入透射式高溫計於極低溫段維持精準閉迴路控溫。'
    },
    us7972441: {
      id: 'us7972441',
      patentId: 'US7972441B2',
      year: 2011,
      patentTitle: 'Thermal oxidation of silicon using ozone',
      patentUrl: 'https://patents.google.com/patent/US7972441B2/en',
      tag: 'US7972441B2',
      name: '低壓臭氧氧化 (5T · 600°C)',
      chamberId: 'radiance_300',
      gasId: 'O2',
      pressureTorr: 5,
      carrierFlowSlm: 12,
      o2SetPpm: 0,
      waferTempC: 600,
      windowTempC: 45,
      rpm: 240,
      note: 'Radiance 真空腔低於 20 Torr 安全限（實作 3–5.5 Torr）、600°C 低溫 O₂/O₃ 自由基氧化，搭配水冷進氣噴嘴避免臭氧提早分解。'
    },
    us20230115130: {
      id: 'us20230115130',
      patentId: 'US20230115130A1',
      year: 2023,
      patentTitle: 'Methods for preparing metal silicides',
      patentUrl: 'https://patents.google.com/patent/US20230115130A1/en',
      tag: 'US20230115130A1',
      name: '富氫矽化物 (10T · H₂)',
      chamberId: 'radiance_300',
      gasId: 'H2',
      pressureTorr: 10,
      carrierFlowSlm: 15,
      o2SetPpm: 0.5,
      waferTempC: 650,
      windowTempC: 50,
      rpm: 240,
      note: 'AMAT 2023 專利，明確採用 RADIANCE® / VANTAGE® RADOX™ 真空腔於 10 Torr 氫氣氛圍執行 650°C 低阻值金屬矽化物退火並抑制團聚。'
    },
    us20230178365: {
      id: 'us20230178365',
      patentId: 'US20230178365A1',
      year: 2023,
      patentTitle: 'NH radical thermal nitridation to form metal silicon nitride films',
      patentUrl: 'https://patents.google.com/patent/US20230178365A1/en',
      tag: 'US20230178365A1',
      name: 'NH₃ 氮化處理 (4T · NH₃)',
      chamberId: 'radiance_300',
      gasId: 'NH3',
      pressureTorr: 4,
      carrierFlowSlm: 10,
      o2SetPpm: 0,
      waferTempC: 700,
      windowTempC: 50,
      rpm: 240,
      note: 'AMAT 2023 真空熱氮化專利，於 0.2–5 Torr（4T）、700°C 氨氣 NH₃ 環境中對金屬／矽化物表面進行氮化形成低阻金屬矽氮化物阻障層。'
    },

    // --- ASTRA DSA 300mm MILLISECOND LASER ANNEAL PRESETS (+2.0 Torr Gauge · 762.0 Torr Abs) ---
    dsa_nisi: {
      id: 'dsa_nisi',
      patentId: 'US7494272B2',
      year: 2009,
      patentTitle: 'Thermal processing with laser line beam — NiSi Advanced Silicide Millisecond DSA',
      patentUrl: 'https://patents.google.com/patent/US7494272B2/en',
      tag: 'NiSi · 0.50ms',
      name: 'NiSi 先進矽化物毫秒退火 (300°C)',
      chamberId: 'astra_dsa_300',
      gasId: 'N2',
      ambientAtmTorr: 760,
      gaugePressureTorr: 2.0,
      pressureTorr: 762,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 5,
      waferTempC: 300,
      windowTempC: 45,
      rpm: 0,
      preheatTempC: 300,
      laserPowerDensityKwCm2: 150,
      scanSpeedMmS: 150,
      beamWidthUm: 75,
      laserAbsorptance: 0.55,
      note: 'NiSi 先進金屬矽化物毫秒退火（+2.0 Torr 差壓 · 762.0 Torr Abs N₂、300°C Heated Vacuum Chuck 真空吸附預熱、0.50 ms 駐留）：表層瞬時加熱至 ~890°C 形成低阻單矽化鎳相，本體低溫熱沉於毫秒內急冷抑制 Ni 異常擴散與團聚；主製程進氣由右側門對面進入、往左側傳片門端 Door-side Exhaust 排出，並由腔外移動式 Gantry 固定高度水平掃描、90° 垂直光束穿透頂部完整連續 Quartz Window 照射晶圓。'
    },
    dsa_hkmg_nh3: {
      id: 'dsa_hkmg_nh3',
      patentId: 'Sharma 2018',
      year: 2018,
      patentTitle: 'Millisecond NH3 Dynamic Surface Anneal for High-k Metal Gate (Sharma et al. 2018)',
      patentUrl: 'https://patents.google.com/patent/US7494272B2/en',
      tag: 'HKMG · NH₃',
      name: 'HKMG 毫秒 NH₃ 氮化退火 (200°C)',
      chamberId: 'astra_dsa_300',
      gasId: 'NH3',
      ambientAtmTorr: 760,
      gaugePressureTorr: 2.0,
      pressureTorr: 762,
      carrierFlowSlm: 12,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 200,
      windowTempC: 45,
      rpm: 0,
      preheatTempC: 200,
      laserPowerDensityKwCm2: 175,
      scanSpeedMmS: 120,
      beamWidthUm: 90,
      laserAbsorptance: 0.58,
      note: '參考 Sharma et al. (2018) HKMG 毫秒 NH₃ 氮化退火：採 200°C Heated Vacuum Chuck 低預熱搭配 +2.0 Torr 差壓（762.0 Torr Abs）NH₃/N₂ 與 0.75 ms 掃描（峰溫 ~1050°C），由右側門對面主進氣橫掃晶圓至左側 Door-side Exhaust 排出，並由腔外移動式 Gantry 固定高度垂直雷射光束穿透頂部完整連續 Quartz Window 掃描晶圓。'
    },
    dsa_usj_spike: {
      id: 'dsa_usj_spike',
      patentId: 'US7494272B2',
      year: 2009,
      patentTitle: 'Laser thermal processing for USJ dopant activation (220 kW/cm² · 66 µm line beam)',
      patentUrl: 'https://patents.google.com/patent/US7494272B2/en',
      tag: 'USJ · ~1250°C',
      name: 'USJ 高溫摻雜活化 DSA (400°C)',
      chamberId: 'astra_dsa_300',
      gasId: 'N2',
      ambientAtmTorr: 760,
      gaugePressureTorr: 2.0,
      pressureTorr: 762,
      carrierFlowSlm: 20,
      lowerPurgeSlm: 0,
      o2SetPpm: 10,
      waferTempC: 400,
      windowTempC: 50,
      rpm: 0,
      preheatTempC: 400,
      laserPowerDensityKwCm2: 220,
      scanSpeedMmS: 165,
      beamWidthUm: 66,
      laserAbsorptance: 0.55,
      note: '參考 US7494272B2 例示條件（220 kW/cm²、66 µm 光束寬、0.40 ms 駐留、+2.0 Torr 差壓 · 762.0 Torr Abs）：400°C Heated Vacuum Chuck 均勻預熱結合高功率密度掃描達 ~1250°C 表層峰溫，實現先進 CMOS 超淺接面近無擴散（Diffusionless）摻雜活化。'
    },
    dsa_oxy_dopant: {
      id: 'dsa_oxy_dopant',
      patentId: 'US20230411183A1',
      year: 2023,
      patentTitle: 'Oxygenated millisecond dynamic surface anneal for dopant activation',
      patentUrl: 'https://patents.google.com/patent/US20230411183A1/en',
      tag: 'Oxy-DSA · O₂',
      name: '含氧毫秒退火 Oxygenated DSA (250°C)',
      chamberId: 'astra_dsa_300',
      gasId: 'N2',
      ambientAtmTorr: 760,
      gaugePressureTorr: 2.0,
      pressureTorr: 762,
      carrierFlowSlm: 18,
      lowerPurgeSlm: 0,
      o2SetPpm: 5000,
      waferTempC: 250,
      windowTempC: 45,
      rpm: 0,
      preheatTempC: 250,
      laserPowerDensityKwCm2: 185,
      scanSpeedMmS: 125,
      beamWidthUm: 80,
      laserAbsorptance: 0.56,
      note: '參考 US20230411183A1 含氧毫秒退火（Oxygenated DSA）：250°C Heated Vacuum Chuck 預熱、+2.0 Torr 正壓差壓（762.0 Torr Abs）N₂ 混入微量 O₂（5,000 ppm）搭配 0.64 ms 掃描（峰溫 ~1110°C），同步活化摻質並以微量氧鈍化表層缺陷。'
    },

    // --- PRODUCER® PYRA® ANNEAL (GERSHWIN) 300mm LOW/MID-TEMP SOAK ANNEAL PRESETS (18–760 Torr) ---
    pyra_cu_reflow: {
      id: 'pyra_cu_reflow',
      patentId: 'Producer® Pyra®',
      year: 2024,
      patentTitle: 'BEOL Cu/Co Metal Reflow Gap-Fill Soak Anneal (N₂ + 4% H₂ Forming Gas)',
      patentUrl: 'https://www.appliedmaterials.com/us/en/semiconductor/products/producer-pyra.html',
      tag: 'BEOL · Cu/Co',
      name: 'BEOL Cu/Co 金屬迴流 (350°C · 530T)',
      chamberId: 'producer_pyra_300',
      gasId: 'N2',
      gasLabel: 'N₂ + 4% H₂',
      pressureTorr: 530,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 350,
      windowTempC: 80,
      rpm: 0,
      soakTimeSec: 120,
      note: 'BEOL Cu/Co 金屬迴流填孔退火（350°C、530 Torr、N₂ + 4% H₂ 還原混合氣、恆溫 120 s，主載氣模擬採 N₂ 物性）：雙區電阻加熱盤經 Vacuum Chuck 穩定均熱，頂部 Matte Showerhead 均勻向下噴氣於微減壓下抑制孔隙並達成高深寬比金屬迴流。'
    },
    pyra_mp_cure: {
      id: 'pyra_mp_cure',
      patentId: 'US20260028689A1',
      year: 2026,
      patentTitle: 'Thermal processing chamber with matte showerhead — Multi-Patterning Film Cure',
      patentUrl: 'https://patents.google.com/patent/US20260028689A1/en',
      tag: 'US20260028689A1',
      name: '多重圖案化薄膜改質 (150°C · 530T)',
      chamberId: 'producer_pyra_300',
      gasId: 'N2',
      gasLabel: 'N₂',
      pressureTorr: 530,
      carrierFlowSlm: 12,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 150,
      windowTempC: 55,
      rpm: 0,
      soakTimeSec: 120,
      note: '參考 US20260028689A1 多重圖案化薄膜改質（150°C、530 Torr、N₂、恆溫 120 s）：針對低溫光阻／多重圖案化硬遮罩薄膜進行極低溫均勻改質，雙區電阻加熱盤與 Vacuum Chuck 確保超低徑向溫差 ΔT。'
    },
    pyra_mol_silicide: {
      id: 'pyra_mol_silicide',
      patentId: 'Producer® Pyra®',
      year: 2024,
      patentTitle: 'MOL Contact Low-Temperature Long-Soak Anneal (420°C · 760 Torr N₂)',
      patentUrl: 'https://www.appliedmaterials.com/us/en/semiconductor/products/producer-pyra.html',
      tag: 'MOL · 420°C',
      name: 'MOL 接觸層長溫退火 (420°C · 760T)',
      chamberId: 'producer_pyra_300',
      gasId: 'N2',
      gasLabel: 'N₂',
      pressureTorr: 760,
      carrierFlowSlm: 18,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 420,
      windowTempC: 90,
      rpm: 0,
      soakTimeSec: 90,
      note: 'MOL 接觸層低溫長溫退火（420°C、760 Torr 常壓 N₂、恆溫 90 s）：以常壓高密度惰氣環境搭配雙區電阻加熱盤與 Vacuum Chuck 背面導熱，穩定降低接觸電阻並抑制高溫金屬擴散。'
    },
    pyra_lowk_soak: {
      id: 'pyra_lowk_soak',
      patentId: 'Producer® Pyra®',
      year: 2024,
      patentTitle: 'BEOL Low-k Dielectric Outgassing & Stabilization Soak (300°C · 500 Torr He/N₂)',
      patentUrl: 'https://www.appliedmaterials.com/us/en/semiconductor/products/producer-pyra.html',
      tag: 'Low-k · He/N₂',
      name: 'Low-k 介電除氣穩定 (300°C · 500T)',
      chamberId: 'producer_pyra_300',
      gasId: 'He',
      gasLabel: 'He/N₂',
      pressureTorr: 500,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 300,
      windowTempC: 70,
      rpm: 0,
      soakTimeSec: 120,
      note: 'Low-k 介電層除氣穩定化（300°C、500 Torr 微減壓、He/N₂ 混合氣、恆溫 120 s，主載氣模擬採 He 高導熱物性）：利用 Twin Site 50%/50% Showerhead 均勻掃氣，雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓至乾泵，迅速移除多孔 Low-k 層殘留水氣與揮發性副產物。'
    },

    // --- MATTSON HELIOS® XP 300mm DOUBLE-SIDED LINEAR HALOGEN LAMP ATM RTP PRESETS (760 Torr, O2 < 1 ppm) ---
    helios_usj_spike: {
      id: 'helios_usj_spike',
      patentId: 'Mattson Helios® XP',
      year: 'RTP',
      patentTitle: 'Double-Sided Linear Halogen Lamp USJ Spike Anneal (DTEC 50/50 · HotShield™ · Ripple™)',
      patentUrl: 'https://www.mattson.com/',
      tag: 'USJ · Spike',
      name: 'USJ 雙面尖峰退火 (1050°C · 760T)',
      chamberId: 'mattson_helios_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 18,
      lowerPurgeSlm: 0,
      o2SetPpm: 0.5,
      waferTempC: 1050,
      windowTempC: 60,
      rpm: 90,
      dtecTopRatio: 0.50,
      note: 'Mattson Helios® XP 雙面尖峰退火（1050°C 零平頂尖峰、Soak = 0 s、峰溫下 50°C 有效峰寬 FWHM 約 1.2–1.5 s、760 Torr ATM、N₂、O₂ < 1 ppm、90 rpm、DTEC 50%/50%）：上下單層同方向平行線性鹵素燈（18/19）同步快速升溫（~220 °C/s）至單一尖峰隨即輻射衰減降溫，搭配 6×60° 薄型 SiC Guide Ring / HotShield™（具單邊上下傾斜 Ring-Tilt 讓位機構 58600071 / 58500059 / 58500029，傳片時避免撞環）及 Ripple™ Pyrometer 主動放射率補償／MBC 達成高重複性 USJ 活化。'
    },
    helios_nisi_lowt: {
      id: 'helios_nisi_lowt',
      patentId: 'Mattson Helios® XP',
      year: 'RTP',
      patentTitle: 'Ultra-Low-Temperature NiSi Silicide RTP Anneal (280°C · 760 Torr ATM · Ripple™)',
      patentUrl: 'https://www.mattson.com/',
      tag: 'NiSi · 280°C',
      name: '超低溫 NiSi 矽化物退火 (280°C · 760T)',
      chamberId: 'mattson_helios_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 0.5,
      waferTempC: 280,
      windowTempC: 45,
      rpm: 60,
      dtecTopRatio: 0.50,
      note: 'Mattson Helios® XP 超低溫 NiSi 矽化物退火（280°C、760 Torr ATM、N₂、O₂ < 1 ppm、60 rpm、DTEC 50%/50%）：於 200–400°C 低溫測溫區間中，矽對近紅外半透明，需搭配 Low Temp Controller 與 Ripple™ Pyrometer（Wafer Pyro + Lamp Pyro，安裝位置未揭露）主動放射率補償與 MBC 精準穩控相變溫度，同時以常壓超低氧環境防止 Ni 表面氧化。'
    },
    helios_hkmg_soak: {
      id: 'helios_hkmg_soak',
      patentId: 'Mattson Helios® XP',
      year: 'RTP',
      patentTitle: 'HKMG High-k Dielectric Soak Anneal (950°C · 760 Torr ATM · DTEC 50/50)',
      patentUrl: 'https://www.mattson.com/',
      tag: 'HKMG · 950°C',
      name: 'HKMG 高介電層均熱退火 (950°C · 760T)',
      chamberId: 'mattson_helios_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 16,
      lowerPurgeSlm: 0,
      o2SetPpm: 0.5,
      waferTempC: 950,
      windowTempC: 55,
      rpm: 90,
      dtecTopRatio: 0.50,
      note: 'Mattson Helios® XP HKMG 高介電層均熱退火（950°C、760 Torr ATM、N₂、O₂ < 1 ppm、90 rpm、DTEC 50%/50%）：雙面平衡輻射加熱結合 6×60° 薄型 SiC Guide Ring / HotShield™（可單邊傾斜 Ring-Tilt 托盤 58600071 ＋ Fulcrum 支點 58500059/29）及晶圓旋轉勻場，在穩定均熱視窗內優化高介電層薄膜緻密化並抑制圖案負載效應。'
    },
    helios_uht_wafer: {
      id: 'helios_uht_wafer',
      patentId: 'Mattson Helios® XP',
      year: 'RTP',
      patentTitle: 'Ultra-High-Temperature Substrate Anneal (1250°C · 760 Torr ATM · HotShield™)',
      patentUrl: 'https://www.mattson.com/',
      tag: 'UHT · 1250°C',
      name: '超高溫晶圓基材退火 (1250°C · 760T)',
      chamberId: 'mattson_helios_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 22,
      lowerPurgeSlm: 0,
      o2SetPpm: 0.5,
      waferTempC: 1250,
      windowTempC: 65,
      rpm: 120,
      dtecTopRatio: 0.50,
      note: 'Mattson Helios® XP 超高溫晶圓基材退火（1250°C、760 Torr ATM、N₂、O₂ < 1 ppm、120 rpm、DTEC 50%/50%）：以上下單層同方向平行線性鹵素燈均勻供熱搭配 6×60° 薄型 SiC Guide Ring / HotShield™（具單邊上下傾斜 Ring-Tilt 讓位機構 58600071 / 58500059）邊緣輻射補償及 120 rpm 旋轉。注意：高溫使用 N₂ 時有表面氮化（Nitridation）與高溫熱應力滑移（Slip）風險；實務基材高溫退火常用 Ar／H₂。'
    },

    // --- SCREEN LA-3000-U 300mm XENON FLASH LAMP ANNEALER (FLA) PRESETS (ATM Low-O2 N2) ---
    fla_usj_single: {
      id: 'fla_usj_single',
      patentId: 'US7381928B2',
      year: 'FLA',
      patentTitle: 'Flash Lamp Annealing — USJ Single-Pulse Activation (Preheat 450°C → Peak ~1150°C, 0.8 ms)',
      patentUrl: 'https://patents.google.com/patent/US7381928B2/en',
      tag: 'US7381928B2',
      name: 'USJ 單脈衝閃光退火 (450→1150°C · 0.8ms)',
      chamberId: 'screen_la3000_300',
      gasId: 'N2',
      ambientAtmTorr: 760.0,
      gaugePressureTorr: 1.5,
      pressureTorr: 761.5,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 5,
      waferTempC: 450,
      windowTempC: 55,
      rpm: 0,
      preheatTempC: 450,
      pulseMode: 'single',
      pulseWidthMs: 0.8,
      soakDurationMs: 4.0,
      energyDensityJcm2: 25.15,
      note: 'USJ 超淺接面單脈衝閃光退火（SCREEN LA-3000-U / US7381928B2）：下方輔助預熱先將整片 300 mm 晶圓穩定於 450°C 平台，再由上方氙氣閃光燈陣列發射 0.8 ms Single Pulse（25.15 J/cm²），瞬間將表層加熱至 ~1150°C 活化摻質並以矽本體極速自淬冷抑制擴散；腔壓採正壓控壓 +0.2 kPa（+1.5 Torr vs Atm → 761.5 Torr Abs）低氧 N₂ 氣氛。'
    },
    fla_deep_longpulse: {
      id: 'fla_deep_longpulse',
      patentId: 'US9437456B2',
      year: 'FLA',
      patentTitle: 'Long Pulsed Technology — Deep Junction Flash Lamp Anneal (Preheat 500°C → Peak ~1100°C, 5.0 ms)',
      patentUrl: 'https://patents.google.com/patent/US9437456B2/en',
      tag: 'US9437456B2',
      name: '深接面長脈衝退火 (500→1100°C · 5.0ms)',
      chamberId: 'screen_la3000_300',
      gasId: 'N2',
      ambientAtmTorr: 760.0,
      gaugePressureTorr: 1.5,
      pressureTorr: 761.5,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 5,
      waferTempC: 500,
      windowTempC: 55,
      rpm: 0,
      preheatTempC: 500,
      pulseMode: 'long',
      pulseWidthMs: 5.0,
      soakDurationMs: 4.0,
      energyDensityJcm2: 48.0,
      note: '深接面長脈衝退火（SCREEN LA-3000-U / US9437456B2 Long Pulsed Technology）：下方預熱維持 500°C 平台，上方氙氣閃光燈以 5.0 ms Long Pulse（48.0 J/cm²）將表層加熱至 ~1100°C，適度加深熱擴散深度以修復較深佈植損傷並降低漏電；腔壓維持正壓 +0.2 kPa（+1.5 Torr → 761.5 Torr Abs）低氧 N₂ 氣氛。'
    },
    fla_nisi_lowpre: {
      id: 'fla_nisi_lowpre',
      patentId: 'SCREEN · FLA',
      year: 'FLA',
      patentTitle: 'Low-Preheat Silicide / Contact Flash Lamp Anneal (Preheat 300°C → Peak ~1020°C, 1.2 ms)',
      patentUrl: 'https://patents.google.com/patent/US8229290B2/en',
      tag: 'SCREEN · FLA',
      name: '低預熱矽化物／接觸層 (300→1020°C · 1.2ms)',
      chamberId: 'screen_la3000_300',
      gasId: 'N2',
      ambientAtmTorr: 760.0,
      gaugePressureTorr: 1.5,
      pressureTorr: 761.5,
      carrierFlowSlm: 14,
      lowerPurgeSlm: 0,
      o2SetPpm: 2,
      waferTempC: 300,
      windowTempC: 50,
      rpm: 0,
      preheatTempC: 300,
      pulseMode: 'single',
      pulseWidthMs: 1.2,
      soakDurationMs: 4.0,
      energyDensityJcm2: 35.0,
      note: '低預熱矽化物／接觸層閃光退火（SCREEN LA-3000-U）：以 300°C 低預熱保護熱敏感下層元件，上方氙氣閃光燈發射 1.2 ms Single Pulse（35.0 J/cm²）使表層達 ~1020°C 降低接觸電阻並抑制金屬團聚，背面維持近 300°C 形成極速自淬冷；腔壓維持正壓 +0.2 kPa（+1.5 Torr → 761.5 Torr Abs）低氧 N₂ 氣氛防氧倒灌。'
    },
    fla_ge_soakpulse: {
      id: 'fla_ge_soakpulse',
      patentId: 'SCREEN 2015 JTG',
      year: 'FLA',
      patentTitle: 'Ge / Advanced Channel Soak Pulse Flash Anneal (1.4 ms + 4.0 ms Soak, 350→850°C)',
      patentUrl: 'https://patents.google.com/patent/US20180337076A1/en',
      tag: 'SCREEN 2015 JTG',
      name: 'Ge / 先進通道 Soak Pulse (350→850°C)',
      chamberId: 'screen_la3000_300',
      gasId: 'N2',
      ambientAtmTorr: 760.0,
      gaugePressureTorr: 1.5,
      pressureTorr: 761.5,
      carrierFlowSlm: 15,
      lowerPurgeSlm: 0,
      o2SetPpm: 2,
      waferTempC: 350,
      windowTempC: 50,
      rpm: 0,
      preheatTempC: 350,
      pulseMode: 'soak',
      pulseWidthMs: 1.4,
      soakDurationMs: 4.0,
      energyDensityJcm2: 46.0,
      note: 'Ge / 先進通道 Soak Pulse 退火（SCREEN LA-3000-U / 2015 JTG）：下方輔助預熱維持 350°C 平台，上方閃光採 1.4 ms 主脈衝搭配 4.0 ms 維持段（Soak Pulse，46.0 J/cm²）將表層溫控於 ~850°C（低於 Ge 熔點 938°C）達成高電性活化與低缺陷密度；腔壓維持正壓 +0.2 kPa（+1.5 Torr → 761.5 Torr Abs）低氧 N₂ 氣氛。'
    },

    // --- VEECO LSA101® 300mm PURE SINGLE-BEAM ROFIN CO2 10.6 µm OPEN ATMOSPHERIC LSA PRESETS ---
    lsa_usj_single: {
      id: 'lsa_usj_single',
      patentId: 'US8014427B1',
      year: 'LSA',
      patentTitle: 'Rofin CO₂ 10.6 µm Single-Beam Brewster-Angle USJ Laser Spike Anneal (Chuck 400°C → Peak ~1300°C, 0.4 ms)',
      patentUrl: 'https://patents.google.com/patent/US8014427B1/en',
      tag: 'USJ · 0.4 ms',
      name: 'USJ 單光束 CO₂ 雷射尖峰退火 (400→1300°C · 0.4ms)',
      chamberId: 'veeco_lsa101_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 0,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 400,
      windowTempC: 25,
      rpm: 0,
      chuckTempC: 400,
      dwellTimeMs: 0.4,
      laserPowerDensityKwCm2: 58.5,
      note: '標準純單光束 USJ 雷射尖峰退火（參考 US8014427B1、US8314360B2、US8691598B1、US7744274B1、US7767927B2、US7731798B2）：CO₂ 雷射自左側獨立光學模組（Rofin CO₂ (20) 10.6 µm → FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL）出口之 Turning Mirror (34) 轉成 74.5° p 偏振布魯斯特角斜向射出，穿入置中於晶圓正上方的太空梭狀梯形 Spaceship 左側本體並由底部出光口射至 7.6 mm × 60 µm Line Image（入射 ~58.5 kW/cm²，吸收 ~15.4 J/cm²）；Spaceship 正中央搭載 CMOS 垂直俯瞰、右側斜邊（雷射對側）搭載 PMT 以 65°–75° 收光並回授外迴路 L2；XY 平台以 150 mm/s（0.4 ms 駐留，w = 60 µm）依 79 道 Line-Arc-Line 弧形掃描軌跡（Step = 3.8 mm、50% Overlap / 2X）帶動 4 層加熱吸盤（400°C）、晶圓與雙層水冷 Skirt (500：Lower Skirt 與晶圓齊平、Upper Skirt 外圍略高) 掃描，表層尖峰達 ~1300°C，並由左側光學模組內 Turning Mirror (34) 上之內迴路 L1 (Grating 36G → Filter 61 → HgCdTe 60) 與右側外迴路 L2 (10 kHz Emission Detector → E/T Logic 120 → LPF 130 → PID) 雙迴路穩控（~±10°C）。開放式常壓周圍氣氛（Open ATM ~760 Torr）。'
    },
    lsa_ultrashort_200us: {
      id: 'lsa_ultrashort_200us',
      patentId: 'Ultratech Datasheet',
      year: 'LSA',
      patentTitle: 'Ultra-Short 200 µs Low-Thermal-Budget Single-Beam CO₂ LSA (Chuck 350°C → Peak ~1350°C, 0.2 ms)',
      patentUrl: 'https://patents.google.com/patent/US8014427B1/en',
      tag: '200 µs · 1350°C',
      name: '超短 200 µs 低熱預算退火 (350→1350°C · 0.2ms)',
      chamberId: 'veeco_lsa101_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 0,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 350,
      windowTempC: 25,
      rpm: 0,
      chuckTempC: 350,
      dwellTimeMs: 0.2,
      laserPowerDensityKwCm2: 91,
      note: '超短 200 µs 極低熱預算純單光束退火（參考 Ultratech Datasheet、Semiconductor Digest 2014）：採用 LSA101 最短駐留 0.2 ms（200 µs，w = 60 µm，XY 平台高速 300 mm/s 掃描），CO₂ 雷射經左側光學模組出口 Turning Mirror (34) 轉成 74.5° 布魯斯特角後斜穿進入置中太空梭狀梯形 Spaceship 左側本體，由底部出光口照射 7.6 mm × 60 µm Line Image（入射 ~91 kW/cm²，吸收 ~12.0 J/cm²；Spaceship 正中央 CMOS 垂直俯瞰、右側斜邊 PMT 對側 65°–75° 收光回授 L2），於 350°C 加熱吸盤與雙層水冷 Skirt (500：Lower Skirt 齊平、Upper Skirt 外圍略高) 保護下瞬間升溫至 ~1350°C 達成近無擴散（Diffusionless）活化並壓縮熱擴散深度至數十微米內；由雙迴路 L1/L2 10 kHz 閉迴路穩控（~±10°C）。開放式常壓周圍氣氛（Open ATM ~760 Torr）。'
    },
    lsa_nisi_contact: {
      id: 'lsa_nisi_contact',
      patentId: 'US7744274B1',
      year: 'LSA',
      patentTitle: 'Low-Temp Single-Beam NiSi / FinFET Contact CO₂ LSA (Chuck 250°C → Peak ~950°C, 1.0 ms)',
      patentUrl: 'https://patents.google.com/patent/US7744274B1/en',
      tag: 'NiSi · 1.0 ms',
      name: '低溫單光束 NiSi / Contact 退火 (250→950°C · 1.0ms)',
      chamberId: 'veeco_lsa101_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 0,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 250,
      windowTempC: 25,
      rpm: 0,
      chuckTempC: 250,
      dwellTimeMs: 1.0,
      laserPowerDensityKwCm2: 37,
      note: '純單光束低溫 NiSi 矽化物 / FinFET 接觸層退火（無 Dual-Beam）：將 4 層加熱吸盤維持於 250°C 低熱預算基準並搭配雙層水冷 Skirt (500：Lower Skirt 與晶圓齊平、Upper Skirt 外圍略高)，CO₂ 雷射經左側光學模組出口 Turning Mirror (34) 轉成 74.5° 布魯斯特角後斜穿進入置中太空梭狀梯形 Spaceship 左側本體（正中央 CMOS 垂直俯瞰、右側斜邊 PMT 對側 65°–75° 收光回授 L2）並由底部出光口以 1.0 ms 駐留（w = 60 µm，60 mm/s，入射 ~37 kW/cm²，吸收 ~21.8 J/cm²）將表層精準升溫至 ~950°C 降低接觸電阻並抑制金屬團聚；由雙迴路 L1/L2 10 kHz 閉迴路穩控。開放式常壓周圍氣氛（Open ATM ~760 Torr）。'
    },
    lsa_millisecond_soak: {
      id: 'lsa_millisecond_soak',
      patentId: 'Semiconductor Digest 2014',
      year: 'LSA',
      patentTitle: 'Extended Millisecond-Regime Single-Beam CO₂ LSA (Chuck 400°C → Peak ~1200°C, 5.0 ms)',
      patentUrl: 'https://patents.google.com/patent/US7731798B2/en',
      tag: '5.0 ms · Soak',
      name: '毫秒級延伸退火 (400→1200°C · 5.0ms)',
      chamberId: 'veeco_lsa101_300',
      gasId: 'N2',
      pressureTorr: 760,
      carrierFlowSlm: 0,
      lowerPurgeSlm: 0,
      o2SetPpm: 0,
      waferTempC: 400,
      windowTempC: 25,
      rpm: 0,
      chuckTempC: 400,
      dwellTimeMs: 5.0,
      laserPowerDensityKwCm2: 15,
      note: '毫秒級延伸純單光束退火（參考 Semiconductor Digest 2014、US7731798B2）：CO₂ 雷射經左側光學模組出口 Turning Mirror (34) 轉成 74.5° 布魯斯特角後斜穿進入置中太空梭狀梯形 Spaceship 左側本體（正中央 CMOS 垂直俯瞰、右側斜邊 PMT 對側 65°–75° 收光回授 L2）並由底部出光口射至 7.6 mm × 60 µm Line Image，將駐留延展至 5.0 ms（w = 60 µm，XY 平台 12 mm/s 掃描，入射 ~15 kW/cm²，吸收 ~49.5 J/cm²），於 400°C 4 層加熱吸盤與雙層水冷 Skirt (500：Lower Skirt 與晶圓齊平、Upper Skirt 外圍略高) 基準下加熱表層至 ~1200°C，適度加深熱擴散深度以修復深佈植晶格損傷與降低接面漏電，同時由雙迴路 L1/L2 10 kHz 閉迴路穩控峰溫。開放式常壓周圍氣氛（Open ATM ~760 Torr）。'
    }
  };

  /**
   * Authentic AMAT 300mm Radiance Plus / Vantage Vulcan 7-point optical pyrometer probe layout
   * per Applied Materials US20080025368A1 (Table 2, FIG. 1 & FIG. 3).
   * Transformed from bottom plan view (Slitvalve at 12 o'clock) to Top-Down view (Slitvalve at Left / 9 o'clock):
   *   - rFrac: radial distance normalized to wafer radius (150 mm on 300mm tool, scaled to 100 mm on 200mm tool)
   *   - topAngleDeg: polar angle in Top-Down (x-z) plane (0° = Right/Exhaust, +90° = Up, 180° = Left/Slitvalve, -90° = Down)
   */
  const PYROMETER_PROBES = [
    { id: 'P1', r300Mm: 12.2,  rFrac: 12.2  / 150, topAngleDeg:  60 },
    { id: 'P2', r300Mm: 25.1,  rFrac: 25.1  / 150, topAngleDeg: -40 },
    { id: 'P3', r300Mm: 50.6,  rFrac: 50.6  / 150, topAngleDeg: -45 },
    { id: 'P4', r300Mm: 76.2,  rFrac: 76.2  / 150, topAngleDeg: -50 },
    { id: 'P5', r300Mm: 101.6, rFrac: 101.6 / 150, topAngleDeg: -55 },
    { id: 'P6', r300Mm: 127.0, rFrac: 127.0 / 150, topAngleDeg: -60 },
    { id: 'P7', r300Mm: 139.7, rFrac: 139.7 / 150, topAngleDeg: -90 }
  ];

  /**
   * Single-inlet multi-hole Gas Insert profiles (Slit-Valve Gas Distribution Insert)
   */
  const GAS_INSERTS = {
    uniform: {
      id: 'uniform',
      name: '均勻多孔型 (Uniform)',
      desc: '各孔徑一致，維持均勻平直進氣流幕'
    },
    center: {
      id: 'center',
      name: '中央加重型 (Center-Weighted)',
      desc: '中央孔徑較大、兩側較小，強化晶圓中心冷卻與氣流穿透'
    },
    edge: {
      id: 'edge',
      name: '邊緣加重型 (Edge-Weighted)',
      desc: '兩側孔徑較大、中央較小，補償晶圓邊緣與圓弧側壁死區'
    },
    none: {
      id: 'none',
      name: '無 Insert (開放狹縫)',
      desc: '未安裝多孔鑲塊，直接以開放式 Slit-Valve 狹縫低速進氣'
    }
  };

  /**
   * 1D Dividing Manifold (Single-End-Fed / Dual-Fed) Fluid Mechanics Solver for AMAT Slit-Valve Gas Insert.
   * Solves coupled longitudinal header momentum-friction balance (Bajura & Jones 1976 + Fanno compressibility
   * + Idelchik 90°-branch cross-flow Cd turning loss) with exact compressible/choked orifice flow across all N holes.
   *
   * Hole index k = 0 .. N-1 runs from TOP (+z, +spanAngle) down to BOTTOM (-z, -spanAngle) in Top-Down view.
   */
  function computeInsertManifold(params, chamber) {
    const p = params || {};
    const ch = chamber || CHAMBERS.vulcan_300;
    const insertType = p.insertType || 'uniform';
    const hasInsert = insertType !== 'none';
    const N = Math.max(5, Math.min(40, Math.round(p.insertHoles || 30)));
    const baseDiaMm = Math.max(0.5, Math.min(5.0, p.insertHoleDiaMm || 1.0));
    const feedMode = p.insertFeedMode || 'single_top'; // single_top | single_bottom | dual

    const gas = GASES[p.gasId] || GASES.N2;
    const gamma = (p.gasId === 'Ar' || p.gasId === 'He') ? 1.667 : (p.gasId === 'NH3' ? 1.31 : 1.40);
    const Tin = 310.0; // Water-cooled slit-valve housing inlet gas temperature (K)
    const muIn = gas.mu0 * Math.pow(Tin / gas.T0, 1.5) * ((gas.T0 + gas.S) / (Tin + gas.S));
    const Pc = Math.max(1.0, (p.pressureTorr || 10) * TORR_TO_PA);

    const o2Frac = Math.min(0.5, Math.max(0, (p.o2SetPpm || 0) * 1e-6));
    const o2FlowSlm = (p.carrierFlowSlm || 10) * (o2Frac / Math.max(0.5, 1 - o2Frac));
    const totalSlm = Math.max(0.05, (p.carrierFlowSlm || 10) + o2FlowSlm);

    const rhoStd = (STD_PRESS_TORR * TORR_TO_PA * gas.molarMass) / (R_UNIVERSAL * STD_TEMP_K);
    const mTot = rhoStd * (totalSlm / 60000.0);
    const rhoChamberIn = (Pc * gas.molarMass) / (R_UNIVERSAL * Tin);
    const cSound = Math.sqrt((gamma * R_UNIVERSAL * Tin) / gas.molarMass);

    if (!hasInsert) {
      return {
        hasInsert: false,
        feedMode,
        N: 0,
        holes: [],
        meanExitSpeed: 0,
        meanDeltaPPa: 0,
        anyChoked: false,
        minRatio: 1,
        maxRatio: 1,
        spanPct: 0,
        skewPct: 0,
        dominantMechanism: 'open'
      };
    }

    // Build geometric diameter array from TOP (k=0, s=+1) to BOTTOM (k=N-1, s=-1)
    const diaMmArr = new Array(N);
    const areaArr = new Array(N);
    for (let k = 0; k < N; k++) {
      const s = N > 1 ? (1 - (2 * k) / (N - 1)) : 0; // +1 at top (k=0), -1 at bottom (k=N-1)
      let diaScale = 1.0;
      if (insertType === 'center') {
        diaScale = 1.28 - 0.56 * (s * s);
      } else if (insertType === 'edge') {
        diaScale = 0.72 + 0.58 * (s * s);
      }
      const dMm = baseDiaMm * diaScale;
      diaMmArr[k] = dMm;
      areaArr[k] = Math.PI * 0.25 * Math.pow(dMm * 1e-3, 2);
    }

    // Compact machined AMAT slit-valve Gas Insert internal gallery geometry
    const barLengthM = (ch.chamberDiaMm * 1e-3) * Math.sin(30 * Math.PI / 180) * 1.15; // ~0.25m (300mm) / ~0.18m (200mm)
    const Dh = (ch.waferDiaMm <= 210 ? 3.8 : 4.2) * 1e-3; // Internal machined bore hydraulic diameter (~4.2 mm)
    const Ah = Math.PI * 0.25 * Dh * Dh;
    const ds = barLengthM / N;
    const Cd0 = 0.65;

    const rCrit = Math.pow(2.0 / (gamma + 1.0), gamma / (gamma - 1.0));
    const chokeCoeff = Math.sqrt(
      (gamma * gas.molarMass / (R_UNIVERSAL * Tin)) *
      Math.pow(2.0 / (gamma + 1.0), (gamma + 1.0) / (gamma - 1.0))
    );

    function orificeMdot(Pk, Ak, CdEff) {
      if (Pk <= Pc + 1e-5) return 0;
      const r = Pc / Pk;
      if (r <= rCrit) {
        return CdEff * Ak * Pk * chokeCoeff;
      }
      const term = (2.0 * gamma / (gamma - 1.0)) *
        (Math.pow(r, 2.0 / gamma) - Math.pow(r, (gamma + 1.0) / gamma));
      return CdEff * Ak * Pk * Math.sqrt(Math.max(0, (gas.molarMass / (R_UNIVERSAL * Tin)) * term));
    }

    // Solve a single 1D dividing manifold branch from feed entry (idx 0) to closed dead end (idx M-1)
    function solveBranch(branchAreas, branchMtot) {
      const M = branchAreas.length;
      const P = new Array(M);
      const VhArr = new Array(M);
      let mGuess = new Array(M).fill(branchMtot / M);
      let mOut = new Array(M).fill(branchMtot / M);

      function evaluate(P0, mg) {
        P[0] = P0;
        let mRem = 0;
        for (let i = 0; i < M; i++) mRem += mg[i];

        for (let i = 0; i < M; i++) {
          const rhoK = (P[i] * gas.molarMass) / (R_UNIVERSAL * Tin);
          const Vh = Math.min(0.88 * cSound, mRem / Math.max(1e-12, rhoK * Ah));
          VhArr[i] = Vh;
          if (i < M - 1) {
            const mNext = Math.max(0, mRem - mg[i]);
            const VhNext = Math.min(0.88 * cSound, mNext / Math.max(1e-12, rhoK * Ah));
            const ReH = (rhoK * Vh * Dh) / Math.max(1e-12, muIn);
            let f;
            if (ReH < 2300) {
              f = 64.0 / Math.max(1.0, ReH);
            } else if (ReH < 3500) {
              const t = (ReH - 2300) / 1200.0;
              f = (1 - t) * (64.0 / 2300.0) + t * (0.3164 * Math.pow(3500, -0.25));
            } else {
              f = 0.3164 * Math.pow(ReH, -0.25);
            }
            f = Math.max(f, 0.032); // Machined internal passage roughness floor
            const MaH = Vh / cSound;
            const fannoBoost = 1.0 / Math.max(0.25, 1.0 - MaH * MaH);
            // Darcy-Weisbach + Fanno friction drop + branch tee minor loss
            const dPfric = -((f * ds / Dh) * fannoBoost + 0.018) * 0.5 * rhoK * Vh * Vh;
            // Bajura-Jones static pressure regain as longitudinal stream decelerates toward blind end
            const dPmom = 0.76 * 0.5 * rhoK * (Vh * Vh - VhNext * VhNext);
            P[i + 1] = Math.max(Pc + 1e-4, P[i] + dPfric + dPmom);
            mRem = mNext;
          }
        }

        let sumM = 0;
        for (let i = 0; i < M; i++) {
          const rhoK = (P[i] * gas.molarMass) / (R_UNIVERSAL * Tin);
          const vjEst = Math.min(cSound, Math.max(1.0, mg[i] / Math.max(1e-12, rhoK * branchAreas[i])));
          const vr = Math.min(1.5, VhArr[i] / vjEst);
          // Idelchik / McNown 90° lateral branch discharge reduction under strong cross-flow
          const CdEff = Cd0 / Math.sqrt(1.0 + 0.35 * vr * vr);
          const mi = orificeMdot(P[i], branchAreas[i], CdEff);
          mOut[i] = mi;
          sumM += mi;
        }
        return sumM;
      }

      for (let outer = 0; outer < 6; outer++) {
        let lo = Pc + 1e-3;
        let hi = Pc + 1.5e6;
        // Expand upper bound if needed for extreme flow
        while (evaluate(hi, mGuess) < branchMtot && hi < Pc + 2e7) {
          hi *= 2.0;
        }
        for (let it = 0; it < 28; it++) {
          const mid = 0.5 * (lo + hi);
          if (evaluate(mid, mGuess) < branchMtot) lo = mid;
          else hi = mid;
        }
        evaluate(0.5 * (lo + hi), mGuess);
        for (let i = 0; i < M; i++) {
          mGuess[i] = 0.5 * mGuess[i] + 0.5 * mOut[i];
        }
      }

      return { P: P.slice(), mOut: mOut.slice(), Vh: VhArr.slice() };
    }

    const fullP = new Array(N);
    const fullM = new Array(N);
    const fullVh = new Array(N);

    if (feedMode === 'single_top') {
      const res = solveBranch(areaArr, mTot);
      for (let k = 0; k < N; k++) {
        fullP[k] = res.P[k];
        fullM[k] = res.mOut[k];
        fullVh[k] = res.Vh[k];
      }
    } else if (feedMode === 'single_bottom') {
      const revAreas = areaArr.slice().reverse();
      const res = solveBranch(revAreas, mTot);
      for (let k = 0; k < N; k++) {
        const rk = N - 1 - k;
        fullP[k] = res.P[rk];
        fullM[k] = res.mOut[rk];
        fullVh[k] = res.Vh[rk];
      }
    } else {
      // dual symmetric feed: top half fed from k=0 inward, bottom half fed from k=N-1 inward
      const half = Math.floor(N / 2);
      const topN = N - half;
      const topAreas = areaArr.slice(0, topN);
      const botAreas = areaArr.slice(N - half).reverse();
      const topShare = topN / N;
      const resTop = solveBranch(topAreas, mTot * topShare);
      const resBot = solveBranch(botAreas, mTot * (1 - topShare));
      for (let k = 0; k < topN; k++) {
        fullP[k] = resTop.P[k];
        fullM[k] = resTop.mOut[k];
        fullVh[k] = resTop.Vh[k];
      }
      for (let k = 0; k < half; k++) {
        const idx = N - 1 - k;
        fullP[idx] = resBot.P[k];
        fullM[idx] = resBot.mOut[k];
        fullVh[idx] = resBot.Vh[k];
      }
    }

    let mSum = 0;
    for (let k = 0; k < N; k++) mSum += fullM[k];
    const mMean = Math.max(1e-15, mSum / N);

    const holes = new Array(N);
    let minRatio = Infinity;
    let maxRatio = -Infinity;
    let sumExitSpeed = 0;
    let sumDeltaP = 0;
    let anyChoked = false;
    let headerMachMax = 0;

    for (let k = 0; k < N; k++) {
      const ratio = fullM[k] / mMean;
      const dP = Math.max(0, fullP[k] - Pc);
      const choked = (Pc / Math.max(Pc, fullP[k])) <= rCrit;
      if (choked) anyChoked = true;
      // Local orifice throat velocity (capped at sonic cSound)
      const rhoExit = choked
        ? ((fullP[k] * Math.pow(2.0 / (gamma + 1.0), gamma / (gamma - 1.0))) * gas.molarMass) / (R_UNIVERSAL * Tin * (2.0 / (gamma + 1.0)))
        : rhoChamberIn;
      const exitSpeed = choked ? cSound : Math.min(cSound, fullM[k] / Math.max(1e-12, rhoExit * areaArr[k]));
      // Chamber-expanded effective momentum jet speed (strictly proportional to hole mass flux!)
      const effSpeed = fullM[k] / Math.max(1e-12, rhoChamberIn * areaArr[k]);
      const maH = fullVh[k] / cSound;
      if (maH > headerMachMax) headerMachMax = maH;
      if (ratio < minRatio) minRatio = ratio;
      if (ratio > maxRatio) maxRatio = ratio;
      sumExitSpeed += exitSpeed;
      sumDeltaP += dP;

      holes[k] = {
        index: k,
        dMm: diaMmArr[k],
        areaM2: areaArr[k],
        massFlow: fullM[k],
        ratio,
        deltaPPa: dP,
        exitSpeed,
        effSpeed,
        choked,
        headerVel: fullVh[k]
      };
    }

    const feedIdx = feedMode === 'single_bottom' ? (N - 1) : 0;
    const endIdx = feedMode === 'single_bottom' ? 0 : (feedMode === 'dual' ? Math.floor(N / 2) : (N - 1));
    const feedRatio = holes[feedIdx].ratio;
    const endRatio = holes[endIdx].ratio;
    const skewPct = (endRatio - feedRatio) * 100;
    const spanPct = (maxRatio - minRatio) * 100;
    const dominantMechanism = skewPct >= 2.0 ? 'momentum' : (skewPct <= -2.0 ? 'friction' : 'balanced');

    return {
      hasInsert: true,
      feedMode,
      N,
      holes,
      feedRatio,
      endRatio,
      pDropFeedPa: holes[feedIdx].deltaPPa,
      pDropEndPa: holes[endIdx].deltaPPa,
      meanDeltaPPa: sumDeltaP / N,
      meanExitSpeed: sumExitSpeed / N,
      anyChoked,
      minRatio,
      maxRatio,
      spanPct,
      skewPct,
      headerMachMax,
      dominantMechanism
    };
  }

  /**
   * Authentic RTP Thermal Recipe Profiles T(t) & Semiconductor Process Functional Specs
   * mapped 1-to-1 to the 12 verified Applied Materials (AMAT) RTP patent presets.
   * Each `points` entry is [timeSec, tempC, phaseName].
   */
  const RECIPE_SPECS = {
    us7414224: {
      title: '常壓背照式 USJ 尖峰退火 (Vulcan Backside Spike)',
      category: 'Atmospheric Backside-Heated Pattern-Independent Spike Anneal',
      peakSpec: '1050 °C · Spike 1.2 s',
      rampSpec: '+250 / −90 °C/s',
      ambientSpec: '760 Torr · N₂ 15 SLM',
      targetMetric: '零 PLE 效應 · 240 RPM',
      points: [
        [0, 250, 'N₂ Purge'],
        [3.0, 250, 'N₂ Purge'],
        [5.0, 650, 'Preheat'],
        [8.0, 650, 'Stabilize'],
        [9.6, 1050, 'Ramp-Up'],
        [10.8, 1050, 'Peak Spike'],
        [17.5, 420, 'Cool-Down'],
        [19.5, 350, 'Unload']
      ],
      soakWindow: [9.6, 10.8],
      coolStart: 10.8,
      objective: 'Vulcan 常壓背照式 RTP 核心製程：從無圖案晶圓背面輻射加熱，徹底消除正面圖案負載效應（PLE）造成之區域溫差，並以極短尖峰活化先進 CMOS 超淺接面。',
      flowRationale: '常壓 760 Torr 下氣體密度為低壓腔的 76 倍，易產生自然對流；Vulcan 藉由緊縮上反射板間距至 22 mm（Gr ∝ H³ 降低 61%）、外延 Support Ring（距腔壁 3 mm 旋轉間隙）阻絕外側短路與 240 RPM 旋轉抑制浮力不均。'
    },
    us8939760: {
      title: '常壓急冷尖峰退火 (Residence-Time Reduction Spike)',
      category: 'Atmospheric Rapid-Quench Spike Anneal',
      peakSpec: '1050 °C · Spike 1.1 s',
      rampSpec: '+280 / −95 °C/s',
      ambientSpec: '760 Torr · N₂ 10 SLM',
      targetMetric: '最短尖峰寬度 · 240 RPM',
      points: [
        [0, 250, 'N₂ Purge'],
        [3.0, 250, 'N₂ Purge'],
        [5.0, 650, 'Preheat'],
        [7.5, 650, 'Stabilize'],
        [8.9, 1050, 'Fast Ramp'],
        [10.0, 1050, 'Peak Spike'],
        [16.3, 420, 'Cool-Down'],
        [18.3, 350, 'Unload']
      ],
      soakWindow: [8.9, 10.0],
      coolStart: 10.0,
      objective: '針對超淺接面（USJ）進一步壓縮高溫停留時間（Residence Time），在維持同等摻質電性活化率的前提下最小化硼/磷瞬態增強擴散（TED）。',
      flowRationale: '於常壓 760 Torr 升溫段採低流保溫，達峰溫瞬間切入高流掃氣與水冷上反射板熱耦合，兼顧快速升溫與極陡降溫斜率。'
    },
    us8222574: {
      title: '常壓高溫均熱退火 (1150 °C Edge-Compensated Soak)',
      category: 'Atmospheric High-Temp Precision Soak Anneal',
      peakSpec: '1150 °C · Soak 15 s',
      rampSpec: '+180 / −85 °C/s',
      ambientSpec: '760 Torr · N₂ 20 SLM',
      targetMetric: '3σ < 1 °C · 邊緣環控溫',
      points: [
        [0, 280, 'N₂ Purge'],
        [4.0, 280, 'N₂ Purge'],
        [7.0, 720, 'Preheat'],
        [10.0, 720, 'Stabilize'],
        [12.4, 1150, 'Ramp-Up'],
        [27.4, 1150, '1150°C Soak'],
        [36.0, 420, 'Cool-Down'],
        [38.5, 350, 'Unload']
      ],
      soakWindow: [12.4, 27.4],
      coolStart: 27.4,
      objective: '執行 1150°C 常壓高溫均熱退火（如介電層緻密化與晶格修復），透過即時同步監控 Uni Ring 與晶圓溫度達成 < 1°C 3σ 超高跨晶圓均溫性。',
      flowRationale: '常壓 760 Torr、1150°C 大溫差下熱浮力驅動顯著，須以 20 SLM N₂ 橫向層流搭配 240 RPM 旋轉均化圓周向熱通量分布。'
    },
    us6897131: {
      title: '低壓 USJ 尖峰退火 (Low-P Spike Anneal)',
      category: 'Ultra-Shallow Junction Dopant Activation',
      peakSpec: '1050 °C · Spike 1.2 s (FWHM · Soak 0s)',
      peakChartLabel: '1050°C Spike（零平頂）',
      isZeroSoakSpike: true,
      rampSpec: '+250 / −90 °C/s 輻射衰減',
      ambientSpec: '10 Torr · N₂ 10 SLM',
      targetMetric: 'O₂ < 5 ppm · 240 RPM',
      points: [
        [0, 250, 'Purge'],
        [3.0, 250, 'Purge'],
        [5.0, 650, 'Preheat'],
        [8.0, 650, 'Stabilize'],
        [9.25, 970, 'Ramp-Up'],
        [10.0, 1050, '1050°C Spike（零平頂）'],
        [11.35, 930, 'Radiative Cool'],
        [12.95, 810, 'Radiative Cool'],
        [14.85, 700, 'Radiative Cool'],
        [17.15, 600, 'Radiative Cool'],
        [19.65, 520, 'Cool-Down'],
        [22.45, 455, 'Cool-Down'],
        [25.55, 405, 'Cool-Down'],
        [29.0, 365, 'Unload']
      ],
      soakWindow: [10.0, 10.0],
      coolStart: 10.0,
      objective: '用於先進 CMOS 源極/汲極延展區（SDE）離子佈植後之超淺接面（USJ）電性活化，採零平頂尖峰退火（Soak = 0 s，峰溫下 50°C 有效峰寬 FWHM ≈ 1.1–1.2 s）與低壓 T⁴ 輻射衰減降溫，極大化硼/磷活化率並抑制瞬態增強擴散（TED）。',
      flowRationale: '10 Torr 低壓將 Grashof 數降至大氣壓的 ~1/5800，徹底消除熱浮力捲曲、3 秒內將殘留 O₂ 吹掃至 < 5 ppm，並結合 240 RPM 旋轉達成極致晶圓溫度均勻性。'
    },
    us6803297: {
      title: '控氧尖峰退火 (Controlled-O₂ Spike)',
      category: 'Oxidation-Protected Spike Anneal',
      peakSpec: '1050 °C · Spike 1.5 s (FWHM · Soak 0s)',
      peakChartLabel: '1050°C Spike（零平頂）',
      isZeroSoakSpike: true,
      rampSpec: '+220 / −80 °C/s 輻射衰減',
      ambientSpec: '100 Torr · N₂ + 1.5% O₂',
      targetMetric: 'O₂ 15,000 ppm · 抑制矽蝕坑',
      points: [
        [0, 250, 'N₂ Purge'],
        [3.0, 250, 'N₂ Purge'],
        [5.0, 600, 'O₂ Mix'],
        [8.5, 600, 'Stabilize'],
        [10.15, 965, 'Ramp-Up'],
        [11.2, 1050, '1050°C Spike（零平頂）'],
        [12.75, 930, 'Radiative Cool'],
        [14.55, 810, 'Radiative Cool'],
        [16.6, 700, 'Radiative Cool'],
        [19.0, 600, 'Radiative Cool'],
        [21.65, 520, 'Cool-Down'],
        [24.6, 455, 'Cool-Down'],
        [27.85, 405, 'Cool-Down'],
        [31.5, 365, 'Unload']
      ],
      soakWindow: [11.2, 11.2],
      coolStart: 11.2,
      objective: '於零平頂高溫尖峰退火（Soak = 0 s，峰溫下 50°C 有效峰寬 FWHM ≈ 1.3–1.5 s）期間在裸矽表面同步形成奈米級保護氧化層，防止純氮低氧環境下 SiO 揮發造成表面凹坑（Pitting）與接面粗糙化，並以 T⁴ 輻射衰減快速降溫。',
      flowRationale: '100 Torr 中低壓精準摻入 1.5% O₂（15,000 ppm），兼顧表面氧化鈍化與比大氣壓快 4 倍的腔體吹掃置換效率，避免殘留氧拖尾影響下片製程。'
    },
    us6927169: {
      title: '300mm 高流 ISSG 閘極氧化',
      category: 'In-Situ Steam Generation (ISSG) Gate Oxide',
      peakSpec: '1100 °C · Soak 25 s',
      rampSpec: '+150 / −85 °C/s',
      ambientSpec: '14 Torr · 40 SLM O₂/H₂',
      targetMetric: 'WIWNU < 1% · 240 RPM',
      points: [
        [0, 300, 'Pump/Purge'],
        [4.0, 300, 'Pump/Purge'],
        [7.0, 750, 'Stabilize'],
        [10.0, 750, 'Stabilize'],
        [12.3, 1100, 'Ramp-Up'],
        [37.3, 1100, 'ISSG Soak'],
        [45.5, 400, 'N₂ Cool'],
        [48.0, 350, 'Unload']
      ],
      soakWindow: [12.3, 37.3],
      coolStart: 37.3,
      objective: '在 300mm 晶圓表面生長超薄、高緻密度且低漏電之閘極氧化層（SiO₂）與淺溝槽隔離（STI）襯墊氧化層，圓滑化溝槽轉角以抑制閘極漏電。',
      flowRationale: '14 Torr 下以 40 SLM 高流量 O₂/H₂（67%/33%）橫掃 1100°C 晶圓，藉由表面催化產生高活性氧自由基（O*），高流量平推流大幅壓低跨晶圓膜厚不均勻度。'
    },
    us6037273: {
      title: '經典低壓 ISSG 原位蒸氣氧化',
      category: 'Radical-Enhanced Low-P Thermal Oxidation',
      peakSpec: '1050 °C · Soak 30 s',
      rampSpec: '+120 / −75 °C/s',
      ambientSpec: '10 Torr · 10 SLM O₂/H₂',
      targetMetric: 'P ≪ 150T 爆震限',
      points: [
        [0, 300, 'Purge'],
        [4.0, 300, 'Purge'],
        [7.5, 700, 'Preheat'],
        [10.5, 700, 'Stabilize'],
        [13.4, 1050, 'Ramp-Up'],
        [43.4, 1050, 'ISSG Soak'],
        [52.0, 400, 'N₂ Cool'],
        [54.0, 350, 'Unload']
      ],
      soakWindow: [13.4, 43.4],
      coolStart: 43.4,
      objective: 'AMAT 原位蒸氣生成（ISSG）奠基配方：免除外部燃燒爐，直接在高溫晶圓表面反應生成原子氧與水氣自由基，提升超薄氧化層生長速率與崩潰電壓。',
      flowRationale: '嚴格控壓於 10 Torr（遠低於 H₂/O₂ 150 Torr 爆震安全門檻），利用冷壁石英窗與水冷腔體確保氣體僅在晶圓熱邊界層內解離反應。'
    },
    us9117661: {
      title: '富氫選擇性氧化 (Selective Oxidation)',
      category: 'H₂-Rich Metal-Gate Selective Silicon Oxidation',
      peakSpec: '950 °C · Soak 20 s',
      rampSpec: '+120 / −80 °C/s',
      ambientSpec: '450 Torr · >65% H₂',
      targetMetric: '只氧化 Si · 保護金屬閘極',
      points: [
        [0, 250, 'H₂ Purge'],
        [4.0, 250, 'H₂ Purge'],
        [7.0, 600, 'Stabilize'],
        [10.0, 600, 'Stabilize'],
        [12.9, 950, 'Ramp-Up'],
        [32.9, 950, 'Selective Ox'],
        [40.0, 380, 'Cool-Down'],
        [42.0, 320, 'Unload']
      ],
      soakWindow: [12.9, 32.9],
      coolStart: 32.9,
      objective: '用於金屬閘極（W/TiN）蝕刻後之選擇性再氧化（Selective Re-Ox），僅修補暴露矽基底與閘極底角損傷，完全不氧化側壁鎢金屬層。',
      flowRationale: '450 Torr 高壓搭配高比例富氫還原氛圍（>65% H₂）調控 H₂O/H₂ 化學平衡；因 H₂ 分子量極小且高導熱，即便 450 Torr 仍維持穩定層流不致產生強烈浮力捲曲。安全規範註記：依半導體晶圓廠安全實務，H₂/O₂ 混合濃度嚴格控管低於爆炸下限（LEL）或位於可燃性包絡線之外，防止高壓富氫工況發生氣相爆燃。'
    },
    us6828234: {
      title: '正壓高流防漏傳片與退火',
      category: 'Over-Pressure Anti-Backstreaming Transfer & Anneal',
      peakSpec: '950 °C · Soak 10 s',
      rampSpec: '+150 / −70 °C/s',
      ambientSpec: '775 Torr (+15T) · 80 SLM N₂',
      targetMetric: 'Slit Valve 開門正壓氣簾',
      points: [
        [0, 250, '+15T Curtain'],
        [5.0, 250, '+15T Curtain'],
        [7.5, 600, 'Stabilize'],
        [10.0, 600, 'Stabilize'],
        [12.3, 950, 'Ramp-Up'],
        [22.3, 950, 'Anneal Soak'],
        [30.5, 380, 'Over-P Cool'],
        [33.0, 280, '+15T Unload']
      ],
      soakWindow: [12.3, 22.3],
      coolStart: 22.3,
      objective: '在大氣壓 RTP 傳片與製程階段維持高於外界 +5~20 Torr（775 Torr）正壓，徹底防止開門時大氣氧氣與水氣倒灌（Back-streaming）汙染晶圓。',
      flowRationale: '傳片時關閉排氣閥並以 80 SLM 高流量 N₂ 向 Slit Valve 形成向外正壓氣簾；高壓高流量（775T / 80 SLM）亦是檢驗腔體剪力擾流與 PCV 閥壓損的極端工況。'
    },
    us6215106: {
      title: '常壓氦氣快冷尖峰退火 (ATM He Quench)',
      category: 'Atmospheric High-Conductivity Helium Rapid Quench',
      peakSpec: '1050 °C → He Quench < 800 °C',
      rampSpec: '+220 / −135 °C/s (He)',
      ambientSpec: '760 Torr · 20 SLM He',
      targetMetric: 'He 導熱 5.8× N₂ · 縮減熱預算',
      points: [
        [0, 250, 'N₂ Purge'],
        [3.0, 250, 'N₂ Purge'],
        [5.0, 650, 'Stabilize'],
        [7.5, 650, 'Stabilize'],
        [9.3, 1050, 'Ramp-Up'],
        [10.6, 1050, 'Peak Spike'],
        [12.5, 790, 'He Quench'],
        [16.0, 360, 'He Cool']
      ],
      soakWindow: [9.3, 10.6],
      coolStart: 10.6,
      objective: '於尖峰退火達峰溫後立即大幅加速 1050°C → 800°C 關鍵降溫斜率，進一步壓縮接面擴散熱預算並縮短單片製程週期（提升 WPH 產能）。',
      flowRationale: '達峰溫瞬間切換 760 Torr / 20 SLM 氦氣（He 熱傳導係數約為 N₂ 的 5.8 倍）強化對流散熱，同時受惠於 He 極低密度，高壓快冷下仍不致引發劇烈浮力渦胞。'
    },
    us7700376: {
      title: 'SOI 高溫退火 (1200 °C · Ar)',
      category: 'High-Temp SOI Surface Smoothing & Defect Recovery',
      peakSpec: '1200 °C · Soak 30 s',
      rampSpec: '+100 / −65 °C/s',
      ambientSpec: '760 Torr · 25 SLM Ar',
      targetMetric: '多區邊緣補溫 · 抑滑移線',
      points: [
        [0, 300, 'Ar Purge'],
        [4.0, 300, 'Ar Purge'],
        [8.5, 750, 'Stabilize'],
        [12.0, 750, 'Stabilize'],
        [16.5, 1200, 'Ramp-Up'],
        [46.5, 1200, '1200°C Soak'],
        [58.5, 420, 'Controlled Cool'],
        [61.0, 350, 'Unload']
      ],
      soakWindow: [16.5, 46.5],
      coolStart: 46.5,
      objective: '針對絕緣層上覆矽（SOI）晶圓執行 1200°C 超高溫表面平滑化與晶格缺陷修復，同時藉由精準控溫與邊緣補償避免高溫應力誘發晶圓滑移線（Slip Line）。',
      flowRationale: '氬氣（Ar）分子量大且導熱係數低，於 760 Torr / 1200°C 極端溫差下會產生極大 Rayleigh 數與熱浮力對流捲曲，必須仰賴 240 RPM 旋轉與 7 點光管閉迴路補溫。'
    },
    us7112763: {
      title: '低溫金屬矽化物退火 (NiSi RTP1)',
      category: 'Low-Temp Silicide Formation (< 350 °C)',
      peakSpec: '280 °C · Soak 30 s',
      rampSpec: '+40 / −35 °C/s',
      ambientSpec: '40 Torr · 15 SLM N₂',
      targetMetric: 'O₂ < 1 ppm · 低溫透射測溫',
      points: [
        [0, 120, 'Ultra-Purge'],
        [4.0, 120, 'Ultra-Purge'],
        [6.5, 200, 'Preheat'],
        [9.5, 200, 'Stabilize'],
        [11.5, 280, 'Gentle Ramp'],
        [41.5, 280, 'NiSi Soak'],
        [46.5, 150, 'Cool-Down'],
        [48.5, 130, 'Unload']
      ],
      soakWindow: [11.5, 41.5],
      coolStart: 41.5,
      objective: '用於先進邏輯製程低溫鎳矽化物（NiSi / CoSi₂ RTP1）固相反應，於 < 300°C 精準形成低阻值單矽化鎳相，避免過溫轉變為高阻值雙矽化物或橋接漏電。',
      flowRationale: '金屬矽化物對微量氧極度敏感，需於 40 Torr 維持 < 1 ppm 超低氧純氮氣幕；因晶圓溫度僅 280°C、浮力微弱，流場呈現極平順穩定之強制層流。'
    },
    us7972441: {
      title: '低壓低溫臭氧自由基氧化 (O₃/O₂)',
      category: 'Low-Thermal-Budget Ozone Radical Oxidation',
      peakSpec: '600 °C · Soak 30 s',
      rampSpec: '+80 / −55 °C/s',
      ambientSpec: '5 Torr · 12 SLM O₂/O₃',
      targetMetric: 'P < 20T 安全限 · 水冷進氣',
      points: [
        [0, 200, 'Pump/Purge'],
        [4.0, 200, 'Pump/Purge'],
        [6.5, 400, 'Stabilize'],
        [9.5, 400, 'Stabilize'],
        [12.0, 600, 'Ramp-Up'],
        [42.0, 600, 'O₃ Ox Soak'],
        [48.0, 280, 'N₂ Purge Cool'],
        [50.0, 220, 'Unload']
      ],
      soakWindow: [12.0, 42.0],
      coolStart: 42.0,
      objective: '利用臭氧（O₃）高氧化活性在 600°C 低熱預算下生長緻密介面氧化層，特別適用於對高溫敏感之 High-k 金屬閘極（HKMG）與先進記憶體介面層工程。',
      flowRationale: '嚴格維持 5 Torr（低於 20 Torr 臭氧安全分解門檻）以拉長自由基平均自由程與氣流速度（高流速縮短停留時間），搭配水冷進氣道防止 O₃ 進入晶圓區前提前熱分解。'
    },
    us20230115130: {
      title: '富氫低阻矽化物退火 (H₂ Silicide)',
      category: 'Advanced Node H₂-Ambient Silicide Anneal (2023)',
      peakSpec: '650 °C · Soak 20 s',
      rampSpec: '+100 / −70 °C/s',
      ambientSpec: '10 Torr · 15 SLM H₂',
      targetMetric: 'O₂ < 0.5 ppm · 抑團聚降阻',
      points: [
        [0, 200, 'H₂ Purge'],
        [4.0, 200, 'H₂ Purge'],
        [6.5, 420, 'Stabilize'],
        [9.5, 420, 'Stabilize'],
        [11.8, 650, 'Ramp-Up'],
        [31.8, 650, 'H₂ Silicide'],
        [38.0, 240, 'Cool-Down'],
        [40.0, 200, 'Unload']
      ],
      soakWindow: [11.8, 31.8],
      coolStart: 31.8,
      objective: 'AMAT 2023 先進節點低接觸電阻矽化物配方（Vantage RadOx / Radiance）：於純氫還原氛圍中同步清除介面原生氧化物，促進均勻低阻矽化物成核並抑制團聚（Agglomeration）。',
      flowRationale: '10 Torr / 15 SLM 氫氣兼具高擴散係數與超快吹掃速度（迅速排除殘留水氣至 < 0.5 ppm），低壓高速層流亦能有效掃淨 Slit Valve 凹槽死區。'
    },
    us20230178365: {
      title: 'NH₃ 自由基熱氮化 (Metal-SiN RTN)',
      category: 'Low-Pressure NH₃ Thermal Nitridation (2023)',
      peakSpec: '700 °C · Soak 20 s',
      rampSpec: '+110 / −75 °C/s',
      ambientSpec: '4 Torr · 10 SLM NH₃',
      targetMetric: '低阻阻障層 · 抑金屬擴散',
      points: [
        [0, 200, 'N₂/NH₃ Purge'],
        [4.0, 200, 'N₂/NH₃ Purge'],
        [6.5, 450, 'Stabilize'],
        [9.5, 450, 'Stabilize'],
        [11.8, 700, 'Ramp-Up'],
        [31.8, 700, 'NH₃ RTN Soak'],
        [38.5, 230, 'N₂ Purge Cool'],
        [40.5, 200, 'Unload']
      ],
      soakWindow: [11.8, 31.8],
      coolStart: 31.8,
      objective: 'AMAT 2023 氨氣熱氮化配方：在 4 Torr 低壓下將 NH 自由基導入金屬矽化物或介電層表面形成均勻金屬矽氮化物（Metal-SiN）阻障層，降低接觸電阻並阻絕金屬擴散。',
      flowRationale: '4 Torr 極低壓使 NH₃ 體積流速大幅提升且氣相停留時間極短，避免氣相副產物提前反應沉積於石英窗，確保跨晶圓氮化劑量高度均勻。'
    },
    dsa_nisi: {
      title: 'NiSi 先進矽化物毫秒雷射退火 (Astra™ DSA)',
      category: 'Millisecond Diode Line-Beam Silicide Formation',
      peakSpec: '~890 °C · Dwell 0.50 ms',
      rampSpec: '~1.2×10⁶ °C/s · 300°C Vacuum Chuck',
      ambientSpec: '+2.0T Gauge (762.0T Abs) · N₂ 15 SLM',
      targetMetric: '淺熱擴散 <100 µm · Chuck Vac ON · 0 RPM',
      points: [
        [0, 300, 'Chuck Preheat'],
        [0.5, 300, 'Preheat'],
        [0.9, 890, 'Laser Peak'],
        [1.4, 480, 'Self-Quench'],
        [3.0, 340, 'Bulk Cool']
      ],
      soakWindow: [0.65, 1.15],
      coolStart: 1.15,
      objective: '以 0.50 ms 連續波線光束於 300°C Heated Vacuum Chuck 均勻真空吸附平台上局部加熱表層至 ~890°C，精準形成低阻單矽化鎳（NiSi）並以晶圓本體自冷抑制高阻 NiSi₂ 相變與異常擴散。',
      flowRationale: '主製程 N₂ 氣流自右側（門的對面，3 點鐘方向）進入腔體，橫掃 300 mm 晶圓後由左側傳片門端（9 點鐘方向）Door-side Exhaust 排出（無 Shield Exhaust）；頂部採完整連續大寬度 Quartz Window 氣密封頂，由腔外移動式 Gantry 固定高度水平掃描並以 90° 垂直光束穿透石英窗照射晶圓，腔內維持相對大氣壓 +2.0 Torr 正壓防外氣滲入。'
    },
    dsa_hkmg_nh3: {
      title: 'HKMG 毫秒 NH₃ 氮化退火 (Sharma et al. 2018)',
      category: 'Low-Preheat Millisecond NH₃ Gate-Stack Nitridation',
      peakSpec: '~1050 °C · Dwell 0.75 ms',
      rampSpec: '~1.1×10⁶ °C/s · 200°C Vacuum Chuck',
      ambientSpec: '+2.0T Gauge (762.0T Abs) · NH₃/N₂ 12 SLM',
      targetMetric: '超低熱預算 · Chuck Vac ON · 高 ΔT 氮化',
      points: [
        [0, 200, 'Low Preheat'],
        [0.7, 200, 'Preheat'],
        [1.4, 1050, 'Laser Peak'],
        [2.4, 460, 'Self-Quench'],
        [4.5, 260, 'Bulk Cool']
      ],
      soakWindow: [1.0, 1.75],
      coolStart: 1.75,
      objective: '參考 Sharma et al. (2018)，於 200°C Heated Vacuum Chuck 低溫真空吸附平台上執行 0.75 ms NH₃ 毫秒退火，僅於表層數十微米內達成 ~1050°C 氮化反應，保護下方金屬閘極與淺接面不受熱預算劣化。',
      flowRationale: '右側（門對面 3 點鐘）主進氣供應均勻 NH₃ 氮化氣氛，橫向流經晶圓表面後由左側傳片門端 Door-side Exhaust 排出（無 Shield Exhaust）；頂部由完整連續大寬度 Quartz Window 氣密封頂，腔外移動式 Gantry 於固定高度帶動光學頭水平移動，使 90° 垂直雷射光束穿透石英窗照射晶圓。'
    },
    dsa_usj_spike: {
      title: 'USJ 高溫摻雜活化 DSA (US7494272B2)',
      category: 'Diffusionless Ultra-Shallow Junction Laser Activation',
      peakSpec: '~1255 °C · Dwell 0.40 ms',
      rampSpec: '~2.0×10⁶ °C/s · 400°C Vacuum Chuck',
      ambientSpec: '+2.0T Gauge (762.0T Abs) · N₂ 20 SLM',
      targetMetric: '220 kW/cm² · 66 µm · Chuck Vac ON',
      points: [
        [0, 400, 'Chuck Preheat'],
        [0.4, 400, 'Preheat'],
        [0.75, 1255, 'Laser Peak'],
        [1.3, 620, 'Self-Quench'],
        [2.4, 450, 'Bulk Cool']
      ],
      soakWindow: [0.55, 0.95],
      coolStart: 0.95,
      objective: '參考 US7494272B2（220 kW/cm²、66 µm 線寬）：透過 400°C Heated Vacuum Chuck 均勻背面預熱壓低單次溫升 ΔT 減緩熱衝擊應力，同時於 0.40 ms 駐留內衝上 ~1255°C 極大化超淺接面摻雜電性活化並抑制瞬態增強擴散。',
      flowRationale: '高溫焦點（~1255°C）激發強局域熱羽流，由右側（門對面）主進氣建立穩定右進左排層流將熱羽流帶往左側傳片門端 Door-side Exhaust 抽除；頂部完整連續 Quartz Window 氣密封頂，腔外移動式 Gantry 於固定高度水平掃描，使 90° 垂直光束穿透石英窗穩定聚焦於晶圓表面。'
    },
    dsa_oxy_dopant: {
      title: '含氧毫秒退火 Oxygenated DSA (US20230411183A1)',
      category: 'Trace-O₂ Millisecond Dynamic Surface Anneal',
      peakSpec: '~1110 °C · Dwell 0.64 ms',
      rampSpec: '~1.3×10⁶ °C/s · 250°C Vacuum Chuck',
      ambientSpec: '+2.0T Gauge (762.0T Abs) · N₂ + 5k ppm O₂',
      targetMetric: '微量 O₂ 鈍化 · Chuck Vac ON · 0 RPM',
      points: [
        [0, 250, 'Chuck Preheat'],
        [0.6, 250, 'Preheat'],
        [1.2, 1110, 'Laser Peak'],
        [2.0, 500, 'Self-Quench'],
        [3.8, 310, 'Bulk Cool']
      ],
      soakWindow: [0.88, 1.52],
      coolStart: 1.52,
      objective: '參考 US20230411183A1 含氧毫秒退火（Oxygenated DSA）：在 250°C Heated Vacuum Chuck 預熱與 +2.0 Torr 正壓差壓 N₂＋微量 O₂ 環境下以 0.64 ms 雷射掃描活化表層摻質並同步修補介面氧空位與抑制表面蝕坑。',
      flowRationale: '5,000 ppm O₂/N₂ 主製程氣體由右側（門對面 3 點鐘）進氣橫掃晶圓後自左側 Door-side Exhaust 排出（無 Shield Exhaust）；頂部採完整連續大寬度 Quartz Window 氣密封頂，由腔外移動式 Gantry 固定高度水平帶動光學頭以 90° 垂直光束穿透石英窗掃描晶圓。'
    },
    pyra_cu_reflow: {
      title: 'BEOL Cu/Co 金屬迴流退火 (Producer® Pyra®)',
      category: 'BEOL Cu/Co Metal Reflow & Gap-Fill Soak Anneal',
      peakSpec: '350 °C · Soak 120 s',
      rampSpec: '+12 / −8 °C/s (Pedestal)',
      ambientSpec: '530 Torr · N₂ + 4% H₂ · 15 SLM',
      targetMetric: '雙區電阻控溫 · Chuck Vac ON · 0 RPM',
      points: [
        [0, 120, 'Load / Pump'],
        [8, 120, 'N₂+4%H₂ Purge'],
        [28, 350, 'Ramp-Up'],
        [148, 350, '350°C Reflow Soak (120s)'],
        [172, 160, 'Cool-Down'],
        [180, 140, 'Pins Up / Unload']
      ],
      soakWindow: [28, 148],
      coolStart: 148,
      objective: '用於先進 BEOL 銅／鈷（Cu/Co）導線與接觸孔之微減壓長溫迴流退火（350°C、120 s），於 N₂ + 4% H₂ 還原氣氛下消除金屬氧化物並促進無孔隙（Void-Free）填孔與晶粒長大。',
      flowRationale: 'Twin Site 上方共用進氣 50%/50% 分流至 Site A 與 Site B 頂部 Matte Showerhead 均勻向下噴氣撞擊晶圓表面；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓排出至乾泵，於 530 Torr 維持穩定均勻溫度與氣流場。'
    },
    pyra_mp_cure: {
      title: '多重圖案化薄膜改質 (US20260028689A1)',
      category: 'Low-Temp Multi-Patterning Film Modification Soak',
      peakSpec: '150 °C · Soak 120 s',
      rampSpec: '+6 / −5 °C/s (Pedestal)',
      ambientSpec: '530 Torr · N₂ · 12 SLM',
      targetMetric: '超低溫均勻改質 · 雙區電阻控溫',
      points: [
        [0, 80, 'Load / Pump'],
        [8, 80, 'N₂ Purge'],
        [20, 150, 'Gentle Ramp'],
        [140, 150, '150°C Film Cure (120s)'],
        [156, 90, 'Cool-Down'],
        [164, 80, 'Pins Up / Unload']
      ],
      soakWindow: [20, 140],
      coolStart: 140,
      objective: '參考 US20260028689A1，在 150°C 超低溫與 530 Torr N₂ 下進行 120 s 多重圖案化薄膜改質，強化微影圖案抗蝕刻性與線寬粗糙度（LWR）控制而不傷及熱敏感下層結構。',
      flowRationale: '150°C 低溫段自然浮力微弱，頂部 Showerhead 垂直向下衝擊流於晶圓表面形成均勻邊界層；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓，配合雙區電阻加熱盤獨立補償邊緣熱損達成極致跨晶圓均溫性。'
    },
    pyra_mol_silicide: {
      title: 'MOL 接觸層低溫長溫退火 (Producer® Pyra®)',
      category: 'Middle-of-Line (MOL) Contact Soak Anneal',
      peakSpec: '420 °C · Soak 90 s',
      rampSpec: '+15 / −10 °C/s (Pedestal)',
      ambientSpec: '760 Torr · N₂ · 18 SLM',
      targetMetric: '常壓均熱 · Chuck Vac ON · 0 RPM',
      points: [
        [0, 150, 'Load / Purge'],
        [8, 150, 'N₂ Stabilize'],
        [26, 420, 'Ramp-Up'],
        [116, 420, '420°C MOL Soak (90s)'],
        [142, 180, 'Cool-Down'],
        [150, 150, 'Pins Up / Unload']
      ],
      soakWindow: [26, 116],
      coolStart: 116,
      objective: '針對中段製程（MOL）接觸金屬與阻障層執行 420°C、90 s 長溫退火，透過穩態低中溫熱預算降低接觸電阻（Rc）並確保晶圓內與晶圓間高度重複性。',
      flowRationale: '760 Torr 常壓高密度 N₂ 由 Site A 與 Site B 雙組 Matte Showerhead 向下均勻沖刷晶圓；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓至乾泵，有效壓制高溫自然浮力羽流並維持雙站一致性。'
    },
    pyra_lowk_soak: {
      title: 'Low-k 介電層除氣穩定化 (He/N₂ Soak)',
      category: 'BEOL Porous Low-k Dielectric Outgassing & Stabilization',
      peakSpec: '300 °C · Soak 120 s',
      rampSpec: '+10 / −8 °C/s (Pedestal)',
      ambientSpec: '500 Torr · He/N₂ · 15 SLM',
      targetMetric: '微減壓除氣 · 高導熱 He/N₂ 勻場',
      points: [
        [0, 110, 'Load / Pump'],
        [8, 110, 'He/N₂ Purge'],
        [26, 300, 'Ramp-Up'],
        [146, 300, '300°C Outgas Soak (120s)'],
        [168, 140, 'Cool-Down'],
        [176, 120, 'Pins Up / Unload']
      ],
      soakWindow: [26, 146],
      coolStart: 146,
      objective: '於 300°C、500 Torr 微減壓與 He/N₂ 混合氛圍下執行 120 s 除氣退火，徹底排除多孔 Low-k 介電層內殘留水氣與製程副產物並穩定 k 值與機械強度。',
      flowRationale: '500 Torr 微減壓與高導熱低密度 He/N₂ 透過雙站 Matte Showerhead 垂直向下均勻掃氣；雙站以中央腔壁（Common Chamber Wall）區隔製程區，並於 Heater 上方製程間隙高度設局部連通通道（Inter-Site Passage）均壓；底部兩支排氣管匯流共用單一 PCV 控壓至乾泵，加速除氣置換並保持優異徑向溫控均勻度。'
    },
    helios_usj_spike: {
      title: 'USJ 雙面尖峰退火 (Mattson Helios® XP)',
      category: 'Double-Sided Linear Halogen Lamp USJ Spike RTP',
      peakSpec: '1050 °C · Spike FWHM ~1.2 s (Soak 0s)',
      peakChartLabel: '1050°C Spike（零平頂）',
      isZeroSoakSpike: true,
      rampSpec: '+220 / −75 °C/s 輻射衰減 (Double-Sided)',
      ambientSpec: '760 Torr ATM · N₂ 18 SLM · O₂ < 1 ppm',
      targetMetric: 'DTEC 50/50 · Guide Ring / HotShield™ · 90 RPM',
      points: [
        [0, 220, 'ATM Purge'],
        [3.0, 220, 'O₂ < 1 ppm'],
        [5.5, 620, 'Preheat'],
        [8.5, 620, 'MBC Stabilize'],
        [10.2, 994, 'Double-Sided Ramp'],
        [10.8, 1050, '1050°C Spike（零平頂）'],
        [11.6, 990, 'Radiative Cool'],
        [12.8, 912, 'Radiative Cool'],
        [14.4, 826, 'Radiative Cool'],
        [16.4, 738, 'Radiative Cool'],
        [18.8, 652, 'Radiative Cool'],
        [21.6, 570, 'Cool-Down'],
        [24.8, 495, 'Cool-Down'],
        [28.0, 430, 'Unload']
      ],
      soakWindow: [10.8, 10.8],
      coolStart: 10.8,
      objective: '於 Mattson Helios® XP 常壓薄型石英腔執行 1050°C 零平頂雙面尖峰退火（Soak = 0 s，峰溫下 50°C 有效峰寬 FWHM ~1.2 s），以 ~220 °C/s 快速升溫至單一尖峰隨即進入高溫快、低溫漸緩之輻射衰減降溫，藉由上下單層同方向平行線性鹵素燈 DTEC 50/50、Guide Ring / HotShield™ 與 Ripple™ 主動放射率補償／MBC 活化超淺接面並抑制熱擴散。',
      flowRationale: '依實機確認之 WO2009109896A1（Fig. 1–6）、US6752625B1（6×60° 分片薄型 SiC 環＋單邊傾斜讓位機構）與 Mattson OEM 結構：約 82% 常壓 N₂ 經右側多層分區多孔石英側進氣板 (26/60/61，分區 66/67/68) 水平掃過旋轉 780 µm 晶圓 (90 rpm) 與 6×60° 薄型 SiC Guide Ring / HotShield™（裝載於可單邊上下傾斜之 Ring-Tilt 托盤 58600071 ＋ 石英支撐釘 58500023，右側 Fulcrum 58500059/29 為支點、左側門端單邊升降機構 22/27 傳片時抬起讓位）上下流道，另約 18% 經折彎壓扁 TGF Tube (40) 注入上氣室均壓後經多孔石英分氣板 (36) 孔陣垂直向下吹拂晶圓，匯流至左側門端 (14) 常壓背壓控制排出。'
    },
    helios_nisi_lowt: {
      title: '超低溫 NiSi 矽化物退火 (Mattson Helios® XP)',
      category: 'Ultra-Low-Temperature Metal Silicide RTP (200–400°C)',
      peakSpec: '280 °C · Soak 20 s',
      rampSpec: '+35 / −25 °C/s (MBC Controlled)',
      ambientSpec: '760 Torr ATM · N₂ 15 SLM · O₂ < 1 ppm',
      targetMetric: 'Low Temp Controller · Ripple™ Active ε · 60 RPM',
      points: [
        [0, 120, 'ATM Purge'],
        [4.0, 120, 'O₂ < 1 ppm'],
        [8.5, 280, 'Gentle Ramp'],
        [28.5, 280, '280°C NiSi Soak'],
        [35.0, 150, 'Cool-Down'],
        [38.0, 120, 'Unload']
      ],
      soakWindow: [8.5, 28.5],
      coolStart: 28.5,
      objective: '針對先進 NiSi 矽化物於 280°C 超低溫段進行穩定相變退火。於此低溫測溫區間中，矽對近紅外半透明，需搭配 Low Temp Controller 與 Ripple™ Pyrometer（Wafer Pyro + Lamp Pyro，安裝位置未揭露）主動放射率補償克服低溫段熱輻射微弱與晶圓透光之測溫挑戰。',
      flowRationale: '薄型石英腔低容積設計配合右側多層分區多孔側進氣板 (26/60/61) 與上方多孔石英分氣板 (36) 共 15 SLM 常壓 N₂ 流場，快速置換至 O₂ < 1 ppm 並避免低溫 Ni 層氧化；60 rpm 中心軸承旋轉進一步消除邊界層方位角偏差。'
    },
    helios_hkmg_soak: {
      title: 'HKMG 高介電層均熱退火 (Mattson Helios® XP)',
      category: 'High-k Metal Gate Dielectric Densification Soak RTP',
      peakSpec: '950 °C · Soak 15 s',
      rampSpec: '+120 / −65 °C/s (DTEC 50/50)',
      ambientSpec: '760 Torr ATM · N₂ 16 SLM · O₂ < 1 ppm',
      targetMetric: 'Guide Ring / HotShield™ 邊緣補償 · 90 RPM',
      points: [
        [0, 220, 'ATM Purge'],
        [3.5, 220, 'O₂ < 1 ppm'],
        [6.5, 550, 'Preheat'],
        [9.8, 950, 'Ramp-Up'],
        [24.8, 950, '950°C HKMG Soak'],
        [33.0, 420, 'Cool-Down'],
        [36.0, 240, 'Unload']
      ],
      soakWindow: [9.8, 24.8],
      coolStart: 24.8,
      objective: '於 950°C、15 s 均熱視窗下緻密化 HKMG 高介電薄膜並降低介面缺陷密度，以上下單層平行線性鹵素燈均勻輻射與 Guide Ring / HotShield™ 維持跨 300 mm 晶圓之超低徑向溫差。',
      flowRationale: '薄型石英腔壓縮垂直流道高度（降低 Ra ∝ H³ 浮力捲曲），結合右側多層分區多孔進氣板 (26/60/61) 水平掃氣與上方多孔分氣板 (36) 垂直吹拂及 90 rpm 旋轉，維持平順層流場並流向左側門端 (14) 常壓背壓控制排出。'
    },
    helios_uht_wafer: {
      title: '超高溫晶圓基材退火 (Mattson Helios® XP)',
      category: 'Ultra-High-Temperature Wafer / Substrate RTP (1250°C)',
      peakSpec: '1250 °C · Soak 10 s',
      rampSpec: '+180 / −95 °C/s (Double-Sided)',
      ambientSpec: '760 Torr ATM · N₂ 22 SLM · O₂ < 1 ppm',
      targetMetric: 'DTEC 50/50 · Guide Ring / HotShield™ · 120 RPM',
      points: [
        [0, 250, 'ATM Purge'],
        [3.0, 250, 'O₂ < 1 ppm'],
        [6.0, 700, 'Preheat'],
        [9.2, 1250, 'UHT Ramp-Up'],
        [19.2, 1250, '1250°C UHT Soak'],
        [28.5, 480, 'Cool-Down'],
        [31.5, 280, 'Unload']
      ],
      soakWindow: [9.2, 19.2],
      coolStart: 19.2,
      objective: '在 1250°C 超高溫區間執行基材修復與高溫均熱退火，藉由上下單層同方向平行線性鹵素燈等比輻射（DTEC 50/50）與 6×60° 薄型 SiC Guide Ring / HotShield™（可單邊傾斜 Ring-Tilt 讓位機構 58600071 / 58500059）減少軸向與徑向熱應力。風險註記：高溫使用 N₂ 時有表面氮化（Nitridation）與高溫熱應力滑移（Slip）風險；實務基材高溫退火常用 Ar／H₂。',
      flowRationale: '22 SLM 常壓氣流經右側多層分區多孔進氣板 (26/60/61) 與上方多孔石英分氣板 (36) 進入薄型石英腔並流向左側門端 (14) 常壓背壓控制排出，配合 120 rpm 較高轉速強化周向勻場，有效平抑 1250°C 超高溫常壓浮力效應。'
    },
    fla_usj_single: {
      title: 'USJ 超淺接面單脈衝閃光退火 (SCREEN LA-3000-U)',
      category: 'Millisecond Xenon Flash Lamp USJ Activation (US7381928B2)',
      peakSpec: '450°C 預熱 → ~1150°C · 0.8 ms Single Pulse',
      rampSpec: '25.15 J/cm² · 矽本體極速自淬冷',
      ambientSpec: '正壓 +0.2 kPa (+1.5T · 761.5T Abs) 低氧 N₂ (10點/4點直吹金屬氣環 → 9點 Gate Valve 排氣)',
      targetMetric: '0 RPM 靜止 · 石英凸點板 (Bump Plate) · 單側 Lift Arm',
      points: [
        [0, 450, 'Preheat Hold'],
        [2.0, 450, 'Preheat Hold'],
        [2.8, 1150, 'Flash Peak'],
        [4.5, 580, 'Self-Quench'],
        [8.0, 480, 'Bulk Equil.']
      ],
      soakWindow: [2.0, 2.8],
      coolStart: 2.8,
      objective: '參考 US7381928B2 / SCREEN LA-3000-U：下方輔助預熱先將 780 µm 300 mm 晶圓（托於石英凸點板 Bump Plate）預熱至 450°C 平台以降低熱衝擊，上方平行管狀氙氣閃光燈陣列再以 0.8 ms 單脈衝瞬間加熱表層至 ~1150°C，極大化超淺接面摻雜活化並抑制硼/磷瞬態增強擴散（TED）。',
      flowRationale: '依 SCREEN LA-3000-U 實機架構與 US12751237：常壓低氧 N₂ 由同一個上方環形 Gas Ring 的 10 點鐘與對角 4 點鐘（180° 對角雙進氣點，各 50%）均壓導入，經環形多孔口吹拂靜止 780 µm 晶圓表面與固定不動之石英凸點板（Bump Plate）周邊後，匯流自 9 點鐘左側 Gate Valve 側常壓排氣口（附節流閥）排出；傳片時 Bump Plate 固定不動，由 12 點鐘位置單側 Lift Arm 頂起晶圓對齊 9 點鐘 Gate Valve。'
    },
    fla_deep_longpulse: {
      title: '深接面長脈衝閃光退火 (LA-3000-U Long Pulsed)',
      category: 'Long-Pulse Millisecond FLA Deep Junction Anneal (US9437456B2)',
      peakSpec: '500°C 預熱 → ~1100°C · 5.0 ms Long Pulse',
      rampSpec: '48.0 J/cm² · 長脈衝平滑熱剖面',
      ambientSpec: '正壓 +0.2 kPa (+1.5T · 761.5T Abs) 低氧 N₂ (10點/4點直吹金屬氣環 → 9點 Gate Valve 排氣)',
      targetMetric: '0 RPM 靜止 · 石英凸點板 (Bump Plate) · 深接面修復',
      points: [
        [0, 500, 'Preheat Hold'],
        [3.2, 500, 'Preheat Hold'],
        [8.2, 1100, '5.0 ms Long Pulse'],
        [12.0, 660, 'Self-Quench'],
        [17.5, 560, 'Bulk Equil.']
      ],
      soakWindow: [3.2, 8.2],
      coolStart: 8.2,
      objective: '參考 US9437456B2（Long Pulsed Technology）：於 500°C 下方預熱平台上施加 5.0 ms 長脈衝閃光至 ~1100°C，延長表層熱擴散深度並溫和降低瞬時熱應力梯度，適用於深接面與高劑量佈植之晶格缺陷修復。',
      flowRationale: '常壓低氧 N₂ 經上方環形 Gas Ring（10 點與 4 點對角 180° 雙進氣點）均勻掃過固定不動之石英凸點板（Bump Plate）與晶圓表面後，統一自 9 點鐘 Gate Valve 側排氣口排出，排除高能閃光脫氣副產物並維持低氧氛圍。'
    },
    fla_nisi_lowpre: {
      title: '低預熱矽化物／接觸層閃光退火 (SCREEN LA-3000-U)',
      category: 'Low-Preheat Contact / Silicide Millisecond FLA',
      peakSpec: '300°C 預熱 → ~1020°C · 1.2 ms Single Pulse',
      rampSpec: '35.0 J/cm² · 低預熱極速自淬冷',
      ambientSpec: '正壓 +0.2 kPa (+1.5T · 761.5T Abs) 低氧 N₂ (10點/4點直吹金屬氣環 → 9點 Gate Valve 排氣)',
      targetMetric: '0 RPM 靜止 · 抑金屬團聚 · 超低熱預算',
      points: [
        [0, 300, 'Low Preheat'],
        [2.0, 300, 'Preheat Hold'],
        [3.2, 1020, 'Flash Peak'],
        [5.5, 440, 'Self-Quench'],
        [9.0, 340, 'Bulk Equil.']
      ],
      soakWindow: [2.0, 3.2],
      coolStart: 3.2,
      objective: '針對金屬矽化物與先進接觸層，將下方輔助預熱壓低至 300°C 以保護下層元件熱預算，再利用 1.2 ms 上方氙氣閃光脈衝將表層瞬時升至 ~1020°C 形成低阻接觸介面，並仰賴低溫矽本體極速自淬冷防止金屬團聚。',
      flowRationale: '常壓低氧 N₂ 由上方環形 Gas Ring（10 點與 4 點對角 180° 雙進氣點）均壓吹拂晶圓表面並自 9 點鐘 Gate Valve 側排氣口排出，避免表層矽化物在毫秒高溫瞬間氧化。'
    },
    fla_ge_soakpulse: {
      title: 'Ge / 先進通道 Soak Pulse 閃光退火 (SCREEN LA-3000-U)',
      category: 'Ge / Advanced Channel Soak-Pulse Millisecond FLA',
      peakSpec: '350°C 預熱 → ~850°C · 1.4 ms + 4.0 ms Soak',
      rampSpec: '46.0 J/cm² · 主脈衝＋維持段溫控平台',
      ambientSpec: '正壓 +0.2 kPa (+1.5T · 761.5T Abs) 低氧 N₂ (10點/4點直吹金屬氣環 → 9點 Gate Valve 排氣)',
      targetMetric: '0 RPM 靜止 · 嚴控低於 Ge 熔點 (938°C)',
      points: [
        [0, 350, 'Preheat Hold'],
        [3.5, 350, 'Preheat Hold'],
        [4.9, 850, '1.4 ms Main Pulse'],
        [8.9, 845, '4.0 ms Soak Pulse'],
        [14.0, 480, 'Self-Quench'],
        [19.0, 410, 'Bulk Equil.']
      ],
      soakWindow: [4.9, 8.9],
      coolStart: 8.9,
      objective: '參考 SCREEN 2015 JTG：針對低熔點 Ge（938°C）或先進高遷移率通道，採 350°C 下方預熱搭配 1.4 ms 主脈衝＋4.0 ms 維持段（Soak Pulse），在 ~850°C 安全溫度窗內維持毫秒級平坦熱平台以提升摻質活化並防止熔融。',
      flowRationale: '常壓低氧 N₂ 由上方環形 Gas Ring（10 點與 4 點對角 180° 雙進氣點）導入並流向 9 點鐘 Gate Valve 側排氣口排出；晶圓背面由固定不動之石英凸點板（Bump Plate）低熱容點支撐，12 點鐘單側 Lift Arm 負責傳片頂起晶圓，測溫配置未揭露（專利參考 US20050063448A1 / US20180337076A1）。'
    },

    // --- VEECO LSA101® 300mm PURE SINGLE-BEAM ROFIN CO2 10.6 µm OPEN ATMOSPHERIC LSA RECIPE SPECS ---
    lsa_usj_single: {
      title: 'USJ 單光束 Rofin CO₂ 雷射尖峰退火 (Single Beam)',
      category: 'CO₂ 10.6 µm Brewster-Angle Laser Spike Anneal (US8014427B1)',
      peakSpec: 'Chuck 400°C → ~1300°C · 0.4 ms (150 mm/s)',
      rampSpec: '58.5 kW/cm² · ~15.4 J/cm² abs · p-pol (~74°–75°)',
      ambientSpec: '開放式常壓周圍氣氛 Open ATM (~760 Torr)',
      targetMetric: 'L1 (HgCdTe) + L2 (10 kHz PID, ~±10°C)',
      points: [
        [0, 400, 'Chuck Base'],
        [0.6, 400, 'Approach'],
        [0.9, 1300, '0.4 ms CO₂ Spike'],
        [1.6, 620, 'Self-Quench'],
        [2.8, 450, 'Bulk Sink']
      ],
      soakWindow: [0.6, 1.0],
      coolStart: 1.0,
      objective: '參考 US8014427B1（FIG. 1A/1C）、US8314360B2（79-Scan Line-Arc-Line，Step 3.8 mm、50% Overlap / 2X）、US8691598B1（FIG. 1）、US7744274B1（FIG. 1）、US7767927B2 與 US7731798B2（FIG. 2/7C）：CO₂ 雷射自左側獨立光學模組（Rofin CO₂ (20) 10.6 µm → FM1 → FM2 → CL1 → SF1 → CL2 → FM3 → FM4 → Knife-Edge (50) → CRL → CFL）出口之 Turning Mirror (34) 轉成 74.5° p 偏振布魯斯特角斜向射出，穿入置中於晶圓正上方之太空梭狀梯形 Spaceship 左側本體並由底部出光口聚焦至晶圓 7.6 mm × 60 µm Line Image（入射 ~58.5 kW/cm²，吸收 ~15.4 J/cm²）；Spaceship 正中央搭載 CMOS 垂直俯瞰、右側斜邊（雷射入射對面）搭載 PMT 以 65°–75° 收光並銜接外迴路 L2；下方 XY 掃描平台帶動 4 層加熱吸盤（400°C）與晶圓以 150 mm/s（0.4 ms 駐留，w = 60 µm）快速掃過，將表層加熱至 ~1300°C 活化超淺接面摻質，並由左側光學模組內 Turning Mirror (34) 上之內迴路 L1 (Grating 36G → Filter 61 → HgCdTe 60) 與右側外迴路 L2 (10 kHz Emission Detector → E/T Logic 120 → LPF 130 → PID) 雙迴路穩控（~±10°C）。',
      flowRationale: '開放式常壓周圍氣氛（Open ATM Boundary, ~760 Torr）受 4 層加熱 Chuck（US7731798B2）浮力自然對流與 XY 平台 79 道 Line-Arc-Line 弧形掃描（切線進出 θ_C 防迎光側 Edge Burn，US8314360B2）帶動；晶圓外緣為雙層水冷 Skirt (500)（Lower Skirt 上表面與晶圓完全齊平、Upper Skirt 位於外圍上層且略高於晶圓），Lift Pins (700) 對稱縮回於 Chuck 外緣；無真空系統與無 LSA201 微腔。'
    },
    lsa_ultrashort_200us: {
      title: '超短 200 µs 低熱預算退火 (200 µs Minimum Dwell)',
      category: 'Sub-Millisecond Pure Single-Beam CO₂ 10.6 µm LSA (Ultratech Datasheet)',
      peakSpec: 'Chuck 350°C → ~1350°C · 0.2 ms (300 mm/s)',
      rampSpec: '91 kW/cm² · ~12.0 J/cm² abs · 200 µs 極窄熱預算',
      ambientSpec: '開放式常壓周圍氣氛 Open ATM (~760 Torr)',
      targetMetric: 'L1 + L2 (10 kHz PID) · 近無擴散活化',
      points: [
        [0, 350, 'Chuck Base'],
        [0.3, 350, 'Approach'],
        [0.45, 1350, '200 µs CO₂ Spike'],
        [0.85, 580, 'Self-Quench'],
        [1.4, 410, 'Bulk Sink']
      ],
      soakWindow: [0.3, 0.5],
      coolStart: 0.5,
      objective: '參考 Ultratech Datasheet 與 Semiconductor Digest 2014：於 200 µs（0.2 ms）最短駐留與 300 mm/s 高速 XY 平台掃描（w = 60 µm）下，CO₂ 雷射經左側光學模組出口 Turning Mirror (34) 轉成 74.5° 布魯斯特角後斜穿進入置中太空梭狀梯形 Spaceship 左側本體（正中央 CMOS 垂直俯瞰、右側斜邊 PMT 對側 65°–75° 收光回授 L2）並由底部出光口照射 7.6 mm × 60 µm Line Image（入射 ~91 kW/cm²，吸收 ~12.0 J/cm²），將表層推升至 ~1350°C 上限並將熱擴散深度壓縮至數十微米內，最大限度抑制先進 FinFET / USJ 摻質擴散。',
      flowRationale: '開放式常壓周圍氣氛（Open ATM Boundary, ~760 Torr）受 4 層加熱 Chuck 浮力自然對流與平台掃描帶動，晶圓外緣由雙層水冷 Skirt (500：Lower Skirt 與晶圓齊平、Upper Skirt 外圍略高) 承接超掃光束；無真空系統與無 LSA201 微腔。'
    },
    lsa_nisi_contact: {
      title: '低溫單光束 NiSi / FinFET Contact 退火 (Single Beam)',
      category: 'Low-Temp Single-Beam CO₂ 10.6 µm Contact / Silicide LSA (US7744274B1)',
      peakSpec: 'Chuck 250°C → ~950°C · 1.0 ms (60 mm/s)',
      rampSpec: '37 kW/cm² · ~21.8 J/cm² abs · 純單光束低溫吸盤',
      ambientSpec: '開放式常壓周圍氣氛 Open ATM (~760 Torr)',
      targetMetric: 'L1 + L2 (10 kHz PID) · 抑金屬矽化物團聚',
      points: [
        [0, 250, 'Low Chuck'],
        [1.5, 250, 'Approach'],
        [2.2, 950, '1.0 ms CO₂ Spike'],
        [4.0, 440, 'Self-Quench'],
        [7.0, 300, 'Bulk Sink']
      ],
      soakWindow: [1.5, 2.5],
      coolStart: 2.5,
      objective: '針對先進 NiSi 矽化物與 FinFET 接觸層退火（純單光束、無 Dual-Beam）：將 4 層加熱 Chuck 維持於 250°C 低溫基準保護金屬閘極與下層元件，CO₂ 雷射經左側光學模組出口 Turning Mirror (34) 轉成 74.5° 布魯斯特角後斜穿進入置中太空梭狀梯形 Spaceship 左側本體（正中央 CMOS 垂直俯瞰、右側斜邊 PMT 對側 65°–75° 收光回授 L2）並由底部出光口以 1.0 ms 駐留（60 mm/s，w = 60 µm）照射 7.6 mm × 60 µm Line Image（入射 ~37 kW/cm²，吸收 ~21.8 J/cm²），將表層精準加熱至 ~950°C 降低接觸電阻並抑制金屬團聚，由雙迴路 L1/L2 10 kHz PID 穩控。',
      flowRationale: '開放式常壓周圍氣氛（Open ATM Boundary, ~760 Torr）受加熱 Chuck 自然對流與 XY 平台掃描帶動；晶圓外緣為雙層水冷 Skirt (500：Lower Skirt 上表面與晶圓齊平、Upper Skirt 外圍上層略高) 保護外緣；無真空系統與無 LSA201 微腔。'
    },
    lsa_millisecond_soak: {
      title: '毫秒級延伸退火 (5.0 ms Extended Dwell)',
      category: 'Millisecond-Regime Single-Beam CO₂ 10.6 µm LSA (Semiconductor Digest 2014)',
      peakSpec: 'Chuck 400°C → ~1200°C · 5.0 ms (12 mm/s)',
      rampSpec: '15 kW/cm² · ~49.5 J/cm² abs · 延伸熱擴散修復',
      ambientSpec: '開放式常壓周圍氣氛 Open ATM (~760 Torr)',
      targetMetric: 'L1 + L2 (10 kHz PID) · 深層缺陷修復',
      points: [
        [0, 400, 'Chuck Base'],
        [7.5, 400, 'Approach'],
        [11.5, 1200, '5.0 ms CO₂ Spike'],
        [21.0, 680, 'Self-Quench'],
        [35.0, 500, 'Bulk Sink']
      ],
      soakWindow: [7.5, 12.5],
      coolStart: 12.5,
      objective: '參考 Semiconductor Digest 2014 與 US7731798B2：CO₂ 雷射經左側光學模組出口 Turning Mirror (34) 轉成 74.5° 布魯斯特角後斜穿進入置中太空梭狀梯形 Spaceship 左側本體（正中央 CMOS 垂直俯瞰、右側斜邊 PMT 對側 65°–75° 收光回授 L2）並由底部出光口照射 7.6 mm × 60 µm Line Image，將駐留延展至 5.0 ms（XY 掃描速度 12 mm/s，w = 60 µm，入射 ~15 kW/cm²，吸收 ~49.5 J/cm²）並於 400°C 4 層加熱吸盤基準下達 ~1200°C 峰溫，適度加深熱擴散深度以修復深佈植晶格損傷並降低接面漏電流。',
      flowRationale: '開放式常壓周圍氣氛（Open ATM Boundary, ~760 Torr）受 4 層加熱 Chuck 浮力自然對流與平台掃描帶動，晶圓外緣配置雙層水冷 Skirt (500：Lower Skirt 與晶圓齊平、Upper Skirt 外圍略高)；無真空系統與無 LSA201 微腔。'
    }
  };

  /**
   * Measure Spike Sharpness / Width: total duration (s) spent above (T_peak - deltaT) along piecewise curve.
   */
  function computeSpikeWidthSec(points, deltaT) {
    if (!points || points.length < 2) return 0;
    let peakT = -Infinity;
    for (const pt of points) if (pt[1] > peakT) peakT = pt[1];
    const thresh = peakT - (deltaT || 50);
    let dur = 0;
    for (let k = 0; k < points.length - 1; k++) {
      const [t0, T0] = points[k];
      const [t1, T1] = points[k + 1];
      const dt = t1 - t0;
      if (dt <= 0) continue;
      if (T0 >= thresh && T1 >= thresh) {
        dur += dt;
      } else if (T0 < thresh && T1 >= thresh) {
        const f = (thresh - T0) / Math.max(1e-6, T1 - T0);
        dur += dt * (1 - f);
      } else if (T0 >= thresh && T1 < thresh) {
        const f = (T0 - thresh) / Math.max(1e-6, T0 - T1);
        dur += dt * f;
      }
    }
    return dur;
  }

  /**
   * Apply Vulcan Upper Reflector 2-Hole Micro-He Quench sharpening immediately after Spike Peak (coolStart):
   * Per AMAT US8980767B2 & US8939760B2, reflector-plate gas injection is limited to sccm scale
   * (50–500 sccm, e.g., 300 sccm through 2 through-holes) to keep ΔP < 2 Torr so the 300mm wafer
   * never dislodges off the SiC edge ring, while locally enriching the tight wafer–reflector gap
   * with high-conductivity He (k_He ~ 5.8x k_N2) to accelerate cool-down (~1.45x) and shorten Spike Sharpness.
   */
  function applyVulcanHeQuenchToRecipe(baseSpec, params) {
    const ch = getChamber(params && params.chamberId);
    if (ch.heatingSide !== 'bottom') return baseSpec;
    if (!baseSpec || !baseSpec.points || typeof baseSpec.coolStart !== 'number') return baseSpec;

    const pts = baseSpec.points;
    let peakT = 0;
    for (const pt of pts) if (pt[1] > peakT) peakT = pt[1];
    if (peakT < 850) return baseSpec; // Low-temp silicide / ozone runs do not need rapid He spike quench

    const isSpike = baseSpec.soakWindow && (baseSpec.soakWindow[1] - baseSpec.soakWindow[0]) <= 4.0;
    const coolIdx = pts.findIndex((pt) => Math.abs(pt[0] - baseSpec.coolStart) < 0.05);
    if (coolIdx < 0 || coolIdx >= pts.length - 1) return baseSpec;

    const heSccm = 300; // US8980767B2 Claim 8: 300–500 sccm pulse through 2 reflector ports (ΔP < 2 Torr)
    const coolSpeedup = 1.45; // Conductive gap He enrichment boosts initial cool-down ~1.45x (~-130 °C/s)
    const sharpPts = [];
    for (let k = 0; k <= coolIdx; k++) {
      // On true Spike recipes, Vulcan's backside-heated + upper He quench tightens top dwell slightly too
      if (isSpike && k === coolIdx && k > 0 && (pts[k][0] - pts[k - 1][0]) > 0.7) {
        const tPrev = pts[k - 1][0];
        const tSharpPeakEnd = +(tPrev + Math.max(0.70, (pts[k][0] - tPrev) * 0.72)).toFixed(2);
        sharpPts.push([tSharpPeakEnd, pts[k][1], pts[k][2]]);
      } else {
        sharpPts.push([pts[k][0], pts[k][1], pts[k][2]]);
      }
    }

    const tCool0 = sharpPts[coolIdx][0];
    const tOrigCool0 = pts[coolIdx][0];
    let tCur = tCool0;
    let tQuenchEnd = tCool0;

    for (let k = coolIdx + 1; k < pts.length; k++) {
      const origDt = Math.max(0.1, pts[k][0] - pts[k - 1][0]);
      const isCoolSeg = pts[k][1] < pts[k - 1][1] - 10;
      const newDt = isCoolSeg ? (origDt / coolSpeedup) : origDt;
      tCur = +(tCur + newDt).toFixed(2);
      const label = (k === coolIdx + 1) ? 'He 急冷 (2孔)' : pts[k][2];
      sharpPts.push([tCur, pts[k][1], label]);
      if (k === coolIdx + 1) tQuenchEnd = tCur;
    }

    const baseWidth = computeSpikeWidthSec(pts, 50);
    const sharpWidth = computeSpikeWidthSec(sharpPts, 50);
    const origCoolRate = Math.round(Math.abs((pts[coolIdx + 1][1] - pts[coolIdx][1]) / Math.max(0.1, pts[coolIdx + 1][0] - tOrigCool0)));
    const newCoolRate = Math.round(origCoolRate * coolSpeedup);
    const rampUpPart = (baseSpec.rampSpec || '+250 / −90 °C/s').split('/')[0].trim();

    return Object.assign({}, baseSpec, {
      points: sharpPts,
      baselinePoints: pts,
      soakWindow: baseSpec.soakWindow ? [baseSpec.soakWindow[0], tCool0] : null,
      coolStart: tCool0,
      hasHeQuench: true,
      heQuenchWindow: [tCool0, tQuenchEnd],
      heQuenchSccm: heSccm,
      heQuenchSlm: heSccm / 1000,
      sharpnessSec: +sharpWidth.toFixed(2),
      baselineSharpnessSec: +baseWidth.toFixed(2),
      rampSpec: `${rampUpPart} / −${newCoolRate} °C/s (He)`,
      peakSpec: isSpike
        ? `${Math.round(peakT)} °C · 尖峰寬 ${sharpWidth.toFixed(1)}s`
        : baseSpec.peakSpec,
      flowRationale: `${baseSpec.flowRationale} 〔Vulcan 反射板 2 孔微量 He 急冷 · US8980767B2 / US8939760B2〕峰溫結束瞬間由上反射板（180）2 個對稱氣孔注入 ${heSccm} sccm（0.3 SLM）微量 He（維持 ΔP < 2 Torr 不吹動晶圓）；安裝 MWBC 多孔透明石英蓋板（孔數孔徑未揭露，示意）時，He 出口落於反射板與 MWBC 間之支撐間隙並沿間隙橫向擴散，再經 MWBC 多孔散出至晶圓上方（推定）；未安裝 MWBC 時則由反射板底面直出，於緊密腔間隙形成高導熱 He 邊界層使降溫斜率提升至 −${newCoolRate} °C/s，將尖峰寬度（T_peak−50°C）由 ${baseWidth.toFixed(1)} s 縮短至 ${sharpWidth.toFixed(1)} s。`
    });
  }

  /**
   * Resolve active Recipe curve + spec object for either a named AMAT patent preset
   * or user-customized live parameters.
   */
  function getRecipeSpec(presetId, params) {
    if (presetId && RECIPE_SPECS[presetId] && PRESETS[presetId]) {
      const pr = PRESETS[presetId];
      const sp = RECIPE_SPECS[presetId];
      const base = Object.assign({}, sp, {
        isCustom: false,
        presetId,
        patentId: pr.patentId,
        year: pr.year,
        patentUrl: pr.patentUrl,
        patentTitle: pr.patentTitle
      });
      return applyVulcanHeQuenchToRecipe(base, params);
    }
    const p = params || { waferTempC: 1050, pressureTorr: 10, gasId: 'N2', carrierFlowSlm: 10, rpm: 240, o2SetPpm: 0 };
    const tPeak = Math.round(p.waferTempC || 1050);
    const tBase = Math.min(250, Math.max(120, Math.round(tPeak * 0.35)));
    const tStab = Math.max(tBase + 60, Math.round(tBase + (tPeak - tBase) * 0.45));
    const isHighT = tPeak >= 950;
    const rampUpRate = isHighT ? 200 : (tPeak >= 600 ? 100 : 50);
    const rampDnRate = isHighT ? 85 : (tPeak >= 600 ? 60 : 40);
    const rampUpSec = Math.max(1.2, (tPeak - tStab) / rampUpRate);
    const soakSec = isHighT ? 1.5 : 15.0;
    const coolSec = Math.max(2.5, (tPeak - Math.max(200, tBase + 50)) / rampDnRate);
    const t3 = 8.0;
    const t4 = +(t3 + rampUpSec).toFixed(1);
    const t5 = +(t4 + soakSec).toFixed(1);
    const t6 = +(t5 + coolSec).toFixed(1);
    const customSpec = {
      isCustom: true,
      presetId: null,
      patentId: 'Custom Recipe',
      year: '',
      patentUrl: null,
      patentTitle: 'User-Defined RTP Thermal & Flow Schedule',
      title: `自訂 RTP 退火配方 (${tPeak} °C · ${p.pressureTorr} Torr)`,
      category: 'Custom Process Parameter Evaluation',
      peakSpec: `${tPeak} °C · ${isHighT ? 'Spike' : 'Soak'} ${soakSec.toFixed(1)} s`,
      rampSpec: `+${rampUpRate} / −${rampDnRate} °C/s`,
      ambientSpec: `${p.pressureTorr} Torr · ${p.gasId} ${p.carrierFlowSlm} SLM`,
      targetMetric: `O₂ ${p.o2SetPpm} ppm · ${p.rpm} RPM`,
      points: [
        [0, tBase, 'Purge'],
        [3.0, tBase, 'Purge'],
        [5.0, tStab, 'Preheat'],
        [t3, tStab, 'Stabilize'],
        [t4, tPeak, 'Ramp-Up'],
        [t5, tPeak, isHighT ? 'Peak Spike' : 'Soak'],
        [t6, Math.max(200, tBase + 50), 'Cool-Down'],
        [+(t6 + 2.0).toFixed(1), tBase, 'Unload']
      ],
      soakWindow: [t4, t5],
      coolStart: t5,
      objective: `使用者自訂工況測試：評估 ${tPeak} °C、${p.pressureTorr} Torr、${p.carrierFlowSlm} SLM ${p.gasId} 與 ${p.rpm} RPM 條件下，腔內層流/浮力流態切換、PCV 蝶閥開度與熱通量均勻性。`,
      flowRationale: `可於左側微調腔壓（影響 Grashof 浮力數 ∝ P²）、進氣流量（影響 Re 與 Slit Valve 吹掃時間），即時對照上方雙視角流場響應。`
    };
    return applyVulcanHeQuenchToRecipe(customSpec, p);
  }

  /**
   * Convert an existing Recipe spec (preset or custom) into an editable multi-step array.
   * Each step: { name, durationSec, targetTempC, carrierFlowSlm, rpm, heQuenchSccm }.
   */
  function recipeSpecToSteps(recipeSpec, params) {
    const p = params || {};
    const ch = getChamber(p.chamberId);
    const defFlow = Number.isFinite(Number(p.carrierFlowSlm)) ? Number(p.carrierFlowSlm) : 15;
    const defRpm = Number.isFinite(Number(p.rpm)) ? Number(p.rpm) : (ch.maxRpm || 240);

    if (recipeSpec && Array.isArray(recipeSpec.steps) && recipeSpec.steps.length > 0) {
      return recipeSpec.steps.map((st, idx) => ({
        name: String(st.name || `Step ${idx + 1}`),
        durationSec: Math.max(0.1, Number(st.durationSec) || 2.0),
        targetTempC: Math.max(50, Math.min(1350, Number(st.targetTempC) || 600)),
        carrierFlowSlm: Math.max(0.5, Math.min(100, Number(st.carrierFlowSlm) || defFlow)),
        rpm: Math.max(0, Math.min(ch.maxRpm || 240, Number(st.rpm !== undefined ? st.rpm : defRpm))),
        heQuenchSccm: Math.max(0, Math.min(500, Number(st.heQuenchSccm) || 0))
      }));
    }

    const pts = recipeSpec && recipeSpec.points;
    if (!pts || pts.length < 2) {
      return [
        { name: 'N₂ Purge', durationSec: 3.0, targetTempC: 250, carrierFlowSlm: defFlow, rpm: defRpm, heQuenchSccm: 0 },
        { name: 'Preheat', durationSec: 2.0, targetTempC: 650, carrierFlowSlm: defFlow, rpm: defRpm, heQuenchSccm: 0 },
        { name: 'Stabilize', durationSec: 3.0, targetTempC: 650, carrierFlowSlm: defFlow, rpm: defRpm, heQuenchSccm: 0 },
        { name: 'Ramp-Up', durationSec: 1.6, targetTempC: 1050, carrierFlowSlm: defFlow, rpm: defRpm, heQuenchSccm: 0 },
        { name: 'Peak Spike', durationSec: 1.2, targetTempC: 1050, carrierFlowSlm: defFlow, rpm: defRpm, heQuenchSccm: 0 },
        { name: 'Cool-Down', durationSec: 5.0, targetTempC: 420, carrierFlowSlm: defFlow, rpm: defRpm, heQuenchSccm: ch.heatingSide === 'bottom' ? 300 : 0 }
      ];
    }

    const hw = recipeSpec.hasHeQuench && recipeSpec.heQuenchWindow;
    const steps = [];
    for (let k = 1; k < pts.length; k++) {
      const t0 = pts[k - 1][0];
      const t1 = pts[k][0];
      const dur = Math.max(0.1, +(t1 - t0).toFixed(2));
      const tMid = 0.5 * (t0 + t1);
      const isHeStep = !!(hw && tMid >= hw[0] - 0.05 && tMid <= hw[1] + 0.05);
      steps.push({
        name: String(pts[k][2] || `Step ${k}`),
        durationSec: dur,
        targetTempC: Math.round(pts[k][1]),
        carrierFlowSlm: defFlow,
        rpm: defRpm,
        heQuenchSccm: isHeStep ? (recipeSpec.heQuenchSccm || 300) : 0
      });
    }
    return steps;
  }

  /**
   * Build a full Recipe Spec object from user-edited multi-step schedule.
   * Each step drives targetTempC, carrierFlowSlm, rpm, and heQuenchSccm along the unified physical timeline.
   */
  function buildCustomRecipeSpec(rawSteps, params) {
    const p = params || { pressureTorr: 760, gasId: 'N2', carrierFlowSlm: 15, rpm: 240, o2SetPpm: 50, chamberId: 'vulcan_300' };
    const ch = getChamber(p.chamberId);
    const isVulcan = ch.heatingSide === 'bottom';
    const inputList = Array.isArray(rawSteps) && rawSteps.length > 0
      ? rawSteps
      : recipeSpecToSteps(null, p);

    const steps = [];
    const points = [];
    let tCur = 0;
    let peakT = -Infinity;
    let maxFlow = 0;
    let maxRpm = 0;
    let maxRampUp = 0;
    let maxRampDn = 0;
    let heQuenchWindow = null;
    let maxHeSccm = 0;

    const firstT = Math.max(50, Math.min(1350, Number(inputList[0].targetTempC) || 250));
    points.push([0, firstT, String(inputList[0].name || 'Start')]);

    let prevT = firstT;
    for (let k = 0; k < inputList.length; k++) {
      const s = inputList[k] || {};
      const name = String(s.name || `Step ${k + 1}`).trim() || `Step ${k + 1}`;
      const durationSec = Math.max(0.1, Math.min(600, Number(s.durationSec) || 1.0));
      const targetTempC = Math.max(50, Math.min(1350, Number(s.targetTempC) || prevT));
      const carrierFlowSlm = Math.max(0.5, Math.min(100, Number(s.carrierFlowSlm) || p.carrierFlowSlm || 15));
      const rpm = Math.max(0, Math.min(ch.maxRpm || 240, Number(s.rpm !== undefined ? s.rpm : (p.rpm || 0))));
      const heQuenchSccm = isVulcan ? Math.max(0, Math.min(500, Math.round(Number(s.heQuenchSccm) || 0))) : 0;

      const tStart = +tCur.toFixed(2);
      tCur = +(tCur + durationSec).toFixed(2);
      const tEnd = tCur;

      const rate = (targetTempC - prevT) / Math.max(0.1, durationSec);
      if (rate > maxRampUp) maxRampUp = rate;
      if (-rate > maxRampDn) maxRampDn = -rate;
      if (targetTempC > peakT) peakT = targetTempC;
      if (carrierFlowSlm > maxFlow) maxFlow = carrierFlowSlm;
      if (rpm > maxRpm) maxRpm = rpm;
      if (heQuenchSccm > 0) {
        if (!heQuenchWindow) heQuenchWindow = [tStart, tEnd];
        else heQuenchWindow[1] = tEnd;
        if (heQuenchSccm > maxHeSccm) maxHeSccm = heQuenchSccm;
      }

      steps.push({
        index: k,
        name,
        durationSec,
        tStart,
        tEnd,
        startTempC: prevT,
        targetTempC,
        carrierFlowSlm,
        rpm,
        heQuenchSccm
      });
      points.push([tEnd, targetTempC, name]);
      prevT = targetTempC;
    }

    // Identify peak soak/dwell window & cool-down start
    let soakStart = null;
    let soakEnd = null;
    for (const st of steps) {
      if (st.targetTempC >= peakT - 2 && st.startTempC >= peakT - 2) {
        if (soakStart === null) soakStart = st.tStart;
        soakEnd = st.tEnd;
      }
    }
    if (soakStart === null) {
      const peakStep = steps.find((st) => st.targetTempC >= peakT - 1);
      if (peakStep) {
        soakStart = peakStep.tStart;
        soakEnd = peakStep.tEnd;
      }
    }
    let coolStart = null;
    for (const st of steps) {
      if (soakEnd !== null && st.tStart >= soakEnd - 1e-3 && st.targetTempC < st.startTempC - 5) {
        coolStart = st.tStart;
        break;
      }
    }

    const totalSec = tCur;
    const peakWidth = computeSpikeWidthSec(points, 50);
    const hasHeQuench = !!(isVulcan && heQuenchWindow && maxHeSccm > 0);

    return {
      isCustom: true,
      isCustomSteps: true,
      presetId: null,
      patentId: 'Custom Steps',
      year: '',
      patentUrl: null,
      patentTitle: 'User-Defined Multi-Step RTP Thermal & Flow Schedule',
      title: `自訂多步驟 Recipe (${steps.length} 步 · 峰溫 ${Math.round(peakT)} °C)`,
      category: 'Custom Multi-Step Thermal / Flow / RPM Schedule',
      peakSpec: `${Math.round(peakT)} °C · 總長 ${totalSec.toFixed(1)} s`,
      rampSpec: `+${Math.round(maxRampUp)} / −${Math.round(maxRampDn)} °C/s`,
      ambientSpec: `${p.pressureTorr} Torr · ${p.gasId} ≤${maxFlow.toFixed(1)} SLM`,
      targetMetric: `≤${Math.round(maxRpm)} RPM${hasHeQuench ? ` · He ${maxHeSccm} sccm` : ''}`,
      points,
      steps,
      soakWindow: soakStart !== null ? [soakStart, soakEnd] : null,
      coolStart,
      hasHeQuench,
      heQuenchWindow,
      heQuenchSccm: maxHeSccm,
      heQuenchSlm: maxHeSccm / 1000,
      sharpnessSec: +peakWidth.toFixed(2),
      objective: `使用者自訂 ${steps.length} 步製程曲線（總時長 ${totalSec.toFixed(1)} s，峰溫 ${Math.round(peakT)} °C）：沿統一物理時間軸同步驅動 7 區閉迴路熱模型目標溫度、主載氣流量（SLM）、磁浮轉速（RPM）與上反射板 He 急冷（sccm）。`,
      flowRationale: `可於右側自訂步驟編輯器自由增刪步驟或載入任一 AMAT 專利配方作為範本，並搭配 1× / 2× / 5× 統一時間倍率即時觀察閉迴路控溫追蹤與流場耦合響應。`
    };
  }

  /**
   * Sample piecewise-linear temperature T(t), active phase label, Vulcan 2-hole He quench state,
   * and (for custom multi-step recipes) step-synchronized carrierFlowSlm and rpm.
   */
  function sampleRecipeTemp(recipe, tSec) {
    if (recipe && Array.isArray(recipe.steps) && recipe.steps.length > 0) {
      const steps = recipe.steps;
      const last = steps[steps.length - 1];
      const tEnd = last.tEnd;
      if (tSec <= 0) {
        const s0 = steps[0];
        return {
          tempC: s0.startTempC,
          phase: s0.name,
          done: false,
          stepIndex: 0,
          carrierFlowSlm: s0.carrierFlowSlm,
          rpm: s0.rpm,
          heQuenchActive: s0.heQuenchSccm > 0.5,
          heQuenchSccm: s0.heQuenchSccm,
          heQuenchSlm: s0.heQuenchSccm / 1000
        };
      }
      if (tSec >= tEnd) {
        return {
          tempC: last.targetTempC,
          phase: '完成 (Done)',
          done: true,
          stepIndex: steps.length - 1,
          carrierFlowSlm: last.carrierFlowSlm,
          rpm: last.rpm,
          heQuenchActive: false,
          heQuenchSccm: 0,
          heQuenchSlm: 0
        };
      }
      for (let k = 0; k < steps.length; k++) {
        const st = steps[k];
        if (tSec >= st.tStart && tSec <= st.tEnd) {
          const f = (tSec - st.tStart) / Math.max(1e-6, st.tEnd - st.tStart);
          return {
            tempC: st.startTempC + f * (st.targetTempC - st.startTempC),
            phase: st.name,
            done: false,
            stepIndex: k,
            carrierFlowSlm: st.carrierFlowSlm,
            rpm: st.rpm,
            heQuenchActive: st.heQuenchSccm > 0.5,
            heQuenchSccm: st.heQuenchSccm,
            heQuenchSlm: st.heQuenchSccm / 1000
          };
        }
      }
    }

    const pts = recipe && recipe.points;
    if (!pts || pts.length === 0) return { tempC: 300, phase: 'Idle', done: true, heQuenchActive: false, heQuenchSccm: 0, heQuenchSlm: 0 };
    const tEnd = pts[pts.length - 1][0];
    const hw = recipe.hasHeQuench && recipe.heQuenchWindow;
    const heActive = !!(hw && tSec >= hw[0] && tSec <= hw[1]);
    const heSccm = heActive ? (recipe.heQuenchSccm || 300) : 0;
    const heSlm = heSccm / 1000;
    if (tSec <= pts[0][0]) return { tempC: pts[0][1], phase: pts[0][2], done: false, heQuenchActive: false, heQuenchSccm: 0, heQuenchSlm: 0 };
    if (tSec >= tEnd) return { tempC: pts[pts.length - 1][1], phase: '完成 (Done)', done: true, heQuenchActive: false, heQuenchSccm: 0, heQuenchSlm: 0 };
    for (let k = 0; k < pts.length - 1; k++) {
      const [t0, T0] = pts[k];
      const [t1, T1, ph1] = pts[k + 1];
      if (tSec >= t0 && tSec <= t1) {
        const f = (tSec - t0) / Math.max(1e-6, t1 - t0);
        return { tempC: T0 + f * (T1 - T0), phase: ph1, done: false, heQuenchActive: heActive, heQuenchSccm: heSccm, heQuenchSlm: heSlm };
      }
    }
    return { tempC: pts[pts.length - 1][1], phase: '完成 (Done)', done: true, heQuenchActive: false, heQuenchSccm: 0, heQuenchSlm: 0 };
  }

  // Verified Patent, Chamber-Structure & OEM Documentation Index for all 7 300mm Thermal Processing Chambers
  const CHAMBER_REFERENCES = {
    vulcan_300: [
      { id: 'US7414224B2', kind: '構造專利', title: 'AMAT Vantage® Vulcan® 背照內嵌式腔體構造', note: '下置蜂巢燈頭、上置多孔反射板、四層旋轉支撐與無圖案負載效應 (PLE) 控溫', url: 'https://patents.google.com/patent/US7414224B2/en' },
      { id: 'US9449858B2', kind: '構造專利', title: 'MWBC 多孔透明石英反射板蓋板套件', note: '反射板 2 孔微量 He 急冷經間隙穿透 MWBC 多孔均勻吹拂晶圓', url: 'https://patents.google.com/patent/US9449858B2/en' },
      { id: 'US8939760B2', kind: '構造專利', title: '常壓腔體 L-Motion 閥箱與氣體均流構造', note: '760 Torr 常壓 N₂ 跨晶圓氣流、Gas Insert 進氣與 L-Motion 獨立閥箱', url: 'https://patents.google.com/patent/US8939760B2/en' },
      { id: 'US6828234B2', kind: '構造專利', title: '正壓高流防漏與腔體氣密結構', note: '775 Torr 正壓 80 SLM 高流氣密與防外氣滲入設計', url: 'https://patents.google.com/patent/US6828234B2/en' },
      { id: 'US8222574B2', kind: '製程專利', title: '高溫背照式快速升溫退火製程', note: '常壓 1050–1150°C 超淺接面摻雜活化配方', url: 'https://patents.google.com/patent/US8222574B2/en' },
      { id: 'US6215106B1', kind: '製程專利', title: 'He 氣體急冷降低 Spike Sharpness', note: '峰溫後於反射板導入 He 提升熱傳導係數加快降溫斜率', url: 'https://patents.google.com/patent/US6215106B1/en' },
      { id: 'AMAT Vantage®', kind: '原廠頁', title: 'Applied Materials Vantage® RTP 官方產品頁', note: 'Vantage® 平台規格與熱處理技術概覽', url: 'https://www.appliedmaterials.com/us/en/semiconductor/products/vantage-rtp.html' }
    ],
    radiance_300: [
      { id: 'US6157106A', kind: '構造專利', title: 'Centura® Radiance® 正照式腔體與 5 mm 反射腔', note: 'FIG. 1 上置蜂巢燈頭、下置鍍鎳反射板 (330/335)、7 點光管高溫計 (P1–P7) 與磁浮轉子', url: 'https://patents.google.com/patent/US6157106A/en' },
      { id: 'EP1744356A1', kind: '構造專利', title: 'Radiance® 腔體反射台座與旋轉支撐筒結構', note: '3–9 mm 緊湊晶圓—反射板間距、3×120° 頂針套筒與階梯式 Edge Ring (114)', url: 'https://patents.google.com/patent/EP1744356A1/en' },
      { id: 'US10845249B2', kind: '構造專利', title: 'U 形環形轉子凹槽 (444) 與薄壁跨壁磁偶合', note: '磁浮轉子 (438) 置於腔體環形凹槽內、外部定子室 (133) 與 Rotor Cover (132)', url: 'https://patents.google.com/patent/US10845249B2/en' },
      { id: 'US20230107536A1', kind: '構造專利', title: '磁浮轉子凹槽迷宮密封與 Centura 45° 斜向閥座', note: 'Rotor Cover 3 mm 迷宮間隙隔離與左側 45° 斜向 Slit Valve 構造', url: 'https://patents.google.com/patent/US20230107536A1/en' },
      { id: 'US6897131B2', kind: '製程專利', title: '低壓 10 Torr USJ Spike Anneal 製程', note: '4–100 Torr 真空／全壓 Spike 退火與超淺接面活化', url: 'https://patents.google.com/patent/US6897131B2/en' },
      { id: 'US6927169B2', kind: '製程專利', title: '300 mm ISSG 原位水氣生成氧化', note: '14 Torr 減壓 H₂/O₂ 40 SLM 高品質閘極氧化層', url: 'https://patents.google.com/patent/US6927169B2/en' },
      { id: 'AMAT Centura®', kind: '原廠頁', title: 'Applied Materials Centura® Radiance® 平台頁', note: 'Centura® 300 mm 真空／常壓 RTP 系統資訊', url: 'https://www.appliedmaterials.com/us/en/semiconductor/products/centura-radianceplus-rtp.html' }
    ],
    astra_dsa_300: [
      { id: 'US7923280B2', kind: '構造專利', title: 'SiC Shadow Ring (226) 與兩段式頂針機構', note: 'SiC 邊緣遮蔽環 (AMAT 0200-35018)＋3× Shadow Pins (232)＋3× Wafer Lift Pins (230) 兩段式升降', url: 'https://patents.google.com/patent/US7923280B2/en' },
      { id: 'US7754518B2', kind: '構造專利', title: '腔外移動式 Gantry 與大寬度連續上石英窗構造', note: '90° 垂直雷射掃描光學頭、316 mm 連續石英視窗、Heated Vacuum Chuck 與 X-Y Stage', url: 'https://patents.google.com/patent/US7754518B2/en' },
      { id: 'WO2009102600A1', kind: '構造專利', title: 'DSA 腔體進排氣與 +2.0 Torr 正壓差壓構造', note: '右側 3 點鐘主進氣、左側 9 點鐘門端排氣與常壓微正壓防氧倒灌', url: 'https://patents.google.com/patent/WO2009102600A1/en' },
      { id: 'US20110204045A1', kind: '構造專利', title: '雷射掃描邊緣熱防護與 Chuck 承載結構', note: '晶圓外緣非接觸遮蔽間隙與高溫吸附承載盤構造', url: 'https://patents.google.com/patent/US20110204045A1/en' },
      { id: 'US7494272B2', kind: '製程專利', title: '毫秒雷射 USJ 摻雜活化與掃描軌跡', note: '<1 ms Dwell 超淺接面活化與熱擴散深度控制', url: 'https://patents.google.com/patent/US7494272B2/en' },
      { id: 'US20230411183A1', kind: '製程專利', title: '含氧毫秒雷射退火與先進邏輯製程', note: '低氧／控氧氣氛下毫秒雷射退火配方參數', url: 'https://patents.google.com/patent/US20230411183A1/en' },
      { id: 'AMAT Astra™', kind: '原廠頁', title: 'Applied Materials Vantage® Astra™ DSA 官方頁', note: 'Vantage® Astra™ 毫秒雷射退火機台規格介紹', url: 'https://www.appliedmaterials.com/us/en/semiconductor/products/vantage-astra-dsa.html' }
    ],
    producer_pyra_300: [
      { id: 'US20260028689A1', kind: '構造專利', title: 'Producer® Twin Chamber® 雙站電阻加熱退火構造', note: 'Site A / Site B 雙站中央隔牆＋局部連通均壓、頂部 Matte Showerhead、雙區陶瓷加熱盤與底部 Y 型共用 PCV', url: 'https://patents.google.com/patent/US20260028689A1/en' },
      { id: 'AMAT Pyra®', kind: '原廠頁', title: 'Applied Materials Producer® Pyra® Anneal 官方頁', note: 'MOL / BEOL 低中溫長溫電阻退火（Cu Reflow、低介電質固化）系統介紹', url: 'https://www.appliedmaterials.com/us/en/semiconductor/products/producer-pyra-anneal.html' }
    ],
    mattson_helios_300: [
      { id: 'WO2009109896A1', kind: '構造專利', title: 'Mattson Helios® XP 雙面線性鹵素燈薄型石英腔構造', note: 'FIG. 1–6 上下平行線性鹵素燈 (18/19)、多孔分氣板 (36)、Collar Ring (38)、TGF 管 (40) 與下石英盲孔軸承 (32)', url: 'https://patents.google.com/patent/WO2009109896A1/en' },
      { id: 'US6752625B1', kind: '構造專利', title: '6×60° 分片薄型 SiC Guide Ring 與 Ring-Tilt 傾斜機構', note: '可單邊傾斜石英環托盤 (58600071)＋Seesaw (58600080)＋中間支點 Fulcrum (58500059)＋10° 石英針 (58500053)＋支撐釘 (58500023)', url: 'https://patents.google.com/patent/US6752625B1/en' },
      { id: 'US5965047A', kind: '構造專利', title: 'STEAG / Mattson 側進氣與門端常壓背壓排氣構造', note: '右側多區側進氣板 (26/60/61) 水平掃過晶圓流向左側門端 (14) 常壓背壓排氣', url: 'https://patents.google.com/patent/US5965047A/en' },
      { id: 'Mattson Helios®', kind: '原廠頁', title: 'Mattson Technology Helios® XP 官方產品頁', note: '雙面線性鹵素燈 DTEC 與 Ripple™ 主動放射率補償／MBC 控溫', url: 'https://www.mattson.com/products/rtp/helios-xp/' }
    ],
    screen_la3000_300: [
      { id: 'US9390947B2', kind: '構造專利', title: '雙層石英凸點板 Bump Plate (74/71) 與測溫槽 (78/73)', note: 'FIG. 4 上層 Bump Plate (74)＋下層環狀 Base Ring (71)＋連接件 (72)＋8×45° 凸點 (77)＋定位針 (76)＋Pyro 1/2 測溫槽 (220/230)', url: 'https://patents.google.com/patent/US9390947B2/en' },
      { id: 'US20230047855A1', kind: '構造專利', title: '雙弧形擺臂 Lift Arm (11/12/13) 與雙層正交鹵素燈構造', note: 'FIG. 5 12 點鐘雙樞軸弧形擺臂＋4× 支撐針 (12)、40 支雙層正交鹵素燈與斜向放射溫度計（核准號 US12751237）', url: 'https://patents.google.com/patent/US20230047855A1/en' },
      { id: 'JP6438330B2', kind: '構造專利', title: '下方鹵素燈室不透明石英 Louver 光路整流構造', note: 'Lower Quartz Window 下方 Louver 遮光百葉與晶圓面內溫度均勻性校正（對映 US12219670）', url: 'https://patents.google.com/patent/JP6438330B2/ja' },
      { id: 'US10475674B2', kind: '構造專利', title: '上下燈室、石英腔窗壓框與鏡面反射板構造', note: 'Upper Quartz Window 壓框 (Window Frame)、燈室反射板與隔離石英窗結構', url: 'https://patents.google.com/patent/US10475674B2/en' },
      { id: 'US20120012983A1', kind: '構造專利', title: '閃光腔體、Gate Valve 傳片口與貫穿孔頂升構造', note: '側壁傳片閘閥 (Gate Valve)、石英承載盤與頂升傳片機構配置', url: 'https://patents.google.com/patent/US20120012983A1/en' },
      { id: 'JP6990397B2', kind: '構造專利', title: '熱處理腔環形氣體整流與排氣構造（特開2019-216287）', note: '閃光燈＋鹵素燈預熱腔體之環形氣體整流、均壓供氣與排氣設計', url: 'https://patents.google.com/patent/JP6990397B2/ja' },
      { id: 'US7381928B2', kind: '製程專利', title: '上方氙氣閃光燈陣列與毫秒 USJ 退火', note: '平行管狀氙氣閃光燈＋鏡面反射板＋0.8 ms 單脈衝活化', url: 'https://patents.google.com/patent/US7381928B2/en' },
      { id: 'US9437456B2', kind: '製程專利', title: 'Long Pulsed 長脈衝閃光退火技術', note: '3–10 ms 長脈衝平滑熱剖面與深接面晶格修復', url: 'https://patents.google.com/patent/US9437456B2/en' },
      { id: 'US20180337076A1', kind: '製程專利', title: 'Soak Pulse 波形與背面輻射測溫回饋', note: '主脈衝＋維持段溫控平台與背面預熱測溫控制', url: 'https://patents.google.com/patent/US20180337076A1/en' },
      { id: 'SCREEN LA 系列', kind: '原廠頁', title: 'SCREEN Semiconductor Flash Lamp Annealer 官方頁', note: 'SCREEN LA-3000 / LA-3100 系列氙氣閃光退火設備介紹', url: 'https://www.screen.co.jp/spe/en/products/annealing' }
    ],
    veeco_lsa101_300: [
      { id: 'US8014427B1', kind: '構造專利', title: 'Rofin CO₂ 10.6 µm 布魯斯特角單光束光學模組構造', note: 'FIG. 1A/1C 左側獨立折疊光學模組＋Turning Mirror (34) 74.5° p 偏振斜向入射', url: 'https://patents.google.com/patent/US8014427B1/en' },
      { id: 'US7731798B2', kind: '構造專利', title: '4 層加熱吸盤、雙層水冷 Skirt (500) 與 Lift Pins (700)', note: 'FIG. 2 4 層加熱 Chuck＋FIG. 7C 對稱 Lift Pins (700) 與 XY Scanning Stage', url: 'https://patents.google.com/patent/US7731798B2/en' },
      { id: 'US7744274B1', kind: '構造專利', title: '開放常壓熱輻射量測光路與 Spaceship 上座構造', note: 'FIG. 1 置中梯形開放式量測上座與對側 65°–75° 接收光路', url: 'https://patents.google.com/patent/US7744274B1/en' },
      { id: 'US7767927B2', kind: '構造專利', title: 'Spaceship 量測頭中央垂直 CMOS 監控構造', note: '開放常壓上座中央 CMOS 俯瞰 Line Image 與對準監測', url: 'https://patents.google.com/patent/US7767927B2/en' },
      { id: 'US8691598B1', kind: '構造專利', title: '雙迴路 L1 (HgCdTe) / L2 (10 kHz PMT) 抑噪控溫構造', note: 'Grating 36G 內迴路功率偵測＋對側 10 kHz 熱輻射外迴路 PID (~±10°C)', url: 'https://patents.google.com/patent/US8691598B1/en' },
      { id: 'US8314360B2', kind: '製程專利', title: '7.6 mm × 60 µm 線光束與 79-Scan Line-Arc-Line 軌跡', note: 'Step = 3.8 mm (50% Overlap / 2X) 弧形掃描與切線進出防 Edge Burn', url: 'https://patents.google.com/patent/US8314360B2/en' },
      { id: 'Veeco LSA101®', kind: '原廠頁', title: 'Veeco LSA Laser Spike Annealing 官方產品頁', note: 'LSA101® / LSA 開放常壓 CO₂ 雷射尖峰退火系統規格', url: 'https://www.veeco.com/products/lsa-laser-spike-annealing/' }
    ]
  };

  global.RTPConstants = {
    R_UNIVERSAL,
    TORR_TO_PA,
    STD_TEMP_K,
    STD_PRESS_TORR,
    GRAVITY,
    KB,
    GASES,
    CHAMBERS,
    CHAMBER_REFERENCES,
    PRESETS,
    RECIPE_SPECS,
    PYROMETER_PROBES,
    GAS_INSERTS,
    normalizeChamberId,
    normalizeSlitValveType,
    getChamber,
    getGalleryChambers,
    computeChamberGeometryMm,
    computeGasProperties,
    computeGasMixtureProperties,
    computeInsertManifold,
    computeSpikeWidthSec,
    recipeSpecToSteps,
    buildCustomRecipeSpec,
    getRecipeSpec,
    sampleRecipeTemp
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
