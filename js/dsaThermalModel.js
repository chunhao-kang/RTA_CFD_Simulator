/**
 * 1D Depth-Resolved Millisecond Laser Thermal Conduction Model
 * for AMAT Vantage® Astra™ DSA (Dynamic Surface Anneal) 300 mm Chamber.
 *
 * Physical Model:
 *   - Solves 1D transient heat conduction through a 775 µm crystalline silicon wafer:
 *       rho_Si * cp(T) * dT/dt = d/dz ( k_Si(T) * dT/dz )
 *   - Non-uniform finite-volume depth grid (0–775 µm):
 *       * High-resolution surface layer 0–150 µm (46 cells, Δz starting at ~1.0 µm)
 *       * Smoothly stretched bulk substrate 150–775 µm (26 cells)
 *       * Bottom boundary (z = 775 µm): Heated Vacuum Chuck uniform backside thermal contact
 *         boundary (Robin/convective-contact coupling h_c with T_preheat; engineering parameter)
 *   - Unconditionally stable Implicit Backward Euler solver with exact harmonic interface
 *     conductance and Thomas tridiagonal elimination (strict M-matrix, zero NaN risk).
 *   - Temperature-dependent crystalline silicon properties cp(T), k_Si(T), rho_Si = 2329 kg/m^3
 *     consistent with RTPThermalModel (Desai 1986 / Glassbrenner & Slack 1964).
 *   - Tracks real-time multi-pass serpentine Raster Scan position (scanXMm, scanZMm, passIndex)
 *     across a 300 mm wafer for coupled 2D CFD thermal-plume and top-down wake rendering.
 *
 * 注意：所有標註「文獻／工程可調參數」之細部尺寸與校準常數均為工程代表值，非特定實機量測常數。
 */
(function (global) {
  'use strict';

  const SIGMA_SB = 5.670374419e-8;   // Stefan-Boltzmann constant [W/(m^2·K^4)]
  const KELVIN_OFFSET = 273.15;
  const SI_MELT_TEMP_C = 1414.0;     // Crystalline silicon melting point [°C]

  // Engineering reference thresholds for DSA millisecond thermal shock risk
  // 文獻／工程可調參數：工程參考閾值（非特定機台實測規範）
  const THERMAL_SHOCK_THRESHOLDS_C = {
    lowMaxPeakC: 1180.0,
    lowMaxJumpC: 750.0,
    warnMaxPeakC: 1350.0,
    warnMaxJumpC: 950.0
  };

  // Default DSA laser, heated chuck, and numerical parameters
  const DEFAULT_CONFIG = {
    waferDiaMm: 300.0,
    waferThickUm: 775.0,             // 標準 300 mm 矽晶圓厚度 [µm]
    surfaceFineEndUm: 150.0,         // 表層高解析深度區間上限 [µm]
    nSurfaceCells: 46,               // 0–150 µm 細網格數
    nBulkCells: 26,                  // 150–775 µm 底層網格數
    rhoSi: 2329.0,                   // 單晶矽密度 [kg/m^3]

    // Adjustable DSA process parameters
    preheatTempC: 350.0,             // Heated Vacuum Chuck 預熱溫度 (100–500 °C)
    laserPowerDensityKwCm2: 180.0,   // 線光束功率密度 (50–350 kW/cm²，參考 US7494272B2 例示 220 kW/cm²)
    scanSpeedMmS: 150.0,             // 掃描速度 (30–500 mm/s)
    beamWidthUm: 75.0,               // 線光束寬度 (30–200 µm，參考 US7494272B2 例示 66 µm)
    laserAbsorptance: 0.55,          // 文獻／工程可調參數：表層光學吸收率 (0.20–0.90)

    // Heated Vacuum Chuck backside clamping & uniform thermal contact parameters
    // 工程參數：真空吸附使 300 mm 晶圓背面緊密貼合 Heated Vacuum Chuck，建立高且均勻之背面熱接觸熱導 h_c
    vacuumChuckClamped: true,                 // 真空吸盤吸附狀態 (ON = Clamped / OFF = Unclamped)
    chuckContactConductanceWm2K: 8000.0,      // 工程參數：真空吸附狀態（Clamped）背面接觸熱導 h_c [W/(m^2·K)]
    chuckUnclampedConductanceWm2K: 600.0,     // 工程參數：未吸附狀態（Unclamped）氣隙背面接觸熱導 [W/(m^2·K)]
    chuckClampedUniformityPct: 99.5,          // 工程參數：真空吸附下背面熱接觸均勻度指標 [%]
    chuckUnclampedUniformityPct: 86.0,        // 工程參數：未吸附下背面熱接觸均勻度指標 [%]

    // Engineering-tunable optical & boundary coupling constants
    // 文獻／工程可調參數：光學系統傳輸損耗與 2D 掃描方向側向熱擴散（低 Peclet 數）等效耦合係數，
    // 用於將 1D 純深度方程耦合至公開雷射功率密度（使 4 組 DSA 預設落於 ~850–1350 °C 物理區間）
    opticalCouplingFactor: 0.285,
    surfaceEmissivity: 0.65,         // 文獻／工程可調參數：表層輻射散熱放射率
    convectionCoeffWm2K: 35.0,       // 文獻／工程可調參數：常壓表面對流熱傳係數 [W/(m^2·K)]
    envTempC: 45.0,                  // 腔體上部環境／視窗溫度 [°C]

    // Raster scan geometry (300 mm wafer)
    beamLengthMm: 30.0,              // 文獻／工程可調參數：線光束長軸寬度 [mm]
    rasterPitchMm: 25.0,             // 文獻／工程可調參數：相鄰掃描道次步距 [mm]
    nTimeSteps: 220,                 // 脈衝時間離散步數
    pulseCenterDwells: 1.8,          // 脈衝中心時刻（以 dwell 倍數計）
    pulseTotalDwells: 6.0            // 脈衝模擬總時間窗（以 dwell 倍數計）
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /**
   * Temperature-dependent crystalline silicon specific heat cp(T) [J/(kg·K)].
   * Reuses RTPThermalModel.siliconCp when loaded; falls back to identical Shomate relation.
   */
  function siliconCp(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconCp === 'function') {
      return global.RTPThermalModel.siliconCp(clamp(tempK, 250.0, 1685.0));
    }
    const T = clamp(tempK, 250.0, 1685.0);
    return clamp(813.0 + 0.145 * T - (1.30e7 / (T * T)), 650.0, 1060.0);
  }

  /**
   * Temperature-dependent crystalline silicon thermal conductivity k_Si(T) [W/(m·K)].
   * Reuses RTPThermalModel.siliconK when loaded; falls back to identical Glassbrenner & Slack law.
   */
  function siliconK(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconK === 'function') {
      return global.RTPThermalModel.siliconK(clamp(tempK, 250.0, 1685.0));
    }
    const T = clamp(tempK, 250.0, 1685.0);
    return clamp(148.0 * Math.pow(300.0 / T, 1.30), 18.0, 180.0);
  }

  /**
   * Classify DSA millisecond thermal shock risk from jumpTempC (T_peak - T_preheat) and peakTempC.
   * 工程參考閾值：
   *   - 高風險 (high)：peakTempC > 1350°C（近矽熔點 1414°C）或 jumpTempC > 950°C
   *   - 中風險 (warn)：peakTempC > 1180°C 或 jumpTempC > 750°C
   *   - 低風險 (low)：其餘區間
   */
  function classifyThermalShockRisk(peakTempC, jumpTempC) {
    const pk = Number.isFinite(peakTempC) ? peakTempC : 0;
    const jp = Number.isFinite(jumpTempC) ? jumpTempC : 0;
    if (pk > THERMAL_SHOCK_THRESHOLDS_C.warnMaxPeakC || jp > THERMAL_SHOCK_THRESHOLDS_C.warnMaxJumpC) {
      return {
        level: 'high',
        label: pk >= SI_MELT_TEMP_C ? '高風險 (近熔點)' : '高風險',
        peakTempC: pk,
        jumpTempC: jp,
        thresholdsC: THERMAL_SHOCK_THRESHOLDS_C
      };
    }
    if (pk > THERMAL_SHOCK_THRESHOLDS_C.lowMaxPeakC || jp > THERMAL_SHOCK_THRESHOLDS_C.lowMaxJumpC) {
      return {
        level: 'warn',
        label: '中風險',
        peakTempC: pk,
        jumpTempC: jp,
        thresholdsC: THERMAL_SHOCK_THRESHOLDS_C
      };
    }
    return {
      level: 'low',
      label: '低風險',
      peakTempC: pk,
      jumpTempC: jp,
      thresholdsC: THERMAL_SHOCK_THRESHOLDS_C
    };
  }

  /**
   * Build non-uniform 1D finite-volume depth grid covering [0, waferThickUm]:
   *   - High-resolution geometrically stretched surface region [0, 150 µm]
   *   - Smoothly stretched bulk substrate [150, 775 µm]
   */
  function buildDepthGrid(waferThickUm, fineEndUm, nFine, nBulk) {
    const totalUm = Math.max(200.0, waferThickUm || 775.0);
    const splitUm = Math.min(totalUm * 0.5, Math.max(50.0, fineEndUm || 150.0));
    const n1 = Math.max(16, Math.round(nFine || 46));
    const n2 = Math.max(10, Math.round(nBulk || 26));
    const N = n1 + n2;

    const dzUm = new Float64Array(N);

    // Region 1: 0 .. splitUm (geometric stretch from ~1.0 µm at surface)
    const r1 = 1.045;
    let sum1 = 0;
    for (let i = 0; i < n1; i++) {
      dzUm[i] = Math.pow(r1, i);
      sum1 += dzUm[i];
    }
    const scale1 = splitUm / sum1;
    for (let i = 0; i < n1; i++) {
      dzUm[i] *= scale1;
    }

    // Region 2: splitUm .. totalUm (geometric stretch continuing smoothly from dzUm[n1 - 1])
    const bulkUm = totalUm - splitUm;
    const r2 = 1.095;
    let sum2 = 0;
    for (let i = 0; i < n2; i++) {
      dzUm[n1 + i] = Math.pow(r2, i);
      sum2 += dzUm[n1 + i];
    }
    const scale2 = bulkUm / sum2;
    for (let i = 0; i < n2; i++) {
      dzUm[n1 + i] *= scale2;
    }

    const facesUm = new Float64Array(N + 1);
    const zCenterUm = new Float64Array(N);
    const dzM = new Float64Array(N);
    facesUm[0] = 0.0;
    for (let i = 0; i < N; i++) {
      facesUm[i + 1] = facesUm[i] + dzUm[i];
      zCenterUm[i] = 0.5 * (facesUm[i] + facesUm[i + 1]);
      dzM[i] = dzUm[i] * 1e-6;
    }
    facesUm[N] = totalUm;

    return { N, dzUm, dzM, facesUm, zCenterUm, totalUm, splitUm };
  }

  /**
   * Solve tridiagonal linear system A * x = d via Thomas algorithm (in-place scratch arrays).
   * Guaranteed non-singular for diagonally dominant M-matrices produced by implicit heat conduction.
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

  /**
   * Interpolate depth z [µm] where peakDepthTempC crosses threshold targetTempC.
   */
  function findThermalDepthUm(depthUm, tempProfileC, targetTempC) {
    const n = depthUm.length;
    if (n === 0 || tempProfileC[0] <= targetTempC) return 0.0;
    for (let i = 0; i < n - 1; i++) {
      const t0 = tempProfileC[i];
      const t1 = tempProfileC[i + 1];
      if (t0 >= targetTempC && t1 <= targetTempC) {
        const frac = (t0 - targetTempC) / Math.max(1e-9, t0 - t1);
        return depthUm[i] + frac * (depthUm[i + 1] - depthUm[i]);
      }
    }
    return depthUm[n - 1];
  }

  class DSAThermalModel {
    constructor(options) {
      this.cfg = Object.assign({}, DEFAULT_CONFIG, options || {});

      // Adjustable process parameters
      this.preheatTempC = clamp(this.cfg.preheatTempC, 100.0, 500.0);
      this.laserPowerDensityKwCm2 = clamp(this.cfg.laserPowerDensityKwCm2, 50.0, 350.0);
      this.scanSpeedMmS = clamp(this.cfg.scanSpeedMmS, 30.0, 500.0);
      this.beamWidthUm = clamp(this.cfg.beamWidthUm, 30.0, 200.0);
      this.laserAbsorptance = clamp(this.cfg.laserAbsorptance, 0.20, 0.90);
      this.envTempC = clamp(this.cfg.envTempC, 20.0, 200.0);
      this.vacuumChuckClamped = this.cfg.vacuumChuckClamped !== false;
      this.chuckContactConductanceWm2K = clamp(this.cfg.chuckContactConductanceWm2K || 8000.0, 200.0, 50000.0);
      this.chuckUnclampedConductanceWm2K = clamp(this.cfg.chuckUnclampedConductanceWm2K || 600.0, 50.0, 10000.0);

      // Build non-uniform 1D depth mesh & allocate Thomas solver scratch buffers
      this.grid = buildDepthGrid(
        this.cfg.waferThickUm,
        this.cfg.surfaceFineEndUm,
        this.cfg.nSurfaceCells,
        this.cfg.nBulkCells
      );
      const N = this.grid.N;
      this._T = new Float64Array(N);
      this._TNext = new Float64Array(N);
      this._kArr = new Float64Array(N);
      this._lower = new Float64Array(N);
      this._diag = new Float64Array(N);
      this._upper = new Float64Array(N);
      this._rhs = new Float64Array(N);
      this._cPrime = new Float64Array(N);
      this._dPrime = new Float64Array(N);

      // Raster scan state across 300 mm wafer
      this.waferRadiusMm = (this.cfg.waferDiaMm || 300.0) * 0.5;
      this.beamLengthMm = clamp(this.cfg.beamLengthMm || 30.0, 10.0, 60.0);
      this.rasterPitchMm = clamp(this.cfg.rasterPitchMm || 25.0, 10.0, 50.0);
      this._buildRasterLanes();

      this.simTime = 0.0;
      this.passIndex = 0;
      this.passProgress = 0.0;
      this.scanDirection = 1; // +1: left -> right, -1: right -> left
      this.scanXMm = -this.waferRadiusMm;
      this.scanZMm = this.rasterLanesZMm[0] || 0.0;

      // Cached 1D millisecond pulse solution
      this.solution = null;
      this._dirty = true;

      this.solvePulse();
      this._updateRasterPosition();
    }

    _buildRasterLanes() {
      const R = this.waferRadiusMm;
      const pitch = this.rasterPitchMm;
      const maxZ = Math.max(0, R - 0.5 * pitch);
      const lanes = [];
      const nHalf = Math.max(1, Math.floor(maxZ / pitch));
      for (let k = -nHalf; k <= nHalf; k++) {
        lanes.push(k * pitch);
      }
      this.rasterLanesZMm = lanes;
      this.totalPasses = lanes.length;
    }

    setParams(opts) {
      if (!opts || typeof opts !== 'object') return this.getState();
      let changed = false;

      const updateParam = (key, lo, hi) => {
        if (typeof opts[key] === 'number' && Number.isFinite(opts[key])) {
          const val = clamp(opts[key], lo, hi);
          if (Math.abs(val - this[key]) > 1e-9) {
            this[key] = val;
            changed = true;
          }
        }
      };

      updateParam('preheatTempC', 100.0, 500.0);
      updateParam('laserPowerDensityKwCm2', 50.0, 350.0);
      updateParam('scanSpeedMmS', 30.0, 500.0);
      updateParam('beamWidthUm', 30.0, 200.0);
      updateParam('laserAbsorptance', 0.20, 0.90);
      if (typeof opts.envTempC === 'number' && Number.isFinite(opts.envTempC)) {
        const val = clamp(opts.envTempC, 20.0, 200.0);
        if (Math.abs(val - this.envTempC) > 1e-9) {
          this.envTempC = val;
          changed = true;
        }
      }
      if (typeof opts.opticalCouplingFactor === 'number' && Number.isFinite(opts.opticalCouplingFactor)) {
        const val = clamp(opts.opticalCouplingFactor, 0.05, 1.5);
        if (Math.abs(val - this.cfg.opticalCouplingFactor) > 1e-9) {
          this.cfg.opticalCouplingFactor = val;
          changed = true;
        }
      }
      if (typeof opts.vacuumChuckClamped === 'boolean' && opts.vacuumChuckClamped !== this.vacuumChuckClamped) {
        this.vacuumChuckClamped = opts.vacuumChuckClamped;
        changed = true;
      }
      if (typeof opts.chuckContactConductanceWm2K === 'number' && Number.isFinite(opts.chuckContactConductanceWm2K)) {
        const val = clamp(opts.chuckContactConductanceWm2K, 200.0, 50000.0);
        if (Math.abs(val - this.chuckContactConductanceWm2K) > 1e-9) {
          this.chuckContactConductanceWm2K = val;
          changed = true;
        }
      }

      if (changed) {
        this._dirty = true;
        this.solvePulse();
      }
      return this.getState();
    }

    reset(opts) {
      if (opts) this.setParams(opts);
      this.simTime = 0.0;
      this._updateRasterPosition();
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      return this.getState();
    }

    /**
     * Compute millisecond dwell time:
     *   dwellTimeMs = (beamWidthUm * 1e-3) / scanSpeedMmS * 1000 [ms]
     * Example: 75 µm / 150 mm/s = 0.50 ms.
     */
    computeDwellTimeMs() {
      return ((this.beamWidthUm * 1e-3) / Math.max(1e-6, this.scanSpeedMmS)) * 1000.0;
    }

    /**
     * Solve the 1D depth-resolved nonlinear transient heat conduction PDE across one laser line-beam pass
     * using Implicit Backward Euler + exact harmonic interface conductances + Thomas algorithm.
     */
    solvePulse() {
      const g = this.grid;
      const N = g.N;
      const dzM = g.dzM;
      const rhoSi = this.cfg.rhoSi;

      const dwellTimeMs = this.computeDwellTimeMs();
      const dwellSec = dwellTimeMs * 1e-3;

      const tCenterSec = (this.cfg.pulseCenterDwells || 1.8) * dwellSec;
      const tTotalSec = (this.cfg.pulseTotalDwells || 6.0) * dwellSec;
      const nSteps = Math.max(120, Math.round(this.cfg.nTimeSteps || 220));
      const dt = tTotalSec / nSteps;

      const TpreheatK = this.preheatTempC + KELVIN_OFFSET;
      const TenvK = this.envTempC + KELVIN_OFFSET;
      const epsSurf = this.cfg.surfaceEmissivity || 0.65;
      const hConv = this.cfg.convectionCoeffWm2K || 35.0;
      // 工程參數：Heated Vacuum Chuck 背面熱接觸熱導 h_c（真空吸附 Clamped 提供均勻高熱導接觸，維持嚴格 M-matrix 穩定性）
      const hChuckContact = this.vacuumChuckClamped
        ? Math.max(200.0, this.chuckContactConductanceWm2K || 8000.0)
        : Math.max(50.0, this.chuckUnclampedConductanceWm2K || 600.0);

      // Peak absorbed surface heat flux [W/m^2]:
      //   1 kW/cm^2 = 1e7 W/m^2; multiplied by absorptance & engineering optical/2D-spreading coupling factor
      const qPeakWm2 = this.laserPowerDensityKwCm2 * 1e7 * this.laserAbsorptance * this.cfg.opticalCouplingFactor;
      const gaussCoeff = 4.0 * Math.LN2; // FWHM = dwellSec -> exp(-4*ln(2)*((t - t0)/dwell)^2)

      // Initialize wafer isothermally at Heated Chuck preheat temperature
      const T = this._T;
      const TNext = this._TNext;
      const kArr = this._kArr;
      const lower = this._lower;
      const diag = this._diag;
      const upper = this._upper;
      const rhs = this._rhs;

      T.fill(TpreheatK);

      const timeProfileMs = new Array(nSteps + 1);
      const surfaceTempProfileC = new Array(nSteps + 1);
      timeProfileMs[0] = 0.0;
      surfaceTempProfileC[0] = this.preheatTempC;

      let peakTempK = TpreheatK;
      let peakTimeMs = 0.0;
      let maxRampRateCPerS = 0.0;
      const peakDepthTempK = new Float64Array(N);
      peakDepthTempK.set(T);

      for (let step = 1; step <= nSteps; step++) {
        const tSec = step * dt;
        const tMidSec = tSec - 0.5 * dt;
        const u = (tMidSec - tCenterSec) / Math.max(1e-9, dwellSec);
        const qLaser = qPeakWm2 * Math.exp(-gaussCoeff * u * u);

        // Evaluate temperature-dependent k_Si(T) at current temperature field
        for (let i = 0; i < N; i++) {
          kArr[i] = siliconK(T[i]);
        }

        // Linearized radiative + convective surface loss at z = 0
        const T0 = T[0];
        const hRad = epsSurf * SIGMA_SB * (T0 + TenvK) * (T0 * T0 + TenvK * TenvK);
        const hSurfLoss = hRad + hConv;

        // Assemble strictly diagonally dominant tridiagonal Backward Euler system
        for (let i = 0; i < N; i++) {
          const cap = (rhoSi * siliconCp(T[i]) * dzM[i]) / dt;
          let gUp = 0.0;
          let gDn = 0.0;

          if (i > 0) {
            gUp = 1.0 / (0.5 * dzM[i - 1] / kArr[i - 1] + 0.5 * dzM[i] / kArr[i]);
          }
          if (i < N - 1) {
            gDn = 1.0 / (0.5 * dzM[i] / kArr[i] + 0.5 * dzM[i + 1] / kArr[i + 1]);
          } else {
            // Bottom boundary z = 775 µm: Heated Vacuum Chuck backside thermal contact resistance (1/h_c) in series with bottom half-cell
            // 工程參數：保留嚴格正對角優勢（M-matrix），不破壞毫秒熱曲線穩定性
            gDn = 1.0 / (0.5 * dzM[i] / kArr[i] + 1.0 / hChuckContact);
          }

          lower[i] = i > 0 ? -gUp : 0.0;
          upper[i] = i < N - 1 ? -gDn : 0.0;

          let dVal = cap + gUp + gDn;
          let rVal = cap * T[i];

          if (i === 0) {
            dVal += hSurfLoss;
            rVal += qLaser + hSurfLoss * TenvK;
          }
          if (i === N - 1) {
            rVal += gDn * TpreheatK;
          }

          diag[i] = dVal;
          rhs[i] = rVal;
        }

        solveTridiagonal(lower, diag, upper, rhs, TNext, this._cPrime, this._dPrime, N);

        // Guard against any numerical anomaly & enforce physical bounds
        for (let i = 0; i < N; i++) {
          TNext[i] = clamp(TNext[i], 250.0, 2500.0);
        }

        const rampRate = (TNext[0] - T[0]) / dt;
        if (rampRate > maxRampRateCPerS) {
          maxRampRateCPerS = rampRate;
        }

        T.set(TNext);

        const tMs = tSec * 1000.0;
        const surfC = T[0] - KELVIN_OFFSET;
        timeProfileMs[step] = tMs;
        surfaceTempProfileC[step] = surfC;

        if (T[0] > peakTempK) {
          peakTempK = T[0];
          peakTimeMs = tMs;
          peakDepthTempK.set(T);
        }
      }

      // Build depth arrays including exact z = 0 µm surface point & z = 775 µm bottom chuck boundary
      const depthUm = new Array(N + 2);
      const peakDepthTempC = new Array(N + 2);
      depthUm[0] = 0.0;
      peakDepthTempC[0] = peakDepthTempK[0] - KELVIN_OFFSET;
      for (let i = 0; i < N; i++) {
        depthUm[i + 1] = g.zCenterUm[i];
        peakDepthTempC[i + 1] = peakDepthTempK[i] - KELVIN_OFFSET;
      }
      depthUm[N + 1] = g.totalUm;
      peakDepthTempC[N + 1] = this.preheatTempC;

      const peakTempC = peakTempK - KELVIN_OFFSET;
      const jumpTempC = Math.max(0.0, peakTempC - this.preheatTempC);
      const bottomTempC = peakDepthTempK[N - 1] - KELVIN_OFFSET;

      // 主指標熱擴散深度定義（50% 溫升深度）：溫度達 T_preheat + 0.5 * (T_peak - T_preheat) 之深度 [µm]
      const thermalDepthUm = findThermalDepthUm(depthUm, peakDepthTempC, this.preheatTempC + 0.5 * jumpTempC);
      // 輔助指標（10% 溫升深度）：溫度達 T_preheat + 0.1 * (T_peak - T_preheat) 之深度 [µm]
      const thermalDepth10Um = findThermalDepthUm(depthUm, peakDepthTempC, this.preheatTempC + 0.1 * jumpTempC);

      const thermalShockRisk = classifyThermalShockRisk(peakTempC, jumpTempC);

      this.solution = {
        dwellTimeMs,
        peakTempC,
        jumpTempC,
        peakTimeMs,
        bottomTempC,
        maxRampRateCPerS,
        thermalDepthUm,
        thermalDepth10Um,
        timeProfileMs,
        surfaceTempProfileC,
        depthUm,
        peakDepthTempC,
        thermalShockRisk,
        qPeakAbsorbedWm2: qPeakWm2
      };
      this._dirty = false;
      return this.solution;
    }

    /**
     * Update continuous multi-pass serpentine Raster Scan coordinates (scanXMm, scanZMm, passIndex)
     * across the 300 mm wafer from elapsed physical simTime and scanSpeedMmS.
     */
    _updateRasterPosition() {
      const R = this.waferRadiusMm;
      const nPasses = Math.max(1, this.totalPasses);
      // Travel distance per pass spans slightly beyond wafer edge (±R) for turnaround margin
      const passSpanMm = 2.0 * R;
      const totalDistMm = Math.max(0.0, this.simTime * this.scanSpeedMmS);
      const rawPassFloat = totalDistMm / passSpanMm;
      const rawPassIdx = Math.floor(rawPassFloat);
      const frac = rawPassFloat - rawPassIdx;

      // Serpentine bounce across lanes 0 -> nPasses-1 -> 0 ...
      const cycleLen = nPasses > 1 ? (2 * nPasses - 2) : 1;
      const cyclePos = rawPassIdx % cycleLen;
      const laneIdx = cyclePos < nPasses ? cyclePos : (cycleLen - cyclePos);

      this.passIndex = rawPassIdx + 1;
      this.passProgress = frac;
      this.scanDirection = (rawPassIdx % 2 === 0) ? 1 : -1;
      this.scanZMm = this.rasterLanesZMm[laneIdx] || 0.0;

      // Clamp active scan chord cleanly to wafer circle + slight margin
      const zAbs = Math.min(R * 0.96, Math.abs(this.scanZMm));
      const chordHalfMm = Math.max(35.0, Math.sqrt(Math.max(0, R * R - zAbs * zAbs)));
      const xStart = this.scanDirection > 0 ? -chordHalfMm : chordHalfMm;
      const xEnd = -xStart;
      this.scanXMm = xStart + frac * (xEnd - xStart);
    }

    /**
     * Advance physical time by dt [s], updating Raster Scan beam coordinates continuously.
     */
    step(dt) {
      const safeDt = (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) ? dt : 0.0;
      this.simTime += safeDt;
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      this._updateRasterPosition();
      return this.getState();
    }

    /**
     * Evaluate localized wafer surface temperature [°C] along cross-section coordinate xMm (in [-150, +150])
     * for 2D CFD buoyancy-plume boundary coupling.
     * Note: Uses macro-scale Gaussian kernel sigmaCfdMm (~6.5 mm) so the 1 mm CFD grid resolves the
     * moving hot-spot plume cleanly; exact micron-scale depth physics are solved in solvePulse().
     */
    sampleCrossSectionSurfaceTempC(xMm, sigmaCfdMm) {
      if (this._dirty || !this.solution) this.solvePulse();
      const sol = this.solution;
      const dx = xMm - this.scanXMm;
      const sigLead = sigmaCfdMm || 6.5;   // 文獻／工程可調參數：CFD 焦點前緣熱斑寬度 [mm]
      const sigWake = sigLead * 2.6;       // 文獻／工程可調參數：掃描後方冷卻尾跡寬度 [mm]
      const behind = -dx * this.scanDirection; // > 0 means behind the moving beam
      let weight;
      if (behind <= 0) {
        weight = Math.exp(-0.5 * (dx * dx) / (sigLead * sigLead));
      } else {
        // Sharp focal core + decaying thermal wake behind scan head
        const core = Math.exp(-0.5 * (dx * dx) / (sigLead * sigLead));
        const wake = 0.42 * Math.exp(-behind / sigWake);
        weight = Math.min(1.0, Math.max(core, wake));
      }
      return this.preheatTempC + sol.jumpTempC * weight;
    }

    /**
     * Evaluate localized 2D wafer surface temperature [°C] at top-down coordinates (xMm, zMm)
     * showing the active line beam (~10–15 mm visual strip) and trailing cooling wake.
     */
    sampleTopSurfaceTempC(xMm, zMm) {
      if (this._dirty || !this.solution) this.solvePulse();
      const sol = this.solution;
      const halfLen = 0.5 * this.beamLengthMm;
      const dz = Math.abs(zMm - this.scanZMm);
      const zExcess = Math.max(0.0, dz - halfLen);
      const zFactor = Math.exp(-0.5 * (zExcess * zExcess) / (4.5 * 4.5));
      if (zFactor < 1e-3) return this.preheatTempC;

      const dx = xMm - this.scanXMm;
      const behind = -dx * this.scanDirection;
      const sigLead = 5.5;  // 顯示用光帶前緣半寬 (~11 mm 視覺寬度)
      const sigWake = 32.0; // 掃描後方漸暗高溫尾跡長度 [mm]
      let xFactor;
      if (behind <= 0) {
        xFactor = Math.exp(-0.5 * (dx * dx) / (sigLead * sigLead));
      } else {
        const core = Math.exp(-0.5 * (dx * dx) / (sigLead * sigLead));
        const wake = 0.55 * Math.exp(-behind / sigWake);
        xFactor = Math.min(1.0, Math.max(core, wake));
      }
      return this.preheatTempC + sol.jumpTempC * zFactor * xFactor;
    }

    /**
     * Return full immutable-style telemetry snapshot for UI, charts, CFD coupling, and tests.
     */
    getState() {
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      const sol = this.solution;
      const activeChuckHc = this.vacuumChuckClamped
        ? (this.chuckContactConductanceWm2K || 8000.0)
        : (this.chuckUnclampedConductanceWm2K || 600.0);
      const backsideUniformityPct = this.vacuumChuckClamped
        ? (this.cfg.chuckClampedUniformityPct || 99.5)
        : (this.cfg.chuckUnclampedUniformityPct || 86.0);
      return {
        simTime: this.simTime,
        preheatTempC: this.preheatTempC,
        vacuumChuckClamped: !!this.vacuumChuckClamped,
        chuckVacStatusLabel: this.vacuumChuckClamped ? 'Chuck Vac: ON (Clamped)' : 'Chuck Vac: OFF (Unclamped)',
        chuckContactConductanceWm2K: activeChuckHc,
        chuckBacksideUniformityPct: backsideUniformityPct,
        laserPowerDensityKwCm2: this.laserPowerDensityKwCm2,
        scanSpeedMmS: this.scanSpeedMmS,
        beamWidthUm: this.beamWidthUm,
        laserAbsorptance: this.laserAbsorptance,
        opticalCouplingFactor: this.cfg.opticalCouplingFactor,
        dwellTimeMs: sol.dwellTimeMs,
        peakTempC: sol.peakTempC,
        jumpTempC: sol.jumpTempC,
        peakTimeMs: sol.peakTimeMs,
        bottomTempC: sol.bottomTempC,
        maxRampRateCPerS: sol.maxRampRateCPerS,
        thermalDepthUm: sol.thermalDepthUm,
        thermalDepth10Um: sol.thermalDepth10Um,
        thermalShockRisk: sol.thermalShockRisk,
        timeProfileMs: sol.timeProfileMs,
        surfaceTempProfileC: sol.surfaceTempProfileC,
        depthUm: sol.depthUm,
        peakDepthTempC: sol.peakDepthTempC,
        scanXMm: this.scanXMm,
        scanZMm: this.scanZMm,
        passIndex: this.passIndex,
        passProgress: this.passProgress,
        scanDirection: this.scanDirection,
        beamLengthMm: this.beamLengthMm,
        rasterPitchMm: this.rasterPitchMm,
        totalPasses: this.totalPasses,
        rasterLanesZMm: this.rasterLanesZMm.slice(),
        waferThickUm: this.grid.totalUm
      };
    }
  }

  DSAThermalModel.DEFAULT_CONFIG = DEFAULT_CONFIG;
  DSAThermalModel.THERMAL_SHOCK_THRESHOLDS_C = THERMAL_SHOCK_THRESHOLDS_C;
  DSAThermalModel.SI_MELT_TEMP_C = SI_MELT_TEMP_C;
  DSAThermalModel.siliconCp = siliconCp;
  DSAThermalModel.siliconK = siliconK;
  DSAThermalModel.classifyThermalShockRisk = classifyThermalShockRisk;

  global.DSAThermalModel = DSAThermalModel;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = DSAThermalModel;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
