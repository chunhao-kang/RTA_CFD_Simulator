/**
 * 1D Depth-Resolved Microsecond/Millisecond CO2 Laser Spike Anneal (LSA) Thermal Model
 * for Veeco LSA101® 300 mm Open Atmospheric Single-Beam Scanning Platform.
 *
 * Physical Model & Hardware Authenticity (Pure Single-Beam Rofin CO2 10.6 µm):
 *   - Left-side Independent Optical Module (US8014427B1 FIG. 1A/1C, US8691598B1 FIG. 1):
 *     Rofin CO2 Laser (20, 10.6 µm) -> FM1 -> FM2 -> CL1 -> SF1 (Spatial Filter) -> CL2 -> FM3 -> FM4
 *     -> Knife-Edge Aperture (50) -> CRL -> CFL -> Turning Mirror (34), entering the open ATM air domain
 *     at p-polarized Brewster angle (~74°–75° to Si surface normal) to form a sharp Line Image on the 300 mm wafer.
 *   - Dual-Loop Closed-Loop Noise Suppression & Temperature Control (US8691598B1 & US7744274B1):
 *     * Inner Loop L1: Weak diffraction grating Grating (36G) on Turning Mirror (34) (downstream of CRL/CFL
 *       beam shaping) -> narrow-band Filter (61) -> HgCdTe (60) Power Detector -> CO2 laser power PID.
 *     * Outer Loop L2: Right-side Brewster (65°–75°) thermal emission pickup -> P-polarizer -> Relay Lens
 *       -> Fiber Bundle -> 10 kHz Emission Detector (~±10°C stability) -> E/T Logic (120) -> LPF (130)
 *       -> outer PID feedback to CO2 laser.
 *   - 4-Layer Heated Wafer Chuck (US7731798B2 FIG. 2 & 7C: Top Plate, Heater Module, Insulator,
 *     Cooling Plate) + symmetric outer-edge Lift Pins (700, passing through Cooling Plate holes 720,
 *     retracted flush into Top Plate edge recesses during anneal) + peripheral thin planar-ring
 *     Water-Cooled Skirt (500, planar member 501 + cooling channel strictly outside Lift Pins), carried on an
 *     XY Scanning Stage (25–1000 mm/s) performing serpentine raster scans (dwell 0.2–40 ms).
 *   - 1D Non-Uniform Finite-Volume Depth Conduction (0–775 µm):
 *       rho_Si * cp(T) * dT/dt = d/dz ( k_Si(T) * dT/dz )
 *     with Implicit Backward Euler + harmonic interface conductance + Thomas tridiagonal solver
 *     (strict diagonally dominant M-matrix, guaranteed 0 NaN).
 *   - Normalized Optical Coupling (opticalCouplingFactor = 1.0): absorbed peak flux computed directly
 *     from physical incident power density (laserPowerDensityKwCm2 * 1e7 * effAbs), outputting exact
 *     Gaussian FWHM absorbed fluence (J/cm² abs).
 *
 * Sources cited (verified public patents & references only):
 *   - US8014427B1 (FIG. 1A/1C: CO2 laser folded optics FM1 -> FM2 -> CL1 -> SF1 -> CL2 -> FM3 -> FM4 -> Knife-Edge (50) -> CRL -> CFL)
 *   - US7744274B1 (FIG. 1: Brewster thermal emission collection P-polarizer, Relay Lens, Fiber Bundle, 10 kHz Detector)
 *   - US8691598B1 (FIG. 1: Dual-loop control — Inner Loop L1 Turning Mirror 34 / Grating 36G -> Filter 61 -> HgCdTe 60 + Outer Loop L2 E/T Logic 120 -> LPF 130 -> PID)
 *   - US7731798B2 (FIG. 2 & 7C: 4-layer Heated Chuck, Lift Pins 700, Water-Cooled Skirt 500)
 *   - Ultratech LSA101 Datasheet / Semiconductor Digest 2014
 */
(function (global) {
  'use strict';

  const SIGMA_SB = 5.670374419e-8;   // Stefan-Boltzmann constant [W/(m^2·K^4)]
  const KELVIN_OFFSET = 273.15;
  const SI_MELT_TEMP_C = 1414.0;     // Crystalline silicon melting point [°C]
  const GAUSS_FWHM_INT = Math.sqrt(Math.PI / (4.0 * Math.LN2)); // ~1.06446701943

  const DEFAULT_CONFIG = {
    waferDiaMm: 300.0,
    waferThickUm: 775.0,             // Standard 300 mm Si wafer thickness [µm]
    surfaceFineEndUm: 150.0,         // High-resolution surface layer [µm]
    nSurfaceCells: 48,               // Fine cells in 0–150 µm
    nBulkCells: 28,                  // Stretched bulk cells in 150–775 µm
    rhoSi: 2329.0,                   // Crystalline silicon density [kg/m^3]

    // Adjustable Veeco LSA101 pure Single-Beam process parameters
    chuckTempC: 400.0,               // Heated Chuck temp (150–450°C; US7731798B2 ~400°C)
    dwellTimeMs: 0.4,                // Laser dwell time (0.2–40.0 ms; min 200 µs)
    laserPowerDensityKwCm2: 58.5,    // Physical incident 10.6 µm Rofin CO2 line beam power density [kW/cm²] (~15.4 J/cm² abs @ 0.4 ms)

    // Fixed Rofin CO2 optical & dual-loop closed-loop pyrometry parameters
    wavelengthUm: 10.6,              // Rofin CO2 laser wavelength [µm]
    brewsterAngleDeg: 74.5,          // p-polarized Brewster incidence angle to Si normal (~74°–75°)
    beamWidthUm: 60.0,               // Narrow 10.6 µm line beam short-axis width [µm] (w = 60 µm; v_x = w / dwell)
    beamLengthMm: 7.6,               // Line beam long-axis physical footprint [mm] (L = 7.6 mm; Step = 3.8 mm, 50% Overlap / 2X)
    pyroRateKhz: 10.0,               // 10 kHz Thermal Emission Detector closed-loop sampling rate (Outer Loop L2)
    pyroStabilityC: 10.0,            // ~±10°C closed-loop stability

    // Optical & thermal boundary parameters (normalized opticalCouplingFactor = 1.0)
    co2AbsorptanceBase: 0.62,        // p-polarized 10.6 µm Brewster absorptance on heated/doped Si
    opticalCouplingFactor: 1.0,      // Normalized unity coupling: q_abs = P_inc * effAbs
    surfaceEmissivity: 0.65,         // Silicon surface thermal emissivity
    ambientConvCoeffWm2K: 16.0,      // Open ATM (~760 Torr) natural convection + mild stage motion [W/(m^2·K)]
    chuckContactConductanceWm2K: 8000.0, // Heated Wafer Chuck backside contact heat-sink conductance [W/(m^2·K)]
    envTempC: 25.0,                  // Open atmospheric cleanroom ambient temperature [°C]

    // XY Scanning Stage raster geometry (wafer moves under fixed Line Image at x=0, z=0)
    stageStrokeXMm: 72.0,            // Bounded X-stage translation stroke (±72 mm)
    rasterPitchMm: 22.0,             // Y/Z-stage raster step pitch between passes [mm]
    stageMaxZMm: 44.0                // Bounded Z-stage cross-scan stroke (±44 mm)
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

  class LSAThermalModel {
    constructor(options) {
      this.cfg = Object.assign({}, DEFAULT_CONFIG, options || {});

      this.chuckTempC = clamp(this.cfg.chuckTempC, 150.0, 450.0);
      this.dwellTimeMs = clamp(this.cfg.dwellTimeMs, 0.2, 40.0);
      this.laserPowerDensityKwCm2 = clamp(this.cfg.laserPowerDensityKwCm2, 10.0, 150.0);
      this.beamWidthUm = clamp(this.cfg.beamWidthUm || 60.0, 30.0, 200.0);
      this.envTempC = clamp(this.cfg.envTempC !== undefined ? this.cfg.envTempC : 25.0, 15.0, 60.0);

      // Build 1D depth mesh & allocate Thomas solver scratch buffers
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

      // XY Scanning Stage raster geometry (wafer + heated chuck move under FIXED optical head at x=0, z=0)
      this.waferRadiusMm = (this.cfg.waferDiaMm || 300.0) * 0.5;
      this.beamLengthMm = clamp(this.cfg.beamLengthMm || 7.6, 4.0, 45.0);
      this.stageStrokeXMm = clamp(this.cfg.stageStrokeXMm || 72.0, 30.0, 95.0);
      this.rasterPitchMm = clamp(this.cfg.rasterPitchMm || 22.0, 10.0, 40.0);
      this.stageMaxZMm = clamp(this.cfg.stageMaxZMm || 44.0, 15.0, 70.0);
      this._buildRasterLanes();

      this.simTime = 0.0;
      this.passIndex = 1;
      this.passProgress = 0.5;
      this.stageVelDir = 1;          // +1: XY stage moving right (+X); -1: XY stage moving left (-X)
      this.stageOffsetXMm = 0.0;     // World X center of moving wafer + chuck [mm]
      this.stageOffsetZMm = 0.0;     // World Z center of moving wafer + chuck [mm]
      this.waferLocalBeamXMm = 0.0;  // Where fixed beam (x_world=0) hits on wafer local X
      this.waferLocalBeamZMm = 0.0;  // Where fixed beam (z_world=0) hits on wafer local Z

      this.solution = null;
      this._dirty = true;

      this.solvePulse();
      this._updateStagePosition();
    }

    _buildRasterLanes() {
      const pitch = this.rasterPitchMm;
      const maxZ = this.stageMaxZMm;
      const nHalf = Math.max(1, Math.floor(maxZ / pitch));
      const lanes = [];
      for (let k = -nHalf; k <= nHalf; k++) {
        lanes.push(k * pitch);
      }
      this.rasterLanesZMm = lanes;
      this.totalPasses = lanes.length;
    }

    /**
     * Derive physical XY stage scan velocity consistently from line beam width and dwell time:
     *   v_x [mm/s] = (beamWidthUm * 1e-3 [mm]) / (dwellTimeMs * 1e-3 [s]) = beamWidthUm / dwellTimeMs
     * Example (w = 60 µm): 60 µm / 0.4 ms = 150 mm/s; 60 µm / 0.2 ms = 300 mm/s; 60 µm / 1.0 ms = 60 mm/s; 60 µm / 5.0 ms = 12 mm/s.
     */
    computeScanSpeedMmS() {
      return this.beamWidthUm / Math.max(0.05, this.dwellTimeMs);
    }

    /**
     * Effective CO2 10.6 µm p-polarized Brewster-angle absorptance (pure Single-Beam Rofin CO2).
     * Above ~300°C, thermal free-carrier absorption reaches the base Brewster absorptance (~0.62).
     * Below 300°C, free-carrier concentration drops so 10.6 µm absorption rolls off smoothly.
     */
    computeEffectiveCo2Absorptance() {
      const baseAbs = this.cfg.co2AbsorptanceBase || 0.62;
      if (this.chuckTempC >= 300.0) return baseAbs;
      // Smooth free-carrier roll-off from 300°C down to 150°C
      const frac = clamp((this.chuckTempC - 150.0) / 150.0, 0.0, 1.0);
      return baseAbs * (0.68 + 0.32 * frac);
    }

    setParams(opts) {
      if (!opts || typeof opts !== 'object') return this.getState();
      let changed = false;

      if (typeof opts.chuckTempC === 'number' && Number.isFinite(opts.chuckTempC)) {
        const val = clamp(opts.chuckTempC, 150.0, 450.0);
        if (Math.abs(val - this.chuckTempC) > 1e-9) {
          this.chuckTempC = val;
          changed = true;
        }
      }
      if (typeof opts.dwellTimeMs === 'number' && Number.isFinite(opts.dwellTimeMs)) {
        const val = clamp(opts.dwellTimeMs, 0.2, 40.0);
        if (Math.abs(val - this.dwellTimeMs) > 1e-9) {
          this.dwellTimeMs = val;
          changed = true;
        }
      }
      if (typeof opts.laserPowerDensityKwCm2 === 'number' && Number.isFinite(opts.laserPowerDensityKwCm2)) {
        const val = clamp(opts.laserPowerDensityKwCm2, 10.0, 150.0);
        if (Math.abs(val - this.laserPowerDensityKwCm2) > 1e-9) {
          this.laserPowerDensityKwCm2 = val;
          changed = true;
        }
      }
      if (typeof opts.beamWidthUm === 'number' && Number.isFinite(opts.beamWidthUm)) {
        const val = clamp(opts.beamWidthUm, 30.0, 200.0);
        if (Math.abs(val - this.beamWidthUm) > 1e-9) {
          this.beamWidthUm = val;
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
      this._updateStagePosition();
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      return this.getState();
    }

    /**
     * Solve 1D depth-resolved nonlinear transient heat conduction across one single-beam LSA laser pass:
     *   - Backside (z = 775 µm): Heated Wafer Chuck heat-sink Robin BC at T_chuck (150–450°C)
     *   - Surface (z = 0 µm):
     *       * Pure Single-Beam Rofin CO2 10.6 µm p-polarized line beam Gaussian spike (FWHM = dwellTimeMs)
     *       * Absorbed heat flux: qMainPeakWm2 = laserPowerDensityKwCm2 * 1e7 * effAbs (opticalCouplingFactor = 1.0)
     *       * Absorbed fluence: qMainPeakWm2 * 1e-4 * sqrt(pi / (4 ln 2)) * dwellSec [J/cm²]
     *       * Radiative + open-atmospheric natural convection cooling + rapid Si bulk self-quench
     */
    solvePulse() {
      const g = this.grid;
      const N = g.N;
      const dzM = g.dzM;
      const rhoSi = this.cfg.rhoSi;

      const dwellMs = this.dwellTimeMs;
      const dwellSec = dwellMs * 1e-3;

      // Time window layout (in multiples of CO2 dwell time)
      const tMainCenterSec = 2.0 * dwellSec;
      const tTotalSec = 7.0 * dwellSec;
      const nSteps = 280;
      const dt = tTotalSec / nSteps;

      const TchuckK = this.chuckTempC + KELVIN_OFFSET;
      const TenvK = this.envTempC + KELVIN_OFFSET;
      const epsSurf = this.cfg.surfaceEmissivity || 0.65;
      const hConv = this.cfg.ambientConvCoeffWm2K || 16.0;
      const hChuck = Math.max(500.0, this.cfg.chuckContactConductanceWm2K || 8000.0);

      const effAbs = this.computeEffectiveCo2Absorptance();
      const optFactor = this.cfg.opticalCouplingFactor !== undefined ? this.cfg.opticalCouplingFactor : 1.0;
      const qMainPeakWm2 = this.laserPowerDensityKwCm2 * 1e7 * effAbs * optFactor;
      const absorbedFluenceJCm2 = qMainPeakWm2 * 1e-4 * GAUSS_FWHM_INT * dwellSec;
      const incidentFluenceJCm2 = this.laserPowerDensityKwCm2 * 1e3 * GAUSS_FWHM_INT * dwellSec;

      const gaussCoeff = 4.0 * Math.LN2;

      const T = this._T;
      const TNext = this._TNext;
      const kArr = this._kArr;
      const lower = this._lower;
      const diag = this._diag;
      const upper = this._upper;
      const rhs = this._rhs;

      T.fill(TchuckK);

      const timeProfileMs = new Array(nSteps + 1);
      const surfaceTempProfileC = new Array(nSteps + 1);
      const backsideTempProfileC = new Array(nSteps + 1);
      const fluxProfileKwCm2 = new Array(nSteps + 1);

      timeProfileMs[0] = 0.0;
      surfaceTempProfileC[0] = this.chuckTempC;
      backsideTempProfileC[0] = this.chuckTempC;
      fluxProfileKwCm2[0] = 0.0;

      let peakSurfaceK = TchuckK;
      let peakBacksideK = TchuckK;
      let peakTimeMs = tMainCenterSec * 1000.0;
      let maxRampRateCPerS = 0.0;
      const peakDepthTempK = new Float64Array(N);
      peakDepthTempK.set(T);

      for (let step = 1; step <= nSteps; step++) {
        const tSec = step * dt;
        const tMidSec = tSec - 0.5 * dt;

        const uMain = (tMidSec - tMainCenterSec) / Math.max(1e-9, dwellSec);
        const qTotal = qMainPeakWm2 * Math.exp(-gaussCoeff * uMain * uMain);

        for (let i = 0; i < N; i++) {
          kArr[i] = siliconK(T[i]);
        }

        const T0 = T[0];
        const hRad = epsSurf * SIGMA_SB * (T0 + TenvK) * (T0 * T0 + TenvK * TenvK);
        const hSurfLoss = hRad + hConv;

        // Strictly diagonally dominant Implicit Backward Euler tridiagonal system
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
            gDn = 1.0 / (0.5 * dzM[i] / kArr[i] + 1.0 / hChuck);
          }

          lower[i] = i > 0 ? -gUp : 0.0;
          upper[i] = i < N - 1 ? -gDn : 0.0;

          let dVal = cap + gUp + gDn;
          let rVal = cap * T[i];

          if (i === 0) {
            dVal += hSurfLoss;
            rVal += qTotal + hSurfLoss * TenvK;
          }
          if (i === N - 1) {
            rVal += gDn * TchuckK;
          }

          diag[i] = dVal;
          rhs[i] = rVal;
        }

        solveTridiagonal(lower, diag, upper, rhs, TNext, this._cPrime, this._dPrime, N);

        for (let i = 0; i < N; i++) {
          TNext[i] = clamp(TNext[i], 250.0, 2400.0);
        }

        const rampRate = (TNext[0] - T[0]) / dt;
        if (rampRate > maxRampRateCPerS) {
          maxRampRateCPerS = rampRate;
        }

        T.set(TNext);

        const tMs = tSec * 1000.0;
        const surfC = T[0] - KELVIN_OFFSET;
        const backC = T[N - 1] - KELVIN_OFFSET;

        timeProfileMs[step] = tMs;
        surfaceTempProfileC[step] = surfC;
        backsideTempProfileC[step] = backC;
        fluxProfileKwCm2[step] = qTotal * 1e-7;

        if (T[0] > peakSurfaceK) {
          peakSurfaceK = T[0];
          peakTimeMs = tMs;
          peakDepthTempK.set(T);
        }
        if (T[N - 1] > peakBacksideK) {
          peakBacksideK = T[N - 1];
        }
      }

      // Build depth arrays [0 .. 775 µm] at peak surface temperature instant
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
      const T_backside_at_peak = peakDepthTempK[N - 1] - KELVIN_OFFSET;
      const T_peak_backside = Math.max(T_backside_at_peak, peakBacksideK - KELVIN_OFFSET);
      const deltaT_front_back = Math.max(0.0, T_peak_surface - T_backside_at_peak);
      const jumpSurfaceC = Math.max(0.0, T_peak_surface - this.chuckTempC);

      const z50Um = findDepthForTempUm(depthUm, peakDepthTempC, this.chuckTempC + 0.5 * jumpSurfaceC);
      const z10Um = findDepthForTempUm(depthUm, peakDepthTempC, this.chuckTempC + 0.1 * jumpSurfaceC);
      const TavgK = 0.5 * (TchuckK + peakSurfaceK);
      const alphaAvg = siliconK(TavgK) / (rhoSi * siliconCp(TavgK));
      const analyticalDiffusionLengthUm = Math.sqrt(Math.max(0.0, 2.0 * alphaAvg * dwellSec)) * 1e6;

      this.solution = {
        T_chuck: this.chuckTempC,
        T_peak_surface,
        T_peak_backside,
        T_backside_at_peak,
        deltaT_front_back,
        jumpSurfaceC,
        dwellTimeMs: dwellMs,
        scanSpeedMmS: this.computeScanSpeedMmS(),
        beamWidthUm: this.beamWidthUm,
        laserPowerDensityKwCm2: this.laserPowerDensityKwCm2,
        co2Absorptance: effAbs,
        mainFluxKwCm2: qMainPeakWm2 * 1e-7,
        absorbedFluenceJCm2,
        incidentFluenceJCm2,
        maxRampRateCPerS,
        thermalDiffusionLengthUm: z50Um,
        thermalDepth50Um: z50Um,
        thermalDepth10Um: z10Um,
        analyticalDiffusionLengthUm,
        mainCenterMs: tMainCenterSec * 1000.0,
        peakTimeMs,
        totalTimeMs: tTotalSec * 1000.0,
        timeProfileMs,
        surfaceTempProfileC,
        backsideTempProfileC,
        fluxProfileKwCm2,
        depthUm,
        peakDepthTempC,
        waferThickUm: g.totalUm
      };
      this._dirty = false;
      return this.solution;
    }

    /**
     * Update continuous serpentine XY Dual-Axis Scanning Stage coordinates.
     * The optical head is FIXED at world (x=0, z=0); the wafer + heated chuck translate beneath it.
     */
    _updateStagePosition() {
      const strokeX = this.stageStrokeXMm;
      const passSpanMm = 2.0 * strokeX;
      const nPasses = Math.max(1, this.totalPasses);

      // Visual stage motion speed tracks physical scanSpeedMmS (clamped to smooth observable range on screen
      // while reporting exact physical v_x = beamWidthUm / dwellTimeMs in telemetry!)
      const physSpeed = this.computeScanSpeedMmS();
      const visualSpeedMmS = clamp(physSpeed * 0.45, 18.0, 140.0);

      const totalDistMm = Math.max(0.0, this.simTime * visualSpeedMmS);
      const rawPassFloat = totalDistMm / passSpanMm;
      const rawPassIdx = Math.floor(rawPassFloat);
      const frac = rawPassFloat - rawPassIdx;

      const cycleLen = nPasses > 1 ? (2 * nPasses - 2) : 1;
      const cyclePos = rawPassIdx % cycleLen;
      const laneIdx = cyclePos < nPasses ? cyclePos : (cycleLen - cyclePos);

      this.passIndex = rawPassIdx + 1;
      this.passProgress = frac;
      // +1: stage moves left -> right (+X); -1: stage moves right -> left (-X)
      this.stageVelDir = (rawPassIdx % 2 === 0) ? 1 : -1;

      const xStart = this.stageVelDir > 0 ? -strokeX : strokeX;
      const xEnd = -xStart;
      this.stageOffsetXMm = xStart + frac * (xEnd - xStart);
      this.stageOffsetZMm = this.rasterLanesZMm[laneIdx] || 0.0;

      // Fixed beam at world (0, 0) hits wafer at local (-stageOffsetXMm, -stageOffsetZMm)
      this.waferLocalBeamXMm = -this.stageOffsetXMm;
      this.waferLocalBeamZMm = -this.stageOffsetZMm;
    }

    step(dt) {
      const safeDt = (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) ? dt : 0.0;
      this.simTime += safeDt;
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      this._updateStagePosition();
      return this.getState();
    }

    /**
     * Sample localized wafer surface temperature [°C] at world xMm (with fixed Line Image at x=0 and
     * wafer + chuck moving in direction stageVelDir).
     *   - Center (x = 0): Fixed Rofin CO2 10.6 µm single-beam Line Image hot-line
     *   - Downstream (+stageVelDir side): moving hot wake carried away by the translating wafer!
     */
    sampleCrossSectionSurfaceTempC(xMm, sigmaCfdMm) {
      if (this._dirty || !this.solution) this.solvePulse();
      const sol = this.solution;

      // Only warm if xMm lies on the moving 300 mm wafer [stageOffsetXMm - R, stageOffsetXMm + R]
      const xWafer = xMm - this.stageOffsetXMm;
      if (Math.abs(xWafer) > this.waferRadiusMm) {
        return this.chuckTempC;
      }

      const dir = this.stageVelDir; // Wafer moves in +dir direction
      const sigMain = sigmaCfdMm || 6.5;
      const sigWake = sigMain * 3.4;

      // Downstream coordinate (positive in direction of wafer motion)
      const downstream = xMm * dir;
      let mainWeight;
      if (downstream <= 0) {
        mainWeight = Math.exp(-0.5 * (xMm * xMm) / (sigMain * sigMain));
      } else {
        const core = Math.exp(-0.5 * (xMm * xMm) / (sigMain * sigMain));
        const wake = 0.44 * Math.exp(-downstream / sigWake);
        mainWeight = Math.min(1.0, Math.max(core, wake));
      }

      return this.chuckTempC + sol.jumpSurfaceC * mainWeight;
    }

    /**
     * Sample 2D top-down wafer surface temperature [°C] at world coordinates (xMm, zMm).
     * Wafer center is at (stageOffsetXMm, stageOffsetZMm); fixed CO2 Line Image is at world (0, 0).
     */
    sampleTopSurfaceTempC(xMm, zMm) {
      if (this._dirty || !this.solution) this.solvePulse();
      const sol = this.solution;

      const dxW = xMm - this.stageOffsetXMm;
      const dzW = zMm - this.stageOffsetZMm;
      if (dxW * dxW + dzW * dzW > this.waferRadiusMm * this.waferRadiusMm) {
        return this.chuckTempC;
      }

      const halfLen = 0.5 * this.beamLengthMm;
      const dz = Math.abs(zMm);
      const zExcess = Math.max(0.0, dz - halfLen);
      const zFactor = Math.exp(-0.5 * (zExcess * zExcess) / (4.5 * 4.5));

      const dir = this.stageVelDir;
      const downstream = xMm * dir;
      const sigLead = 5.0;
      const sigWake = 36.0;
      let xFactor;
      if (downstream <= 0) {
        xFactor = Math.exp(-0.5 * (xMm * xMm) / (sigLead * sigLead));
      } else {
        const core = Math.exp(-0.5 * (xMm * xMm) / (sigLead * sigLead));
        const wake = 0.56 * Math.exp(-downstream / sigWake);
        xFactor = Math.min(1.0, Math.max(core, wake));
      }

      return this.chuckTempC + sol.jumpSurfaceC * zFactor * xFactor;
    }

    getState() {
      if (this._dirty || !this.solution) {
        this.solvePulse();
      }
      const sol = this.solution;
      // 10 kHz closed-loop Thermal Emission Detector reading (Outer Loop L2, ~±10°C stability)
      const pyroRippleC = 4.2 * Math.sin(this.simTime * 19.3) + 2.8 * Math.cos(this.simTime * 31.7);
      const pyroTempC = sol.T_peak_surface + pyroRippleC;

      return {
        simTime: this.simTime,
        chuckTempC: this.chuckTempC,
        T_chuck: sol.T_chuck,
        T_peak_surface: sol.T_peak_surface,
        T_peak_backside: sol.T_peak_backside,
        T_backside_at_peak: sol.T_backside_at_peak,
        deltaT_front_back: sol.deltaT_front_back,
        jumpSurfaceC: sol.jumpSurfaceC,
        dwellTimeMs: sol.dwellTimeMs,
        scanSpeedMmS: sol.scanSpeedMmS,
        beamWidthUm: sol.beamWidthUm,
        beamLengthMm: this.beamLengthMm,
        laserPowerDensityKwCm2: sol.laserPowerDensityKwCm2,
        co2Absorptance: sol.co2Absorptance,
        beamModeLabel: 'Single Beam (Rofin CO₂ 10.6 µm)',
        wavelengthUm: this.cfg.wavelengthUm || 10.6,
        brewsterAngleDeg: this.cfg.brewsterAngleDeg || 74.5,
        pyroRateKhz: this.cfg.pyroRateKhz || 10.0,
        pyroStabilityC: this.cfg.pyroStabilityC || 10.0,
        pyroTempC,
        mainFluxKwCm2: sol.mainFluxKwCm2,
        absorbedFluenceJCm2: sol.absorbedFluenceJCm2,
        incidentFluenceJCm2: sol.incidentFluenceJCm2,
        maxRampRateCPerS: sol.maxRampRateCPerS,
        thermalDiffusionLengthUm: sol.thermalDiffusionLengthUm,
        thermalDepth50Um: sol.thermalDepth50Um,
        thermalDepth10Um: sol.thermalDepth10Um,
        analyticalDiffusionLengthUm: sol.analyticalDiffusionLengthUm,
        mainCenterMs: sol.mainCenterMs,
        peakTimeMs: sol.peakTimeMs,
        totalTimeMs: sol.totalTimeMs,
        timeProfileMs: sol.timeProfileMs,
        surfaceTempProfileC: sol.surfaceTempProfileC,
        backsideTempProfileC: sol.backsideTempProfileC,
        fluxProfileKwCm2: sol.fluxProfileKwCm2,
        depthUm: sol.depthUm,
        peakDepthTempC: sol.peakDepthTempC,
        waferThickUm: sol.waferThickUm,
        // Live XY Scanning Stage motion (wafer moves, fixed Line Image at world x=0, z=0)
        stageOffsetXMm: this.stageOffsetXMm,
        stageOffsetZMm: this.stageOffsetZMm,
        stageStrokeXMm: this.stageStrokeXMm,
        stageVelDir: this.stageVelDir,
        waferLocalBeamXMm: this.waferLocalBeamXMm,
        waferLocalBeamZMm: this.waferLocalBeamZMm,
        passIndex: this.passIndex,
        passProgress: this.passProgress,
        totalPasses: this.totalPasses,
        rasterPitchMm: this.rasterPitchMm,
        rasterLanesZMm: this.rasterLanesZMm.slice()
      };
    }
  }

  LSAThermalModel.DEFAULT_CONFIG = DEFAULT_CONFIG;
  LSAThermalModel.SI_MELT_TEMP_C = SI_MELT_TEMP_C;
  LSAThermalModel.siliconCp = siliconCp;
  LSAThermalModel.siliconK = siliconK;

  global.LSAThermalModel = LSAThermalModel;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = LSAThermalModel;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
