/**
 * 1D Depth-Resolved Millisecond Flash Lamp Anneal (FLA) Thermal Conduction Model
 * for SCREEN LA-3000-U 300 mm Xenon Flash Lamp Annealer.
 *
 * Physical Sub-Models:
 *   1. Two-Stage Separated Heating Architecture (per US7381928B2, US9437456B2, US20180337076A1, SCREEN 2015 JTG):
 *        - Lower Assist Heating (Preheat Hold): maintains entire 300 mm silicon wafer uniformly at
 *          T_preheat (200–600 °C) prior to flash ignition.
 *        - Upper Xenon Flash Lamp Array (Flash Fire): millisecond high-energy pulse burst in 3 modes:
 *            * Single Pulse (0.8–1.5 ms, adjustable 0.5–10 ms) — classic USJ / NiSi spike flash
 *            * Long Pulse (3.0–10.0 ms, US9437456B2 Long Pulsed Technology) — deep junction anneal
 *            * Soak Pulse (main pulse + sustained soak segment, SCREEN 2015 JTG) — Ge / advanced channel
 *        - Rapid Bulk Self-Quench: immediately after flash termination, heat conducts rapidly from the
 *          thin heated surface layer (0–50 µm) into the cooler 775 µm silicon bulk substrate.
 *   2. 1D Non-Uniform Finite-Volume Depth Mesh (0–775 µm):
 *        rho_Si * cp(T) * dT/dt = d/dz ( k_Si(T) * dT/dz )
 *        - High-resolution surface region 0–150 µm (48 cells, Δz starting ~0.9 µm)
 *        - Smoothly stretched bulk substrate 150–775 µm (28 cells)
 *        - Unconditionally stable Implicit Backward Euler + exact harmonic interface conductance +
 *          Thomas tridiagonal solver (strict diagonally dominant M-matrix, guaranteed 0 NaN).
 *   3. Periodic Visual Flash Cycle Clock (Preheat Hold -> Flash Fire -> Self-Quench) synced to unified
 *      physical simulation time for pulsed blue-white Xenon flash rendering (never continuous halogen!).
 *
 * 注意：未公開之光學吸收耦合係數與下腔輻射／對流邊界常數為工程代表值；實機測溫配置未揭露
 * （專利參考 US20050063448A1 導光棒熱量計 / US20180337076A1 背面輻射溫度計）。
 */
(function (global) {
  'use strict';

  const SIGMA_SB = 5.670374419e-8; // Stefan-Boltzmann constant [W/(m^2·K^4)]
  const KELVIN_OFFSET = 273.15;
  const SI_MELT_TEMP_C = 1414.0;

  const PULSE_MODES = {
    single: { id: 'single', label: 'Single Pulse', shortLabel: 'Single' },
    long: { id: 'long', label: 'Long Pulse', shortLabel: 'Long' },
    soak: { id: 'soak', label: 'Soak Pulse', shortLabel: 'Soak' }
  };

  const DEFAULT_CONFIG = {
    waferDiaMm: 300.0,
    waferThickUm: 780.0,          // Standard 300 mm silicon wafer thickness [780 µm]
    surfaceFineEndUm: 150.0,      // High-resolution surface layer upper bound [µm]
    nSurfaceCells: 48,            // Fine cells in 0–150 µm
    nBulkCells: 28,               // Stretched cells in 150–780 µm
    rhoSi: 2329.0,                // Crystalline silicon density [kg/m^3]

    // Adjustable FLA process parameters
    preheatTempC: 450.0,          // Lower Assist Heating preheat platform (200–600 °C)
    pulseMode: 'single',          // 'single' | 'long' | 'soak'
    pulseWidthMs: 0.8,            // Primary flash pulse duration (0.5–10.0 ms)
    soakDurationMs: 4.0,          // Secondary soak plateau duration for Soak Pulse mode [ms]
    energyDensityJcm2: 27.0,      // Incident Xenon flash energy density (10.0–80.0 J/cm^2)

    // Engineering-representative optical & boundary parameters
    xenonAbsorptance: 0.65,       // Effective Si absorptance for Xenon flash spectrum (400–1100 nm)
    surfaceEmissivity: 0.65,
    topConvCoeffWm2K: 32.0,       // Atmospheric N2 upper-channel convection [W/(m^2·K)]
    backsideCouplingWm2K: 42.0,   // Quartz susceptor pins + N2 gap radiative/conductive coupling to T_preheat
    envTempC: 55.0,               // Upper quartz window reference temperature [°C]

    // Visual periodic pulse cycle duration [s] for real-time chamber animation
    visualCycleSec: 3.2
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function siliconCp(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconCp === 'function') {
      return global.RTPThermalModel.siliconCp(clamp(tempK, 250.0, 1685.0));
    }
    const T = clamp(tempK, 250.0, 1685.0);
    return clamp(813.0 + 0.145 * T - (1.30e7 / (T * T)), 650.0, 1060.0);
  }

  function siliconK(tempK) {
    if (global.RTPThermalModel && typeof global.RTPThermalModel.siliconK === 'function') {
      return global.RTPThermalModel.siliconK(clamp(tempK, 250.0, 1685.0));
    }
    const T = clamp(tempK, 250.0, 1685.0);
    return clamp(148.0 * Math.pow(300.0 / T, 1.30), 18.0, 180.0);
  }

  function buildDepthGrid(waferThickUm, fineEndUm, nFine, nBulk) {
    const totalUm = Math.max(200.0, waferThickUm || 775.0);
    const splitUm = Math.min(totalUm * 0.5, Math.max(50.0, fineEndUm || 150.0));
    const n1 = Math.max(16, Math.round(nFine || 48));
    const n2 = Math.max(10, Math.round(nBulk || 28));
    const N = n1 + n2;

    const dzUm = new Float64Array(N);

    const r1 = 1.045;
    let sum1 = 0.0;
    for (let i = 0; i < n1; i++) {
      dzUm[i] = Math.pow(r1, i);
      sum1 += dzUm[i];
    }
    const scale1 = splitUm / sum1;
    for (let i = 0; i < n1; i++) dzUm[i] *= scale1;

    const bulkUm = totalUm - splitUm;
    const r2 = 1.090;
    let sum2 = 0.0;
    for (let i = 0; i < n2; i++) {
      dzUm[n1 + i] = Math.pow(r2, i);
      sum2 += dzUm[n1 + i];
    }
    const scale2 = bulkUm / sum2;
    for (let i = 0; i < n2; i++) dzUm[n1 + i] *= scale2;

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

  function findDepthForTempUm(depthUm, tempProfileC, targetTempC) {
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

  function smoothstep(x) {
    const t = clamp(x, 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  /**
   * Unnormalized instantaneous Xenon flash pulse shape w(tRelMs) >= 0.
   *   - 'single': asymmetric Xenon capacitor-discharge pulse (fast rise, smooth decay, FWHM ≈ pulseWidthMs)
   *   - 'long':   PFN flat-top smoothed long pulse (US9437456B2, width = pulseWidthMs)
   *   - 'soak':   primary flash spike (pulseWidthMs) + 1/sqrt(t)-tailored soak sustain (soakDurationMs, SCREEN 2015 JTG)
   */
  function evaluateRawPulseShape(tRelMs, mode, pulseWidthMs, soakDurationMs) {
    if (tRelMs <= 0.0) return 0.0;
    const pw = Math.max(0.5, pulseWidthMs);

    if (mode === 'long') {
      if (tRelMs >= pw) return 0.0;
      const edge = Math.min(0.45 * pw, Math.max(0.12 * pw, 0.25));
      if (tRelMs < edge) return smoothstep(tRelMs / edge);
      if (tRelMs > pw - edge) return smoothstep((pw - tRelMs) / edge);
      return 1.0;
    }

    if (mode === 'soak') {
      const soakMs = Math.max(1.0, soakDurationMs || 4.0);
      const totalActive = pw + soakMs;
      if (tRelMs >= totalActive) return 0.0;
      const rampUp = 0.22 * pw;
      const rampDn = Math.min(0.55, 0.14 * soakMs);
      if (tRelMs <= pw) {
        // Primary flash spike bringing surface rapidly to soak temperature
        const rise = tRelMs < rampUp ? smoothstep(tRelMs / Math.max(1e-4, rampUp)) : 1.0;
        const u = tRelMs / pw;
        // Blend smoothly down into soak hold level at u -> 1
        const tailBlend = u > 0.72 ? (1.0 - 0.62 * smoothstep((u - 0.72) / 0.28)) : 1.0;
        return rise * tailBlend;
      }
      // Sustained Soak Pulse segment: ~1/sqrt(t) power decay holds surface temperature nearly flat!
      const tSoak = tRelMs - pw;
      const sustain = 0.38 / Math.sqrt(1.0 + 1.15 * (tSoak / pw));
      const fadeOut = tSoak > (soakMs - rampDn)
        ? smoothstep((soakMs - tSoak) / Math.max(1e-4, rampDn))
        : 1.0;
      return sustain * fadeOut;
    }

    // Default 'single': realistic Xenon flash LCR discharge pulse
    // Peaks near 0.38 * pw, FWHM ≈ 0.95 * pw, smoothly terminates by 2.2 * pw
    const activeEnd = 2.2 * pw;
    if (tRelMs >= activeEnd) return 0.0;
    const s = tRelMs / (0.38 * pw);
    const lcr = Math.pow(s, 1.65) * Math.exp(1.65 * (1.0 - s));
    const cut = tRelMs > 1.85 * pw ? smoothstep((activeEnd - tRelMs) / (0.35 * pw)) : 1.0;
    return lcr * cut;
  }

  class FLAThermalModel {
    constructor(options) {
      this.cfg = Object.assign({}, DEFAULT_CONFIG, options || {});

      this.preheatTempC = clamp(this.cfg.preheatTempC, 200.0, 600.0);
      this.pulseMode = PULSE_MODES[this.cfg.pulseMode] ? this.cfg.pulseMode : 'single';
      this.pulseWidthMs = clamp(this.cfg.pulseWidthMs, 0.5, 10.0);
      this.soakDurationMs = clamp(this.cfg.soakDurationMs !== undefined ? this.cfg.soakDurationMs : 4.0, 1.0, 10.0);
      this.energyDensityJcm2 = clamp(this.cfg.energyDensityJcm2, 10.0, 80.0);
      this.envTempC = clamp(this.cfg.envTempC !== undefined ? this.cfg.envTempC : 55.0, 20.0, 150.0);

      // Build 1D depth mesh & allocate Thomas solver scratch arrays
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

      this.simTime = 0.0;
      this.cyclePhaseNorm = 0.0; // [0, 1) visual cycle phase
      this.phaseId = 'preheat';  // 'preheat' | 'flash' | 'quench'
      this.phaseLabel = 'Preheat Hold';
      this.flashIntensity = 0.0; // [0, 1] instantaneous visual Xenon flash arc intensity
      this.currentCurveTimeMs = 0.0;
      this.currentSurfaceTempC = this.preheatTempC;
      this.currentBacksideTempC = this.preheatTempC;

      this.solution = null;
      this._dirty = true;

      this.solvePulse();
      this._updateVisualCycle();
    }

    setParams(opts) {
      if (!opts || typeof opts !== 'object') return this.getState();
      let changed = false;

      if (typeof opts.preheatTempC === 'number' && Number.isFinite(opts.preheatTempC)) {
        const v = clamp(opts.preheatTempC, 200.0, 600.0);
        if (Math.abs(v - this.preheatTempC) > 1e-9) { this.preheatTempC = v; changed = true; }
      }
      if (typeof opts.pulseMode === 'string' && PULSE_MODES[opts.pulseMode] && opts.pulseMode !== this.pulseMode) {
        this.pulseMode = opts.pulseMode;
        changed = true;
      }
      if (typeof opts.pulseWidthMs === 'number' && Number.isFinite(opts.pulseWidthMs)) {
        const v = clamp(opts.pulseWidthMs, 0.5, 10.0);
        if (Math.abs(v - this.pulseWidthMs) > 1e-9) { this.pulseWidthMs = v; changed = true; }
      }
      if (typeof opts.soakDurationMs === 'number' && Number.isFinite(opts.soakDurationMs)) {
        const v = clamp(opts.soakDurationMs, 1.0, 10.0);
        if (Math.abs(v - this.soakDurationMs) > 1e-9) { this.soakDurationMs = v; changed = true; }
      }
      if (typeof opts.energyDensityJcm2 === 'number' && Number.isFinite(opts.energyDensityJcm2)) {
        const v = clamp(opts.energyDensityJcm2, 10.0, 80.0);
        if (Math.abs(v - this.energyDensityJcm2) > 1e-9) { this.energyDensityJcm2 = v; changed = true; }
      }
      if (typeof opts.envTempC === 'number' && Number.isFinite(opts.envTempC)) {
        const v = clamp(opts.envTempC, 20.0, 150.0);
        if (Math.abs(v - this.envTempC) > 1e-9) { this.envTempC = v; changed = true; }
      }

      if (changed) {
        this._dirty = true;
        this.solvePulse();
        this._updateVisualCycle();
      }
      return this.getState();
    }

    reset(opts) {
      if (opts) this.setParams(opts);
      this.simTime = 0.0;
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      this._updateVisualCycle();
      return this.getState();
    }

    /**
     * Solve 1D depth-resolved transient heat conduction across all 3 FLA stages:
     *   Stage 1: Preheat Hold (flat lower assist-heating baseline at T_preheat)
     *   Stage 2: Flash Fire (Single / Long / Soak upper Xenon flash pulse)
     *   Stage 3: Rapid Bulk Self-Quench (post-flash conduction into cooler 775 µm silicon bulk)
     */
    solvePulse() {
      const g = this.grid;
      const N = g.N;
      const dzM = g.dzM;
      const rhoSi = this.cfg.rhoSi || 2329.0;

      const mode = this.pulseMode;
      const pwMs = this.pulseWidthMs;
      const soakMs = mode === 'soak' ? this.soakDurationMs : 0.0;
      const activeFlashMs = mode === 'single'
        ? (2.2 * pwMs)
        : (mode === 'soak' ? (pwMs + soakMs) : pwMs);

      // Clear two-stage timeline: Preheat Hold plateau -> Flash Fire -> Rapid Bulk Self-Quench
      const preheatHoldMs = Math.max(2.0, Math.min(6.0, activeFlashMs * 0.65));
      const quenchWindowMs = Math.max(4.5, Math.min(18.0, activeFlashMs * 1.85));
      const flashStartMs = preheatHoldMs;
      const flashEndMs = flashStartMs + activeFlashMs;
      const totalTimeMs = flashEndMs + quenchWindowMs;

      const nPreheatSteps = 32;
      const nActiveSteps = 140;
      const nQuenchSteps = 108;
      const nTotalSteps = nPreheatSteps + nActiveSteps + nQuenchSteps;

      const dtPreheatSec = (preheatHoldMs * 1e-3) / nPreheatSteps;
      const dtActiveSec = (activeFlashMs * 1e-3) / nActiveSteps;
      const dtQuenchSec = (quenchWindowMs * 1e-3) / nQuenchSteps;

      // Build step dt array & raw flash pulse waveform, normalizing total energy strictly to energyDensityJcm2
      const stepDtSec = new Float64Array(nTotalSteps);
      const stepTimeMs = new Float64Array(nTotalSteps + 1);
      const rawPulse = new Float64Array(nTotalSteps);

      let tAccMs = 0.0;
      stepTimeMs[0] = 0.0;
      let pulseAreaSec = 0.0;

      for (let s = 0; s < nTotalSteps; s++) {
        const dtS = s < nPreheatSteps
          ? dtPreheatSec
          : (s < nPreheatSteps + nActiveSteps ? dtActiveSec : dtQuenchSec);
        stepDtSec[s] = dtS;
        const tMidMs = tAccMs + 0.5 * dtS * 1000.0;
        tAccMs += dtS * 1000.0;
        stepTimeMs[s + 1] = tAccMs;

        const tRelMs = tMidMs - flashStartMs;
        const w = (tRelMs > 0.0 && tRelMs < activeFlashMs)
          ? evaluateRawPulseShape(tRelMs, mode, pwMs, soakMs)
          : 0.0;
        rawPulse[s] = w;
        pulseAreaSec += w * dtS;
      }

      // Absorbed flash energy per unit area [J/m^2]: 1 J/cm^2 = 1e4 J/m^2
      const absorbedFluenceJm2 = this.energyDensityJcm2 * 1e4 * (this.cfg.xenonAbsorptance || 0.65);
      const fluxScaleWm2 = pulseAreaSec > 1e-12 ? (absorbedFluenceJm2 / pulseAreaSec) : 0.0;

      const TpreK = this.preheatTempC + KELVIN_OFFSET;
      const TenvK = this.envTempC + KELVIN_OFFSET;
      const epsSurf = this.cfg.surfaceEmissivity || 0.65;
      const hConvTop = this.cfg.topConvCoeffWm2K || 32.0;
      const hBack = this.cfg.backsideCouplingWm2K || 42.0;

      const T = this._T;
      const TNext = this._TNext;
      const kArr = this._kArr;
      const lower = this._lower;
      const diag = this._diag;
      const upper = this._upper;
      const rhs = this._rhs;

      T.fill(TpreK);

      const timeProfileMs = new Array(nTotalSteps + 1);
      const surfaceTempProfileC = new Array(nTotalSteps + 1);
      const backsideTempProfileC = new Array(nTotalSteps + 1);
      const flashFluxProfileKwCm2 = new Array(nTotalSteps + 1);

      timeProfileMs[0] = 0.0;
      surfaceTempProfileC[0] = this.preheatTempC;
      backsideTempProfileC[0] = this.preheatTempC;
      flashFluxProfileKwCm2[0] = 0.0;

      let peakSurfaceK = TpreK;
      let peakBacksideK = TpreK;
      let peakTimeMs = flashStartMs;
      let maxFluxWm2 = 0.0;
      const peakDepthTempK = new Float64Array(N);
      peakDepthTempK.set(T);

      for (let step = 0; step < nTotalSteps; step++) {
        const dt = stepDtSec[step];
        const qFlash = rawPulse[step] * fluxScaleWm2;
        if (qFlash > maxFluxWm2) maxFluxWm2 = qFlash;

        // During Preheat Hold (before flashStartMs), lower assist lamps hold wafer isothermally at T_preheat
        if (step < nPreheatSteps) {
          timeProfileMs[step + 1] = stepTimeMs[step + 1];
          surfaceTempProfileC[step + 1] = this.preheatTempC;
          backsideTempProfileC[step + 1] = this.preheatTempC;
          flashFluxProfileKwCm2[step + 1] = 0.0;
          continue;
        }

        for (let i = 0; i < N; i++) {
          kArr[i] = siliconK(T[i]);
        }

        // Linearized radiative + convective losses on top surface (z = 0)
        const T0 = T[0];
        const hRadTop = epsSurf * SIGMA_SB * (T0 + TenvK) * (T0 * T0 + TenvK * TenvK);
        const hTopLoss = hRadTop + hConvTop;

        // Backside (z = 775 µm) linearized radiative + assist-chamber coupling to T_preheat
        const TN = T[N - 1];
        const hRadBot = epsSurf * SIGMA_SB * (TN + TpreK) * (TN * TN + TpreK * TpreK);
        const hBotCouple = hBack + hRadBot;

        // Assemble strictly diagonally dominant Implicit Backward Euler system (M-matrix -> 0 NaN)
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
            gDn = 1.0 / (0.5 * dzM[i] / kArr[i] + 1.0 / Math.max(1.0, hBotCouple));
          }

          lower[i] = i > 0 ? -gUp : 0.0;
          upper[i] = i < N - 1 ? -gDn : 0.0;

          let dVal = cap + gUp + gDn;
          let rVal = cap * T[i];

          if (i === 0) {
            dVal += hTopLoss;
            rVal += qFlash + hTopLoss * TenvK;
          }
          if (i === N - 1) {
            rVal += gDn * TpreK;
          }

          diag[i] = dVal;
          rhs[i] = rVal;
        }

        solveTridiagonal(lower, diag, upper, rhs, TNext, this._cPrime, this._dPrime, N);

        for (let i = 0; i < N; i++) {
          TNext[i] = clamp(TNext[i], 250.0, 2200.0);
        }
        T.set(TNext);

        const tMs = stepTimeMs[step + 1];
        const surfC = T[0] - KELVIN_OFFSET;
        const backC = T[N - 1] - KELVIN_OFFSET;

        timeProfileMs[step + 1] = tMs;
        surfaceTempProfileC[step + 1] = surfC;
        backsideTempProfileC[step + 1] = backC;
        flashFluxProfileKwCm2[step + 1] = qFlash * 1e-7; // W/m^2 -> kW/cm^2

        if (T[0] > peakSurfaceK) {
          peakSurfaceK = T[0];
          peakTimeMs = tMs;
          peakDepthTempK.set(T);
        }
        if (T[N - 1] > peakBacksideK) {
          peakBacksideK = T[N - 1];
        }
      }

      // Build depth profile array [0 .. 775 µm] at the peak surface temperature instant
      const depthUm = new Array(N + 2);
      const peakDepthTempC = new Array(N + 2);
      depthUm[0] = 0.0;
      peakDepthTempC[0] = peakDepthTempK[0] - KELVIN_OFFSET;
      for (let i = 0; i < N; i++) {
        depthUm[i + 1] = g.zCenterUm[i];
        peakDepthTempC[i + 1] = peakDepthTempK[i] - KELVIN_OFFSET;
      }
      depthUm[N + 1] = g.totalUm;
      peakDepthTempC[N + 1] = peakDepthTempK[N - 1] - KELVIN_OFFSET;

      const T_peak_surface = peakSurfaceK - KELVIN_OFFSET;
      const T_peak_backside_at_peak = peakDepthTempK[N - 1] - KELVIN_OFFSET;
      const T_peak_backside = Math.max(T_peak_backside_at_peak, peakBacksideK - KELVIN_OFFSET);
      const deltaT_front_back = Math.max(0.0, T_peak_surface - T_peak_backside_at_peak);
      const jumpSurfaceC = Math.max(0.0, T_peak_surface - this.preheatTempC);

      // Thermal diffusion length metrics:
      //   1. Exact 50% surface-rise penetration depth from solved depth profile (thermalDiffusionLengthUm / z50)
      //   2. 10% penetration depth (z10)
      //   3. Analytical characteristic diffusion length L_th = sqrt(2 * alpha_Si * tau_eff) [µm]
      const z50Um = findDepthForTempUm(depthUm, peakDepthTempC, this.preheatTempC + 0.5 * jumpSurfaceC);
      const z10Um = findDepthForTempUm(depthUm, peakDepthTempC, this.preheatTempC + 0.1 * jumpSurfaceC);
      const TavgK = 0.5 * (TpreK + peakSurfaceK);
      const alphaAvg = siliconK(TavgK) / (rhoSi * siliconCp(TavgK));
      const tauEffSec = (mode === 'soak' ? (pwMs + 0.5 * soakMs) : pwMs) * 1e-3;
      const analyticalDiffusionLengthUm = Math.sqrt(Math.max(0.0, 2.0 * alphaAvg * tauEffSec)) * 1e6;

      this.solution = {
        T_preheat: this.preheatTempC,
        T_peak_surface,
        T_peak_backside,
        T_backside_at_peak: T_peak_backside_at_peak,
        deltaT_front_back,
        jumpSurfaceC,
        pulseMode: mode,
        pulseModeLabel: (PULSE_MODES[mode] && PULSE_MODES[mode].label) || 'Single Pulse',
        pulseWidthMs: pwMs,
        soakDurationMs: soakMs,
        energyDensityJcm2: this.energyDensityJcm2,
        peakFluxKwCm2: maxFluxWm2 * 1e-7,
        thermalDiffusionLengthUm: z50Um,
        thermalDepth50Um: z50Um,
        thermalDepth10Um: z10Um,
        analyticalDiffusionLengthUm,
        preheatHoldMs,
        flashStartMs,
        flashEndMs,
        activeFlashMs,
        quenchWindowMs,
        totalTimeMs,
        peakTimeMs,
        timeProfileMs,
        surfaceTempProfileC,
        backsideTempProfileC,
        flashFluxProfileKwCm2,
        depthUm,
        peakDepthTempC,
        waferThickUm: g.totalUm
      };
      this._dirty = false;
      return this.solution;
    }

    /**
     * Sample solved T_surface(tMs), T_backside(tMs), and normalized flash intensity at curve time tMs.
     */
    _sampleCurveAtMs(tMs) {
      const sol = this.solution;
      if (!sol || !sol.timeProfileMs || sol.timeProfileMs.length < 2) {
        return { surfC: this.preheatTempC, backC: this.preheatTempC, fluxNorm: 0.0 };
      }
      const tArr = sol.timeProfileMs;
      const sArr = sol.surfaceTempProfileC;
      const bArr = sol.backsideTempProfileC;
      const fArr = sol.flashFluxProfileKwCm2;
      const last = tArr.length - 1;
      const t = clamp(tMs, tArr[0], tArr[last]);
      let lo = 0;
      let hi = last;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (tArr[mid] <= t) lo = mid;
        else hi = mid;
      }
      const span = Math.max(1e-9, tArr[hi] - tArr[lo]);
      const f = clamp((t - tArr[lo]) / span, 0.0, 1.0);
      const surfC = sArr[lo] * (1.0 - f) + sArr[hi] * f;
      const backC = bArr[lo] * (1.0 - f) + bArr[hi] * f;
      const flux = fArr[lo] * (1.0 - f) + fArr[hi] * f;
      const peakF = Math.max(1e-6, sol.peakFluxKwCm2 || 1.0);
      return { surfC, backC, fluxNorm: clamp(flux / peakF, 0.0, 1.0) };
    }

    /**
     * Map continuous physical simulation time into the periodic FLA visual cycle
     * (Preheat Hold -> Flash Fire [ms burst] -> Rapid Bulk Self-Quench) so the upper Xenon
     * flash lamp array visibly pulses blue-white rather than glowing continuously like halogen!
     */
    _updateVisualCycle() {
      if (this._dirty || !this.solution) this.solvePulse();
      const sol = this.solution;
      const cycleSec = Math.max(1.2, this.cfg.visualCycleSec || 3.2);
      const u = ((this.simTime % cycleSec) + cycleSec) % cycleSec;
      const phaseNorm = u / cycleSec;
      this.cyclePhaseNorm = phaseNorm;

      // Map visual phaseNorm [0, 1) onto the 3 physical stages of the millisecond curve:
      //   [0.00, 0.42): Preheat Hold (0 .. flashStartMs)
      //   [0.42, 0.58): Flash Fire   (flashStartMs .. flashEndMs) — intense blue-white Xenon burst!
      //   [0.58, 1.00): Self-Quench  (flashEndMs .. totalTimeMs)
      let tCurveMs;
      if (phaseNorm < 0.42) {
        this.phaseId = 'preheat';
        this.phaseLabel = 'Preheat Hold';
        tCurveMs = (phaseNorm / 0.42) * sol.flashStartMs;
      } else if (phaseNorm < 0.58) {
        this.phaseId = 'flash';
        this.phaseLabel = 'Flash Fire';
        const f = (phaseNorm - 0.42) / 0.16;
        tCurveMs = sol.flashStartMs + f * sol.activeFlashMs;
      } else {
        this.phaseId = 'quench';
        this.phaseLabel = 'Self-Quench';
        const f = (phaseNorm - 0.58) / 0.42;
        tCurveMs = sol.flashEndMs + f * sol.quenchWindowMs;
      }

      const smp = this._sampleCurveAtMs(tCurveMs);
      this.currentCurveTimeMs = tCurveMs;
      this.currentSurfaceTempC = smp.surfC;
      this.currentBacksideTempC = smp.backC;
      this.flashIntensity = this.phaseId === 'flash' ? Math.max(0.22, smp.fluxNorm) : 0.0;
    }

    /**
     * Advance visual flash cycle clock on unified physical time dt [s].
     */
    step(dt) {
      const safeDt = (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) ? dt : 0.0;
      this.simTime += safeDt;
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      this._updateVisualCycle();
      return this.getState();
    }

    /**
     * Evaluate effective wafer surface temperature [°C] for 2D CFD thermal boundary coupling
     * (uniform across 300 mm full-wafer Xenon flash illumination; rises transiently during Flash Fire).
     */
    sampleWaferSurfaceTempC(rAbsMm) {
      if (this._dirty || !this.solution) this.solvePulse();
      const rFrac = clamp(Math.abs(Number(rAbsMm) || 0) / 150.0, 0.0, 1.0);
      // Slight natural edge roll-off (< 1.5% of jump) from finite reflector span
      const edgeFactor = 1.0 - 0.015 * rFrac * rFrac;
      const jumpNow = Math.max(0.0, this.currentSurfaceTempC - this.preheatTempC);
      return this.preheatTempC + jumpNow * edgeFactor;
    }

    /**
     * Return full telemetry snapshot for UI, charts, renderers, and CFD coupling.
     */
    getState() {
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      const sol = this.solution;
      return {
        simTime: this.simTime,
        T_preheat: sol.T_preheat,
        T_peak_surface: sol.T_peak_surface,
        T_peak_backside: sol.T_peak_backside,
        T_backside_at_peak: sol.T_backside_at_peak,
        deltaT_front_back: sol.deltaT_front_back,
        jumpSurfaceC: sol.jumpSurfaceC,
        pulseMode: sol.pulseMode,
        pulseModeLabel: sol.pulseModeLabel,
        pulseWidthMs: sol.pulseWidthMs,
        soakDurationMs: sol.soakDurationMs,
        energyDensityJcm2: sol.energyDensityJcm2,
        peakFluxKwCm2: sol.peakFluxKwCm2,
        thermalDiffusionLengthUm: sol.thermalDiffusionLengthUm,
        thermalDepth50Um: sol.thermalDepth50Um,
        thermalDepth10Um: sol.thermalDepth10Um,
        analyticalDiffusionLengthUm: sol.analyticalDiffusionLengthUm,
        preheatHoldMs: sol.preheatHoldMs,
        flashStartMs: sol.flashStartMs,
        flashEndMs: sol.flashEndMs,
        activeFlashMs: sol.activeFlashMs,
        quenchWindowMs: sol.quenchWindowMs,
        totalTimeMs: sol.totalTimeMs,
        peakTimeMs: sol.peakTimeMs,
        timeProfileMs: sol.timeProfileMs,
        surfaceTempProfileC: sol.surfaceTempProfileC,
        backsideTempProfileC: sol.backsideTempProfileC,
        flashFluxProfileKwCm2: sol.flashFluxProfileKwCm2,
        depthUm: sol.depthUm,
        peakDepthTempC: sol.peakDepthTempC,
        waferThickUm: sol.waferThickUm,
        // Live visual flash cycle state
        cyclePhaseNorm: this.cyclePhaseNorm,
        phaseId: this.phaseId,
        phaseLabel: this.phaseLabel,
        flashIntensity: this.flashIntensity,
        currentCurveTimeMs: this.currentCurveTimeMs,
        currentSurfaceTempC: this.currentSurfaceTempC,
        currentBacksideTempC: this.currentBacksideTempC
      };
    }
  }

  FLAThermalModel.DEFAULT_CONFIG = DEFAULT_CONFIG;
  FLAThermalModel.PULSE_MODES = PULSE_MODES;
  FLAThermalModel.SI_MELT_TEMP_C = SI_MELT_TEMP_C;
  FLAThermalModel.siliconCp = siliconCp;
  FLAThermalModel.siliconK = siliconK;

  global.FLAThermalModel = FLAThermalModel;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FLAThermalModel;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
