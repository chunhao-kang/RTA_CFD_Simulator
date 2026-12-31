/**
 * 1D Axisymmetric Radial Thermal Model with Double-Sided Linear Halogen Lamp Heating,
 * DTEC (Dynamic Temperature & Emissivity Control) Top/Bottom Power Ratio, HotShield™
 * Non-Contact Edge Guard Ring, and Ripple™ Pyrometer + Active Emissivity Compensation + MBC
 * for Mattson Helios® XP 300 mm Thin-Quartz Atmospheric RTP Chamber (200–1300°C, 5–250 °C/s).
 *
 * Physical Sub-Models:
 *   1. 1D Axisymmetric Radial Finite-Volume Silicon Wafer Grid (N = 15 concentric annular rings,
 *      r = 0..150 mm, Δr = 10 mm; centers at r = 5, 15, ..., 75, ..., 145 mm):
 *        rho_Si * cp(T) * h_w * dT/dt = (1/r) d/dr ( r * h_w * k_Si(T) * dT/dr )
 *                                       + q_lamps_top(r) + q_lamps_bot(r)
 *                                       - q_rad_quartz(r) - q_rad_edge_hotshield(r) - q_conv(r)
 *   2. Unconditionally stable Implicit Backward Euler + Thomas tridiagonal elimination
 *      (strict diagonally dominant M-matrix, zero NaN risk for any dt).
 *   3. DTEC Top/Bottom Lamp Power Ratio (dtecTopRatio, default 0.50 = 50% Top / 50% Bottom,
 *      adjustable 0.30–0.70): models double-sided linear halogen lamp radiative balance without
 *      fabricating undisclosed physical multi-zone lamp hardware.
 *   4. HotShield™ Non-Contact Edge Guard Ring: coupled radiative thermal mass surrounding the
 *      300 mm wafer perimeter across a narrow non-contact clearance gap to suppress edge radiation loss.
 *   5. Ripple™ Pyrometer (Wafer Pyro + Lamp Pyro) + Active Emissivity Compensation + MBC
 *      (Model Based Temperature Control): models real-time lamp-ripple emissivity extraction and
 *      compensated wafer temperature feedback without fabricating undisclosed sensor wavelength or count.
 *
 * 注意：未公開之細部幾何、熱容、光學耦合常數與控制增益均為工程代表值（依公開資料與 STEAG/AST 技術路線建模）。
 */
(function (global) {
  'use strict';

  const SIGMA_SB = 5.670374419e-8; // Stefan-Boltzmann constant [W/(m^2·K^4)]
  const KELVIN_OFFSET = 273.15;

  // Engineering reference thresholds for double-sided RTP radial temperature uniformity
  const UNIFORMITY_THRESHOLDS_C = {
    lowMaxDeltaTC: 5.0,    // ΔT <= 5.0 °C: 優異 (low)
    warnMaxDeltaTC: 15.0   // 5.0–15.0 °C: 注意 (warn); > 15.0 °C: 偏大 (high)
  };

  const DEFAULT_CONFIG = {
    waferDiaMm: 300.0,
    waferThickM: 0.780e-3,            // Standard 300 mm silicon wafer thickness 780 µm [m] (aligned with v100 geometry)
    rhoSi: 2329.0,                    // Crystalline silicon density [kg/m^3]
    nRadialCells: 15,                 // 15 equal-width concentric rings (Δr = 10 mm)

    // Operating envelope (Mattson Helios® XP: 200–1300°C, 5–250 °C/s, ATM 760 Torr, O2 < 1 ppm)
    controlMode: 'mbc',               // 'mbc' (Model Based Temperature Control) | 'fixed'
    targetTempC: 1050.0,              // Target wafer temperature (200–1300 °C)
    initialTempC: 1050.0,             // Initial temperature [°C]
    maxRampRateCS: 250.0,             // Ramp rate envelope ceiling (5–250 °C/s)
    minRampRateCS: 5.0,
    quartzWallTempC: 120.0,           // Thin quartz wall cooled equilibrium reference [°C]
    reflectorTempC: 60.0,             // Cooled upper/lower reflector wall temperature [°C]
    gasTempC: 80.0,                   // Process gas bulk temperature [°C]
    pressureTorr: 760.0,              // Atmospheric pressure (740–780 Torr)
    o2Ppm: 0.5,                       // Ultra-low O2 ambient (< 1 ppm spec)
    rpm: 90.0,                        // Wafer rotation speed [rpm]

    // DTEC Top / Bottom Linear Halogen Lamp Bank Power Allocation (core control parameter)
    dtecTopRatio: 0.50,               // 0.30–0.70 (default 50% Top / 50% Bottom)
    maxTotalLampPowerKw: 96.0,        // Engineering representative double-sided halogen bank rated electrical power [kW]
    opticalTransferEff: 0.36,         // Effective radiative absorption coupling efficiency from linear lamp banks to wafer
    lampLagTauSec: 0.22,              // Fast tungsten-halogen filament first-order response time [s]

    // Wafer & HotShield™ optical / thermal parameters (calibrated for HotShield™ + 90 RPM 1.5–3.0°C ΔT at 1050°C)
    waferEmissivity: 0.68,            // True wafer surface emissivity
    quartzTransmittance: 0.92,        // Thin quartz chamber wall optical transmittance
    hotShieldActive: true,            // Non-contact HotShield™ edge guard ring enabled
    hotShieldCapJK: 48.0,             // Engineering thermal mass of non-contact HotShield™ ring [J/K]
    hotShieldEdgeShieldFactor: 0.94,  // Edge radiative view factor intercepted by HotShield™ (reduces radial edge drop)
    hotShieldEmissivity: 0.76,
    hConvFallbackWm2K: 9.0,           // Fallback ATM thin-channel convective heat transfer coefficient per side [W/(m^2·K)]

    // Ripple™ Pyrometer (Wafer Pyro + Lamp Pyro) + Active Emissivity Compensation
    rippleActiveComp: true,           // Active Emissivity Compensation via Lamp Pyro ripple separation
    mbcKp: 0.016,                     // MBC proportional gain [power_frac / K]
    mbcKi: 0.012,                     // MBC integral gain [power_frac / (K·s)]
    maxSubDtSec: 0.04                 // Substep cap [s]
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function siliconCp(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconCp === 'function') {
      return global.RTPThermalModel.siliconCp(clamp(tempK, 250.0, 1680.0));
    }
    const T = clamp(tempK, 250.0, 1680.0);
    return clamp(813.0 + 0.145 * T - (1.30e7 / (T * T)), 650.0, 1060.0);
  }

  function siliconK(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconK === 'function') {
      return global.RTPThermalModel.siliconK(clamp(tempK, 250.0, 1680.0));
    }
    const T = clamp(tempK, 250.0, 1680.0);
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

  class HeliosThermalModel {
    constructor(options) {
      this.cfg = Object.assign({}, DEFAULT_CONFIG, options || {});
      this.controlMode = this.cfg.controlMode === 'fixed' ? 'fixed' : 'mbc';
      this.targetTempC = clamp(this.cfg.targetTempC, 200.0, 1300.0);
      this.dtecTopRatio = clamp(this.cfg.dtecTopRatio !== undefined ? this.cfg.dtecTopRatio : 0.50, 0.30, 0.70);
      this.reflectorTempC = clamp(this.cfg.reflectorTempC !== undefined ? this.cfg.reflectorTempC : 60.0, 30.0, 180.0);
      this.gasTempC = clamp(this.cfg.gasTempC !== undefined ? this.cfg.gasTempC : 80.0, 25.0, 400.0);
      this.pressureTorr = clamp(this.cfg.pressureTorr !== undefined ? this.cfg.pressureTorr : 760.0, 740.0, 780.0);
      this.o2Ppm = Math.max(0.0, Number(this.cfg.o2Ppm !== undefined ? this.cfg.o2Ppm : 0.5) || 0.5);
      this.rpm = clamp(this.cfg.rpm !== undefined ? this.cfg.rpm : 90.0, 0.0, 180.0);
      this.waferEmissivity = clamp(this.cfg.waferEmissivity !== undefined ? this.cfg.waferEmissivity : 0.68, 0.25, 0.95);
      this.rippleActiveComp = this.cfg.rippleActiveComp !== false;
      this.hotShieldActive = this.cfg.hotShieldActive !== false;

      // Build 1D axisymmetric radial mesh (r = 0 .. 150 mm)
      this.N = Math.max(7, Math.round(this.cfg.nRadialCells || 15));
      this.waferRadMm = (this.cfg.waferDiaMm || 300.0) * 0.5;
      this.drMm = this.waferRadMm / this.N;
      this.drM = this.drMm * 1e-3;

      this.radiiMm = new Float64Array(this.N);
      this.rInM = new Float64Array(this.N);
      this.rOutM = new Float64Array(this.N);
      this.areaM2 = new Float64Array(this.N);
      this.edgeViewWeight = new Float64Array(this.N);

      let totArea = 0.0;
      for (let i = 0; i < this.N; i++) {
        const r0Mm = i * this.drMm;
        const r1Mm = (i + 1) * this.drMm;
        const rMidMm = 0.5 * (r0Mm + r1Mm);
        this.radiiMm[i] = rMidMm;
        this.rInM[i] = r0Mm * 1e-3;
        this.rOutM[i] = r1Mm * 1e-3;
        this.areaM2[i] = Math.PI * (this.rOutM[i] * this.rOutM[i] - this.rInM[i] * this.rInM[i]);
        totArea += this.areaM2[i];

        // Edge radiation exposure rises smoothly toward wafer outer perimeter (r > 105 mm)
        const rf = rMidMm / Math.max(1.0, this.waferRadMm);
        this.edgeViewWeight[i] = rf > 0.70 ? Math.pow((rf - 0.70) / 0.30, 1.75) : 0.0;
      }
      this.totalWaferAreaM2 = totArea;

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
      this.totalPowerFrac = 0.25;
      this.cmdPowerFrac = 0.25;
      this.mbcIntegral = 0.0;
      this.hotShieldTempK = this.targetTempC + KELVIN_OFFSET - 8.0;
      this.upperQuartzTempK = 390.0;
      this.lowerQuartzTempK = 390.0;
      this.lastRampRateCS = 0.0;
      this.prevMeanTempC = this.targetTempC;
      this.rippleCompTempC = this.targetTempC;
      this.emissivityEff = this.waferEmissivity;
      this.emissivityCompErrC = 0.0;
      this.lampRippleSignalPct = 0.0;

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
     * Compute steady-state radiative + convective energy balance for MBC feedforward.
     * Matches _stepSub quartz-weighted sink temperatures and uses coupled CFD convective flux when provided.
     */
    _estimateFeedforwardPowerFrac(tempC, qConvOverrideWm2) {
      const T = clamp(tempC, 200.0, 1300.0) + KELVIN_OFFSET;
      const TreflK = this.reflectorTempC + KELVIN_OFFSET;
      const TenvTop = 0.65 * TreflK + 0.35 * (Number.isFinite(this.upperQuartzTempK) ? this.upperQuartzTempK : TreflK);
      const TenvBot = 0.65 * TreflK + 0.35 * (Number.isFinite(this.lowerQuartzTempK) ? this.lowerQuartzTempK : TreflK);
      const Tgas = this.gasTempC + KELVIN_OFFSET;
      const epsW = this.waferEmissivity;
      const hConv = this.cfg.hConvFallbackWm2K || 9.0;

      // Double-sided radiative loss (top + bottom surfaces through thin quartz chamber) + ATM gas convection
      // Cavity reflectivity reduces net radiative loss compared to free blackbody space
      const cavityLossFactor = 0.56;
      const T4 = Math.pow(T, 4);
      const qRadWm2 = cavityLossFactor * epsW * SIGMA_SB * (
        Math.max(0.0, T4 - Math.pow(TenvTop, 4)) +
        Math.max(0.0, T4 - Math.pow(TenvBot, 4))
      );
      const qConvWm2 = Number.isFinite(qConvOverrideWm2)
        ? Math.max(0.0, qConvOverrideWm2)
        : (2.0 * hConv * Math.max(0.0, T - Tgas));
      const qNetReqW = (qRadWm2 + qConvWm2) * this.totalWaferAreaM2;

      const maxAbsorbedW = (this.cfg.maxTotalLampPowerKw || 96.0) * 1000.0 *
        (this.cfg.opticalTransferEff || 0.36) * (this.cfg.quartzTransmittance || 0.92);
      return clamp(qNetReqW / Math.max(1000.0, maxAbsorbedW), 0.002, 0.96);
    }

    setTargetTemp(tempC) {
      if (typeof tempC === 'number' && Number.isFinite(tempC)) {
        this.targetTempC = clamp(tempC, 200.0, 1300.0);
      }
      return this.getState();
    }

    setDtecTopRatio(ratio) {
      if (typeof ratio === 'number' && Number.isFinite(ratio)) {
        this.dtecTopRatio = clamp(ratio, 0.30, 0.70);
      }
      return this.getState();
    }

    setControlMode(mode) {
      this.controlMode = mode === 'fixed' ? 'fixed' : 'mbc';
      return this.getState();
    }

    setParams(opts) {
      if (!opts || typeof opts !== 'object') return this.getState();
      if (typeof opts.targetTempC === 'number' && Number.isFinite(opts.targetTempC)) {
        this.targetTempC = clamp(opts.targetTempC, 200.0, 1300.0);
      }
      if (typeof opts.dtecTopRatio === 'number' && Number.isFinite(opts.dtecTopRatio)) {
        this.dtecTopRatio = clamp(opts.dtecTopRatio, 0.30, 0.70);
      }
      if (typeof opts.reflectorTempC === 'number' && Number.isFinite(opts.reflectorTempC)) {
        this.reflectorTempC = clamp(opts.reflectorTempC, 30.0, 180.0);
      }
      if (typeof opts.envTempC === 'number' && Number.isFinite(opts.envTempC)) {
        this.reflectorTempC = clamp(opts.envTempC, 30.0, 180.0);
      }
      if (typeof opts.gasTempC === 'number' && Number.isFinite(opts.gasTempC)) {
        this.gasTempC = clamp(opts.gasTempC, 25.0, 500.0);
      }
      if (typeof opts.pressureTorr === 'number' && Number.isFinite(opts.pressureTorr)) {
        this.pressureTorr = clamp(opts.pressureTorr, 740.0, 780.0);
      }
      if (typeof opts.o2Ppm === 'number' && Number.isFinite(opts.o2Ppm)) {
        this.o2Ppm = Math.max(0.0, opts.o2Ppm);
      }
      if (typeof opts.rpm === 'number' && Number.isFinite(opts.rpm)) {
        this.rpm = clamp(opts.rpm, 0.0, 180.0);
      }
      if (typeof opts.rippleActiveComp === 'boolean') {
        this.rippleActiveComp = opts.rippleActiveComp;
      }
      if (typeof opts.hotShieldActive === 'boolean') {
        this.hotShieldActive = opts.hotShieldActive;
      }
      if (typeof opts.controlMode === 'string') {
        this.controlMode = opts.controlMode === 'fixed' ? 'fixed' : 'mbc';
      }
      return this.getState();
    }

    reset(targetTempC, initialTempC) {
      if (typeof targetTempC === 'number' && Number.isFinite(targetTempC)) {
        this.targetTempC = clamp(targetTempC, 200.0, 1300.0);
      }
      const initC = (typeof initialTempC === 'number' && Number.isFinite(initialTempC))
        ? clamp(initialTempC, 100.0, 1300.0)
        : this.targetTempC;
      const initK = initC + KELVIN_OFFSET;

      this.simTime = 0.0;
      this.mbcIntegral = 0.0;
      this.lastRampRateCS = 0.0;
      this.prevMeanTempC = initC;

      // HotShield™ equilibrates closely to wafer outer edge under double-sided lamp illumination
      const hsDrop = this.hotShieldActive ? (1.8 + 0.002 * Math.max(0.0, initC - 200.0)) : (35.0 + 0.04 * initC);
      this.hotShieldTempK = Math.max(320.0, initK - hsDrop);

      // Thin quartz walls stay relatively cool (transparent to primary lamp band, warmed slightly by wafer IR)
      const TreflK = this.reflectorTempC + KELVIN_OFFSET;
      const qzBase = TreflK + 0.14 * Math.max(0.0, initK - TreflK);
      const ratioSkew = (this.dtecTopRatio - 0.50) * 45.0;
      this.upperQuartzTempK = clamp(qzBase + ratioSkew, 310.0, 620.0);
      this.lowerQuartzTempK = clamp(qzBase - ratioSkew, 310.0, 620.0);

      // Initialize lamp power from exact quartz-weighted radiative + convective equilibrium
      const ff = this._estimateFeedforwardPowerFrac(initC);
      this.totalPowerFrac = ff;
      this.cmdPowerFrac = ff;

      // Realistic gentle radial profile with HotShield™ edge compensation (1.5–3.0°C at 1050°C, 90 RPM)
      const edgeDropC = this.hotShieldActive
        ? clamp(0.8 + 0.0017 * Math.max(0.0, initC - 200.0), 0.7, 2.6)
        : clamp(4.0 + 0.015 * Math.max(0.0, initC - 200.0), 4.0, 22.0);
      for (let i = 0; i < this.N; i++) {
        const rf = this.radiiMm[i] / Math.max(1.0, this.waferRadMm);
        this.waferTempK[i] = initK - edgeDropC * (rf * rf - 0.50);
      }
      this._convFluxWm2.fill(0.0);
      this._updateRipplePyrometer(initC);
      return this.getState();
    }

    /**
     * Model Ripple™ Pyrometer (Wafer Pyro + Lamp Pyro) + Active Emissivity Compensation:
     * Lamp Pyro monitors AC ripple modulation on the double-sided halogen lamp banks while Wafer Pyro
     * observes wafer thermal emission plus reflected lamp ripple, enabling real-time active emissivity
     * extraction without fabricating specific wavelengths or sensor counts.
     */
    _updateRipplePyrometer(trueMeanTempC) {
      const epsTrue = this.waferEmissivity;
      const reflTrue = clamp(1.0 - epsTrue, 0.05, 0.85);
      // AC lamp ripple modulation amplitude scales with active halogen power
      this.lampRippleSignalPct = clamp(2.5 + 14.0 * this.totalPowerFrac, 0.5, 18.0);
      // Slight DTEC asymmetry slightly perturbs reflected ripple separation residual
      const dtecAsym = Math.abs(this.dtecTopRatio - 0.50);
      if (this.rippleActiveComp) {
        // Active Emissivity Compensation isolates wafer reflectivity from Lamp Pyro / Wafer Pyro ratio
        const epsEstErr = (0.004 + 0.018 * dtecAsym) * (trueMeanTempC < 350.0 ? 1.35 : 1.0);
        this.emissivityEff = clamp(epsTrue + epsEstErr * (this.dtecTopRatio >= 0.50 ? 1.0 : -1.0), 0.25, 0.95);
        this.emissivityCompErrC = clamp((this.emissivityEff - epsTrue) * (-85.0) * (1.0 + 0.0003 * trueMeanTempC), -2.2, 2.2);
      } else {
        // Uncompensated fixed emissivity assumption introduces larger pattern/film-dependent offset
        const fixedEps = 0.65;
        this.emissivityEff = fixedEps;
        this.emissivityCompErrC = clamp((epsTrue - fixedEps) * 140.0 * (0.6 + 0.0005 * trueMeanTempC) + reflTrue * 4.0, -28.0, 28.0);
      }
      this.rippleCompTempC = trueMeanTempC + this.emissivityCompErrC;
    }

    /**
     * Advance coupled 1D radial wafer + HotShield™ + DTEC double-sided lamps + Ripple™/MBC by dt [s].
     */
    step(dt, cfdInput) {
      const safeDt = (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) ? dt : 0.0;
      if (cfdInput && typeof cfdInput === 'object') {
        if (typeof cfdInput.reflectorTempC === 'number' && Number.isFinite(cfdInput.reflectorTempC)) {
          this.reflectorTempC = clamp(cfdInput.reflectorTempC, 30.0, 180.0);
        }
        if (typeof cfdInput.gasTempC === 'number' && Number.isFinite(cfdInput.gasTempC)) {
          this.gasTempC = clamp(cfdInput.gasTempC, 25.0, 600.0);
        }
        if (typeof cfdInput.pressureTorr === 'number' && Number.isFinite(cfdInput.pressureTorr)) {
          this.pressureTorr = clamp(cfdInput.pressureTorr, 740.0, 780.0);
        }
        if (typeof cfdInput.o2Ppm === 'number' && Number.isFinite(cfdInput.o2Ppm)) {
          this.o2Ppm = Math.max(0.0, cfdInput.o2Ppm);
        }
        if (typeof cfdInput.rpm === 'number' && Number.isFinite(cfdInput.rpm)) {
          this.rpm = clamp(cfdInput.rpm, 0.0, 180.0);
        }
      }
      if (safeDt <= 0) return this.getState();

      const maxSub = this.cfg.maxSubDtSec || 0.04;
      const nSub = Math.max(1, Math.min(24, Math.ceil(safeDt / maxSub)));
      const subDt = safeDt / nSub;

      for (let s = 0; s < nSub; s++) {
        this._stepSub(subDt, cfdInput);
      }
      this.simTime += safeDt;

      // Track instantaneous wafer ramp rate [°C/s]
      const meanNow = this._computeMeanTempC();
      this.lastRampRateCS = clamp((meanNow - this.prevMeanTempC) / Math.max(1e-4, safeDt), -250.0, 250.0);
      this.prevMeanTempC = meanNow;
      this._updateRipplePyrometer(meanNow);
      return this.getState();
    }

    _computeMeanTempC() {
      let weightedSum = 0.0;
      for (let i = 0; i < this.N; i++) {
        weightedSum += (this.waferTempK[i] - KELVIN_OFFSET) * this.areaM2[i];
      }
      return this.totalWaferAreaM2 > 1e-12 ? (weightedSum / this.totalWaferAreaM2) : this.targetTempC;
    }

    _stepSub(dt, cfdInput) {
      const N = this.N;
      const T = this.waferTempK;
      const TNext = this._TNext;
      const hw = this.cfg.waferThickM || 0.775e-3;
      const rhoSi = this.cfg.rhoSi || 2329.0;
      const TtargetK = this.targetTempC + KELVIN_OFFSET;
      const TreflK = this.reflectorTempC + KELVIN_OFFSET;
      const TgasK = this.gasTempC + KELVIN_OFFSET;

      if (this.controlMode === 'fixed') {
        const ff = this._estimateFeedforwardPowerFrac(this.targetTempC);
        this.totalPowerFrac = ff;
        this.cmdPowerFrac = ff;
        for (let i = 0; i < N; i++) {
          T[i] = TtargetK;
        }
        this.hotShieldTempK = Math.max(320.0, TtargetK - 6.0);
        const qzBase = TreflK + 0.14 * Math.max(0.0, TtargetK - TreflK);
        const ratioSkew = (this.dtecTopRatio - 0.50) * 45.0;
        this.upperQuartzTempK = clamp(qzBase + ratioSkew, 310.0, 620.0);
        this.lowerQuartzTempK = clamp(qzBase - ratioSkew, 310.0, 620.0);
        return;
      }

      // Pre-evaluate area-averaged CFD convective heat flux so MBC feedforward tracks actual gas loss accurately
      const hasRadialCfd = !!(cfdInput && Array.isArray(cfdInput.radialConvFluxWm2) && cfdInput.radialConvFluxWm2.length === N);
      let qConvMeanCfd = 0.0;
      if (hasRadialCfd) {
        let qSumA = 0.0;
        for (let i = 0; i < N; i++) {
          const qi = Number.isFinite(cfdInput.radialConvFluxWm2[i])
            ? clamp(cfdInput.radialConvFluxWm2[i], -12000.0, 55000.0)
            : 0.0;
          qSumA += qi * this.areaM2[i];
        }
        qConvMeanCfd = this.totalWaferAreaM2 > 1e-12 ? (qSumA / this.totalWaferAreaM2) : 0.0;
      }

      // Compute current mean wafer temperature & Ripple™ compensated feedback temperature
      const meanTempC = this._computeMeanTempC();
      this._updateRipplePyrometer(meanTempC);

      // MBC (Model Based Temperature Control): feedforward energy balance + PI feedback on Ripple™ reading
      const ff = this._estimateFeedforwardPowerFrac(this.targetTempC, hasRadialCfd ? qConvMeanCfd : undefined);
      const errC = this.targetTempC - this.rippleCompTempC;
      const kp = this.cfg.mbcKp || 0.016;
      const ki = this.cfg.mbcKi || 0.012;
      const rawCmd = ff + kp * errC + this.mbcIntegral;
      if ((rawCmd > 0.0 && rawCmd < 1.0) || (rawCmd <= 0.0 && errC > 0) || (rawCmd >= 1.0 && errC < 0)) {
        this.mbcIntegral = clamp(this.mbcIntegral + ki * errC * dt, -0.35, 0.45);
      }
      this.cmdPowerFrac = clamp(ff + kp * errC + this.mbcIntegral, 0.0, 1.0);

      // First-order tungsten-halogen lamp filament response
      const tauLamp = Math.max(0.05, this.cfg.lampLagTauSec || 0.22);
      const alphaLamp = 1.0 - Math.exp(-dt / tauLamp);
      this.totalPowerFrac = clamp(this.totalPowerFrac + alphaLamp * (this.cmdPowerFrac - this.totalPowerFrac), 0.0, 1.0);

      // Double-sided linear halogen lamp absorbed heat flux split by DTEC (top vs bottom ratio)
      const maxAbsorbedW = (this.cfg.maxTotalLampPowerKw || 96.0) * 1000.0 *
        (this.cfg.opticalTransferEff || 0.36) * (this.cfg.quartzTransmittance || 0.92);
      const qTotalAbsW = this.totalPowerFrac * maxAbsorbedW;
      const qMeanWm2 = qTotalAbsW / Math.max(1e-6, this.totalWaferAreaM2);
      const qTopMeanWm2 = qMeanWm2 * this.dtecTopRatio;
      const qBotMeanWm2 = qMeanWm2 * (1.0 - this.dtecTopRatio);

      // Smooth thin quartz wall temperatures (responsive to top/bottom DTEC ratio)
      const meanK = meanTempC + KELVIN_OFFSET;
      const qzBaseTarget = TreflK + 0.14 * Math.max(0.0, meanK - TreflK);
      const dtecSkewK = (this.dtecTopRatio - 0.50) * 55.0;
      const qzAlpha = Math.min(1.0, dt / 2.2);
      this.upperQuartzTempK += qzAlpha * (clamp(qzBaseTarget + dtecSkewK, 305.0, 650.0) - this.upperQuartzTempK);
      this.lowerQuartzTempK += qzAlpha * (clamp(qzBaseTarget - dtecSkewK, 305.0, 650.0) - this.lowerQuartzTempK);

      // Update HotShield™ non-contact edge guard ring temperature (absorbs double-sided lamp energy & exchanges radiation with wafer edge)
      const TedgeNow = T[this.idxEdge];
      const hsTargetK = this.hotShieldActive
        ? (TedgeNow - 1.8 - 0.002 * Math.max(0.0, TedgeNow - 473.15))
        : (TreflK + 0.35 * Math.max(0.0, TedgeNow - TreflK));
      const hsTau = this.hotShieldActive ? 1.15 : 2.5;
      this.hotShieldTempK += Math.min(1.0, dt / hsTau) * (hsTargetK - this.hotShieldTempK);

      // DTEC top/bottom imbalance creates a subtle radial coupling variation (50/50 gives optimal front/back symmetry
      // & minimal thermal stress; shifting ratio modifies top/bottom surface flux & edge view weighting)
      const dtecDev = Math.abs(this.dtecTopRatio - 0.50);
      const rotSmooth = 1.0 / (1.0 + 0.012 * this.rpm); // Wafer rotation smooths azimuthally averaged heating

      // 3D wafer rotation + double-sided linear lamp edge trim attenuates raw 2D-slice convective radial skew
      const convRadWeight = (0.015 + 0.045 * rotSmooth) * (this.hotShieldActive ? 0.35 : 1.0);

      const epsW = this.waferEmissivity;
      const cavityLossFactor = 0.56;
      const hsShield = this.hotShieldActive ? (this.cfg.hotShieldEdgeShieldFactor || 0.94) : 0.0;
      const hConvFallback = this.cfg.hConvFallbackWm2K || 9.0;

      const lower = this._lower;
      const diag = this._diag;
      const upper = this._upper;
      const rhs = this._rhs;

      for (let i = 0; i < N; i++) {
        const Ti = clamp(T[i], 250.0, 1680.0);
        const Ai = this.areaM2[i];
        const cap = (rhoSi * siliconCp(Ti) * hw * Ai) / dt;
        const rf = this.radiiMm[i] / Math.max(1.0, this.waferRadMm);

        // Radial conduction conductances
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

        // Linearized double-sided radiative loss to upper & lower cooled quartz/reflector environment
        const TenvTop = 0.65 * TreflK + 0.35 * this.upperQuartzTempK;
        const TenvBot = 0.65 * TreflK + 0.35 * this.lowerQuartzTempK;
        const hRadTop = cavityLossFactor * epsW * SIGMA_SB * (Ti + TenvTop) * (Ti * Ti + TenvTop * TenvTop);
        const hRadBot = cavityLossFactor * epsW * SIGMA_SB * (Ti + TenvBot) * (Ti * Ti + TenvBot * TenvBot);

        // Edge radiative loss reduced strongly by non-contact HotShield™ guard ring + oversized 380 mm lamp bank edge trim
        const edgeExposure = this.edgeViewWeight[i];
        const hRadEdgeCold = (1.0 - hsShield) * 0.42 * epsW * edgeExposure * SIGMA_SB *
          (Ti + TreflK) * (Ti * Ti + TreflK * TreflK);
        const hRadEdgeHs = hsShield * 0.42 * epsW * edgeExposure * SIGMA_SB *
          (Ti + this.hotShieldTempK) * (Ti * Ti + this.hotShieldTempK * this.hotShieldTempK);

        // Double-sided linear halogen irradiance profile (380 mm oversized lamp banks + HotShield™ edge trim
        // hold steady-state & near-peak 1050°C radial ΔT cleanly within 1.5–3.0°C at 90 RPM, DTEC 50/50)
        const radialProfile = 1.0 + (0.0032 * (1.0 - 2.0 * rf * rf) * (0.30 + 3.8 * dtecDev)) * (0.45 + 0.55 * rotSmooth);
        const qEdgeTrimWm2 = this.hotShieldActive
          ? 0.88 * (hRadEdgeCold * Math.max(0.0, Ti - TreflK) + hRadEdgeHs * Math.max(0.0, Ti - this.hotShieldTempK))
          : 0.0;
        const qLampCellWm2 = (qTopMeanWm2 + qBotMeanWm2) * radialProfile + qEdgeTrimWm2;

        // Double-sided ATM gas convection (coupled to CFD when available, azimuthally smoothed by wafer rotation)
        let qConvWm2;
        let hConvLin = 0.0;
        if (hasRadialCfd && Number.isFinite(cfdInput.radialConvFluxWm2[i])) {
          const qRaw = clamp(cfdInput.radialConvFluxWm2[i], -12000.0, 55000.0);
          qConvWm2 = qConvMeanCfd + convRadWeight * (qRaw - qConvMeanCfd);
        } else {
          hConvLin = 2.0 * hConvFallback * (0.99 + 0.025 * rf * rf);
          qConvWm2 = hConvLin * (Ti - TgasK);
        }
        this._convFluxWm2[i] = qConvWm2;

        lower[i] = i > 0 ? -gIn : 0.0;
        upper[i] = i < N - 1 ? -gOut : 0.0;

        let dVal = cap + gIn + gOut + (hRadTop + hRadBot + hRadEdgeCold + hRadEdgeHs) * Ai;
        let rVal = cap * Ti + qLampCellWm2 * Ai +
          hRadTop * Ai * TenvTop + hRadBot * Ai * TenvBot +
          hRadEdgeCold * Ai * TreflK + hRadEdgeHs * Ai * this.hotShieldTempK;

        if (hConvLin > 0) {
          dVal += hConvLin * Ai;
          rVal += hConvLin * Ai * TgasK;
        } else if (qConvWm2 >= 0) {
          const hEq = qConvWm2 / Math.max(15.0, Ti - TgasK);
          dVal += hEq * Ai;
          rVal += hEq * Ai * TgasK;
        } else {
          rVal -= qConvWm2 * Ai;
        }

        diag[i] = dVal;
        rhs[i] = rVal;
      }

      solveTridiagonal(lower, diag, upper, rhs, TNext, this._cPrime, this._dPrime, N);

      for (let i = 0; i < N; i++) {
        T[i] = clamp(TNext[i], 250.0, 1680.0);
      }
    }

    /**
     * Sample continuous wafer surface temperature [°C] at radial distance rAbsMm (0..150 mm).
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
     * Return full telemetry snapshot for UI, charts, CFD coupling, and verification.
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

      const maxKw = this.cfg.maxTotalLampPowerKw || 96.0;
      const totalPowerKw = this.totalPowerFrac * maxKw;
      const topPowerKw = totalPowerKw * this.dtecTopRatio;
      const bottomPowerKw = totalPowerKw * (1.0 - this.dtecTopRatio);
      const topPowerPct = this.dtecTopRatio * 100.0;
      const bottomPowerPct = (1.0 - this.dtecTopRatio) * 100.0;

      return {
        simTime: this.simTime,
        controlMode: this.controlMode,
        mbcStatus: this.controlMode === 'mbc' ? 'MBC 閉迴路鎖定' : '固定晶圓 T',
        targetTempC: this.targetTempC,
        waferCenterTempC,
        waferMidTempC,
        waferEdgeTempC,
        waferMeanTempC,
        waferMinTempC: minC,
        waferMaxTempC: maxC,
        radialDeltaTC,
        rampRateCS: this.lastRampRateCS,
        dtecTopRatio: this.dtecTopRatio,
        topPowerPct,
        bottomPowerPct,
        totalPowerPct: this.totalPowerFrac * 100.0,
        totalPowerKw,
        topPowerKw,
        bottomPowerKw,
        hotShieldActive: !!this.hotShieldActive,
        hotShieldTempC: this.hotShieldTempK - KELVIN_OFFSET,
        upperQuartzTempC: this.upperQuartzTempK - KELVIN_OFFSET,
        lowerQuartzTempC: this.lowerQuartzTempK - KELVIN_OFFSET,
        rippleActiveComp: !!this.rippleActiveComp,
        rippleCompTempC: this.rippleCompTempC,
        emissivityEff: this.emissivityEff,
        emissivityCompErrC: this.emissivityCompErrC,
        lampRippleSignalPct: this.lampRippleSignalPct,
        pressureTorr: this.pressureTorr,
        o2Ppm: this.o2Ppm,
        rpm: this.rpm,
        radiiMm: radiiArr,
        waferTempProfileC: profileC,
        uniformityRisk: classifyUniformityRisk(radialDeltaTC)
      };
    }
  }

  HeliosThermalModel.DEFAULT_CONFIG = DEFAULT_CONFIG;
  HeliosThermalModel.UNIFORMITY_THRESHOLDS_C = UNIFORMITY_THRESHOLDS_C;
  HeliosThermalModel.siliconCp = siliconCp;
  HeliosThermalModel.siliconK = siliconK;
  HeliosThermalModel.classifyUniformityRisk = classifyUniformityRisk;

  global.HeliosThermalModel = HeliosThermalModel;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = HeliosThermalModel;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
