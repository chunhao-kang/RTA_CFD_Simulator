/**
 * 1D Axisymmetric Radial Thermal Model with Dual-Zone Resistive Ceramic Heater Pedestal
 * for AMAT Producer® Pyra® Anneal (Gershwin) 300 mm Chamber (100–550°C Low/Mid-Temp Soak Anneal).
 *
 * Physical Sub-Models:
 *   1. 1D Axisymmetric Radial Finite-Volume Silicon Wafer Grid (N = 15 concentric annular rings,
 *      r = 0..150 mm, Δr = 10 mm; centers at r = 5, 15, ..., 75, ..., 145 mm):
 *        rho_Si * cp(T) * h_w * dT/dt = (1/r) d/dr ( r * h_w * k_Si(T) * dT/dr )
 *                                       + q_chuck(r) - q_rad_showerhead(r) - q_rad_liner(r) - q_conv(r)
 *   2. Unconditionally stable Implicit Backward Euler + Thomas tridiagonal elimination
 *      (strict diagonally dominant M-matrix, zero NaN risk for any dt).
 *   3. Dual-Zone Resistive Ceramic Heater Pedestal:
 *        - Inner Zone (r = 0–95 mm) & Outer Zone (r = 95–155 mm) with independent ceramic thermal mass,
 *          resistive heater coils (0–100% power), inter-zone ceramic conduction, and independent closed-loop
 *          PI temperature feedback controllers compensating radial edge radiation/convection losses.
 *   4. Vacuum Chuck Backside Conduction Coupling:
 *        - Chuck Vac: ON (Clamped) when Lift Pins are retracted -> high uniform backside conductance h_c
 *        - Chuck Vac: OFF (Released) when Lift Pins are raised -> low gas-gap/radiative conductance
 *   5. Chamber-Wall Edge Radiative Exchange (engineering tunable boundary parameter) & Matte Showerhead Impinging Gas Convection.
 *
 * 注意：所有標註「文獻／工程可調參數」之細部幾何、熱導與控制常數均為工程代表值，非實測機台尺寸或出廠參數。
 */
(function (global) {
  'use strict';

  const SIGMA_SB = 5.670374419e-8; // Stefan-Boltzmann constant [W/(m^2·K^4)]
  const KELVIN_OFFSET = 273.15;

  // Engineering reference thresholds for low/mid-temp soak anneal radial uniformity
  // 文獻／工程可調參數：工程參考閾值（非實測機台規範）
  const UNIFORMITY_THRESHOLDS_C = {
    lowMaxDeltaTC: 3.0,   // ΔT < 3.0 °C: 優異 (low)
    warnMaxDeltaTC: 8.0   // 3.0–8.0 °C: 注意 (warn); > 8.0 °C: 偏大 (high)
  };

  // Default Pyra thermal & dual-zone heater parameters (文獻／工程可調參數，非實測機台尺寸)
  const DEFAULT_CONFIG = {
    waferDiaMm: 300.0,
    waferThickM: 0.775e-3,             // 標準 300 mm 矽晶圓厚度 [m]
    rhoSi: 2329.0,                     // 單晶矽密度 [kg/m^3]
    nRadialCells: 15,                  // 15 個等寬同心環狀控制體積 (Δr = 10 mm; r_center = 5, 15, ..., 75, ..., 145 mm)

    // Dual-zone ceramic pedestal geometry (文獻／工程可調參數，非實測機台尺寸)
    innerZoneRadMm: 95.0,              // 內區加熱線圈半徑 (r = 0–95 mm)
    outerZoneRadMm: 155.0,             // 外區加熱線圈外半徑 (r = 95–155 mm)
    pedestalInnerCapJK: 2400.0,        // 工程可調參數：內區陶瓷加熱盤等效熱容 [J/K]
    pedestalOuterCapJK: 3600.0,        // 工程可調參數：外區陶瓷加熱盤等效熱容 [J/K]
    pedestalInterZoneCondWK: 6.5,      // 工程可調參數：內外區陶瓷盤徑向耦合熱導 [W/K]
    pedestalInnerMaxPowerW: 4200.0,    // 工程可調參數：內區電阻加熱器滿載功率 [W]
    pedestalOuterMaxPowerW: 6200.0,    // 工程可調參數：外區電阻加熱器滿載功率 [W]
    pedestalInnerStemLossWK: 2.1,      // 工程可調參數：內區經中心支撐軸向下散熱熱導 [W/K]
    pedestalOuterLossWK: 4.4,          // 工程可調參數：外區側壁與底部輻射／結構散熱熱導 [W/K]
    heaterLagTauSec: 0.85,             // 工程可調參數：電阻加熱線圈一階熱響應時間常數 [s]

    // Operating temperatures & control mode
    controlMode: 'pid',                // 'pid' (雙區閉迴路溫控) | 'fixed' (固定晶圓溫度)
    targetTempC: 350.0,                // 目標製程溫度 (100–550 °C)
    initialTempC: 350.0,               // 初始溫度 [°C]
    showerheadTempC: 80.0,             // 頂部 Matte Showerhead 面板溫度 [°C]
    gasTempC: 60.0,                    // 進氣平均溫度 [°C]
    baseTempC: 45.0,                   // 腔體水冷底座溫度 [°C]

    // Vacuum Chuck backside conduction coupling (文獻／工程可調參數)
    chuckVacClamped: true,             // true: Chuck Vac ON (Clamped); false: Chuck Vac OFF (Released, Lift Pins 頂起)
    chuckClampedCondWm2K: 1200.0,      // 工程可調參數：真空吸附時晶圓背面接觸熱導 h_c [W/(m^2·K)]
    chuckReleasedCondWm2K: 18.0,       // 工程可調參數：頂針頂起釋放真空後氣隙等效導熱 [W/(m^2·K)]

    // Radiation & effective chamber-wall edge radiative exchange (文獻／工程可調參數)
    waferEmissivity: 0.65,             // 工程可調參數：晶圓表面放射率
    showerheadEmissivity: 0.82,        // 工程可調參數：Matte Showerhead 表面放射率
    emissiveLinerShieldFactor: 0.38,   // 工程可調參數：晶圓外緣對腔壁有效輻射邊界折減係數（保留原參數鍵名與數值，不代表實機有立板）
    hConvFallbackWm2K: 32.0,           // 工程可調參數：未耦合 CFD 時之 Showerhead 預設對流熱傳係數 [W/(m^2·K)]

    // Dual-zone independent PI feedback gains (文獻／工程可調參數)
    kpInner: 0.045,                    // 內區比例增益 [power_frac / K]
    kiInner: 0.0085,                   // 內區積分增益 [power_frac / (K·s)]
    kpOuter: 0.052,                    // 外區比例增益 [power_frac / K]
    kiOuter: 0.0095,                   // 外區積分增益 [power_frac / (K·s)]
    maxSubDtSec: 0.05                  // 內部子步進最大時間步長 [s]
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function siliconCp(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconCp === 'function') {
      return global.RTPThermalModel.siliconCp(clamp(tempK, 250.0, 1200.0));
    }
    const T = clamp(tempK, 250.0, 1200.0);
    return clamp(813.0 + 0.145 * T - (1.30e7 / (T * T)), 650.0, 1060.0);
  }

  function siliconK(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconK === 'function') {
      return global.RTPThermalModel.siliconK(clamp(tempK, 250.0, 1200.0));
    }
    const T = clamp(tempK, 250.0, 1200.0);
    return clamp(148.0 * Math.pow(300.0 / T, 1.30), 18.0, 180.0);
  }

  function classifyUniformityRisk(deltaTC) {
    const dt = Number.isFinite(deltaTC) ? Math.max(0, deltaTC) : 0;
    if (dt > UNIFORMITY_THRESHOLDS_C.warnMaxDeltaTC) {
      return { level: 'high', label: '偏大', deltaTC: dt, thresholdsC: UNIFORMITY_THRESHOLDS_C };
    }
    if (dt > UNIFORMITY_THRESHOLDS_C.lowMaxDeltaTC) {
      return { level: 'warn', label: '注意', deltaTC: dt, thresholdsC: UNIFORMITY_THRESHOLDS_C };
    }
    return { level: 'low', label: '均勻', deltaTC: dt, thresholdsC: UNIFORMITY_THRESHOLDS_C };
  }

  /**
   * Solve tridiagonal system A * x = rhs using Thomas algorithm (diagonally dominant M-matrix).
   */
  function solveTridiagonal(lower, diag, upper, rhs, out, cPrime, dPrime, n) {
    let denom = diag[0];
    if (Math.abs(denom) < 1e-30) denom = 1e-30;
    cPrime[0] = upper[0] / denom;
    dPrime[0] = rhs[0] / denom;

    for (let i = 1; i < n; i++) {
      denom = diag[i] - lower[i] * cPrime[i - 1];
      if (Math.abs(denom) < 1e-30) denom = 1e-30;
      cPrime[i] = i < n - 1 ? (upper[i] / denom) : 0.0;
      dPrime[i] = (rhs[i] - lower[i] * dPrime[i - 1]) / denom;
    }

    out[n - 1] = dPrime[n - 1];
    for (let i = n - 2; i >= 0; i--) {
      out[i] = dPrime[i] - cPrime[i] * out[i + 1];
    }
  }

  class PyraThermalModel {
    constructor(options) {
      this.cfg = Object.assign({}, DEFAULT_CONFIG, options || {});
      this.controlMode = this.cfg.controlMode === 'fixed' ? 'fixed' : 'pid';
      this.targetTempC = clamp(this.cfg.targetTempC, 100.0, 550.0);
      this.showerheadTempC = clamp(this.cfg.showerheadTempC, 30.0, 200.0);
      this.gasTempC = clamp(this.cfg.gasTempC, 25.0, 200.0);
      this.baseTempC = clamp(this.cfg.baseTempC, 20.0, 120.0);
      this.chuckVacClamped = this.cfg.chuckVacClamped !== false;

      // Build 1D axisymmetric radial finite-volume mesh (r = 0 .. waferRadMm)
      this.N = Math.max(7, Math.round(this.cfg.nRadialCells || 15));
      this.waferRadMm = (this.cfg.waferDiaMm || 300.0) * 0.5;
      this.innerZoneRadMm = clamp(this.cfg.innerZoneRadMm || 95.0, 30.0, this.waferRadMm - 20.0);
      this.outerZoneRadMm = clamp(this.cfg.outerZoneRadMm || 155.0, this.waferRadMm, 180.0);
      this.drMm = this.waferRadMm / this.N;
      this.drM = this.drMm * 1e-3;

      this.radiiMm = new Float64Array(this.N);
      this.rInM = new Float64Array(this.N);
      this.rOutM = new Float64Array(this.N);
      this.areaM2 = new Float64Array(this.N);
      this.innerWeight = new Float64Array(this.N); // Fraction of cell coupled to Inner Heater Zone (0..1)
      this.edgeViewWeight = new Float64Array(this.N); // Radial edge radiative exposure factor (0..1)

      let totArea = 0;
      for (let i = 0; i < this.N; i++) {
        const r0Mm = i * this.drMm;
        const r1Mm = (i + 1) * this.drMm;
        const rMidMm = 0.5 * (r0Mm + r1Mm);
        this.radiiMm[i] = rMidMm;
        this.rInM[i] = r0Mm * 1e-3;
        this.rOutM[i] = r1Mm * 1e-3;
        this.areaM2[i] = Math.PI * (this.rOutM[i] * this.rOutM[i] - this.rInM[i] * this.rInM[i]);
        totArea += this.areaM2[i];

        // Exact fractional overlap with Inner Zone [0, innerZoneRadMm]
        if (r1Mm <= this.innerZoneRadMm) {
          this.innerWeight[i] = 1.0;
        } else if (r0Mm >= this.innerZoneRadMm) {
          this.innerWeight[i] = 0.0;
        } else {
          this.innerWeight[i] = clamp((this.innerZoneRadMm - r0Mm) / Math.max(1e-6, r1Mm - r0Mm), 0.0, 1.0);
        }

        // Edge view factor rises near outer wafer perimeter (r > 110 mm) facing surrounding chamber wall
        const rFrac = rMidMm / Math.max(1.0, this.waferRadMm);
        this.edgeViewWeight[i] = rFrac > 0.72 ? Math.pow((rFrac - 0.72) / 0.28, 1.6) : 0.0;
      }
      this.totalWaferAreaM2 = totArea;

      // Key radial probe indices: Center (~5 mm), Mid-ring (~75 mm), Edge (~145 mm)
      this.idxCenter = 0;
      this.idxMid = this._findClosestIndex(75.0);
      this.idxEdge = this._findClosestIndex(145.0);

      // State arrays & Thomas scratch buffers
      this.waferTempK = new Float64Array(this.N);
      this._TNext = new Float64Array(this.N);
      this._lower = new Float64Array(this.N);
      this._diag = new Float64Array(this.N);
      this._upper = new Float64Array(this.N);
      this._rhs = new Float64Array(this.N);
      this._cPrime = new Float64Array(this.N);
      this._dPrime = new Float64Array(this.N);
      this._convFluxWm2 = new Float64Array(this.N);

      this.simTime = 0.0;
      this.pedestalInnerTempK = this.targetTempC + KELVIN_OFFSET;
      this.pedestalOuterTempK = this.targetTempC + KELVIN_OFFSET;
      this.linerInnerTempK = 350.0;
      this.linerOuterTempK = 320.0;
      this.innerPowerFrac = 0.25;
      this.outerPowerFrac = 0.38;
      this.innerCmdFrac = 0.25;
      this.outerCmdFrac = 0.38;
      this.innerIntegral = 0.0;
      this.outerIntegral = 0.0;

      this.reset(this.cfg.initialTempC !== undefined ? this.cfg.initialTempC : this.targetTempC);
    }

    _findClosestIndex(rTargetMm) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < this.N; i++) {
        const d = Math.abs(this.radiiMm[i] - rTargetMm);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    /**
     * Compute steady-state radiative + convective heat loss estimate for feedforward initialization.
     */
    _estimateEquilibriumState(tempC) {
      const T = clamp(tempC, 100.0, 550.0) + KELVIN_OFFSET;
      const Tsh = this.showerheadTempC + KELVIN_OFFSET;
      const Tbase = this.baseTempC + KELVIN_OFFSET;
      const Tgas = this.gasTempC + KELVIN_OFFSET;
      const epsW = this.cfg.waferEmissivity || 0.65;
      const epsSh = this.cfg.showerheadEmissivity || 0.82;
      const epsEffSh = 1.0 / (1.0 / epsW + 1.0 / epsSh - 1.0);
      const shield = this.cfg.emissiveLinerShieldFactor || 0.38;
      const hConv = this.cfg.hConvFallbackWm2K || 32.0;

      const qRadSh = epsEffSh * SIGMA_SB * Math.max(0.0, Math.pow(T, 4) - Math.pow(Tsh, 4));
      const qConvIn = hConv * Math.max(0.0, T - Tgas);
      const qConvOut = hConv * 1.15 * Math.max(0.0, T - Tgas);

      let aIn = 0;
      let aOut = 0;
      for (let i = 0; i < this.N; i++) {
        aIn += this.areaM2[i] * this.innerWeight[i];
        aOut += this.areaM2[i] * (1.0 - this.innerWeight[i]);
      }

      const hChuck = this.chuckVacClamped
        ? (this.cfg.chuckClampedCondWm2K || 1200.0)
        : (this.cfg.chuckReleasedCondWm2K || 18.0);
      const qInFlux = qRadSh + qConvIn;
      const qOutFlux = qRadSh * (1.0 + 0.35 * shield) + qConvOut;

      const pedInK = T + (this.chuckVacClamped ? (qInFlux / Math.max(50.0, hChuck)) : 4.0);
      const pedOutK = T + (this.chuckVacClamped ? (qOutFlux / Math.max(50.0, hChuck)) : 6.0);

      const pInW = qInFlux * aIn + (this.cfg.pedestalInnerStemLossWK || 2.1) * Math.max(0.0, pedInK - Tbase);
      const pOutW = qOutFlux * aOut + (this.cfg.pedestalOuterLossWK || 4.4) * Math.max(0.0, pedOutK - Tbase);

      const innerFrac = clamp(pInW / Math.max(100.0, this.cfg.pedestalInnerMaxPowerW || 4200.0), 0.02, 0.95);
      const outerFrac = clamp(pOutW / Math.max(100.0, this.cfg.pedestalOuterMaxPowerW || 6200.0), 0.03, 0.95);

      return { pedInK, pedOutK, innerFrac, outerFrac, qInFlux, qOutFlux };
    }

    setTargetTemp(tempC) {
      if (typeof tempC === 'number' && Number.isFinite(tempC)) {
        this.targetTempC = clamp(tempC, 100.0, 550.0);
      }
      return this.getState();
    }

    setControlMode(mode) {
      this.controlMode = mode === 'fixed' ? 'fixed' : 'pid';
      return this.getState();
    }

    setChuckVacClamped(clamped) {
      this.chuckVacClamped = !!clamped;
      return this.getState();
    }

    setParams(opts) {
      if (!opts || typeof opts !== 'object') return this.getState();
      if (typeof opts.targetTempC === 'number' && Number.isFinite(opts.targetTempC)) {
        this.targetTempC = clamp(opts.targetTempC, 100.0, 550.0);
      }
      if (typeof opts.showerheadTempC === 'number' && Number.isFinite(opts.showerheadTempC)) {
        this.showerheadTempC = clamp(opts.showerheadTempC, 30.0, 200.0);
      }
      if (typeof opts.envTempC === 'number' && Number.isFinite(opts.envTempC)) {
        this.showerheadTempC = clamp(opts.envTempC, 30.0, 200.0);
      }
      if (typeof opts.gasTempC === 'number' && Number.isFinite(opts.gasTempC)) {
        this.gasTempC = clamp(opts.gasTempC, 25.0, 200.0);
      }
      if (typeof opts.chuckVacClamped === 'boolean') {
        this.chuckVacClamped = opts.chuckVacClamped;
      }
      if (typeof opts.controlMode === 'string') {
        this.controlMode = opts.controlMode === 'fixed' ? 'fixed' : 'pid';
      }
      return this.getState();
    }

    /**
     * Reset wafer and dual-zone ceramic pedestal to a physically consistent quasi-steady thermal state.
     */
    reset(targetTempC, initialTempC) {
      if (typeof targetTempC === 'number' && Number.isFinite(targetTempC)) {
        this.targetTempC = clamp(targetTempC, 100.0, 550.0);
      }
      const initC = (typeof initialTempC === 'number' && Number.isFinite(initialTempC))
        ? clamp(initialTempC, 50.0, 550.0)
        : this.targetTempC;
      const initK = initC + KELVIN_OFFSET;

      this.simTime = 0.0;
      const eq = this._estimateEquilibriumState(initC);
      this.pedestalInnerTempK = eq.pedInK;
      this.pedestalOuterTempK = eq.pedOutK;
      this.innerPowerFrac = eq.innerFrac;
      this.outerPowerFrac = eq.outerFrac;
      this.innerCmdFrac = eq.innerFrac;
      this.outerCmdFrac = eq.outerFrac;
      this.innerIntegral = 0.0;
      this.outerIntegral = 0.0;

      // Effective surrounding chamber-wall radiative boundary nodes equilibrate between wafer/pedestal and cooled wall
      const Tbase = this.baseTempC + KELVIN_OFFSET;
      this.linerInnerTempK = Tbase + 0.58 * Math.max(0.0, initK - Tbase);
      this.linerOuterTempK = Tbase + 0.28 * Math.max(0.0, initK - Tbase);

      // Gentle realistic initial radial profile (sub-degree center-to-edge drop under steady soak)
      const baseDropC = clamp(0.4 + 0.0025 * Math.max(0.0, initC - 100.0), 0.3, 1.6);
      for (let i = 0; i < this.N; i++) {
        const rf = this.radiiMm[i] / Math.max(1.0, this.waferRadMm);
        this.waferTempK[i] = initK - baseDropC * rf * rf + 0.35 * baseDropC;
      }
      this._convFluxWm2.fill(0.0);
      return this.getState();
    }

    /**
     * Advance coupled 1D radial wafer conduction + dual-zone resistive ceramic pedestal + PI feedback by dt [s].
     * @param {number} dt - Physical time increment [s]
     * @param {Object} [cfdInput] - Optional CFD coupling { innerConvFluxWm2, outerConvFluxWm2, radialConvFluxWm2, gasTempC, showerheadTempC, chuckVacClamped }
     */
    step(dt, cfdInput) {
      const safeDt = (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) ? dt : 0.0;
      if (cfdInput && typeof cfdInput === 'object') {
        if (typeof cfdInput.chuckVacClamped === 'boolean') {
          this.chuckVacClamped = cfdInput.chuckVacClamped;
        }
        if (typeof cfdInput.showerheadTempC === 'number' && Number.isFinite(cfdInput.showerheadTempC)) {
          this.showerheadTempC = clamp(cfdInput.showerheadTempC, 30.0, 200.0);
        }
        if (typeof cfdInput.gasTempC === 'number' && Number.isFinite(cfdInput.gasTempC)) {
          this.gasTempC = clamp(cfdInput.gasTempC, 25.0, 250.0);
        }
      }
      if (safeDt <= 0) return this.getState();

      const maxSub = this.cfg.maxSubDtSec || 0.05;
      const nSub = Math.max(1, Math.min(20, Math.ceil(safeDt / maxSub)));
      const subDt = safeDt / nSub;

      for (let s = 0; s < nSub; s++) {
        this._stepSub(subDt, cfdInput);
      }
      this.simTime += safeDt;
      return this.getState();
    }

    _stepSub(dt, cfdInput) {
      const N = this.N;
      const T = this.waferTempK;
      const TNext = this._TNext;
      const hw = this.cfg.waferThickM || 0.775e-3;
      const rhoSi = this.cfg.rhoSi || 2329.0;
      const TtargetK = this.targetTempC + KELVIN_OFFSET;
      const TshK = this.showerheadTempC + KELVIN_OFFSET;
      const TbaseK = this.baseTempC + KELVIN_OFFSET;
      const TgasK = this.gasTempC + KELVIN_OFFSET;

      if (this.controlMode === 'fixed') {
        const eq = this._estimateEquilibriumState(this.targetTempC);
        this.pedestalInnerTempK = eq.pedInK;
        this.pedestalOuterTempK = eq.pedOutK;
        this.innerPowerFrac = eq.innerFrac;
        this.outerPowerFrac = eq.outerFrac;
        for (let i = 0; i < N; i++) {
          T[i] = TtargetK;
        }
        this.linerInnerTempK = TbaseK + 0.58 * Math.max(0.0, TtargetK - TbaseK);
        this.linerOuterTempK = TbaseK + 0.28 * Math.max(0.0, TtargetK - TbaseK);
        return;
      }

      // Update effective chamber-wall radiative boundary temperatures (smooth relaxation between wafer/pedestal & cooled wall)
      const TedgeNow = T[this.idxEdge];
      const linerInTarget = TbaseK + 0.58 * Math.max(0.0, 0.5 * (TedgeNow + this.pedestalOuterTempK) - TbaseK);
      const linerOutTarget = TbaseK + 0.28 * Math.max(0.0, linerInTarget - TbaseK);
      const linerAlpha = Math.min(1.0, dt / 4.0);
      this.linerInnerTempK += linerAlpha * (linerInTarget - this.linerInnerTempK);
      this.linerOuterTempK += linerAlpha * (linerOutTarget - this.linerOuterTempK);

      // Compute effective radiative exchange coefficients
      const epsW = this.cfg.waferEmissivity || 0.65;
      const epsSh = this.cfg.showerheadEmissivity || 0.82;
      const epsEffSh = 1.0 / (1.0 / epsW + 1.0 / epsSh - 1.0);
      const shield = this.cfg.emissiveLinerShieldFactor || 0.38;
      const hConvFallback = this.cfg.hConvFallbackWm2K || 32.0;

      // Vacuum Chuck backside thermal contact conductance
      const hChuck = this.chuckVacClamped
        ? (this.cfg.chuckClampedCondWm2K || 1200.0)
        : (this.cfg.chuckReleasedCondWm2K || 18.0);

      // Build radial convective heat flux array from CFD input or fallback correlation
      const hasRadialCfd = !!(cfdInput && Array.isArray(cfdInput.radialConvFluxWm2) && cfdInput.radialConvFluxWm2.length === N);
      const hasZoneCfd = !!(cfdInput && Number.isFinite(cfdInput.innerConvFluxWm2) && Number.isFinite(cfdInput.outerConvFluxWm2));

      // Assemble strictly diagonally dominant tridiagonal Backward Euler system for 1D radial wafer conduction
      const lower = this._lower;
      const diag = this._diag;
      const upper = this._upper;
      const rhs = this._rhs;

      for (let i = 0; i < N; i++) {
        const Ti = clamp(T[i], 250.0, 1200.0);
        const Ai = this.areaM2[i];
        const cap = (rhoSi * siliconCp(Ti) * hw * Ai) / dt;

        // Cylindrical radial conduction conductances G_{i-1/2} and G_{i+1/2} [W/K]
        let gIn = 0.0;
        let gOut = 0.0;
        if (i > 0) {
          const kFace = 0.5 * (siliconK(T[i - 1]) + siliconK(Ti));
          gIn = (2.0 * Math.PI * this.rInM[i] * hw * kFace) / this.drM;
        }
        if (i < N - 1) {
          const kFace = 0.5 * (siliconK(Ti) + siliconK(T[i + 1]));
          gOut = (2.0 * Math.PI * this.rOutM[i] * hw * kFace) / this.drM;
        }

        // Backside coupling to Inner & Outer resistive heater zones
        const wIn = this.innerWeight[i];
        const wOut = 1.0 - wIn;
        const gChuckIn = hChuck * Ai * wIn;
        const gChuckOut = hChuck * Ai * wOut;

        // Linearized radiative heat transfer to Matte Showerhead + effective chamber-wall edge radiative exchange
        const hRadSh = epsEffSh * SIGMA_SB * (Ti + TshK) * (Ti * Ti + TshK * TshK);
        const hRadLiner = (epsW * shield * this.edgeViewWeight[i]) * SIGMA_SB *
          (Ti + this.linerInnerTempK) * (Ti * Ti + this.linerInnerTempK * this.linerInnerTempK);

        // Showerhead impinging gas convection
        let qConvWm2;
        let hConvLin = 0.0;
        if (hasRadialCfd && Number.isFinite(cfdInput.radialConvFluxWm2[i])) {
          qConvWm2 = clamp(cfdInput.radialConvFluxWm2[i], -8000.0, 35000.0);
        } else if (hasZoneCfd) {
          const qz = wIn * cfdInput.innerConvFluxWm2 + wOut * cfdInput.outerConvFluxWm2;
          qConvWm2 = clamp(qz, -8000.0, 35000.0);
        } else {
          const rf = this.radiiMm[i] / Math.max(1.0, this.waferRadMm);
          // Slight stagnation-to-perimeter convection variation under impinging showerhead
          hConvLin = hConvFallback * (0.94 + 0.22 * rf * rf);
          qConvWm2 = hConvLin * (Ti - TgasK);
        }
        this._convFluxWm2[i] = qConvWm2;

        lower[i] = i > 0 ? -gIn : 0.0;
        upper[i] = i < N - 1 ? -gOut : 0.0;

        let dVal = cap + gIn + gOut + gChuckIn + gChuckOut + (hRadSh + hRadLiner) * Ai;
        let rVal = cap * Ti + gChuckIn * this.pedestalInnerTempK + gChuckOut * this.pedestalOuterTempK +
                   hRadSh * Ai * TshK + hRadLiner * Ai * this.linerInnerTempK;

        if (hConvLin > 0) {
          dVal += hConvLin * Ai;
          rVal += hConvLin * Ai * TgasK;
        } else {
          // Treat CFD convective cooling implicitly when positive to preserve positivity
          if (qConvWm2 >= 0) {
            const hEq = qConvWm2 / Math.max(10.0, Ti - TgasK);
            dVal += hEq * Ai;
            rVal += hEq * Ai * TgasK;
          } else {
            rVal -= qConvWm2 * Ai;
          }
        }

        diag[i] = dVal;
        rhs[i] = rVal;
      }

      solveTridiagonal(lower, diag, upper, rhs, TNext, this._cPrime, this._dPrime, N);

      // Compute heat transfer from pedestal zones into wafer & area-weighted zone wafer temperatures
      let qPedInToWaferW = 0.0;
      let qPedOutToWaferW = 0.0;
      let tInSum = 0.0;
      let aInSum = 0.0;
      let tOutSum = 0.0;
      let aOutSum = 0.0;

      for (let i = 0; i < N; i++) {
        const tNew = clamp(TNext[i], 250.0, 1200.0);
        T[i] = tNew;
        const Ai = this.areaM2[i];
        const wIn = this.innerWeight[i];
        const wOut = 1.0 - wIn;
        qPedInToWaferW += hChuck * Ai * wIn * (this.pedestalInnerTempK - tNew);
        qPedOutToWaferW += hChuck * Ai * wOut * (this.pedestalOuterTempK - tNew);
        tInSum += tNew * Ai * wIn;
        aInSum += Ai * wIn;
        tOutSum += tNew * Ai * wOut;
        aOutSum += Ai * wOut;
      }

      const tWaferInnerK = aInSum > 1e-9 ? (tInSum / aInSum) : T[0];
      const tWaferOuterK = aOutSum > 1e-9 ? (tOutSum / aOutSum) : T[N - 1];

      // Dual-zone independent closed-loop PI feedback controllers:
      //   When clamped, tracks wafer zone temperature; when pins are raised (unclamped),
      //   pedestal thermocouples hold the pedestal itself at targetTempC ready for the next wafer!
      const eq = this._estimateEquilibriumState(this.targetTempC);
      const errIn = this.chuckVacClamped ? (TtargetK - tWaferInnerK) : (TtargetK - this.pedestalInnerTempK);
      const errOut = this.chuckVacClamped ? (TtargetK - tWaferOuterK) : (TtargetK - this.pedestalOuterTempK);

      const kpIn = this.cfg.kpInner || 0.045;
      const kiIn = this.cfg.kiInner || 0.0085;
      const kpOut = this.cfg.kpOuter || 0.052;
      const kiOut = this.cfg.kiOuter || 0.0095;

      // Conditional integration anti-windup
      const rawIn = eq.innerFrac + kpIn * errIn + this.innerIntegral;
      if ((rawIn > 0.0 && rawIn < 1.0) || (rawIn <= 0.0 && errIn > 0) || (rawIn >= 1.0 && errIn < 0)) {
        this.innerIntegral = clamp(this.innerIntegral + kiIn * errIn * dt, -0.45, 0.55);
      }
      const rawOut = eq.outerFrac + kpOut * errOut + this.outerIntegral;
      if ((rawOut > 0.0 && rawOut < 1.0) || (rawOut <= 0.0 && errOut > 0) || (rawOut >= 1.0 && errOut < 0)) {
        this.outerIntegral = clamp(this.outerIntegral + kiOut * errOut * dt, -0.45, 0.55);
      }

      this.innerCmdFrac = clamp(eq.innerFrac + kpIn * errIn + this.innerIntegral, 0.0, 1.0);
      this.outerCmdFrac = clamp(eq.outerFrac + kpOut * errOut + this.outerIntegral, 0.0, 1.0);

      // First-order resistive heater coil lag
      const tauH = Math.max(0.1, this.cfg.heaterLagTauSec || 0.85);
      const alphaH = 1.0 - Math.exp(-dt / tauH);
      this.innerPowerFrac = clamp(this.innerPowerFrac + alphaH * (this.innerCmdFrac - this.innerPowerFrac), 0.0, 1.0);
      this.outerPowerFrac = clamp(this.outerPowerFrac + alphaH * (this.outerCmdFrac - this.outerPowerFrac), 0.0, 1.0);

      // Coupled 2x2 implicit update for Inner & Outer Ceramic Pedestal temperatures (unconditionally stable)
      const cIn = this.cfg.pedestalInnerCapJK || 2400.0;
      const cOut = this.cfg.pedestalOuterCapJK || 3600.0;
      const gIO = this.cfg.pedestalInterZoneCondWK || 6.5;
      const gLossIn = this.cfg.pedestalInnerStemLossWK || 2.1;
      const gLossOut = this.cfg.pedestalOuterLossWK || 4.4;
      const qHeaterInW = this.innerPowerFrac * (this.cfg.pedestalInnerMaxPowerW || 4200.0);
      const qHeaterOutW = this.outerPowerFrac * (this.cfg.pedestalOuterMaxPowerW || 6200.0);

      const a11 = cIn / dt + gIO + gLossIn;
      const a12 = -gIO;
      const a21 = -gIO;
      const a22 = cOut / dt + gIO + gLossOut;
      const b1 = (cIn / dt) * this.pedestalInnerTempK + qHeaterInW - qPedInToWaferW + gLossIn * TbaseK;
      const b2 = (cOut / dt) * this.pedestalOuterTempK + qHeaterOutW - qPedOutToWaferW + gLossOut * TbaseK;
      const det = a11 * a22 - a12 * a21;
      if (Math.abs(det) > 1e-12) {
        const pInNext = (b1 * a22 - a12 * b2) / det;
        const pOutNext = (a11 * b2 - b1 * a21) / det;
        this.pedestalInnerTempK = clamp(pInNext, 280.0, 950.0);
        this.pedestalOuterTempK = clamp(pOutNext, 280.0, 950.0);
      }
    }

    /**
     * Sample continuous wafer surface temperature [°C] at radial distance rAbsMm (0..150 mm)
     * via piecewise linear interpolation across the 15 annular finite-volume rings.
     */
    sampleWaferTempC(rAbsMm) {
      const r = clamp(Math.abs(Number(rAbsMm) || 0), 0.0, this.waferRadMm);
      const N = this.N;
      if (r <= this.radiiMm[0]) return this.waferTempK[0] - KELVIN_OFFSET;
      if (r >= this.radiiMm[N - 1]) return this.waferTempK[N - 1] - KELVIN_OFFSET;
      for (let i = 0; i < N - 1; i++) {
        if (r >= this.radiiMm[i] && r <= this.radiiMm[i + 1]) {
          const f = (r - this.radiiMm[i]) / Math.max(1e-6, this.radiiMm[i + 1] - this.radiiMm[i]);
          return (this.waferTempK[i] * (1.0 - f) + this.waferTempK[i + 1] * f) - KELVIN_OFFSET;
        }
      }
      return this.waferTempK[N - 1] - KELVIN_OFFSET;
    }

    /**
     * Return full telemetry snapshot for UI, CFD coupling, and Node verification.
     */
    getState() {
      const N = this.N;
      const profileC = new Array(N);
      const radiiArr = new Array(N);
      let minC = Infinity;
      let maxC = -Infinity;
      let weightedSum = 0.0;

      for (let i = 0; i < N; i++) {
        const tc = this.waferTempK[i] - KELVIN_OFFSET;
        profileC[i] = tc;
        radiiArr[i] = this.radiiMm[i];
        if (tc < minC) minC = tc;
        if (tc > maxC) maxC = tc;
        weightedSum += tc * this.areaM2[i];
      }

      const waferMeanTempC = this.totalWaferAreaM2 > 1e-12 ? (weightedSum / this.totalWaferAreaM2) : this.targetTempC;
      const waferCenterTempC = profileC[this.idxCenter];
      const waferMidTempC = profileC[this.idxMid];
      const waferEdgeTempC = profileC[this.idxEdge];
      const radialDeltaTC = Math.max(0.0, maxC - minC);
      const activeHc = this.chuckVacClamped
        ? (this.cfg.chuckClampedCondWm2K || 1200.0)
        : (this.cfg.chuckReleasedCondWm2K || 18.0);

      return {
        simTime: this.simTime,
        controlMode: this.controlMode,
        targetTempC: this.targetTempC,
        waferCenterTempC,
        waferMidTempC,
        waferEdgeTempC,
        waferMeanTempC,
        waferMinTempC: minC,
        waferMaxTempC: maxC,
        radialDeltaTC,
        innerPowerPct: this.innerPowerFrac * 100.0,
        outerPowerPct: this.outerPowerFrac * 100.0,
        pedestalInnerTempC: this.pedestalInnerTempK - KELVIN_OFFSET,
        pedestalOuterTempC: this.pedestalOuterTempK - KELVIN_OFFSET,
        linerInnerTempC: this.linerInnerTempK - KELVIN_OFFSET,
        linerOuterTempC: this.linerOuterTempK - KELVIN_OFFSET,
        showerheadTempC: this.showerheadTempC,
        chuckVacClamped: !!this.chuckVacClamped,
        chuckVacStatusLabel: this.chuckVacClamped ? 'Chuck Vac: ON (Clamped)' : 'Chuck Vac: OFF (Released)',
        chuckContactConductanceWm2K: activeHc,
        innerZoneRadMm: this.innerZoneRadMm,
        outerZoneRadMm: this.outerZoneRadMm,
        radiiMm: radiiArr,
        waferTempProfileC: profileC,
        uniformityRisk: classifyUniformityRisk(radialDeltaTC)
      };
    }
  }

  PyraThermalModel.DEFAULT_CONFIG = DEFAULT_CONFIG;
  PyraThermalModel.UNIFORMITY_THRESHOLDS_C = UNIFORMITY_THRESHOLDS_C;
  PyraThermalModel.siliconCp = siliconCp;
  PyraThermalModel.siliconK = siliconK;
  PyraThermalModel.classifyUniformityRisk = classifyUniformityRisk;

  global.PyraThermalModel = PyraThermalModel;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PyraThermalModel;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
