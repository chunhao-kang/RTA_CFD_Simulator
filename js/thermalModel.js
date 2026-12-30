/**
 * 7-Zone Radial Wafer Thermal Radiation, Optical Pyrometry & Multi-Zone PID Controller
 * for AMAT Vantage® Vulcan® (Backside-Heated) / Centura® Radiance® (Frontside-Heated) 300 mm RTP Chambers.
 *
 * Physical Sub-Models (Phase 1):
 *   1. 7 concentric annular silicon wafer zones (P1–P7, r = 0–150 mm) + 1 Ring node
 *      (Uni Ring on Vulcan; Edge Ring on Radiance) with exact annular area & cylindrical conduction geometry.
 *   2. Temperature-dependent crystalline silicon properties: rho_Si, h_w, cp(T), k_Si(T).
 *   3. Multi-zone tungsten-halogen lamphead with first-order filament lag (tau_lamp) and
 *      neighboring-zone optical view-factor crosstalk matrix.
 *   4. Gray-cavity multiple-reflection radiative heat loss (wafer <-> reflector & wafer <-> lamp window)
 *      parameterized by waferEmissivity and reflectorReflectivity.
 *   5. Convective cooling coupled to 2D RTPCFDSolver radial wall heat flux (including He quench),
 *      with engineering fallback when uncoupled.
 *   6. Edge-to-Ring radiative + conductive/contact heat exchange producing edge roll-off / overshoot.
 *   7. 7-point narrow-band NIR optical pyrometer model (lambda = 0.95 um) using virtual-blackbody
 *      effective cavity emissivity and exact Planck spectral radiance inversion.
 *   8. 7-zone independent PID closed-loop controller with physics-based feedforward, derivative-on-measurement,
 *      anti-windup back-calculation, and 0–100% lamp power saturation.
 *
 * 注意：標註「文獻／工程可調參數」者為基於公開文獻或工程經驗之代表值，非特定實機量測常數。
 */
(function (global) {
  'use strict';

  // Fundamental physical constants (exact SI)
  const SIGMA_SB = 5.670374419e-8;     // Stefan-Boltzmann constant [W/(m^2·K^4)]
  const C2_PLANCK = 1.438776877e-2;    // Second radiation constant h*c/k_B [m·K]
  const KELVIN_OFFSET = 273.15;

  // Authentic AMAT 7-point pyrometer radial positions on 300 mm wafer (US20080025368A1 Table 2)
  const DEFAULT_PYRO_RADII_MM = [12.2, 25.1, 50.6, 76.2, 101.6, 127.0, 139.7];
  const ZONE_IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];

  // Radiance-only (US10845249B2) calibrated radial lamp optical gain, edge radiative-loss profile,
  // and 5 mm reflector-cavity local view-factor trim (strictly guarded on chamberId === 'radiance_300';
  // zero numerical impact on vulcan_300 or any other chamber).
  const RADIANCE_OPTICAL_GAIN = [1.06, 1.04, 1.01, 0.96, 0.945, 0.88, 0.85];
  const RADIANCE_RAD_LOSS_MULT = [0.96, 0.98, 1.00, 1.03, 1.05, 1.11, 1.15];
  const RADIANCE_CAVITY_DELTA_ETA = [-0.012, -0.008, -0.004, 0.006, -0.007, -0.006, 0.014];
  const RADIANCE_RING_INIT_FRAC = 0.978;
  const RADIANCE_RING_LAMP_GAIN = 0.76;
  const RADIANCE_RING_SUPPORT_LOSS_WK = 0.30;

  // Engineering reference thresholds for wafer slip-line risk (工程參考閾值，非機台實測規範)
  const SLIP_THRESHOLDS_C = {
    lowMax: 15.0,   // ΔT < 15 °C: 低風險
    warnMax: 35.0   // 15–35 °C: 注意；> 35 °C: 高風險
  };

  // Default configuration & engineering-tunable constants
  const DEFAULT_CONFIG = {
    chamberId: 'vulcan_300',
    heatingSide: 'bottom',             // 'bottom' (Vulcan backside) | 'top' (Radiance frontside)
    waferDiaMm: 300.0,                 // 300 mm SEMI M1 wafer
    waferThickM: 0.775e-3,             // 文獻／工程可調參數：300 mm 標準矽晶圓厚度 0.775 mm
    rhoSi: 2329.0,                     // 文獻／工程可調參數：單晶矽密度 [kg/m^3]

    controlMode: 'pid',                // 'pid' (閉迴路熱控，預設開啟) | 'fixed' (固定晶圓溫度) | 'open_loop'
    targetTempC: 1050.0,
    initialTempC: 1050.0,
    envTempC: 60.0,

    // Optical & pyrometry parameters
    waferEmissivity: 0.65,             // 晶圓真實放射率 (0.20–0.95)
    pyroEmissivitySetting: 0.65,       // 高溫計補償設定放射率 (0.20–0.95)
    reflectorReflectivity: 0.90,       // 反射板反射率 R_refl (0.50–0.98)
    cavityEfficiencyEta: 0.88,         // 文獻／工程可調參數：虛擬黑體腔幾何多次反射效率因子
    lampSideReflectivity: 0.20,        // 文獻／工程可調參數：燈頭／石英窗側等效腔體反射率
    pyroWavelengthM: 0.95e-6,          // 文獻／工程可調參數：近紅外矽光電高溫計中心波長 0.95 μm

    // Lamphead & crosstalk parameters
    tauLampSec: 0.20,                  // 文獻／工程可調參數：鹵素鎢絲燈管一階熱延遲時間常數 (0.15–0.25 s)
    lampMaxIncidentFluxWm2: 380000.0,  // 文獻／工程可調參數：100% 功率時入射晶圓表面最大輻射通量 [W/m^2]
    crosstalkStrength: 0.16,           // 文獻／工程可調參數：蜂巢燈頭鄰區光學串擾耦合強度
    edgeOpticalFalloff: 0.94,          // 文獻／工程可調參數：最外區 (P7) 燈頭邊緣幾何角係數折減

    // Fallback convection (used only when CFD wall flux is not provided)
    hConvFallbackWm2K: 26.0,           // 文獻／工程可調參數：未耦合 CFD 時之預設對流熱傳係數 [W/(m^2·K)]
    edgeConvBoost: 1.18,               // 文獻／工程可調參數：邊緣氣流剝離強化對流倍率 (無 CFD 時)

    // Uni Ring / Edge Ring thermal node parameters (文獻／工程可調參數)
    ringDensity: 3100.0,               // 文獻／工程可調參數：SiC / 鍍碳化矽石墨環密度 [kg/m^3]
    ringThickM: 1.7e-3,                // 文獻／工程可調參數：環節點等效熱厚 [m] (高於晶圓厚度，具較大熱容)
    ringInRadMm: 148.0,                // 文獻／工程可調參數：承載台階內半徑 [mm]
    ringOutRadMm: 164.0,               // 文獻／工程可調參數：Uni Ring / Edge Ring 外半徑 [mm]
    ringEmissivity: 0.82,              // 文獻／工程可調參數：SiC 環表面放射率
    ringLampGain: 0.78,                // 文獻／工程可調參數：外區燈管照射至環節點之等效耦合係數
    ringContactConductanceWK: 1.6,     // 文獻／工程可調參數：晶圓外緣與承載台階間之接觸／氣隙熱導 [W/K]
    ringRadExchangeAreaM2: 4.5e-3,     // 文獻／工程可調參數：晶圓外環與環節點間之有效輻射交換面積 [m^2]
    ringSupportLossWK: 0.55,           // 文獻／工程可調參數：環節點向下傳導至支撐環／石英支撐筒之熱損 [W/K]

    // 7-Zone PID parameters (文獻／工程可調參數)
    kp: 0.0115,                        // 比例增益 [power_frac / K]
    ki: 0.0042,                        // 積分增益 [power_frac / (K·s)]
    kd: 0.0018,                        // 微分增益 [power_frac·s / K] (derivative-on-measurement)
    antiWindupTauSec: 0.35,            // 抗積分飽和回算時間常數 [s]
    derivFilterTauSec: 0.12,           // 微分項低通濾波時間常數 [s]
    maxSubDtSec: 0.02                  // 內部子步進最大時間步長 [s]
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /**
   * Temperature-dependent crystalline silicon specific heat cp(T) [J/(kg·K)].
   * 文獻／工程可調參數：Desai (1986) / Hull (1999) c-Si Shomate 關聯式近似
   *   300 K -> ~712 J/(kg·K), 1000 K -> ~945 J/(kg·K), 1300 K -> ~994 J/(kg·K)
   */
  function siliconCp(tempK) {
    const T = clamp(tempK, 250.0, 1685.0);
    return clamp(813.0 + 0.145 * T - (1.30e7 / (T * T)), 650.0, 1060.0);
  }

  /**
   * Temperature-dependent crystalline silicon thermal conductivity k_Si(T) [W/(m·K)].
   * 文獻／工程可調參數：Glassbrenner & Slack (1964) 冪次律關聯式
   *   300 K -> 148 W/(m·K), 1000 K -> ~30.9 W/(m·K), 1300 K -> ~22.0 W/(m·K)
   */
  function siliconK(tempK) {
    const T = clamp(tempK, 250.0, 1685.0);
    return clamp(148.0 * Math.pow(300.0 / T, 1.30), 18.0, 180.0);
  }

  /**
   * Temperature-dependent SiC / SiC-coated graphite ring specific heat [J/(kg·K)].
   * 文獻／工程可調參數：SiC 多晶碳化矽比熱經驗擬合 (300 K ~700 -> 1300 K ~1190 J/kg·K)
   */
  function sicRingCp(tempK) {
    const T = clamp(tempK, 250.0, 1700.0);
    return 700.0 + 550.0 * (1.0 - Math.exp(-Math.max(0, T - 290.0) / 450.0));
  }

  /**
   * Virtual-blackbody effective cavity emissivity seen by an optical pyrometer
   * through a small aperture in a reflector of reflectivity R_refl:
   *   eps_cav = eps / (1 - (1 - eps) * R_eff),  R_eff = eta * R_refl
   * 文獻／工程可調參數：AMAT 反射腔多次反射虛擬黑體公式 (US5660472 / US7414224B2)
   */
  function computeCavityEmissivity(eps, reflectivity, cavityEta) {
    const e = clamp(eps, 0.05, 0.999);
    const rEff = clamp((cavityEta !== undefined ? cavityEta : DEFAULT_CONFIG.cavityEfficiencyEta) * clamp(reflectivity, 0.0, 0.995), 0.0, 0.985);
    return clamp(e / Math.max(1e-6, 1.0 - (1.0 - e) * rEff), e, 0.999);
  }

  /**
   * Net radiative exchange effective emissivity between parallel gray wafer (emissivity eps)
   * and opposing surface of reflectivity R (emissivity 1 - R):
   *   eps_net = 1 / (1/eps + 1/(1 - R) - 1) = eps * (1 - R) / (1 - (1 - eps) * R)
   * 物理檢核：R = 0 -> eps_net = eps；R -> 1 (理想反射鏡) -> eps_net -> 0 (淨輻射損失趨近零)。
   */
  function computeNetRadEmissivity(eps, reflectivity) {
    const e = clamp(eps, 0.05, 0.999);
    const r = clamp(reflectivity, 0.0, 0.995);
    const epsWall = Math.max(1e-4, 1.0 - r);
    return 1.0 / ((1.0 / e) + (1.0 / epsWall) - 1.0);
  }

  /**
   * Multiple-reflection lamp absorptance on the lamp-facing wafer surface:
   *   alpha_eff = eps / (1 - (1 - eps) * R_lampSide)
   */
  function computeLampAbsorptance(eps, lampSideReflectivity) {
    const e = clamp(eps, 0.05, 0.999);
    const rL = clamp(lampSideReflectivity !== undefined ? lampSideReflectivity : DEFAULT_CONFIG.lampSideReflectivity, 0.0, 0.85);
    return clamp(e / Math.max(1e-6, 1.0 - (1.0 - e) * rL), e, 0.995);
  }

  /**
   * Dimensionless Planck blackbody spectral radiance factor:
   *   L_bb*(lambda, T) = 1 / (exp(c2 / (lambda * T)) - 1)
   */
  function planckRadianceNorm(tempK, lambdaM) {
    const T = Math.max(200.0, tempK);
    const x = C2_PLANCK / (lambdaM * T);
    if (x > 650.0) return 1e-280;
    return 1.0 / Math.expm1(x);
  }

  /**
   * Compute narrow-band optical pyrometer reading T_pyro [K] from true wafer temperature T_true [K],
   * true wafer emissivity (trueEps), controller emissivity setting (setEps), and reflector reflectivity (R_refl).
   *
   * Derivation (Planck spectral radiance + virtual blackbody cavity):
   *   L_meas = eps_cav(trueEps, R_refl) * L_bb(T_true) + (1 - eps_cav(trueEps, R_refl)) * L_bb(T_env)
   *   L_bb_inferred = [L_meas - (1 - eps_cav(setEps, R_refl)) * L_bb(T_env)] / eps_cav(setEps, R_refl)
   *   T_pyro = (c2 / lambda) / ln(1 + 1 / L_bb_inferred)
   *
   * Properties:
   *   - When trueEps === setEps -> T_pyro === T_true identically.
   *   - When trueEps < setEps -> T_pyro < T_true (pyrometer under-reads; PID drives wafer hotter).
   *   - Higher reflectorReflectivity R_refl suppresses emissivity error via virtual blackbody amplification.
   */
  function computePyrometerTempK(trueTempK, trueEps, setEps, reflectivity, envTempK, cavityEta, lambdaM, setCavityEta) {
    const lam = lambdaM || DEFAULT_CONFIG.pyroWavelengthM;
    const etaTrue = cavityEta !== undefined ? cavityEta : DEFAULT_CONFIG.cavityEfficiencyEta;
    const etaSet = setCavityEta !== undefined ? setCavityEta : etaTrue;
    const Ttrue = clamp(trueTempK, 220.0, 2200.0);
    const Tenv = clamp(envTempK || 333.15, 220.0, 1000.0);

    const epsCavTrue = computeCavityEmissivity(trueEps, reflectivity, etaTrue);
    const epsCavSet = computeCavityEmissivity(setEps, reflectivity, etaSet);

    if (Math.abs(epsCavTrue - epsCavSet) < 1e-12) {
      return Ttrue;
    }

    const lTrue = planckRadianceNorm(Ttrue, lam);
    const lEnv = planckRadianceNorm(Tenv, lam);
    const lMeas = epsCavTrue * lTrue + (1.0 - epsCavTrue) * lEnv;
    const lInf = (lMeas - (1.0 - epsCavSet) * lEnv) / Math.max(1e-6, epsCavSet);

    if (lInf <= 1e-250) {
      return Tenv;
    }
    const Tpyro = (C2_PLANCK / lam) / Math.log1p(1.0 / lInf);
    return clamp(Tpyro, 220.0, 2200.0);
  }

  function classifySlipRisk(deltaTC) {
    const d = Math.max(0, Number.isFinite(deltaTC) ? deltaTC : 0);
    if (d < SLIP_THRESHOLDS_C.lowMax) {
      return {
        level: 'low',
        label: '低風險',
        deltaTC: d,
        thresholdsC: SLIP_THRESHOLDS_C
      };
    }
    if (d <= SLIP_THRESHOLDS_C.warnMax) {
      return {
        level: 'warn',
        label: '注意',
        deltaTC: d,
        thresholdsC: SLIP_THRESHOLDS_C
      };
    }
    return {
      level: 'high',
      label: '高風險',
      deltaTC: d,
      thresholdsC: SLIP_THRESHOLDS_C
    };
  }

  class RTPThermalModel {
    constructor(options) {
      this.cfg = Object.assign({}, DEFAULT_CONFIG, options || {});
      this.nZones = 7;

      // Normalize chamber-dependent heating side & ring label
      this._syncChamberMeta();

      // Build 7 concentric radial zones (r = 0..R_w) + ring geometry + crosstalk matrix
      this._buildZones();
      this._buildCrosstalkMatrix();

      // Dynamic state arrays
      this.tempK = new Float64Array(this.nZones);        // True wafer zone temperatures [K]
      this.pyroTempK = new Float64Array(this.nZones);    // Measured pyrometer temperatures [K]
      this.lampCmd = new Float64Array(this.nZones);      // PID command [0..1]
      this.lampPower = new Float64Array(this.nZones);    // Actual filament output after lag [0..1]
      this.pidIntegral = new Float64Array(this.nZones);  // PID integrator state [power_frac]
      this.pidDerivFilt = new Float64Array(this.nZones); // Filtered d(T_pyro)/dt [K/s]
      this.prevPyroK = new Float64Array(this.nZones);

      // Per-zone instantaneous heat flux diagnostics [W/m^2]
      this.qLamp = new Float64Array(this.nZones);
      this.qRadLoss = new Float64Array(this.nZones);
      this.qConv = new Float64Array(this.nZones);
      this.qCond = new Float64Array(this.nZones);
      this.qRingExch = new Float64Array(this.nZones);

      // Ring node state
      this.ringTempK = KELVIN_OFFSET + 900.0;
      this.ringDiagnostics = {
        qLampWm2: 0,
        qRadLossWm2: 0,
        qConvWm2: 0,
        qWaferExchWm2: 0,
        qSupportLossWm2: 0
      };

      // Setpoint & ramp feedforward state
      this.targetTempC = this.cfg.targetTempC;
      this.targetRampRateCPerSec = 0.0;
      this.envTempC = this.cfg.envTempC;
      this.controlMode = this.cfg.controlMode || 'pid';
      this.simTime = 0.0;

      // Optical / pyrometry live parameters
      this.waferEmissivity = clamp(this.cfg.waferEmissivity, 0.20, 0.95);
      this.pyroEmissivitySetting = clamp(this.cfg.pyroEmissivitySetting, 0.20, 0.95);
      this.reflectorReflectivity = clamp(this.cfg.reflectorReflectivity, 0.50, 0.98);

      // Fault Injection states (Phase 3 RCA — all disabled/nominal by default)
      //   1. Lamp zone efficiency (0.0–1.0, default 1.0; 0.0 = open filament)
      //   2. Pyrometer additive offset (-50..+50 °C, default 0 °C)
      //   3. Reflector contamination (attenuation subtracted from nominal reflectorReflectivity)
      this.lampZoneEfficiency = new Float64Array(this.nZones).fill(1.0);
      this.pyroOffsetC = new Float64Array(this.nZones);
      this.reflectorContamEnabled = false;
      this.reflectorContamDrop = 0.25; // 工程可調參數：反射板污染造成之有效反射率扣減量 (0.05–0.40)

      const initT = this.cfg.initialTempC !== undefined ? this.cfg.initialTempC : this.targetTempC;
      this.reset(initT, this.targetTempC);
    }

    _isRadiance() {
      return this.cfg.chamberId === 'radiance_300';
    }

    _syncChamberMeta() {
      const chId = this.cfg.chamberId || 'vulcan_300';
      const isVulcan = chId === 'vulcan_300' || chId === 'mozart_300' || this.cfg.heatingSide === 'bottom';
      if (this.cfg.chamberId === 'radiance_300') {
        this.heatingSide = 'top';
        this.ringName = 'Edge Ring';
      } else if (isVulcan) {
        this.heatingSide = 'bottom';
        this.ringName = 'Uni Ring';
      } else {
        this.heatingSide = this.cfg.heatingSide || 'top';
        this.ringName = this.heatingSide === 'bottom' ? 'Uni Ring' : 'Edge Ring';
      }
    }

    _buildZones() {
      const RwMm = (this.cfg.waferDiaMm || 300.0) * 0.5;
      const scale = RwMm / 150.0;
      const pyroMm = DEFAULT_PYRO_RADII_MM.map((r) => r * scale);

      // Partition [0, RwMm] into 7 contiguous annular zones centered around P1–P7
      const edgesMm = new Array(this.nZones + 1);
      edgesMm[0] = 0.0;
      for (let k = 0; k < this.nZones - 1; k++) {
        edgesMm[k + 1] = 0.5 * (pyroMm[k] + pyroMm[k + 1]);
      }
      edgesMm[this.nZones] = RwMm;

      this.zonesGeom = [];
      let totalArea = 0;
      for (let k = 0; k < this.nZones; k++) {
        const rInMm = edgesMm[k];
        const rOutMm = edgesMm[k + 1];
        const rInM = rInMm * 1e-3;
        const rOutM = rOutMm * 1e-3;
        const areaM2 = Math.PI * (rOutM * rOutM - rInM * rInM);
        // Area-centroid radius for finite-volume radial conduction distance
        const rMidM = Math.sqrt(0.5 * (rInM * rInM + rOutM * rOutM));
        totalArea += areaM2;

        // Slight outer-zone optical factor (finite lamphead diameter near wafer edge)
        const isRad = this._isRadiance();
        const opticalGain = isRad
          ? RADIANCE_OPTICAL_GAIN[k]
          : (k === this.nZones - 1 ? (this.cfg.edgeOpticalFalloff || 0.94) : 1.0);

        this.zonesGeom.push({
          id: ZONE_IDS[k],
          index: k,
          rInMm,
          rOutMm,
          rMidMm: rMidM * 1e3,
          rPyroMm: pyroMm[k],
          rInM,
          rOutM,
          rMidM,
          areaM2,
          opticalGain
        });
      }
      this.waferTotalAreaM2 = totalArea;
      this.waferRadiusMm = RwMm;

      // Ring node geometry (Uni Ring on Vulcan / Edge Ring on Radiance)
      const rRingInM = (this.cfg.ringInRadMm || 148.0) * scale * 1e-3;
      const rRingOutM = (this.cfg.ringOutRadMm || 164.0) * scale * 1e-3;
      this.ringAreaM2 = Math.max(1e-4, Math.PI * (rRingOutM * rRingOutM - rRingInM * rRingInM));
    }

    /**
     * Build 7x7 honeycomb lamphead optical view-factor crosstalk matrix M[k][j]
     * (fraction of zone j's radiant output coupled onto wafer zone k, row-normalized to 1).
     * Strictly diagonally dominant so independent 7-zone PID remains well-conditioned while
     * faithfully reproducing neighboring-zone optical overlap.
     */
    _buildCrosstalkMatrix() {
      const N = this.nZones;
      const alpha = clamp(this.cfg.crosstalkStrength !== undefined ? this.cfg.crosstalkStrength : 0.16, 0.0, 0.35);
      // Vulcan nested lamphead sits slightly closer to wafer backside than Radiance upper lamphead
      const chamberFactor = this.heatingSide === 'bottom' ? 0.92 : 1.08;
      const c1 = clamp(alpha * chamberFactor, 0.0, 0.28);
      const c2 = c1 * 0.22;

      const M = new Array(N);
      for (let k = 0; k < N; k++) {
        const row = new Float64Array(N);
        let sum = 0;
        for (let j = 0; j < N; j++) {
          const d = Math.abs(k - j);
          let w = 0;
          if (d === 0) w = 1.0;
          else if (d === 1) w = c1;
          else if (d === 2) w = c2;
          row[j] = w;
          sum += w;
        }
        for (let j = 0; j < N; j++) {
          row[j] /= sum;
        }
        M[k] = row;
      }
      this.crosstalkMatrix = M;
    }

    setChamberConfig(opts) {
      if (!opts) return;
      if (opts.chamberId !== undefined) this.cfg.chamberId = opts.chamberId;
      if (opts.heatingSide !== undefined) this.cfg.heatingSide = opts.heatingSide;
      if (opts.waferDiaMm !== undefined) this.cfg.waferDiaMm = opts.waferDiaMm;
      this._syncChamberMeta();
      this._buildZones();
      this._buildCrosstalkMatrix();
    }

    setControlMode(mode) {
      if (mode === 'pid' || mode === 'fixed' || mode === 'open_loop') {
        const prev = this.controlMode;
        this.controlMode = mode;
        if (mode === 'fixed') {
          const Tk = this.targetTempC + KELVIN_OFFSET;
          const envK = this.envTempC + KELVIN_OFFSET;
          const ringRatio = this._isRadiance() ? RADIANCE_RING_INIT_FRAC : (this.heatingSide === 'bottom' ? 0.88 : 0.85);
          for (let k = 0; k < this.nZones; k++) {
            this.tempK[k] = Tk;
            this.pidIntegral[k] = 0;
            this.pidDerivFilt[k] = 0;
          }
          this.ringTempK = envK + ringRatio * (Tk - envK);
          this._updatePyrometers();
        } else if (prev === 'fixed' && mode === 'pid') {
          // Bumpless transfer from Fixed Wafer T into closed-loop PID
          const ff = this._computeSteadyFeedforward(this.targetTempC + KELVIN_OFFSET);
          for (let k = 0; k < this.nZones; k++) {
            this.lampCmd[k] = ff;
            this.lampPower[k] = ff;
            this.pidIntegral[k] = 0;
            this.pidDerivFilt[k] = 0;
            this.prevPyroK[k] = this.pyroTempK[k];
          }
        }
      }
    }

    setSetpoint(targetTempC, rampRateCPerSec) {
      if (typeof targetTempC === 'number' && Number.isFinite(targetTempC)) {
        this.targetTempC = clamp(targetTempC, 50.0, 1380.0);
      }
      if (typeof rampRateCPerSec === 'number' && Number.isFinite(rampRateCPerSec)) {
        this.targetRampRateCPerSec = clamp(rampRateCPerSec, -250.0, 350.0);
      } else {
        this.targetRampRateCPerSec = 0.0;
      }
      if (this.controlMode === 'fixed') {
        const Tk = this.targetTempC + KELVIN_OFFSET;
        for (let k = 0; k < this.nZones; k++) {
          this.tempK[k] = Tk;
        }
        const envK = this.envTempC + KELVIN_OFFSET;
        const ringRatio = this._isRadiance() ? RADIANCE_RING_INIT_FRAC : (this.heatingSide === 'bottom' ? 0.88 : 0.85);
        this.ringTempK = envK + ringRatio * (Tk - envK);
        this._updatePyrometers();
      }
    }

    setEnvTemp(envTempC) {
      if (typeof envTempC === 'number' && Number.isFinite(envTempC)) {
        this.envTempC = clamp(envTempC, 15.0, 450.0);
      }
    }

    setOpticalParams(opts) {
      if (!opts) return;
      if (typeof opts.waferEmissivity === 'number' && Number.isFinite(opts.waferEmissivity)) {
        this.waferEmissivity = clamp(opts.waferEmissivity, 0.20, 0.95);
      }
      if (typeof opts.pyroEmissivitySetting === 'number' && Number.isFinite(opts.pyroEmissivitySetting)) {
        this.pyroEmissivitySetting = clamp(opts.pyroEmissivitySetting, 0.20, 0.95);
      }
      if (typeof opts.reflectorReflectivity === 'number' && Number.isFinite(opts.reflectorReflectivity)) {
        this.reflectorReflectivity = clamp(opts.reflectorReflectivity, 0.50, 0.98);
      }
      this._updatePyrometers();
    }

    /**
     * Effective reflector reflectivity after optional Reflector Contamination fault attenuation.
     */
    getEffectiveReflectorReflectivity() {
      const drop = this.reflectorContamEnabled ? clamp(this.reflectorContamDrop, 0.0, 0.50) : 0.0;
      return clamp(this.reflectorReflectivity - drop, 0.20, 0.98);
    }

    /**
     * Fault 1 API: Set per-zone lamp output efficiency (0.0–1.0; 0.0 = broken filament).
     * Accepts either (zoneIndex 0..6, efficiency 0..1) or a length-7 array.
     */
    setLampZoneEfficiency(zoneIndexOrArr, efficiency) {
      if (Array.isArray(zoneIndexOrArr) || ArrayBuffer.isView(zoneIndexOrArr)) {
        for (let k = 0; k < this.nZones; k++) {
          const v = k < zoneIndexOrArr.length ? Number(zoneIndexOrArr[k]) : 1.0;
          this.lampZoneEfficiency[k] = Number.isFinite(v) ? clamp(v, 0.0, 1.0) : 1.0;
        }
      } else {
        const idx = Math.round(Number(zoneIndexOrArr));
        if (idx >= 0 && idx < this.nZones && Number.isFinite(Number(efficiency))) {
          this.lampZoneEfficiency[idx] = clamp(Number(efficiency), 0.0, 1.0);
        }
      }
    }

    /**
     * Fault 2 API: Set per-probe optical pyrometer additive offset (-50..+50 °C).
     * Accepts either (zoneIndex 0..6, offsetC) or a length-7 array.
     */
    setPyroOffset(zoneIndexOrArr, offsetC) {
      if (Array.isArray(zoneIndexOrArr) || ArrayBuffer.isView(zoneIndexOrArr)) {
        for (let k = 0; k < this.nZones; k++) {
          const v = k < zoneIndexOrArr.length ? Number(zoneIndexOrArr[k]) : 0.0;
          this.pyroOffsetC[k] = Number.isFinite(v) ? clamp(v, -50.0, 50.0) : 0.0;
        }
      } else {
        const idx = Math.round(Number(zoneIndexOrArr));
        if (idx >= 0 && idx < this.nZones && Number.isFinite(Number(offsetC))) {
          this.pyroOffsetC[idx] = clamp(Number(offsetC), -50.0, 50.0);
        }
      }
      this._updatePyrometers();
    }

    /**
     * Fault 3 API: Enable/disable reflector contamination and set reflectivity attenuation drop (0.05..0.40).
     */
    setReflectorContamination(enabled, drop) {
      this.reflectorContamEnabled = !!enabled;
      if (typeof drop === 'number' && Number.isFinite(drop)) {
        this.reflectorContamDrop = clamp(drop, 0.0, 0.50);
      }
      this._updatePyrometers();
    }

    /**
     * Unified thermal fault setter for UI and automated RCA verification.
     * Supports:
     *   - lampZoneEfficiency: Float64Array/number[7] (0..1)
     *   - lampFaultZone (0..6 or 1..7 with lampFaultZone1Based) & lampFaultEff (0..1)
     *   - pyroOffsetC: Float64Array/number[7] (-50..+50 °C)
     *   - pyroFaultZone (0..6) & pyroFaultOffsetC (-50..+50 °C)
     *   - reflectorContamEnabled: boolean
     *   - reflectorContamDrop: number (0..0.50)
     */
    setFaults(opts) {
      if (!opts) return;
      if (Array.isArray(opts.lampZoneEfficiency) || ArrayBuffer.isView(opts.lampZoneEfficiency)) {
        this.setLampZoneEfficiency(opts.lampZoneEfficiency);
      } else if (typeof opts.lampFaultZone === 'number' && typeof opts.lampFaultEff === 'number') {
        this.setLampZoneEfficiency(opts.lampFaultZone, opts.lampFaultEff);
      }
      if (Array.isArray(opts.pyroOffsetC) || ArrayBuffer.isView(opts.pyroOffsetC)) {
        this.setPyroOffset(opts.pyroOffsetC);
      } else if (typeof opts.pyroFaultZone === 'number' && typeof opts.pyroFaultOffsetC === 'number') {
        this.setPyroOffset(opts.pyroFaultZone, opts.pyroFaultOffsetC);
      }
      if (typeof opts.reflectorContamEnabled === 'boolean' || typeof opts.reflectorContamDrop === 'number') {
        this.setReflectorContamination(
          opts.reflectorContamEnabled !== undefined ? opts.reflectorContamEnabled : this.reflectorContamEnabled,
          opts.reflectorContamDrop !== undefined ? opts.reflectorContamDrop : this.reflectorContamDrop
        );
      }
    }

    clearFaults() {
      this.lampZoneEfficiency.fill(1.0);
      this.pyroOffsetC.fill(0.0);
      this.reflectorContamEnabled = false;
      this._updatePyrometers();
    }

    getFaults() {
      let hasLampFault = false;
      let hasPyroFault = false;
      for (let k = 0; k < this.nZones; k++) {
        if (this.lampZoneEfficiency[k] < 0.999) hasLampFault = true;
        if (Math.abs(this.pyroOffsetC[k]) > 1e-3) hasPyroFault = true;
      }
      return {
        lampZoneEfficiency: Array.from(this.lampZoneEfficiency),
        pyroOffsetC: Array.from(this.pyroOffsetC),
        reflectorContamEnabled: this.reflectorContamEnabled,
        reflectorContamDrop: this.reflectorContamDrop,
        effectiveReflectorReflectivity: this.getEffectiveReflectorReflectivity(),
        hasLampFault,
        hasPyroFault,
        anyActive: hasLampFault || hasPyroFault || this.reflectorContamEnabled
      };
    }

    /**
     * Manually set lamp power commands (0..100%) for open-loop characterization / step tests.
     */
    setManualLampPower(powersPct) {
      if (typeof powersPct === 'number') {
        const frac = clamp(powersPct / 100.0, 0.0, 1.0);
        for (let k = 0; k < this.nZones; k++) this.lampCmd[k] = frac;
      } else if (Array.isArray(powersPct) || ArrayBuffer.isView(powersPct)) {
        for (let k = 0; k < this.nZones; k++) {
          const val = k < powersPct.length ? powersPct[k] : powersPct[powersPct.length - 1];
          this.lampCmd[k] = clamp((val || 0) / 100.0, 0.0, 1.0);
        }
      }
    }

    reset(initialTempC, targetTempC) {
      const tInitC = (typeof initialTempC === 'number' && Number.isFinite(initialTempC))
        ? clamp(initialTempC, 20.0, 1380.0)
        : (this.targetTempC || 1050.0);
      if (typeof targetTempC === 'number' && Number.isFinite(targetTempC)) {
        this.targetTempC = clamp(targetTempC, 50.0, 1380.0);
      }
      const TinitK = tInitC + KELVIN_OFFSET;
      const TenvK = this.envTempC + KELVIN_OFFSET;

      if (this._isRadiance()) {
        // Radiance-only steady-state initialization:
        //   - Radial true wafer profile matching 5 mm cavity pyrometer equilibrium (~1.2–1.5°C WiW ΔT at 1050°C)
        //   - Zone-specific lamp power distribution (P1–P3 ~46–50%, P4–P5 ~53–56%, P6–P7 ~62–68%)
        //   - Edge Ring initialized at ~1028°C (at 1050°C wafer setpoint)
        const rEff = this.getEffectiveReflectorReflectivity();
        const epsRad = this.getTotalRadLossEmissivity();
        const alphaLamp = computeLampAbsorptance(this.waferEmissivity, this.cfg.lampSideReflectivity);
        const qMaxBase = Math.max(1000.0, alphaLamp * this.cfg.lampMaxIncidentFluxWm2);
        const qConvEst = 0.80 * this.cfg.hConvFallbackWm2K * Math.max(0, TinitK - TenvK);
        const Tenv4 = Math.pow(TenvK, 4);

        const uTarget = new Float64Array(this.nZones);
        const uSolve = new Float64Array(this.nZones);
        for (let k = 0; k < this.nZones; k++) {
          let tGuessK = TinitK;
          const etaTrue = this.cfg.cavityEfficiencyEta + RADIANCE_CAVITY_DELTA_ETA[k];
          for (let it = 0; it < 2; it++) {
            const tPyroG = computePyrometerTempK(
              tGuessK,
              this.waferEmissivity,
              this.pyroEmissivitySetting,
              rEff,
              TenvK,
              etaTrue,
              this.cfg.pyroWavelengthM,
              this.cfg.cavityEfficiencyEta
            );
            tGuessK = clamp(tGuessK - (tPyroG - TinitK), 250.0, 1685.0);
          }
          this.tempK[k] = tGuessK;
          const qRadZ = epsRad * RADIANCE_RAD_LOSS_MULT[k] * SIGMA_SB * (Math.pow(tGuessK, 4) - Tenv4);
          uTarget[k] = clamp((qRadZ + qConvEst) / Math.max(1000.0, qMaxBase * this.zonesGeom[k].opticalGain), 0.0, 1.0);
          uSolve[k] = uTarget[k];
        }
        // Invert crosstalk matrix M * u = uTarget via 6 Jacobi sweeps so initial qLamp matches loss cleanly
        for (let it = 0; it < 6; it++) {
          const nextU = new Float64Array(this.nZones);
          for (let k = 0; k < this.nZones; k++) {
            const row = this.crosstalkMatrix[k];
            let offDiag = 0.0;
            for (let j = 0; j < this.nZones; j++) {
              if (j !== k) offDiag += row[j] * uSolve[j];
            }
            nextU[k] = clamp((uTarget[k] - offDiag) / Math.max(0.25, row[k]), 0.0, 1.0);
          }
          uSolve.set(nextU);
        }
        for (let k = 0; k < this.nZones; k++) {
          this.lampCmd[k] = uSolve[k];
          this.lampPower[k] = uSolve[k];
          this.pidIntegral[k] = 0.0;
          this.pidDerivFilt[k] = 0.0;
          this.qLamp[k] = 0.0;
          this.qRadLoss[k] = 0.0;
          this.qConv[k] = 0.0;
          this.qCond[k] = 0.0;
          this.qRingExch[k] = 0.0;
        }
        this.ringTempK = TenvK + RADIANCE_RING_INIT_FRAC * Math.max(0, TinitK - TenvK);
      } else {
        const ff = this._computeSteadyFeedforward(TinitK);

        for (let k = 0; k < this.nZones; k++) {
          this.tempK[k] = TinitK;
          this.lampCmd[k] = ff;
          this.lampPower[k] = ff;
          this.pidIntegral[k] = 0.0;
          this.pidDerivFilt[k] = 0.0;
          this.qLamp[k] = 0.0;
          this.qRadLoss[k] = 0.0;
          this.qConv[k] = 0.0;
          this.qCond[k] = 0.0;
          this.qRingExch[k] = 0.0;
        }

        // Initialize ring slightly cooler than wafer to represent realistic ring thermal lag
        const ringInitFrac = this.heatingSide === 'bottom' ? 0.93 : 0.90;
        this.ringTempK = TenvK + ringInitFrac * Math.max(0, TinitK - TenvK);
      }
      this.simTime = 0.0;
      this.targetRampRateCPerSec = 0.0;

      this._updatePyrometers();
      for (let k = 0; k < this.nZones; k++) {
        this.prevPyroK[k] = this.pyroTempK[k];
      }
    }

    /**
     * Compute total effective radiative loss emissivity combining reflector side + lamphead side.
     */
    getTotalRadLossEmissivity() {
      const rEff = this.getEffectiveReflectorReflectivity();
      const epsRefl = computeNetRadEmissivity(this.waferEmissivity, rEff);
      const epsLamp = computeNetRadEmissivity(this.waferEmissivity, this.cfg.lampSideReflectivity);
      return epsRefl + epsLamp;
    }

    _computeSteadyFeedforward(tempK, qConvEstWm2) {
      const TenvK = this.envTempC + KELVIN_OFFSET;
      const epsRad = this.getTotalRadLossEmissivity();
      const qRad = epsRad * SIGMA_SB * (Math.pow(tempK, 4) - Math.pow(TenvK, 4));
      const qConv = qConvEstWm2 !== undefined
        ? Math.max(0, qConvEstWm2)
        : this.cfg.hConvFallbackWm2K * Math.max(0, tempK - TenvK);
      const alphaLamp = computeLampAbsorptance(this.waferEmissivity, this.cfg.lampSideReflectivity);
      const qMax = Math.max(1000.0, alphaLamp * this.cfg.lampMaxIncidentFluxWm2);
      return clamp((qRad + qConv) / qMax, 0.0, 1.0);
    }

    _updatePyrometers() {
      const TenvK = this.envTempC + KELVIN_OFFSET;
      const rEff = this.getEffectiveReflectorReflectivity();
      const isRad = this._isRadiance();
      for (let k = 0; k < this.nZones; k++) {
        const basePyroK = isRad
          ? computePyrometerTempK(
            this.tempK[k],
            this.waferEmissivity,
            this.pyroEmissivitySetting,
            rEff,
            TenvK,
            this.cfg.cavityEfficiencyEta + RADIANCE_CAVITY_DELTA_ETA[k],
            this.cfg.pyroWavelengthM,
            this.cfg.cavityEfficiencyEta
          )
          : computePyrometerTempK(
            this.tempK[k],
            this.waferEmissivity,
            this.pyroEmissivitySetting,
            rEff,
            TenvK,
            this.cfg.cavityEfficiencyEta,
            this.cfg.pyroWavelengthM
          );
        // Apply Fault 2: additive single-probe pyrometer drift offset (feeds directly into PID!)
        this.pyroTempK[k] = clamp(basePyroK + this.pyroOffsetC[k], 220.0, 2200.0);
      }
    }

    /**
     * Advance thermal radiation + multi-zone lamp + PID model by dt seconds.
     * @param {number} dt - Timestep in seconds
     * @param {number[]|Float32Array|Float64Array|Object|null} cfdFlux - Optional convective heat flux [W/m^2]
     *        from RTPCFDSolver (either length-7 array or { zoneFluxWm2, ringFluxWm2, envTempC }).
     * @returns {Object} Full state snapshot
     */
    step(dt, cfdFlux) {
      const totalDt = Math.max(0.0, Number.isFinite(dt) ? dt : 0.0);
      if (cfdFlux && typeof cfdFlux === 'object' && !Array.isArray(cfdFlux) && !ArrayBuffer.isView(cfdFlux)) {
        if (typeof cfdFlux.envTempC === 'number' && Number.isFinite(cfdFlux.envTempC)) {
          this.envTempC = clamp(cfdFlux.envTempC, 15.0, 450.0);
        }
      }

      if (totalDt <= 0) {
        this._updatePyrometers();
        return this.getState();
      }

      // Parse optional CFD convective flux input
      let extZoneConv = null;
      let extRingConv = null;
      if (Array.isArray(cfdFlux) || ArrayBuffer.isView(cfdFlux)) {
        extZoneConv = cfdFlux;
      } else if (cfdFlux && typeof cfdFlux === 'object') {
        if (Array.isArray(cfdFlux.zoneFluxWm2) || ArrayBuffer.isView(cfdFlux.zoneFluxWm2)) {
          extZoneConv = cfdFlux.zoneFluxWm2;
        }
        if (typeof cfdFlux.ringFluxWm2 === 'number' && Number.isFinite(cfdFlux.ringFluxWm2)) {
          extRingConv = cfdFlux.ringFluxWm2;
        }
      }

      // Fixed Wafer Temperature Mode (pure CFD fast comparison)
      if (this.controlMode === 'fixed') {
        const TsetK = this.targetTempC + KELVIN_OFFSET;
        const TenvK = this.envTempC + KELVIN_OFFSET;
        const epsRad = this.getTotalRadLossEmissivity();
        const alphaLamp = computeLampAbsorptance(this.waferEmissivity, this.cfg.lampSideReflectivity);
        const qMaxBase = alphaLamp * this.cfg.lampMaxIncidentFluxWm2;
        const isRad = this._isRadiance();

        for (let k = 0; k < this.nZones; k++) {
          this.tempK[k] = TsetK;
          const qRad = (isRad ? epsRad * RADIANCE_RAD_LOSS_MULT[k] : epsRad) * SIGMA_SB * (Math.pow(TsetK, 4) - Math.pow(TenvK, 4));
          const qConv = extZoneConv && k < extZoneConv.length
            ? extZoneConv[k]
            : this.cfg.hConvFallbackWm2K * (k === this.nZones - 1 ? this.cfg.edgeConvBoost : 1.0) * (TsetK - TenvK);
          const uEq = clamp((qRad + qConv) / Math.max(1000.0, qMaxBase * this.zonesGeom[k].opticalGain), 0.0, 1.0);
          this.lampCmd[k] = uEq;
          this.lampPower[k] = uEq;
          this.qLamp[k] = uEq * qMaxBase * this.zonesGeom[k].opticalGain;
          this.qRadLoss[k] = qRad;
          this.qConv[k] = qConv;
          this.qCond[k] = 0.0;
          this.qRingExch[k] = 0.0;
        }
        const ringRatio = isRad ? RADIANCE_RING_INIT_FRAC : (this.heatingSide === 'bottom' ? 0.88 : 0.85);
        this.ringTempK = TenvK + ringRatio * (TsetK - TenvK);
        this.simTime += totalDt;
        this._updatePyrometers();
        return this.getState();
      }

      // Sub-step integration for guaranteed stability across any dt
      const maxSub = this.cfg.maxSubDtSec || 0.02;
      const nSub = Math.max(1, Math.ceil(totalDt / maxSub));
      const h = totalDt / nSub;

      for (let s = 0; s < nSub; s++) {
        this._substep(h, extZoneConv, extRingConv);
      }

      this.simTime += totalDt;
      this._updatePyrometers();
      return this.getState();
    }

    _substep(dt, extZoneConv, extRingConv) {
      const N = this.nZones;
      const cfg = this.cfg;
      const TenvK = this.envTempC + KELVIN_OFFSET;
      const Tenv4 = Math.pow(TenvK, 4);
      const TsetK = this.targetTempC + KELVIN_OFFSET;

      const epsRad = this.getTotalRadLossEmissivity();
      const alphaLamp = computeLampAbsorptance(this.waferEmissivity, cfg.lampSideReflectivity);
      const qLampMaxBase = alphaLamp * cfg.lampMaxIncidentFluxWm2;

      // 1. Update pyrometer readings from current true wafer temperatures
      this._updatePyrometers();

      // 2. Multi-Zone PID Closed-Loop Controller (7 independent zones)
      if (this.controlMode === 'pid') {
        const qRadSet = epsRad * SIGMA_SB * (Math.pow(TsetK, 4) - Tenv4);
        const capSet = cfg.rhoSi * siliconCp(TsetK) * cfg.waferThickM;
        const qRampFf = capSet * this.targetRampRateCPerSec;
        const derivAlpha = dt / Math.max(1e-4, cfg.derivFilterTauSec + dt);

        for (let k = 0; k < N; k++) {
          const err = TsetK - this.pyroTempK[k];

          // Filtered derivative on measurement (-dT_pyro/dt) prevents setpoint-step derivative kick
          const dTpyro = (this.pyroTempK[k] - this.prevPyroK[k]) / Math.max(1e-6, dt);
          this.pidDerivFilt[k] += derivAlpha * (dTpyro - this.pidDerivFilt[k]);
          this.prevPyroK[k] = this.pyroTempK[k];

          // Zone-specific physics feedforward (radiation + convection + ramp rate)
          const isRad = this._isRadiance();
          const qRadSetZone = isRad ? (qRadSet * RADIANCE_RAD_LOSS_MULT[k]) : qRadSet;
          const qConvEst = (extZoneConv && k < extZoneConv.length)
            ? Math.max(0, extZoneConv[k])
            : (cfg.hConvFallbackWm2K * (k === N - 1 ? cfg.edgeConvBoost : 1.0) * Math.max(0, TsetK - TenvK));
          const qZoneMax = Math.max(1000.0, qLampMaxBase * this.zonesGeom[k].opticalGain);
          const uFf = clamp((qRadSetZone + qConvEst + qRampFf) / qZoneMax, 0.0, 1.0);

          const uP = cfg.kp * err;
          const uD = -cfg.kd * this.pidDerivFilt[k];
          const uRaw = uFf + uP + this.pidIntegral[k] + uD;
          const uSat = clamp(uRaw, 0.0, 1.0);

          // Conditional anti-windup: freeze & gently bleed integrator when saturated in error direction
          const pushingHigh = uRaw > 1.0 && err > 0.0;
          const pushingLow = uRaw < 0.0 && err < 0.0;
          if (!pushingHigh && !pushingLow) {
            this.pidIntegral[k] = clamp(this.pidIntegral[k] + cfg.ki * err * dt, -0.40, 0.40);
          } else {
            this.pidIntegral[k] *= Math.exp(-dt / Math.max(0.2, cfg.antiWindupTauSec * 3.0));
          }

          this.lampCmd[k] = uSat;
        }
      } else {
        // open_loop: keep lampCmd as set manually, refresh prevPyroK
        for (let k = 0; k < N; k++) {
          this.prevPyroK[k] = this.pyroTempK[k];
        }
      }

      // 3. First-order tungsten-halogen lamp filament lag: tau_lamp * dP/dt = u_cmd - P
      const lagAlpha = 1.0 - Math.exp(-dt / Math.max(0.01, cfg.tauLampSec));
      for (let k = 0; k < N; k++) {
        this.lampPower[k] = clamp(this.lampPower[k] + lagAlpha * (this.lampCmd[k] - this.lampPower[k]), 0.0, 1.0);
      }

      // 4. Lamp radiant heat flux onto each zone via optical crosstalk matrix M
      //    Multiplies each zone's filament power by Fault 1 lampZoneEfficiency[j] (0..1)
      for (let k = 0; k < N; k++) {
        const row = this.crosstalkMatrix[k];
        let effPower = 0.0;
        for (let j = 0; j < N; j++) {
          effPower += row[j] * (this.lampPower[j] * this.lampZoneEfficiency[j]);
        }
        this.qLamp[k] = effPower * qLampMaxBase * this.zonesGeom[k].opticalGain;
      }

      // 5. Radial silicon conduction between adjacent annular zones (exact cylindrical geometry)
      //    Q_{k -> k+1} = k_Si(T_iface) * (2 * pi * r_iface * h_w) * (T_k - T_{k+1}) / (r_mid,k+1 - r_mid,k)
      const qCondWatts = new Float64Array(N);
      for (let k = 0; k < N - 1; k++) {
        const gA = this.zonesGeom[k];
        const gB = this.zonesGeom[k + 1];
        const Tiface = 0.5 * (this.tempK[k] + this.tempK[k + 1]);
        const kSi = siliconK(Tiface);
        const dr = Math.max(1e-4, gB.rMidM - gA.rMidM);
        const areaCross = 2.0 * Math.PI * gA.rOutM * cfg.waferThickM;
        const Qflow = kSi * areaCross * (this.tempK[k] - this.tempK[k + 1]) / dr; // W from k to k+1
        qCondWatts[k] -= Qflow;
        qCondWatts[k + 1] += Qflow;
      }
      for (let k = 0; k < N; k++) {
        this.qCond[k] = qCondWatts[k] / this.zonesGeom[k].areaM2;
      }

      // 6. Outer wafer zone (P7, index 6) <-> Uni Ring / Edge Ring heat exchange (contact + radiation)
      const T6 = this.tempK[N - 1];
      const Tr = this.ringTempK;
      const epsPair = 1.0 / ((1.0 / this.waferEmissivity) + (1.0 / cfg.ringEmissivity) - 1.0);
      const QringToW6 = cfg.ringContactConductanceWK * (Tr - T6)
        + SIGMA_SB * cfg.ringRadExchangeAreaM2 * epsPair * (Math.pow(Tr, 4) - Math.pow(T6, 4));

      for (let k = 0; k < N - 1; k++) {
        this.qRingExch[k] = 0.0;
      }
      this.qRingExch[N - 1] = QringToW6 / this.zonesGeom[N - 1].areaM2;

      // 7. Radiative loss & convective loss + Wafer zone temperature update
      const isRadSub = this._isRadiance();
      const nextTempK = new Float64Array(N);
      for (let k = 0; k < N; k++) {
        const Tk = this.tempK[k];
        const qRad = (isRadSub ? epsRad * RADIANCE_RAD_LOSS_MULT[k] : epsRad) * SIGMA_SB * (Math.pow(Tk, 4) - Tenv4);
        let qConv;
        if (extZoneConv && k < extZoneConv.length && Number.isFinite(extZoneConv[k])) {
          qConv = clamp(extZoneConv[k], -25000.0, 200000.0);
        } else {
          const edgeBoost = k === N - 1 ? cfg.edgeConvBoost : (k === N - 2 ? 1.06 : 1.0);
          qConv = cfg.hConvFallbackWm2K * edgeBoost * (Tk - TenvK);
        }

        this.qRadLoss[k] = qRad;
        this.qConv[k] = qConv;

        const qNet = this.qLamp[k] - qRad - qConv + this.qCond[k] + this.qRingExch[k];
        const capArea = cfg.rhoSi * siliconCp(Tk) * cfg.waferThickM; // J/(m^2·K)
        nextTempK[k] = clamp(Tk + (qNet / capArea) * dt, 250.0, 1685.0);
      }

      // 8. Ring node (Uni Ring / Edge Ring) energy balance
      const ringLampPower = 0.80 * (this.lampPower[N - 1] * this.lampZoneEfficiency[N - 1])
        + 0.20 * (this.lampPower[N - 2] * this.lampZoneEfficiency[N - 2]);
      const alphaRing = computeLampAbsorptance(cfg.ringEmissivity, cfg.lampSideReflectivity);
      const ringLampGainEff = isRadSub ? RADIANCE_RING_LAMP_GAIN : cfg.ringLampGain;
      const ringSupportLossEff = isRadSub ? RADIANCE_RING_SUPPORT_LOSS_WK : cfg.ringSupportLossWK;
      const qLampRing = ringLampPower * alphaRing * cfg.lampMaxIncidentFluxWm2 * ringLampGainEff;
      const epsRadRing = computeNetRadEmissivity(cfg.ringEmissivity, this.getEffectiveReflectorReflectivity())
        + computeNetRadEmissivity(cfg.ringEmissivity, cfg.lampSideReflectivity);
      const qRadRing = epsRadRing * SIGMA_SB * (Math.pow(Tr, 4) - Tenv4);
      const qConvRing = (extRingConv !== null)
        ? clamp(extRingConv, -25000.0, 200000.0)
        : (cfg.hConvFallbackWm2K * 1.15 * (Tr - TenvK));
      const qWaferExchRing = -QringToW6 / this.ringAreaM2;
      const qSupportLossRing = (ringSupportLossEff * (Tr - TenvK)) / this.ringAreaM2;

      const qNetRing = qLampRing - qRadRing - qConvRing + qWaferExchRing - qSupportLossRing;
      const capAreaRing = cfg.ringDensity * sicRingCp(Tr) * cfg.ringThickM;
      const nextRingK = clamp(Tr + (qNetRing / capAreaRing) * dt, 250.0, 1685.0);

      for (let k = 0; k < N; k++) {
        this.tempK[k] = nextTempK[k];
      }
      this.ringTempK = nextRingK;

      this.ringDiagnostics.qLampWm2 = qLampRing;
      this.ringDiagnostics.qRadLossWm2 = qRadRing;
      this.ringDiagnostics.qConvWm2 = qConvRing;
      this.ringDiagnostics.qWaferExchWm2 = qWaferExchRing;
      this.ringDiagnostics.qSupportLossWm2 = qSupportLossRing;
    }

    /**
     * Smooth piecewise-linear radial interpolation of true wafer temperature T_true(r) [°C]
     * for mapping the 7 concentric zones onto 2D CFD grid cells (rAbsMm in [0, R_w]).
     */
    sampleWaferTempC(rAbsMm) {
      const r = Math.max(0.0, Math.abs(rAbsMm));
      const g = this.zonesGeom;
      const N = this.nZones;
      if (r <= g[0].rPyroMm) {
        return this.tempK[0] - KELVIN_OFFSET;
      }
      if (r >= g[N - 1].rPyroMm) {
        // Gentle extrapolation from P6->P7 toward outer edge (clamped to prevent overshoot)
        const tLast = this.tempK[N - 1] - KELVIN_OFFSET;
        const tPrev = this.tempK[N - 2] - KELVIN_OFFSET;
        const frac = clamp((r - g[N - 1].rPyroMm) / Math.max(1.0, this.waferRadiusMm - g[N - 1].rPyroMm), 0.0, 1.0);
        const slopeStep = clamp((tLast - tPrev) * 0.35, -15.0, 15.0);
        return tLast + frac * slopeStep;
      }
      for (let k = 0; k < N - 1; k++) {
        const r0 = g[k].rPyroMm;
        const r1 = g[k + 1].rPyroMm;
        if (r >= r0 && r <= r1) {
          const f = (r - r0) / Math.max(1e-6, r1 - r0);
          return (this.tempK[k] * (1.0 - f) + this.tempK[k + 1] * f) - KELVIN_OFFSET;
        }
      }
      return this.tempK[N - 1] - KELVIN_OFFSET;
    }

    /**
     * Return compact radial temperature profile for CFD boundary coupling.
     */
    getWaferTempProfileC() {
      const rMm = new Array(this.nZones);
      const tempC = new Array(this.nZones);
      for (let k = 0; k < this.nZones; k++) {
        rMm[k] = this.zonesGeom[k].rPyroMm;
        tempC[k] = this.tempK[k] - KELVIN_OFFSET;
      }
      return { rMm, tempC, ringTempC: this.ringTempK - KELVIN_OFFSET };
    }

    /**
     * Return full telemetry snapshot for UI, renderer, charts, and verification scripts.
     */
    getState() {
      const N = this.nZones;
      const zones = new Array(N);
      const T_trueC = new Array(N);
      const T_pyroC = new Array(N);
      const lampPowerPct = new Array(N);
      const lampCmdPct = new Array(N);

      let minT = Infinity;
      let maxT = -Infinity;
      let minPyro = Infinity;
      let maxPyro = -Infinity;
      let areaWeightedTSum = 0;
      let areaWeightedPyroSum = 0;
      let lampMeanSum = 0;

      for (let k = 0; k < N; k++) {
        const g = this.zonesGeom[k];
        const tTrue = this.tempK[k] - KELVIN_OFFSET;
        const tPyro = this.pyroTempK[k] - KELVIN_OFFSET;
        const pwrPct = this.lampPower[k] * 100.0;
        const effPwrPct = this.lampPower[k] * this.lampZoneEfficiency[k] * 100.0;
        const cmdPct = this.lampCmd[k] * 100.0;

        T_trueC[k] = tTrue;
        T_pyroC[k] = tPyro;
        lampPowerPct[k] = pwrPct;
        lampCmdPct[k] = cmdPct;

        if (tTrue < minT) minT = tTrue;
        if (tTrue > maxT) maxT = tTrue;
        if (tPyro < minPyro) minPyro = tPyro;
        if (tPyro > maxPyro) maxPyro = tPyro;
        areaWeightedTSum += tTrue * g.areaM2;
        areaWeightedPyroSum += tPyro * g.areaM2;
        lampMeanSum += pwrPct;

        zones[k] = {
          id: g.id,
          index: k,
          rInMm: g.rInMm,
          rOutMm: g.rOutMm,
          rMidMm: g.rMidMm,
          rPyroMm: g.rPyroMm,
          areaM2: g.areaM2,
          tempTrueC: tTrue,
          tempPyroC: tPyro,
          pyroOffsetC: tPyro - tTrue,
          injectedPyroOffsetC: this.pyroOffsetC[k],
          lampEfficiencyPct: this.lampZoneEfficiency[k] * 100.0,
          lampCmdPct: cmdPct,
          lampPowerPct: pwrPct,
          lampEffectivePowerPct: effPwrPct,
          qLampWm2: this.qLamp[k],
          qRadLossWm2: this.qRadLoss[k],
          qConvWm2: this.qConv[k],
          qCondWm2: this.qCond[k],
          qRingWm2: this.qRingExch[k]
        };
      }

      const radialDeltaTC = Math.max(0.0, maxT - minT);
      const pyroRadialDeltaTC = Math.max(0.0, maxPyro - minPyro);
      const meanTempC = areaWeightedTSum / Math.max(1e-9, this.waferTotalAreaM2);
      const meanPyroTempC = areaWeightedPyroSum / Math.max(1e-9, this.waferTotalAreaM2);
      const effRefl = this.getEffectiveReflectorReflectivity();

      return {
        controlMode: this.controlMode,
        heatingSide: this.heatingSide,
        ringName: this.ringName,
        simTime: this.simTime,
        targetTempC: this.targetTempC,
        envTempC: this.envTempC,
        waferEmissivity: this.waferEmissivity,
        pyroEmissivitySetting: this.pyroEmissivitySetting,
        reflectorReflectivity: this.reflectorReflectivity,
        effectiveReflectorReflectivity: effRefl,
        reflectorContamEnabled: this.reflectorContamEnabled,
        reflectorContamDrop: this.reflectorContamDrop,
        effectiveCavityEmissivity: computeCavityEmissivity(
          this.waferEmissivity,
          effRefl,
          this.cfg.cavityEfficiencyEta
        ),
        radiativeLossEmissivity: this.getTotalRadLossEmissivity(),
        faults: this.getFaults(),
        zones,
        T_trueC,
        T_pyroC,
        lampPowerPct,
        lampCmdPct,
        meanLampPowerPct: lampMeanSum / N,
        ringTempC: this.ringTempK - KELVIN_OFFSET,
        ringDiagnostics: Object.assign({}, this.ringDiagnostics),
        meanTempC,
        meanPyroTempC,
        minTempC: minT,
        maxTempC: maxT,
        radialDeltaTC,
        pyroRadialDeltaTC,
        slipRisk: classifySlipRisk(radialDeltaTC)
      };
    }
  }

  // Expose static physics utilities & constants for inspection / verification
  RTPThermalModel.SIGMA_SB = SIGMA_SB;
  RTPThermalModel.C2_PLANCK = C2_PLANCK;
  RTPThermalModel.DEFAULT_CONFIG = DEFAULT_CONFIG;
  RTPThermalModel.DEFAULT_PYRO_RADII_MM = DEFAULT_PYRO_RADII_MM;
  RTPThermalModel.SLIP_THRESHOLDS_C = SLIP_THRESHOLDS_C;
  RTPThermalModel.siliconCp = siliconCp;
  RTPThermalModel.siliconK = siliconK;
  RTPThermalModel.sicRingCp = sicRingCp;
  RTPThermalModel.computeCavityEmissivity = computeCavityEmissivity;
  RTPThermalModel.computeNetRadEmissivity = computeNetRadEmissivity;
  RTPThermalModel.computeLampAbsorptance = computeLampAbsorptance;
  RTPThermalModel.computePyrometerTempK = computePyrometerTempK;
  RTPThermalModel.classifySlipRisk = classifySlipRisk;

  global.RTPThermalModel = RTPThermalModel;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = RTPThermalModel;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
