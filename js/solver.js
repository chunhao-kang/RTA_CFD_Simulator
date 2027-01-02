/**
 * 2D MAC Staggered-Grid CFD Solver for AMAT Vantage® Vulcan® / Centura® Radiance® RTP Chambers
 *
 * Solves coupled:
 *   1. Incompressible / Low-Mach Navier-Stokes Momentum (u, v on staggered MAC faces)
 *      with Ideal-Gas Boussinesq Buoyancy f_y = g * (T - T_ref) / T
 *      and True Azimuthal Swirl Transport w = u_theta (m/s) + Centrifugal Body Force
 *      f_r = +sign(x - x_c) * rho * u_theta^2 / max(r, r_min) (Von Karman centrifugal pumping)
 *   2. Lower-Cavity Inert Gas Purge (lowerPurgeSlm) & Upper/Lower Pressure Balance (deltaP_upperLowerPa)
 *   3. Discrete Pressure-Projection Poisson Equation (Red-Black SOR, exact anisotropic dx, dy)
 *      with Dirichlet P = 0 at exhaust ports and exact mass conservation
 *   4. Thermal Energy Transport (RK2 Semi-Lagrangian Advection + Implicit Diffusion)
 *   5. O2 Trace Species Transport (ppm, RK2 Advection + Implicit Binary Diffusion)
 *   6. Local Mean Age / Residence Time Field (tau, dead-zone detection)
 *   7. Closed-loop PCV (Pressure Control Valve 84) & MFC telemetry model (US6897131B2 Fig. 2)
 */
(function (global) {
  'use strict';

  const C = global.RTPConstants;

  const CELL_FLUID = 0;
  const CELL_WALL = 1;
  const CELL_WAFER = 2;
  const CELL_EDGE_RING = 3;     // Radiance single-piece stepped Edge Ring
  const CELL_SUPPORT = 4;       // Rotating quartz support cylinder (Support Cylinder)
  const CELL_ROTOR_COVER = 5;   // Radiance concentric Rotor Cover ONLY (Vulcan has 0 CELL_ROTOR_COVER cells!)
  const CELL_ROTOR = 6;         // Magnetically levitated rotor (Rotor)
  const CELL_LAMPHEAD = 7;      // Vulcan Architecture B: nested bottom honeycomb lamphead (106) + lower quartz window (114)
  const CELL_COOL_PLATE = 8;    // Vulcan Architecture B: upper water-cooled reflector/cooling plate (180)
  const CELL_MWBC_COVER = 9;    // AMAT MWBC Kit (US9449858B2 Fig. 4): transparent quartz reflector cover (28) on standoffs (33)
  const CELL_UNI_RING = 10;     // Vulcan 4-layer stack (top): Uniformity Ring (Uni Ring) with inner wafer bearing ledge
  const CELL_SUPPORT_RING = 11; // Vulcan 4-layer stack (3rd): Extended stepped Support Ring carrying Uni Ring, covering outer annulus to 3 mm wall gap + downward light-seal shoulder
  const CELL_HEATED_CHUCK = 12; // Astra DSA: Heated Vacuum Chuck supporting entire 300 mm wafer bottom (100–500°C preheat + vacuum clamping)
  const CELL_XY_STAGE = 13;     // Astra DSA: Precision X-Y Scanning Stage base beneath Heated Vacuum Chuck
  const CELL_LASER_WINDOW = 14; // Astra DSA: Top Laser Optics Window (diode line-beam entry, US20130087547A1 window 114)
  const CELL_DSA_SHIELD = 15;   // Astra DSA: Upper Shield flanking central optical opening (US20130087547A1 Fig. 2 / US9557111B2 Fig. 2A–2C)
  const CELL_SHOWERHEAD = 16;   // Producer Pyra: Top Matte Showerhead uniform downward gas distributor
  const CELL_PYRA_PEDESTAL = 17;// Producer Pyra: Dual-Zone Resistive Ceramic Heater Pedestal + Vacuum Chuck
  const CELL_PYRA_STEM = 18;    // Producer Pyra: Ceramic Pedestal Central Support Stem
  const CELL_PYRA_LINER = 19;   // Producer Pyra: Dual-Layer Quartz/Ceramic Emissive Liners
  const CELL_HELIOS_LAMP_BANK = 20;   // Mattson Helios® XP: Upper & Lower Linear Halogen Lamp Banks + Cooled Reflector Housing (non-fluid)
  const CELL_HELIOS_QUARTZ_WALL = 21; // Mattson Helios® XP: Upper & Lower Thin Quartz Chamber Walls
  const CELL_HELIOS_HOTSHIELD = 22;   // Mattson Helios® XP: 6-Segment Thin SiC Guide Ring / HotShield™ (US6752625B1)
  const CELL_FLA_LAMP_CHAMBER = 23;   // SCREEN LA-3000-F: Upper Xenon Flash Lamp Array + Mirror Reflector Chamber (US7381928B2)
  const CELL_FLA_QUARTZ_WINDOW = 24;  // SCREEN LA-3000-F: Upper Transparent Quartz Window & Lower Assist Quartz Window
  const CELL_FLA_SUSCEPTOR = 25;      // SCREEN LA-3000-F: Quartz Susceptor & Support Pins (stationary 0 RPM, US20180337076A1)
  const CELL_FLA_ASSIST_LAMP = 26;    // SCREEN LA-3000-F: Lower Halogen Assist Heating Chamber (200–600°C preheat)
  const CELL_LSA_OPTICS_HEAD = 27;    // Veeco LSA101®: Upper Fixed CO2 10.6 µm Brewster-Angle Optical Head + 10 kHz Thermal Emission Detector
  const CELL_LSA_CHUCK = 28;          // Veeco LSA101®: Heated Wafer Chuck (150–450°C) mounted on XY Scanning Stage
  const CELL_LSA_XY_STAGE = 29;       // Veeco LSA101®: XY Dual-Axis Precision Scanning Stage base (open atmospheric platform)
  const CELL_HELIOS_TGF_TUBE = 30;    // Mattson Helios® XP: Retained constant (legacy straight TGF tube removed in v75 per WO2009109896A1)
  const CELL_HELIOS_WAFER_TRAY = 31;  // Mattson Helios® XP: Rotating Thin Quartz Wafer Tray (22, synchronous rotation with wafer)
  const CELL_HELIOS_CAGE_BALL = 32;   // Mattson Helios® XP: Central Cage / Ball Bearing inside Lower Quartz Wall (7) central opening
  const CELL_HELIOS_LINER_PLATE = 33; // Mattson Helios® XP (WO2009109896A1 Fig. 1): Porous Quartz Distribution Plate / Liner Plate (36) solid rim (46) & solid webs
  const CELL_HELIOS_COLLAR_RING = 34; // Mattson Helios® XP (WO2009109896A1 Fig. 1-3): Open-Ring Collar Ring (38) enclosing upper plenum
  const CELL_HELIOS_CENTER_SHAFT = 35;// Mattson Helios® XP (WO2009109896A1 Fig. 1): Central Rotating Wafer Tray Shaft (32, Ø~10 mm)
  const CELL_RADIANCE_NOFLOW = 36;    // AMAT Centura® Radiance® ONLY (v95): No-flow solid structure inside Rotor Cover / outside Support Cylinder below Edge Ring to chamber floor
  const CELL_DSA_SHADOW_RING = 37;    // AMAT Vantage® Astra™ DSA ONLY (v99): Stepped SiC Shadow Ring / Energy Blocker (226/300, US7923280B2) overhanging wafer edge 3 mm with <2 mm clearance
  const CELL_HELIOS_RING_BASEMENT = 38; // Mattson Helios® XP ONLY (v100): Stationary Transparent Quartz Ring Basement (PN 58600071 / US6752625B1 part 30) supporting Segment Rest Nails (58500023) & SiC Guide Ring

  // Face boundary flags
  const FACE_INTERIOR = 0;
  const FACE_SOLID = 1;
  const FACE_INLET_TOP = 2;
  const FACE_OUTLET_TOP = 3;
  const FACE_INLET_PURGE = 4;
  const FACE_OUTLET_PURGE = 5;
  const FACE_INLET_HE_QUENCH = 6;    // Vulcan upper reflector 2-hole micro-He quench ports (sccm scale, US8980767B2)
  const FACE_INLET_WINDOW_PURGE = 7; // Astra DSA top Laser Optics Window protective gas curtain purge ports

  /**
   * 判斷格點是否屬於隨磁浮轉子同步旋轉之固體構件：
   * 晶圓 (Wafer)、Uni Ring / Edge Ring、Support Ring、Support Cylinder、Rotor，
   * 以及 Mattson Helios® XP 同步旋轉之透明石英托盤 (CELL_HELIOS_WAFER_TRAY) 與中心軸心 (CELL_HELIOS_CENTER_SHAFT)。
   * 其表面施加無滑移旋轉切向邊界 u_theta = omega * r；其餘靜止壁面施加 u_theta = 0。
   */
  function isRotatingSolid(ct) {
    return ct === CELL_WAFER ||
           ct === CELL_UNI_RING ||
           ct === CELL_EDGE_RING ||
           ct === CELL_SUPPORT_RING ||
           ct === CELL_SUPPORT ||
           ct === CELL_ROTOR ||
           ct === CELL_HELIOS_WAFER_TRAY ||
           ct === CELL_HELIOS_CENTER_SHAFT;
  }

  class RTPCFDSolver {
    constructor(params, options) {
      // High-resolution grid: dx = 430 mm / 430 = 1.00 mm exact, dy = 0.68–0.79 mm
      // Fully resolves <=2 mm Edge Ring inner ledge, 2.21 mm downward shoulder, rotating quartz cylinder wall,
      // and 2–3 mm Vulcan outer annular baffle / Radiance Rotor Cover clearance directly in the solver solid mask.
      this.chamberNx = 430;
      this.svCellsX = 62; // Left 9 o'clock recessed Slit Valve housing (62 mm on 300mm Vulcan / Radiance)
      this.nx = this.chamberNx + this.svCellsX; // 492
      this.ny = 74;
      this.nCells = this.nx * this.ny;
      this.nU = (this.nx + 1) * this.ny;
      this.nV = this.nx * (this.ny + 1);

      // Optional coupled 7-zone thermal radiation + PID model & radial wafer temperature profile
      this.thermalModel = (options && options.thermalModel) || (params && params.thermalModel) || null;
      this.dsaThermalModel = (options && options.dsaThermalModel) || (params && params.dsaThermalModel) || null;
      this.pyraThermalModel = (options && options.pyraThermalModel) || (params && params.pyraThermalModel) || null;
      this.heliosThermalModel = (options && options.heliosThermalModel) || (params && params.heliosThermalModel) || null;
      this.flaThermalModel = (options && options.flaThermalModel) || (params && params.flaThermalModel) || null;
      this.lsaThermalModel = (options && options.lsaThermalModel) || (params && params.lsaThermalModel) || null;
      this.dsaState = null;
      this.pyraState = null;
      this.heliosState = null;
      this.flaState = null;
      this.lsaState = null;
      this.waferTempProfileC = null; // Optional length-7 radial wafer temperature array [°C] (P1..P7)
      this.ringTempOverrideC = null;
      this.zoneConvFluxWm2 = new Float64Array(7);
      this.ringConvFluxWm2 = 0;
      this.thermalState = null;

      // Grid masks & boundary flags
      this.cellType = new Uint8Array(this.nCells);
      this.uFlag = new Uint8Array(this.nU);
      this.vFlag = new Uint8Array(this.nV);
      this.uBC = new Float32Array(this.nU);
      this.vBC = new Float32Array(this.nV);
      this.pMask = new Uint8Array(this.nCells);
      this.pInvDiag = new Float32Array(this.nCells);

      // Staggered velocity fields (m/s)
      this.u = new Float32Array(this.nU);
      this.v = new Float32Array(this.nV);
      this.uTmp = new Float32Array(this.nU);
      this.vTmp = new Float32Array(this.nV);

      // Cell-centered azimuthal / tangential velocity field w = u_theta (m/s)
      this.w = new Float32Array(this.nCells);
      this.wTmp = new Float32Array(this.nCells);

      // Cell-centered fields
      this.p = new Float32Array(this.nCells);       // kinematic pressure p'/rho0 (m^2/s^2)
      this.div = new Float32Array(this.nCells);     // divergence (1/s)
      this.T = new Float32Array(this.nCells);       // Temperature (K)
      this.TTmp = new Float32Array(this.nCells);
      this.O2 = new Float32Array(this.nCells);      // Oxygen concentration (ppm)
      this.O2Tmp = new Float32Array(this.nCells);
      this.age = new Float32Array(this.nCells);     // Local gas residence age (s)
      this.ageTmp = new Float32Array(this.nCells);
      this.vort = new Float32Array(this.nCells);    // Vorticity (1/s)
      this.speed = new Float32Array(this.nCells);   // Cell-centered |V| (m/s)

      // Geometry metadata (in grid indices and meters)
      this.geom = {};

      // Simulation parameters
      const initChId = C.normalizeChamberId(params && params.chamberId);
      const initCh = C.getChamber(initChId);
      this.params = Object.assign({
        chamberId: initChId,
        gasId: 'N2',
        ambientAtmTorr: initCh.defaultAmbientAtmTorr !== undefined ? initCh.defaultAmbientAtmTorr : 760.0,
        gaugePressureTorr: initCh.defaultGaugePressureTorr !== undefined ? initCh.defaultGaugePressureTorr : 2.0,
        pressureTorr: initCh.defaultPressureTorr || 760,
        carrierFlowSlm: 15,
        lowerPurgeSlm: initCh.defaultLowerPurgeSlm !== undefined ? initCh.defaultLowerPurgeSlm : 2.0, // 工程可調參數：下腔惰性氣體 Purge 流量 (0–20 SLM)
        heQuenchSccm: 0, // Vulcan upper reflector 2-hole He quench (0..500 sccm; US8980767B2 ΔP < 2 Torr)
        o2SetPpm: 50,
        waferTempC: 1050,
        windowTempC: 60,
        rpm: 240,
        dtecTopRatio: initCh.defaultDtecTopRatio !== undefined ? initCh.defaultDtecTopRatio : 0.50,
        liftPinsRaised: false, // Lift Pins 狀態（false = 縮回 Process；true = 頂起 Load/Unload，僅適用 Radiance / Vulcan）
        mwbcKit: true, // AMAT MWBC Improvement Kit (US9449858B2 transparent quartz reflector cover)
        slitValveType: initCh.slitValveType || 'vulcan_lmotion', // vulcan_lmotion | centura_45deg
        slitValveDoorFace: 'flat', // flat (deep dead-zone pocket) | plug (thermal door plug)
        insertType: 'uniform', // uniform | center | edge | none
        insertHoles: 30,       // 5..40 discrete orifices across slit-valve insert (default 30 holes)
        insertHoleDiaMm: 1.0,  // 0.5..3.0 mm orifice diameter (default Ø1.0 mm)
        insertAngleDeg: -90,   // -90..+90 deg vertical tilt (-90° = vertical downward onto baffle / Rotor Cover shelf)
        insertFeedMode: 'single_top', // single_top | single_bottom | dual
        // Phase 3 Fault Injection parameters (all disabled/0 by default)
        o2LeakPpm: 0,          // 0..500 ppm Slit Valve / O-ring micro-leak O2 source
        pcvStuckEnabled: false,// true = lock PCV butterfly opening and integrate dynamic chamber pressure
        pcvStuckOpenPct: 50    // 5..100% locked PCV opening when pcvStuckEnabled === true
      }, params || {});
      this.params.chamberId = C.normalizeChamberId(this.params.chamberId);
      if (this.params.chamberId === 'radiance_300') {
        this.params.mwbcKit = false;
        this.params.lowerPurgeSlm = 0;
      }
      if (this.params.chamberId === 'vulcan_300') this.params.lowerPurgeSlm = 0;
      this.params.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, initCh.slitValveType);
      this.params.liftPinsRaised = !!((initCh.hasLiftPins || initCh.hasRingTilt || initCh.hasLiftArm) && this.params.liftPinsRaised);
      if (this.params.thermalModel) delete this.params.thermalModel;
      if (this.params.dsaThermalModel) delete this.params.dsaThermalModel;
      if (this.params.pyraThermalModel) delete this.params.pyraThermalModel;
      if (this.params.heliosThermalModel) delete this.params.heliosThermalModel;
      if (this.params.flaThermalModel) delete this.params.flaThermalModel;
      if (initCh.isDifferentialPressure) {
        const ambMin = initCh.minAmbientAtmTorr !== undefined ? initCh.minAmbientAtmTorr : 740.0;
        const ambMax = initCh.maxAmbientAtmTorr !== undefined ? initCh.maxAmbientAtmTorr : 780.0;
        const gMin = initCh.minGaugePressureTorr !== undefined ? initCh.minGaugePressureTorr : 0.0;
        const gMax = initCh.maxGaugePressureTorr !== undefined ? initCh.maxGaugePressureTorr : 10.0;
        this.params.ambientAtmTorr = Math.max(ambMin, Math.min(ambMax, Number(this.params.ambientAtmTorr) || 760.0));
        this.params.gaugePressureTorr = Math.max(gMin, Math.min(gMax, Number(this.params.gaugePressureTorr !== undefined ? this.params.gaugePressureTorr : 2.0)));
        this.params.pressureTorr = +(this.params.ambientAtmTorr + this.params.gaugePressureTorr).toFixed(2);
      }
      this.outletFacesU = [];
      this.outletFacesV = [];

      // Dynamic chamber pressure state (used when Fault 5: Stuck PCV is active; equals setpoint when off)
      this.actualPressureTorr = this.params.pressureTorr;
      this.chamberGasVolumeL = 12.0;    // 工程可調參數：腔體含排氣歧管等效儲氣體積 V_eff [L]
      this.atmExhaustFloorTorr = 600.0; // 工程可調參數：常壓廠務排氣負壓下限 [Torr]
      this.chamberReliefMaxTorr = 950.0;// 工程可調參數：腔體過壓安全洩壓上限 [Torr]
      this.o2LeakCells = [];
      this.o2LeakAreaM2 = 0;

      this.simTime = 0;
      this.stepCount = 0;
      this.lastDt = 0.005;
      this.gasProps = null;
      this.metrics = {};

      // Time-series history for O2 purge / Spike Anneal plotting
      this.history = [];
      this.lastHistoryTime = -1;

      if (this.thermalModel) {
        this._syncThermalChamberConfig();
      }
      if (initCh.chamberArch === 'pyra_anneal' && this.pyraThermalModel) {
        this.pyraThermalModel.setParams({
          targetTempC: this.params.waferTempC,
          showerheadTempC: this.params.windowTempC,
          chuckVacClamped: !this.params.liftPinsRaised
        });
        this.pyraState = this.pyraThermalModel.getState();
      }
      if (initCh.chamberArch === 'mattson_helios' && this.heliosThermalModel) {
        this.heliosThermalModel.setParams({
          targetTempC: this.params.waferTempC,
          dtecTopRatio: this.params.dtecTopRatio,
          reflectorTempC: this.params.windowTempC,
          pressureTorr: this.params.pressureTorr,
          o2Ppm: this.params.o2SetPpm,
          rpm: this.params.rpm
        });
        this.heliosState = this.heliosThermalModel.getState();
      }
      if (initCh.chamberArch === 'screen_fla' && this.flaThermalModel) {
        this.flaThermalModel.setParams({
          envTempC: this.params.windowTempC
        });
        this.flaState = this.flaThermalModel.getState();
      }
      this.rebuildGeometry();
      this.resetFields();
    }

    /**
     * Attach or detach an RTPThermalModel instance for coupled radiation + PID closed-loop wafer temperature.
     */
    attachThermalModel(thermalModel) {
      this.thermalModel = thermalModel || null;
      if (this.thermalModel) {
        this._syncThermalChamberConfig();
        this.thermalState = this.thermalModel.getState();
        this.waferTempProfileC = this.thermalState.T_trueC.slice();
      } else {
        this.thermalState = null;
      }
      this.applyScalarBC();
      this.computeDerivedAndMetrics();
    }

    _syncThermalChamberConfig() {
      if (!this.thermalModel) return;
      const ch = this.getChamber();
      this.thermalModel.setChamberConfig({
        chamberId: ch.id,
        heatingSide: ch.heatingSide,
        waferDiaMm: ch.waferDiaMm
      });
      this.thermalModel.setEnvTemp(this.params.windowTempC);
      this.thermalModel.setSetpoint(this.params.waferTempC);
    }

    /**
     * Directly specify a 7-zone radial wafer temperature profile (P1..P7, °C) without requiring a thermalModel.
     */
    setWaferTempProfile(profileC, ringTempC) {
      if (Array.isArray(profileC) || ArrayBuffer.isView(profileC)) {
        this.waferTempProfileC = Array.from(profileC);
      } else {
        this.waferTempProfileC = null;
      }
      this.ringTempOverrideC = (typeof ringTempC === 'number' && Number.isFinite(ringTempC)) ? ringTempC : null;
      this.applyScalarBC();
    }

    /**
     * Attach or detach a DSAThermalModel instance for Astra DSA moving millisecond laser thermal coupling.
     */
    attachDSAThermalModel(dsaModel) {
      this.dsaThermalModel = dsaModel || null;
      this.dsaState = this.dsaThermalModel ? this.dsaThermalModel.getState() : null;
      if (this.geom && this.geom.isLaserDsa) {
        this.applyScalarBC();
        this.computeDerivedAndMetrics();
      }
    }

    /**
     * Attach or detach a PyraThermalModel instance for Producer Pyra dual-zone resistive heater coupling.
     */
    attachPyraThermalModel(pyraModel) {
      this.pyraThermalModel = pyraModel || null;
      this.pyraState = this.pyraThermalModel ? this.pyraThermalModel.getState() : null;
      if (this.geom && this.geom.isPyraAnneal) {
        this.applyScalarBC();
        this.computeDerivedAndMetrics();
      }
    }

    /**
     * Attach or detach a HeliosThermalModel instance for Mattson Helios® XP double-sided DTEC coupling.
     */
    attachHeliosThermalModel(heliosModel) {
      this.heliosThermalModel = heliosModel || null;
      this.heliosState = this.heliosThermalModel ? this.heliosThermalModel.getState() : null;
      if (this.geom && this.geom.isMattsonHelios) {
        this.applyScalarBC();
        this.computeDerivedAndMetrics();
      }
    }

    /**
     * Attach or detach a FLAThermalModel instance for SCREEN LA-3000-F two-stage millisecond flash annealing.
     */
    attachFLAThermalModel(flaModel) {
      this.flaThermalModel = flaModel || null;
      this.flaState = this.flaThermalModel ? this.flaThermalModel.getState() : null;
      if (this.geom && this.geom.isScreenFla) {
        this.applyScalarBC();
        this.computeDerivedAndMetrics();
      }
    }

    /**
     * Attach or detach an LSAThermalModel instance for Veeco LSA101® open-atmospheric CO2 10.6 µm LSA.
     */
    attachLSAThermalModel(lsaModel) {
      this.lsaThermalModel = lsaModel || null;
      this.lsaState = this.lsaThermalModel ? this.lsaThermalModel.getState() : null;
      if (this.geom && this.geom.isVeecoLsa) {
        this.applyScalarBC();
        this.computeDerivedAndMetrics();
      }
    }

    /**
     * Compute radial convective heat flux [W/m^2] from BOTH top and bottom wafer surfaces in
     * Mattson Helios® XP thin-quartz dual-sided horizontal flow for closed-loop coupling into HeliosThermalModel.
     */
    computeHeliosRadialConvectiveFlux() {
      const g = this.geom;
      const props = this.gasProps;
      const nBins = (this.heliosThermalModel && this.heliosThermalModel.N) || 15;
      const out = new Array(nBins).fill(0.0);
      if (!props || !g || !g.isMattsonHelios) return out;

      const ch = this.getChamber();
      const waferRadMm = ((ch && ch.waferDiaMm) || 300.0) * 0.5;
      const drMm = waferRadMm / nBins;
      const sumQ = new Float64Array(nBins);
      const cntQ = new Uint32Array(nBins);
      const jTop = Math.min(this.ny - 1, g.jWaferTop + 1);
      const jBot = Math.max(0, g.jWaferBot - 1);
      const invHalfDy = 1.0 / (0.5 * this.dy);
      const kGas = props.k;

      for (let i = g.iWaferL; i <= g.iWaferR; i++) {
        const TwCol = this.getWaferTempKAtCol(i);
        let qTot = 0.0;
        const idTop = this.idx(i, jTop);
        if (this.cellType[idTop] === CELL_FLUID) {
          qTot += kGas * (TwCol - this.T[idTop]) * invHalfDy;
        }
        const idBot = this.idx(i, jBot);
        if (this.cellType[idBot] === CELL_FLUID) {
          qTot += kGas * (TwCol - this.T[idBot]) * invHalfDy;
        }
        const rAbsMm = Math.abs((i + 0.5) * this.dx - this.xCenter) * 1000.0;
        const bin = Math.max(0, Math.min(nBins - 1, Math.floor(rAbsMm / Math.max(1e-6, drMm))));
        sumQ[bin] += qTot;
        cntQ[bin] += 1;
      }

      for (let b = 0; b < nBins; b++) {
        out[b] = cntQ[b] > 0 ? (sumQ[b] / cntQ[b]) : 0.0;
      }
      return out;
    }

    /**
     * Resolve which Twin Site (A or B) owns grid column i on Producer Pyra Twin Chamber.
     */
    getPyraSiteForCol(i) {
      const g = this.geom;
      if (!g || !g.isPyraAnneal || !g.twinSites) return null;
      const cd = g.twinSites.centerDivider;
      if (cd && Number.isFinite(cd.iL) && Number.isFinite(cd.iR)) {
        if (i < cd.iL) return g.twinSites.A;
        if (i > cd.iR) return g.twinSites.B;
      }
      const xPhys = (i + 0.5) * this.dx;
      const dA = Math.abs(xPhys - g.twinSites.A.xCenter);
      const dB = Math.abs(xPhys - g.twinSites.B.xCenter);
      return dA <= dB ? g.twinSites.A : g.twinSites.B;
    }

    /**
     * Compute radial convective heat flux [W/m^2] from wafer top surface into Showerhead impinging gas flow
     * for closed-loop coupling into PyraThermalModel (averaged axisymmetrically across both Twin Sites A & B).
     */
    computePyraRadialConvectiveFlux() {
      const g = this.geom;
      const props = this.gasProps;
      const nBins = (this.pyraThermalModel && this.pyraThermalModel.N) || 15;
      const out = new Array(nBins).fill(0.0);
      if (!props || !g || !g.isPyraAnneal) return out;

      const ch = this.getChamber();
      const waferRadMm = ((ch && ch.waferDiaMm) || 300.0) * 0.5;
      const drMm = waferRadMm / nBins;
      const sumQ = new Float64Array(nBins);
      const cntQ = new Uint32Array(nBins);
      const jTop = Math.min(this.ny - 1, g.jWaferTop + 1);
      const invHalfDy = 1.0 / (0.5 * this.dy);
      const kTop = props.k;

      const sites = (g.twinSites && g.twinSites.A && g.twinSites.B)
        ? [g.twinSites.A, g.twinSites.B]
        : [{ iWaferL: g.iWaferL, iWaferR: g.iWaferR, xCenter: this.xCenter }];

      for (let sk = 0; sk < sites.length; sk++) {
        const site = sites[sk];
        for (let i = site.iWaferL; i <= site.iWaferR; i++) {
          const idTop = this.idx(i, jTop);
          if (this.cellType[idTop] !== CELL_FLUID) continue;
          const TwCol = this.getWaferTempKAtCol(i);
          const qTop = kTop * (TwCol - this.T[idTop]) * invHalfDy;
          const rAbsMm = Math.abs((i + 0.5) * this.dx - site.xCenter) * 1000.0;
          const bin = Math.max(0, Math.min(nBins - 1, Math.floor(rAbsMm / Math.max(1e-6, drMm))));
          sumQ[bin] += qTop;
          cntQ[bin] += 1;
        }
      }

      for (let b = 0; b < nBins; b++) {
        out[b] = cntQ[b] > 0 ? (sumQ[b] / cntQ[b]) : 0.0;
      }
      return out;
    }

    /**
     * Evaluate local wafer boundary temperature [K] at grid column i (interpolated from 7 zones if active,
     * moving Gaussian laser focus + preheat when chamberArch === 'laser_dsa',
     * or 1D axisymmetric Pyra radial wafer profile per Twin Site when chamberArch === 'pyra_anneal',
     * falling back cleanly to uniform this.params.waferTempC for full backward compatibility).
     */
    getWaferTempKAtCol(i) {
      if (this.geom && this.geom.isVeecoLsa) {
        const xRelMm = ((i + 0.5) * this.dx - this.xCenter) * 1000.0;
        if (this.lsaThermalModel && typeof this.lsaThermalModel.sampleCrossSectionSurfaceTempC === 'function') {
          return this.lsaThermalModel.sampleCrossSectionSurfaceTempC(xRelMm) + 273.15;
        }
        const tCh = Number.isFinite(this.params.chuckTempC) ? this.params.chuckTempC : this.params.waferTempC;
        return tCh + 273.15;
      }
      if (this.geom && this.geom.isScreenFla) {
        const rAbsMm = Math.abs((i + 0.5) * this.dx - this.xCenter) * 1000.0;
        if (this.flaThermalModel && typeof this.flaThermalModel.sampleWaferSurfaceTempC === 'function') {
          return this.flaThermalModel.sampleWaferSurfaceTempC(rAbsMm) + 273.15;
        }
        return this.params.waferTempC + 273.15;
      }
      if (this.geom && this.geom.isMattsonHelios) {
        const rAbsMm = Math.abs((i + 0.5) * this.dx - this.xCenter) * 1000.0;
        if (this.heliosThermalModel && typeof this.heliosThermalModel.sampleWaferTempC === 'function') {
          return this.heliosThermalModel.sampleWaferTempC(rAbsMm) + 273.15;
        }
        return this.params.waferTempC + 273.15;
      }
      if (this.geom && this.geom.isPyraAnneal) {
        const site = this.getPyraSiteForCol(i);
        const xRef = site ? site.xCenter : this.xCenter;
        const rAbsMm = Math.abs((i + 0.5) * this.dx - xRef) * 1000.0;
        if (this.pyraThermalModel && typeof this.pyraThermalModel.sampleWaferTempC === 'function') {
          return this.pyraThermalModel.sampleWaferTempC(rAbsMm) + 273.15;
        }
        return this.params.waferTempC + 273.15;
      }
      const xRelMm = ((i + 0.5) * this.dx - this.xCenter) * 1000.0;
      if (this.geom && this.geom.isLaserDsa) {
        if (this.dsaThermalModel && typeof this.dsaThermalModel.sampleCrossSectionSurfaceTempC === 'function') {
          return this.dsaThermalModel.sampleCrossSectionSurfaceTempC(xRelMm) + 273.15;
        }
        const tPre = Number.isFinite(this.params.preheatTempC) ? this.params.preheatTempC : this.params.waferTempC;
        return tPre + 273.15;
      }
      const rAbsMm = Math.abs(xRelMm);
      if (this.thermalModel && typeof this.thermalModel.sampleWaferTempC === 'function') {
        return this.thermalModel.sampleWaferTempC(rAbsMm) + 273.15;
      }
      const prof = this.waferTempProfileC;
      if (prof && prof.length === 7) {
        const ch = this.getChamber();
        const scale = ((ch && ch.waferDiaMm) || 300) / 300.0;
        const probes = (C && C.PYROMETER_PROBES) || null;
        const rNodes = probes && probes.length === 7
          ? probes.map((pr) => pr.r300Mm * scale)
          : [12.2, 25.1, 50.6, 76.2, 101.6, 127.0, 139.7].map((r) => r * scale);
        if (rAbsMm <= rNodes[0]) return prof[0] + 273.15;
        if (rAbsMm >= rNodes[6]) return prof[6] + 273.15;
        for (let k = 0; k < 6; k++) {
          if (rAbsMm >= rNodes[k] && rAbsMm <= rNodes[k + 1]) {
            const f = (rAbsMm - rNodes[k]) / Math.max(1e-6, rNodes[k + 1] - rNodes[k]);
            return prof[k] * (1.0 - f) + prof[k + 1] * f + 273.15;
          }
        }
        return prof[6] + 273.15;
      }
      return this.params.waferTempC + 273.15;
    }

    /**
     * Evaluate active mean wafer temperature [K] (uses thermalModel mean when attached).
     */
    getEffectiveWaferMeanK() {
      if (this.geom && this.geom.isVeecoLsa) {
        if (this.lsaThermalModel) {
          const st = this.lsaState || this.lsaThermalModel.getState();
          const tC = st.T_chuck + 0.14 * st.jumpSurfaceC;
          return (Number.isFinite(tC) ? tC : this.params.waferTempC) + 273.15;
        }
        const tCh = Number.isFinite(this.params.chuckTempC) ? this.params.chuckTempC : this.params.waferTempC;
        return tCh + 273.15;
      }
      if (this.geom && this.geom.isScreenFla) {
        if (this.flaThermalModel) {
          const st = this.flaState || this.flaThermalModel.getState();
          const tC = Number.isFinite(st.currentSurfaceTempC) ? st.currentSurfaceTempC : st.T_preheat;
          return (Number.isFinite(tC) ? tC : this.params.waferTempC) + 273.15;
        }
        return this.params.waferTempC + 273.15;
      }
      if (this.geom && this.geom.isMattsonHelios) {
        if (this.heliosThermalModel) {
          const st = this.heliosState || this.heliosThermalModel.getState();
          return (Number.isFinite(st.waferMeanTempC) ? st.waferMeanTempC : this.params.waferTempC) + 273.15;
        }
        return this.params.waferTempC + 273.15;
      }
      if (this.geom && this.geom.isPyraAnneal) {
        if (this.pyraThermalModel) {
          const st = this.pyraState || this.pyraThermalModel.getState();
          return (Number.isFinite(st.waferMeanTempC) ? st.waferMeanTempC : this.params.waferTempC) + 273.15;
        }
        return this.params.waferTempC + 273.15;
      }
      if (this.geom && this.geom.isLaserDsa) {
        if (this.dsaThermalModel) {
          const st = this.dsaState || this.dsaThermalModel.getState();
          return (st.preheatTempC + 0.14 * st.jumpTempC) + 273.15;
        }
        const tPre = Number.isFinite(this.params.preheatTempC) ? this.params.preheatTempC : this.params.waferTempC;
        return tPre + 273.15;
      }
      if (this.thermalModel && this.thermalModel.tempK) {
        let sum = 0;
        const arr = this.thermalModel.tempK;
        for (let k = 0; k < arr.length; k++) sum += arr[k];
        return sum / Math.max(1, arr.length);
      }
      if (this.waferTempProfileC && this.waferTempProfileC.length > 0) {
        let sum = 0;
        for (let k = 0; k < this.waferTempProfileC.length; k++) sum += this.waferTempProfileC[k];
        return (sum / this.waferTempProfileC.length) + 273.15;
      }
      return this.params.waferTempC + 273.15;
    }

    /**
     * Evaluate Uni Ring (Vulcan) / Edge Ring (Radiance) boundary temperature [K].
     */
    getRingTempK() {
      if (this.thermalModel && typeof this.thermalModel.ringTempK === 'number') {
        return this.thermalModel.ringTempK;
      }
      if (typeof this.ringTempOverrideC === 'number') {
        return this.ringTempOverrideC + 273.15;
      }
      const Tw = this.getEffectiveWaferMeanK();
      const Twin = this.params.windowTempC + 273.15;
      const ratio = this.geom && this.geom.isFourLayer ? 0.88 : 0.85;
      return Twin + ratio * (Tw - Twin);
    }

    /**
     * Compute 7-zone radial convective heat flux [W/m^2] leaving the wafer (top + bottom fluid interfaces)
     * and ring convective flux for closed-loop coupling back into RTPThermalModel.
     */
    computeZoneConvectiveFlux() {
      const g = this.geom;
      const props = this.gasProps;
      if (!props || !g) return this.zoneConvFluxWm2;

      const ch = this.getChamber();
      const scale = ((ch && ch.waferDiaMm) || 300) / 300.0;
      const defaultEdges = [0, 18.65, 37.85, 63.40, 88.90, 114.30, 133.35, 150.0].map((v) => v * scale);
      const zonesGeom = (this.thermalModel && this.thermalModel.zonesGeom) ? this.thermalModel.zonesGeom : null;

      // Top side sees upper-gap gas conductivity (including Vulcan 2-hole He enrichment!);
      // Bottom side uses bulk carrier gas conductivity (isolated from upper He micro-quench).
      const kTop = props.k;
      const kBot = (this.heGapFrac > 1e-4 && this.params.gasId !== 'He')
        ? C.computeGasProperties(this.params.gasId, this.getEffectivePressureTorr(), Math.max(300, this.TmeanRef || 600)).k
        : props.k;

      const sumQ = new Float64Array(7);
      const cntQ = new Uint32Array(7);
      const jTop = Math.min(this.ny - 1, g.jWaferTop + 1);
      const jBot = Math.max(0, g.jWaferBot - 1);
      const invHalfDy = 1.0 / (0.5 * this.dy);

      for (let i = g.iWaferL; i <= g.iWaferR; i++) {
        const TwCol = this.getWaferTempKAtCol(i);
        let qTot = 0.0;

        const idTop = this.idx(i, jTop);
        if (this.cellType[idTop] === CELL_FLUID) {
          qTot += kTop * (TwCol - this.T[idTop]) * invHalfDy;
        }
        const idBot = this.idx(i, jBot);
        if (this.cellType[idBot] === CELL_FLUID) {
          qTot += kBot * (TwCol - this.T[idBot]) * invHalfDy;
        }

        const rAbsMm = Math.abs((i + 0.5) * this.dx - this.xCenter) * 1000.0;
        let zIdx = 6;
        for (let k = 0; k < 7; k++) {
          const rOut = zonesGeom ? zonesGeom[k].rOutMm : defaultEdges[k + 1];
          if (rAbsMm <= rOut || k === 6) {
            zIdx = k;
            break;
          }
        }
        sumQ[zIdx] += qTot;
        cntQ[zIdx] += 1;
      }

      for (let k = 0; k < 7; k++) {
        this.zoneConvFluxWm2[k] = cntQ[k] > 0 ? (sumQ[k] / cntQ[k]) : 0.0;
      }

      // Ring convective heat flux (Uni Ring / Edge Ring top fluid face)
      const Tring = this.getRingTempK();
      let ringSum = 0;
      let ringCnt = 0;
      for (let i = g.iEdgeL; i <= g.iEdgeR; i++) {
        if (i >= g.iWaferL && i <= g.iWaferR) continue;
        const idTop = this.idx(i, jTop);
        if (this.cellType[idTop] === CELL_FLUID) {
          ringSum += kTop * (Tring - this.T[idTop]) * invHalfDy;
          ringCnt++;
        }
      }
      this.ringConvFluxWm2 = ringCnt > 0 ? (ringSum / ringCnt) : 0.0;
      return this.zoneConvFluxWm2;
    }

    idx(i, j) {
      return j * this.nx + i;
    }

    uIdx(i, j) {
      return j * (this.nx + 1) + i;
    }

    vIdx(i, j) {
      return j * this.nx + i;
    }

    getChamber() {
      return C.getChamber(this.params.chamberId);
    }

    /**
     * External getter indicating whether Lift Pins are currently raised on supported chambers (Radiance / Vulcan / Pyra / Astra DSA).
     */
    get liftPinsRaised() {
      const ch = this.getChamber();
      return !!(ch && ch.hasLiftPins && this.params.liftPinsRaised);
    }

    /**
     * External getter indicating whether Mattson Helios® XP single-side Guide Ring Tilt (Ring-Tilt) is currently lifted for wafer transfer.
     */
    get ringTiltRaised() {
      const ch = this.getChamber();
      return !!(ch && ch.hasRingTilt && this.params.liftPinsRaised);
    }

    /**
     * External getter indicating whether SCREEN LA-3000-U single-side Lift Arm is currently raised for wafer transfer.
     */
    get liftArmRaised() {
      const ch = this.getChamber();
      return !!(ch && ch.hasLiftArm && this.params.liftPinsRaised);
    }

    /**
     * Query structured Lift Pins, Guide Ring Tilt & LA-3000-U Single-Side Lift Arm configuration and live state.
     */
    getLiftPinState() {
      const ch = this.getChamber();
      const supported = !!(ch && ch.hasLiftPins);
      const hasRingTilt = !!(ch && ch.hasRingTilt);
      const hasLiftArm = !!(ch && ch.hasLiftArm);
      const raised = supported && !!this.params.liftPinsRaised;
      const ringTiltRaised = hasRingTilt && !!this.params.liftPinsRaised;
      const liftArmRaised = hasLiftArm && !!this.params.liftPinsRaised;
      const count = supported ? (ch.liftPinCount || 3) : 0;
      const pcrMm = supported ? (ch.liftPinPcrMm !== undefined ? ch.liftPinPcrMm : 95.0) : 0;
      const diaMm = supported ? (ch.liftPinDiaMm !== undefined ? ch.liftPinDiaMm : 3.2) : 0;
      const tubeDiaMm = supported ? (ch.liftPinTubeDiaMm !== undefined ? ch.liftPinTubeDiaMm : 6.0) : 0;
      const anglesDeg = supported && Array.isArray(ch.liftPinAnglesDeg)
        ? ch.liftPinAnglesDeg.slice()
        : (supported ? [90, 210, 330] : []);
      const hasShadowRing = !!(ch && ch.hasShadowRing);
      return {
        supported,
        hasLiftPins: supported,
        hasRingTilt,
        ringTiltRaised,
        hasLiftArm,
        liftArmRaised,
        raised,
        liftPinsRaised: raised,
        mode: (raised || ringTiltRaised || liftArmRaised) ? 'raised' : 'retracted',
        count,
        liftPinCount: count,
        pcrMm,
        liftPinPcrMm: pcrMm,
        pcdMm: pcrMm * 2,
        diaMm,
        tubeDiaMm,
        anglesDeg,
        hasShadowRing,
        shadowRingMaterial: hasShadowRing ? (ch.shadowRingMaterial || 'SiC') : null,
        shadowPinCount: hasShadowRing ? (ch.shadowPinCount || 3) : 0,
        shadowPinPcrMm: hasShadowRing ? (ch.shadowPinPcrMm || 158.0) : 0,
        shadowPinAnglesDeg: hasShadowRing && Array.isArray(ch.shadowPinAnglesDeg) ? ch.shadowPinAnglesDeg.slice() : [],
        rotationStopped: raised || ringTiltRaised || liftArmRaised
      };
    }

    /**
     * Effective chamber pressure [Torr]: equals dynamic actualPressureTorr when Stuck PCV fault is active,
     * and equals setpoint this.params.pressureTorr identically when Stuck PCV is disabled.
     */
    getEffectivePressureTorr() {
      if (this.params.pcvStuckEnabled && Number.isFinite(this.actualPressureTorr)) {
        return this.actualPressureTorr;
      }
      return this.params.pressureTorr;
    }

    /**
     * Phase 3 Fault Injection API for CFD-side faults (Fault 4: O2 Leak, Fault 5: Stuck PCV).
     */
    setFaults(opts) {
      if (!opts) return;
      const patch = {};
      if (typeof opts.o2LeakPpm === 'number' && Number.isFinite(opts.o2LeakPpm)) {
        patch.o2LeakPpm = Math.max(0, Math.min(500, opts.o2LeakPpm));
      }
      if (typeof opts.pcvStuckEnabled === 'boolean') {
        patch.pcvStuckEnabled = opts.pcvStuckEnabled;
      }
      if (typeof opts.pcvStuckOpenPct === 'number' && Number.isFinite(opts.pcvStuckOpenPct)) {
        patch.pcvStuckOpenPct = Math.max(5, Math.min(100, opts.pcvStuckOpenPct));
      }
      this.setParams(patch);
    }

    clearFaults() {
      this.setParams({
        o2LeakPpm: 0,
        pcvStuckEnabled: false
      });
    }

    getFaults() {
      const o2LeakPpm = Math.max(0, Math.min(500, this.params.o2LeakPpm || 0));
      const pcvStuckEnabled = !!this.params.pcvStuckEnabled;
      return {
        o2LeakPpm,
        pcvStuckEnabled,
        pcvStuckOpenPct: Math.max(5, Math.min(100, this.params.pcvStuckOpenPct || 50)),
        actualPressureTorr: this.getEffectivePressureTorr(),
        setpointPressureTorr: this.params.pressureTorr,
        anyActive: o2LeakPpm > 0.01 || pcvStuckEnabled
      };
    }

    /**
     * Build solid obstacle mask, inlet/exhaust ports, rotating support structure,
     * and Radiance concentric Rotor Cover
     * from the shared single-source geometry helper C.computeChamberGeometryMm(ch).
     *   - Vulcan: 4-layer rotating stack (Enlarged Rotor -> Support Cylinder -> Extended stepped Support Ring covering outer annulus to 3 mm wall gap w/ downward shoulder -> Uni Ring w/ inner ledge); ZERO CELL_ROTOR_COVER cells!
     *   - Radiance: single-piece stepped Edge Ring + Support Cylinder + Rotor + concentric Rotor Cover
     *   - MWBC Kit: transparent quartz reflector cover (CELL_MWBC_COVER) only (no exhaust liner).
     */
    rebuildGeometry() {
      const ch = this.getChamber();
      const gMm = C.computeChamberGeometryMm(ch);
      const nx = this.nx;
      const ny = this.ny;
      const iChamL = this.svCellsX; // True left inner wall of circular main chamber
      const cNx = this.chamberNx;
      const isVeecoLsa = ch.chamberArch === 'veeco_lsa';
      const isScreenFla = ch.chamberArch === 'screen_fla';
      const isMattsonHelios = ch.chamberArch === 'mattson_helios';
      const isPyraAnneal = ch.chamberArch === 'pyra_anneal';
      const isLaserDsa = ch.chamberArch === 'laser_dsa';
      const isNested = ch.chamberArch === 'nested_backside';
      const isFourLayer = !!gMm.isFourLayer;

      const Wcham = ch.chamberDiaMm * 1e-3;
      const H = gMm.totalHeightMm * 1e-3;

      this.dx = Wcham / cNx;
      this.dy = H / ny;
      this.Wchamber = Wcham;
      this.W = nx * this.dx; // Full domain width including left recessed Slit Valve tunnel
      this.xChamL = iChamL * this.dx;
      this.xCenter = this.xChamL + Wcham * 0.5;
      this.H = H;
      this.effDepth = (Math.PI / 4) * Wcham; // Cylindrical 3D-to-2D effective flow width

      // Vertical indices (j=0 chamber floor / bottom reflector, j=ny-1 top ceiling / upper quartz window)
      const jWaferBot = Math.max(8, Math.round((gMm.waferBotMm * 1e-3) / this.dy));
      const waferCellsY = (isLaserDsa || isMattsonHelios)
        ? Math.max(1, Math.round((ch.waferThickMm * 1e-3) / this.dy))
        : Math.max(2, Math.round((ch.waferThickMm * 1e-3) / this.dy));
      const jWaferTop = Math.min(ny - 12, jWaferBot + waferCellsY - 1);
      const ledgeCellsY = Math.max(1, Math.round((gMm.ledgeThickMm * 1e-3) / this.dy));
      const jLedgeBot = Math.max(6, jWaferBot - ledgeCellsY);
      const jUniRingBot = jLedgeBot;
      const suppRingCellsY = isFourLayer
        ? Math.max(2, Math.round((gMm.supportRingThickMm * 1e-3) / this.dy))
        : 0;
      const jSupportRingBot = isFourLayer
        ? Math.max(4, jUniRingBot - suppRingCellsY)
        : jLedgeBot;
      const outerTopDropCells = isFourLayer
        ? Math.max(0, Math.round((gMm.supportRingOuterTopDropMm * 1e-3) / this.dy))
        : 0;
      const jSupportRingOuterTop = isFourLayer
        ? Math.max(jUniRingBot, Math.min(jWaferTop, jWaferTop - outerTopDropCells))
        : jUniRingBot - 1;
      const shoulderCellsY = Math.max(2, Math.round((gMm.shoulderDropMm * 1e-3) / this.dy));
      const jShoulderBot = Math.max(2, jSupportRingBot - shoulderCellsY);

      // Horizontal indices — strictly LEFT-RIGHT SYMMETRIC about main chamber center!
      const halfChamCells = Math.floor(cNx / 2);
      const halfWaferCells = Math.min(halfChamCells - 20, Math.round((gMm.waferRadMm * 1e-3) / this.dx));
      const ledgeOverlapCells = Math.max(1, Math.round((gMm.ledgeOverlapMm * 1e-3) / this.dx));
      const halfEdgeCells = Math.min(halfChamCells - 12, Math.round((gMm.edgeOutRadMm * 1e-3) / this.dx));
      const shoulderThickCells = Math.max(1, Math.round((gMm.shoulderThickMm * 1e-3) / this.dx));
      const supportCylWallCells = Math.max(2, Math.round((gMm.supportCylWallMm * 1e-3) / this.dx));
      const outerGapCells = Math.max(2, Math.round((gMm.outerGapMm * 1e-3) / this.dx));
      const halfReflCells = Math.min(halfChamCells - 10, Math.round((gMm.reflectorRadMm * 1e-3) / this.dx));

      const iMidL = iChamL + halfChamCells - 1;
      const iMidR = iChamL + halfChamCells;

      // Wafer & Uni Ring (Vulcan) or single-piece Edge Ring (Radiance)
      const iWaferL = iMidL - halfWaferCells + 1;
      const iWaferR = iMidR + halfWaferCells - 1;
      const iLedgeL = Math.min(iMidL - 4, iWaferL + ledgeOverlapCells - 1);
      const iLedgeR = Math.max(iMidR + 4, iWaferR - ledgeOverlapCells + 1);
      const iEdgeL = iMidL - halfEdgeCells + 1;
      const iEdgeR = iMidR + halfEdgeCells - 1;

      let iSuppRingOutL, iSuppRingOutR;
      let iShldOutL, iShldInL, iShldInR, iShldOutR;
      let iCylOutL, iCylInL, iCylInR, iCylOutR;

      if (isFourLayer) {
        // Vulcan: Extended Support Ring reaches chamberRadMm - supportRingWallGapMm (~212 mm, leaving 3 mm gap to wall)
        const wallGapCells = Math.max(2, Math.round((gMm.supportRingWallGapMm * 1e-3) / this.dx));
        const halfSuppRingOutCells = Math.min(halfChamCells - wallGapCells, Math.round((gMm.supportRingOutRadMm * 1e-3) / this.dx));
        iSuppRingOutL = iMidL - halfSuppRingOutCells + 1;
        iSuppRingOutR = iMidR + halfSuppRingOutCells - 1;

        // Rotating Quartz Support Cylinder seated coaxially above enlarged Rotor & below extended Support Ring
        const halfCylOutCells = Math.min(halfSuppRingOutCells - shoulderThickCells, Math.round((gMm.supportCylOutRadMm * 1e-3) / this.dx));
        iCylOutL = iMidL - halfCylOutCells + 1;
        iCylInL = Math.min(iWaferL - 2, iCylOutL + supportCylWallCells - 1);
        iCylOutR = iMidR + halfCylOutCells - 1;
        iCylInR = Math.max(iWaferR + 2, iCylOutR - supportCylWallCells + 1);

        // Support Ring downward light-seal shoulder sleeving tightly outside Support Cylinder outer wall
        iShldInL = iCylOutL - 1;
        iShldOutL = Math.max(iSuppRingOutL, iShldInL - shoulderThickCells + 1);
        iShldInR = iCylOutR + 1;
        iShldOutR = Math.min(iSuppRingOutR, iShldInR + shoulderThickCells - 1);
      } else {
        // Radiance: Single-piece Edge Ring with outer downward shoulder; Support Cylinder sleeved inside shoulder
        iSuppRingOutL = iEdgeL;
        iSuppRingOutR = iEdgeR;
        iShldOutL = iEdgeL;
        iShldInL = Math.min(iWaferL - 2, iEdgeL + shoulderThickCells - 1);
        iShldOutR = iEdgeR;
        iShldInR = Math.max(iWaferR + 2, iEdgeR - shoulderThickCells + 1);

        iCylOutL = iShldInL + 1;
        iCylInL = Math.min(iWaferL - 1, iCylOutL + supportCylWallCells - 1);
        iCylOutR = iShldInR - 1;
        iCylInR = Math.max(iWaferR + 1, iCylOutR - supportCylWallCells + 1);
      }

      const iReflL = iMidL - halfReflCells + 1;
      const iReflR = iMidR + halfReflCells - 1;

      // Concentric Rotor Cover (Radiance ONLY; Vulcan has NO stationary outer baffle — CELL_ROTOR_COVER count = 0!)
      const hasRotorCover = !!gMm.hasOuterBaffle;
      const iRcInL = hasRotorCover ? Math.max(iChamL + 4, iEdgeL - outerGapCells - 1) : -1;
      const iRcInR = hasRotorCover ? Math.min(nx - 5, iEdgeR + outerGapCells + 1) : -1;
      const iRcOutL = hasRotorCover ? iChamL : -1;
      const iRcOutR = hasRotorCover ? (nx - 1) : -1;

      // Compatibility aliases (outer column of support cylinder)
      const iSuppL = iCylOutL;
      const iSuppR = iCylOutR;

      this.cellType.fill(CELL_FLUID);

      if (isVeecoLsa) {
        // =========================================================================
        // VEECO LSA101® 300mm OPEN ATMOSPHERIC PURE SINGLE-BEAM ROFIN CO2 10.6 µm LSA:
        //   - Open Atmospheric Ambient (~760 Torr, dashed Open ATM Boundary): NO vacuum chamber,
        //     NO pump, NO throttle valve, NO LSA201 micro-chamber, NO N2 purge curtain, and
        //     NO overhead floating black box in the central open-ATM flow domain!
        //   - Left external Independent Optical Module (US8014427B1 + US8691598B1 Inner Loop L1)
        //     and Right Brewster 10 kHz Emission Detector (US7744274B1 Outer Loop L2) sit outside
        //     the open-ATM fluid domain.
        //   - Lower 4-Layer Heated Wafer Chuck (US7731798B2 FIG. 2: Top Plate, Heater Module,
        //     Insulator, Cooling Plate) + Water-Cooled Skirt (500) + Lift Pins (700) on XY Stage.
        //   - Left, Right, and ENTIRE Top boundary are OPEN atmospheric boundaries (FACE_OUTLET_TOP,
        //     p = 0 Dirichlet) allowing unobstructed natural buoyancy convection & entrainment.
        // =========================================================================
        const stageCellsY = Math.max(7, Math.round(((gMm.xyStageThickMm || 10.0) * 1e-3) / this.dy));
        const chuckCellsY = Math.max(10, Math.round(((gMm.chuckThickMm || 16.0) * 1e-3) / this.dy));

        const jStageTopL = stageCellsY - 1;
        const jChuckBotL = jStageTopL + 1;
        const jChuckTopL = jChuckBotL + chuckCellsY - 1;
        const jWaferBotL = jChuckTopL + 1;
        const jWaferTopL = Math.min(ny - 18, jWaferBotL + waferCellsY - 1);
        const jOpticsBotL = ny;

        const halfChuckCells = Math.min(halfChamCells - 24, Math.round(((gMm.chuckRadMm || 159.0) * 1e-3) / this.dx));
        const iChuckL = iMidL - halfChuckCells + 1;
        const iChuckR = iMidR + halfChuckCells - 1;

        const halfSkirtCells = Math.min(halfChamCells - 14, Math.round(((gMm.skirtOutRadMm || 174.0) * 1e-3) / this.dx));
        const iSkirtL = iMidL - halfSkirtCells + 1;
        const iSkirtR = iMidR + halfSkirtCells - 1;

        const iOpticsL = -1;
        const iOpticsR = -1;

        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < iChamL; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
        }
        for (let j = 0; j <= jStageTopL; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_LSA_XY_STAGE;
          }
        }
        for (let j = jChuckBotL; j <= jChuckTopL; j++) {
          for (let i = iChuckL; i <= iChuckR; i++) {
            this.cellType[this.idx(i, j)] = CELL_LSA_CHUCK;
          }
        }
        for (let j = jWaferBotL; j <= jWaferTopL; j++) {
          for (let i = iWaferL; i <= iWaferR; i++) {
            this.cellType[this.idx(i, j)] = CELL_WAFER;
          }
        }

        this.geom = {
          W: this.W,
          Wchamber: Wcham,
          xChamL: this.xChamL,
          xCenter: this.xCenter,
          H,
          dx: this.dx,
          dy: this.dy,
          geomMm: gMm,
          chamberArch: 'veeco_lsa',
          isVeecoLsa: true,
          isOpenAmbient: true,
          isScreenFla: false,
          isMattsonHelios: false,
          isPyraAnneal: false,
          isTwinSite: false,
          isLaserDsa: false,
          isNestedBackside: false,
          isFourLayer: false,
          hasRotorCover: false,
          hasMwbc: false,
          jMwbcBot: ny, jMwbcTop: -1, iMwbcL: -1, iMwbcR: -1,
          heatingSide: 'co2_laser_top',
          hePorts: [],
          jHeFace: ny,
          lowerPurgePorts: [],
          windowPurgePorts: [],
          jStageTop: jStageTopL,
          jChuckBot: jChuckBotL,
          jChuckTop: jChuckTopL,
          iChuckL, iChuckR,
          iSkirtL, iSkirtR,
          jOpticsBot: jOpticsBotL,
          iOpticsL, iOpticsR,
          jChannelBot: jStageTopL + 1,
          jChannelTop: ny - 1,
          iLampL: iWaferL, iLampR: iWaferR, jWindowBot: ny, jWindowTop: ny - 1,
          iCoolL: -1, iCoolR: -1, jCoolBot: ny,
          iChamL,
          iIns0: iChamL, iIns1: iChamL,
          iSvFlange: Math.max(10, iChamL - Math.round(22e-3 / this.dx)),
          iDoorTop: 0, iDoorBot: 0, iPlugEnd: 0,
          slitValveType: 'vulcan_lmotion',
          slitValveDoorFace: 'open_ambient',
          svDeadDepthMm: 0,
          jSvBot: jWaferBotL, jSvTop: jWaferTopL,
          jWaferBot: jWaferBotL, jWaferTop: jWaferTopL,
          jLedgeBot: jChuckBotL, jUniRingBot: jChuckBotL, jSupportRingBot: jChuckBotL,
          jSupportRingOuterTop: jWaferTopL, jShoulderBot: jChuckBotL,
          jSuppBot: -1, jSuppTop: -1,
          jRcBot: -1, jRcTop: -1,
          jRotorBot: -1, jRotorTop: -1,
          iWaferL, iWaferR,
          iLedgeL: iWaferL, iLedgeR: iWaferR,
          iEdgeL: iChuckL, iEdgeR: iChuckR,
          iSuppRingOutL: iChuckL, iSuppRingOutR: iChuckR,
          iShldOutL: iChuckL, iShldInL: iWaferL, iShldInR: iWaferR, iShldOutR: iChuckR,
          iCylOutL: -1, iCylInL: -1, iCylInR: -1, iCylOutR: -1,
          iRcInL: -1, iRcInR: -1, iRcOutL: -1, iRcOutR: -1,
          iRotorL0: -1, iRotorL1: -1, iRotorR0: -1, iRotorR1: -1,
          iReflL: iWaferL, iReflR: iWaferR,
          iSuppL: -1, iSuppR: -1,
          jInletBot: jWaferTopL + 1, jInletTop: ny - 1,
          jExhSideBot: jWaferTopL + 1, jExhSideTop: ny - 1,
          exhaustMode: 'open_ambient',
          upperVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * ((gMm.openAirGapMm || 46.0) * 1e-3),
          lowerVolumeM3: 1e-4
        };

        this.uFlag.fill(FACE_INTERIOR);
        this.vFlag.fill(FACE_INTERIOR);
        for (let j = 0; j < ny; j++) {
          this.uFlag[this.uIdx(0, j)] = FACE_SOLID;
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
        }
        for (let i = 0; i < nx; i++) {
          this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
          this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 1; i < nx; i++) {
            const leftSolid = this.cellType[this.idx(i - 1, j)] !== CELL_FLUID;
            const rightSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (leftSolid || rightSolid) this.uFlag[this.uIdx(i, j)] = FACE_SOLID;
          }
        }
        for (let j = 1; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const botSolid = this.cellType[this.idx(i, j - 1)] !== CELL_FLUID;
            const topSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (botSolid || topSolid) this.vFlag[this.vIdx(i, j)] = FACE_SOLID;
          }
        }

        // Open atmospheric ambient boundaries (p = 0 Dirichlet; NO forced inlet jets, NO N2 purge curtain)
        for (let j = jStageTopL + 1; j < ny; j++) {
          if (this.cellType[this.idx(iChamL, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(iChamL, j)] = FACE_OUTLET_TOP;
          }
          if (this.cellType[this.idx(nx - 1, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(nx, j)] = FACE_OUTLET_TOP;
          }
        }
        for (let i = iChamL; i < nx; i++) {
          if (this.cellType[this.idx(i, ny - 1)] === CELL_FLUID) {
            this.vFlag[this.vIdx(i, ny)] = FACE_OUTLET_TOP;
          }
        }

        this._collectOutletFaces();
        this.o2LeakCells = [];
        this.o2LeakAreaM2 = 0;

        this.rebuildPoissonCoeffs();
        this.updateBoundaryVelocities();
        return;
      }

      if (isScreenFla) {
        // =========================================================================
        // SCREEN LA-3000-U 300mm XENON FLASH LAMP ANNEALER (FLA, v102 — fab-verified architecture):
        //   - Upper Xenon Flash Lamp Chamber + Mirror Reflector + Upper Transparent Quartz Window
        //   - Upper Annular Gas Ring (US12751237) fed by TWO 180° diagonal Gas Entry Points (10 o'clock & 4 o'clock, 50%/50%)
        //   - Left Gate-Valve-Side ATM Exhaust (9 o'clock) + Sealed Gate Valve
        //   - Stationary 780 µm (0.78 mm, 1 cell) 300 mm Wafer (0 RPM) resting on FIXED transparent Quartz Bump Plate
        //     (surface bumps cradle wafer backside across a 1-cell micro-gap above the stationary flat quartz plate)
        //   - 12 o'clock Single-Side Lift Arm underneath fixed Bump Plate lifting wafer up to 9 o'clock Gate Valve
        //   - Lower Assist Heating (200–600°C Halogen Assist Lamps behind Lower Quartz Separator Window)
        // =========================================================================
        const lowerAssistCellsY = Math.max(9, Math.round(((gMm.lowerAssistBoxMm || 12.0) * 1e-3) / this.dy));
        const lowerQzCellsY = Math.max(2, Math.round(((gMm.lowerQuartzSepMm || 2.5) * 1e-3) / this.dy));
        const upperFlashCellsY = Math.max(10, Math.round(((gMm.upperFlashBoxMm || 13.5) * 1e-3) / this.dy));
        const upperQzCellsY = Math.max(3, Math.round(((gMm.upperQuartzWinMm || 3.5) * 1e-3) / this.dy));

        const jLowerAssistTop = lowerAssistCellsY - 1;
        const jLowerQzBot = jLowerAssistTop + 1;
        const jLowerQzTop = jLowerQzBot + lowerQzCellsY - 1;
        const jLowerChanBot = jLowerQzTop + 1;

        const jUpperFlashBot = ny - upperFlashCellsY;
        const jUpperQzTop = jUpperFlashBot - 1;
        const jUpperQzBot = jUpperQzTop - upperQzCellsY + 1;
        const jChannelTop = jUpperQzBot - 1;

        // Exact 780 µm (0.78 mm) 300 mm wafer -> 1 vertical cell (dy ≈ 0.85 mm)
        const waferCellsYFla = 1;
        const jWaferBotF = Math.max(jLowerChanBot + 8, Math.min(jChannelTop - 18, Math.round((gMm.waferBotMm * 1e-3) / this.dy)));
        const jWaferTopF = jWaferBotF + waferCellsYFla - 1;

        // Transparent Quartz Bump Plate (flat quartz plate 1 cell below wafer backside; discrete small bumps span the micro-gap!)
        const halfSuscCells = Math.min(halfChamCells - 18, Math.round(((gMm.susceptorRadMm || 159.0) * 1e-3) / this.dx));
        const iSuscOutL = iMidL - halfSuscCells + 1;
        const iSuscOutR = iMidR + halfSuscCells - 1;
        const jBumpTop = jWaferBotF - 2; // 1-cell micro-gap (jWaferBotF - 1) bridged by discrete Quartz Bumps
        const jSuscBot = Math.max(jLowerChanBot + 4, jBumpTop - 1);
        const iPinL0 = iSuscOutL + 4;
        const iPinL1 = iPinL0 + 2;
        const iPinR1 = iSuscOutR - 4;
        const iPinR0 = iPinR1 - 2;

        // Left exterior domain (i < iChamL) is solid wall housing (Left Gas Ring Entry #1 + Gate Valve & Exhaust drawn externally)
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < iChamL; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
        }

        // 1. Lower Assist Heating Chamber (200–600°C Halogen Assist Lamps)
        for (let j = 0; j <= jLowerAssistTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_FLA_ASSIST_LAMP;
          }
        }
        // 2. Lower & Upper Transparent Quartz Windows
        for (let j = jLowerQzBot; j <= jLowerQzTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_FLA_QUARTZ_WINDOW;
          }
        }
        for (let j = jUpperQzBot; j <= jUpperQzTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_FLA_QUARTZ_WINDOW;
          }
        }
        // 3. Upper Xenon Flash Lamp Chamber (Xenon Flash Lamp Array + Mirror Reflector)
        for (let j = jUpperFlashBot; j < ny; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_FLA_LAMP_CHAMBER;
          }
        }
        // 4. Transparent Quartz Bump Plate (flat plate below wafer; NO raised outer wall collar) + slender quartz Base Ring posts
        for (let j = jSuscBot; j <= jBumpTop; j++) {
          for (let i = iSuscOutL; i <= iSuscOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_FLA_SUSCEPTOR;
          }
        }
        for (let j = jLowerChanBot; j < jSuscBot; j++) {
          for (let i = iPinL0; i <= iPinL1; i++) this.cellType[this.idx(i, j)] = CELL_FLA_SUSCEPTOR;
          for (let i = iPinR0; i <= iPinR1; i++) this.cellType[this.idx(i, j)] = CELL_FLA_SUSCEPTOR;
        }
        // 5. Stationary 780 µm 300 mm Wafer resting on Quartz Bumps above Bump Plate
        for (let j = jWaferBotF; j <= jWaferTopF; j++) {
          for (let i = iWaferL; i <= iWaferR; i++) {
            this.cellType[this.idx(i, j)] = CELL_WAFER;
          }
        }

        // Annular Gas Ring placed OUTSIDE the fixed Quartz Bump Plate (at Bump Plate / wafer edge elevation),
        // fed by TWO flush 180° diagonal chamber-wall inlet ports (10 o'clock & 4 o'clock, NO protruding pipes, blowing straight onto Gas Ring!)
        const jGasRingBot = Math.max(jLowerChanBot + 1, jSuscBot);
        const jGasRingTop = Math.min(jChannelTop - 11, jWaferTopF + 2);
        const jInletBotF = jGasRingBot;
        const jInletTopF = jGasRingTop;

        // Left Gate-Valve-Side ATM Exhaust & Transfer Opening (9 o'clock, centered cleanly above metallic Gas Ring
        // so Robot blade enters through Gate Valve directly beneath the lifted 780 µm wafer!)
        const jExhBotF = Math.min(jChannelTop - 9, jGasRingTop + 1);
        const jExhTopF = Math.min(jChannelTop - 2, jExhBotF + 11);
        const jGateBot = jExhBotF;
        const jGateTop = jExhTopF;

        this.geom = {
          W: this.W,
          Wchamber: Wcham,
          xChamL: this.xChamL,
          xCenter: this.xCenter,
          H,
          dx: this.dx,
          dy: this.dy,
          geomMm: gMm,
          chamberArch: 'screen_fla',
          isScreenFla: true,
          isMattsonHelios: false,
          isPyraAnneal: false,
          isTwinSite: false,
          isLaserDsa: false,
          isNestedBackside: false,
          isFourLayer: false,
          hasRotorCover: false,
          hasMwbc: false,
          jMwbcBot: ny, jMwbcTop: -1, iMwbcL: -1, iMwbcR: -1,
          heatingSide: 'upper_flash_lower_assist',
          hePorts: [],
          jHeFace: ny,
          lowerPurgePorts: [],
          windowPurgePorts: [],
          // FLA LA-3000-U specific coordinates
          jLowerAssistTop, jLowerQzBot, jLowerQzTop, jLowerChanBot,
          jChannelBot: jLowerChanBot, jChannelTop,
          jUpperQzBot, jUpperQzTop, jUpperFlashBot,
          jGasRingBot, jGasRingTop,
          jSuscBot, jBumpTop, iSuscOutL, iSuscOutR, iPinL0, iPinL1, iPinR0, iPinR1,
          jGateBot, jGateTop,
          // Shared geometry coordinates
          iLampL: iChamL, iLampR: nx - 1, jWindowBot: jUpperQzBot, jWindowTop: jUpperQzTop,
          iCoolL: -1, iCoolR: -1, jCoolBot: ny,
          iChamL,
          iIns0: iChamL, iIns1: iChamL,
          iSvFlange: Math.max(10, iChamL - Math.round(22e-3 / this.dx)),
          iDoorTop: 0, iDoorBot: 0, iPlugEnd: 0,
          slitValveType: 'vulcan_lmotion',
          slitValveDoorFace: 'gate_valve',
          svDeadDepthMm: 0,
          jSvBot: jGateBot, jSvTop: jGateTop,
          jWaferBot: jWaferBotF, jWaferTop: jWaferTopF,
          jLedgeBot: jSuscBot, jUniRingBot: jSuscBot, jSupportRingBot: jSuscBot,
          jSupportRingOuterTop: jWaferTopF, jShoulderBot: jSuscBot,
          jSuppBot: -1, jSuppTop: -1,
          jRcBot: -1, jRcTop: -1,
          jRotorBot: -1, jRotorTop: -1,
          iWaferL, iWaferR,
          iLedgeL: iWaferL, iLedgeR: iWaferR,
          iEdgeL: iSuscOutL, iEdgeR: iSuscOutR,
          iSuppRingOutL: iSuscOutL, iSuppRingOutR: iSuscOutR,
          iShldOutL: iSuscOutL, iShldInL: iWaferL, iShldInR: iWaferR, iShldOutR: iSuscOutR,
          iCylOutL: -1, iCylInL: -1, iCylInR: -1, iCylOutR: -1,
          iRcInL: -1, iRcInR: -1, iRcOutL: -1, iRcOutR: -1,
          iRotorL0: -1, iRotorL1: -1, iRotorR0: -1, iRotorR1: -1,
          iReflL: iChamL, iReflR: nx - 1,
          iSuppL: -1, iSuppR: -1,
          jInletBot: jInletBotF, jInletTop: jInletTopF,
          jExhSideBot: jExhBotF, jExhSideTop: jExhTopF,
          exhaustMode: 'gate_valve_side',
          upperVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * ((gMm.upperGapMm || 22.0) * 1e-3),
          lowerVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * ((gMm.lowerGapMm || 11.5) * 1e-3)
        };

        // Assign face flags
        this.uFlag.fill(FACE_INTERIOR);
        this.vFlag.fill(FACE_INTERIOR);
        for (let j = 0; j < ny; j++) {
          this.uFlag[this.uIdx(0, j)] = FACE_SOLID;
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
        }
        for (let i = 0; i < nx; i++) {
          this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
          this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 1; i < nx; i++) {
            const leftSolid = this.cellType[this.idx(i - 1, j)] !== CELL_FLUID;
            const rightSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (leftSolid || rightSolid) this.uFlag[this.uIdx(i, j)] = FACE_SOLID;
          }
        }
        for (let j = 1; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const botSolid = this.cellType[this.idx(i, j - 1)] !== CELL_FLUID;
            const topSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (botSolid || topSolid) this.vFlag[this.vIdx(i, j)] = FACE_SOLID;
          }
        }

        // Upper Annular Gas Ring: TWO symmetric 180° Gas Entry Points (Left 50% at i = iChamL, Right 50% at i = nx)
        for (let j = jGasRingBot; j <= jGasRingTop; j++) {
          if (this.cellType[this.idx(iChamL, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(iChamL, j)] = FACE_INLET_TOP;
          }
          if (this.cellType[this.idx(nx - 1, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(nx, j)] = FACE_INLET_TOP;
          }
        }

        // Left Gate-Valve-Side ATM Exhaust Port (i = iChamL, outward normal -x, strictly below Left Gas Ring!)
        for (let j = jExhBotF; j <= jExhTopF; j++) {
          if (this.cellType[this.idx(iChamL, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(iChamL, j)] = FACE_OUTLET_TOP;
          }
        }

        this._collectOutletFaces();

        // Fault 4 O2 micro-leak cells along left Gate Valve seal
        const leakCellsFla = [];
        for (let j = jGateBot; j <= jGateTop; j++) {
          for (let i = iChamL; i <= Math.min(nx - 2, iChamL + 2); i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) leakCellsFla.push(id);
          }
        }
        this.o2LeakCells = leakCellsFla;
        this.o2LeakAreaM2 = leakCellsFla.length * this.dx * this.dy;

        this.rebuildPoissonCoeffs();
        this.updateBoundaryVelocities();
        return;
      }

      if (isMattsonHelios) {
        // =========================================================================
        // MATTSON HELIOS® XP DOUBLE-SIDED LINEAR HALOGEN LAMP THIN-QUARTZ ATM RTP
        // (chamberArch === 'mattson_helios', confirmed WO2009109896A1 Fig. 1–6 structure):
        //   - Upper & Lower Linear Halogen Lamp Banks + Cooled Reflectors (non-fluid zones)
        //   - Upper (6) & Lower (7) Thin Quartz Chamber Walls enclosing horizontal process channel
        //   - Upper TGF Assembly (24/36/38/40):
        //       * Upper Plenum between Upper Quartz Wall (6) & Porous Quartz Liner Plate (36)
        //       * Open-Ring Collar Ring (38) solid sidewalls enclosing upper plenum
        //       * Porous Quartz Distribution Plate / Liner Plate (36): solid outer rim (46) +
        //         central perforated porous array (42/44) with discrete vertical pores
        //       * 18% TGF enters upper plenum eccentrically from right Collar Ring notch (48),
        //         equalizes in plenum, and passes vertically downward ONLY through central pores (42/44)
        //   - Right Multi-Zone Porous Quartz Main Inlet Plate (26/60/61, zones 66/67/68, 82% flow)
        //     -> sweeps horizontally over & under wafer -> Left Door-side ATM Back-Pressure Exhaust (14)
        //   - Lower Central Bearing Rotating Assembly (7/32/22/29/30/34):
        //       * Central opening in Lower Quartz Wall (7) housing central Cage/Ball Bearing
        //       * Ø~10 mm Central Shaft (32) rotating at 90 RPM with Wafer Tray (22) & short pins (29/30)
        //   - Non-contact HotShield™ Edge Guard Ring flanking 300 mm wafer with micro-clearance gap
        //   - NO AMAT Edge Ring / Uni Ring / Rotor Cover / 3-Lift-Pin Assembly
        // =========================================================================
        const lowerLampCellsY = Math.max(8, Math.round(((gMm.lowerLampBoxMm || 10.0) * 1e-3) / this.dy));
        const upperLampCellsY = Math.max(8, Math.round(((gMm.upperLampBoxMm || 10.0) * 1e-3) / this.dy));
        const qzWallCellsY = Math.max(3, Math.round(((gMm.quartzWallThickMm || 3.0) * 1e-3) / this.dy));

        const jLowerLampTop = lowerLampCellsY - 1;
        const jLowerQzBot = jLowerLampTop + 1;
        const jLowerQzTop = jLowerQzBot + qzWallCellsY - 1;
        const jChannelBot = jLowerQzTop + 1;

        const jUpperLampBot = ny - upperLampCellsY;
        const jUpperQzTop = jUpperLampBot - 1;
        const jUpperQzBot = jUpperQzTop - qzWallCellsY + 1;
        const jChannelTop = jUpperQzBot - 1;

        const jChanMid = Math.floor(0.5 * (jChannelBot + jChannelTop));
        const jWaferBotH = Math.max(jChannelBot + 10, jChanMid - 1);
        const jWaferTopH = Math.min(jChannelTop - 10, jWaferBotH + waferCellsY - 1);

        // 6-Segment Thin SiC Guide Ring / HotShield™ (US6752625B1 Fig. 1 & Fig. 4 + Mattson Helios OEM Quartz BOM):
        //   - Wafer-scale thin SiC plate (1 vertical cell ≈ 0.79 mm, aligned with 780 µm wafer!) hovering at a 1-cell
        //     (< 1 mm) non-contact micro-gap above the 300 mm wafer outer edge (inner lip overhangs ~7 mm over wafer edge).
        //   - Outer half (r = 166..176 mm) is physically supported by discrete slender vertical Quartz Segment Rest Nails
        //     (PN 58500023 / 32) rising from the stationary horizontal Quartz Ring Basement (PN 58600071 / 30, r = 166..179 mm),
        //     which in turn rests on Lower Quartz Wall (7) via discrete Quartz Fulcrum Base feet (PN 58500059 / 31).
        //   - In 2D x-y CFD, horizontal Ring Basement (CELL_HELIOS_RING_BASEMENT) is modeled as a thin solid quartz ring
        //     spaced 4 mm radially outside rotating Wafer Tray (22) with open fluid channels both ABOVE and BELOW it, while
        //     discrete circumferential pins/feet remain open to lower horizontal gas flow (Zone 68) as in 3D reality.
        const hsWidthCells = Math.max(16, Math.round(((gMm.hotShieldWidthMm || 26.0) * 1e-3) / this.dx));
        const hsLipOverlapCells = Math.max(4, Math.min(10, Math.round(((gMm.hotShieldLipOverlapMm || 7.0) * 1e-3) / this.dx)));
        const hsGapCellsY = Math.max(1, Math.min(2, Math.round(((gMm.hotShieldGapMm || 0.8) * 1e-3) / this.dy)));
        const hsLipThickCellsY = 1;
        const iHsBodyInL = iWaferL - 1;
        const iHsOutL = Math.max(iChamL + 10, iHsBodyInL - hsWidthCells + 1);
        const iHsLipInL = Math.min(iMidL - 4, iWaferL + hsLipOverlapCells - 1);
        const iHsBodyInR = iWaferR + 1;
        const iHsOutR = Math.min(nx - 11, iHsBodyInR + hsWidthCells - 1);
        const iHsLipInR = Math.max(iMidR + 4, iWaferR - hsLipOverlapCells + 1);
        const iHsInL = iHsBodyInL;
        const iHsInR = iHsBodyInR;
        const jHsThinBot = Math.min(jChannelTop - 10, jWaferTopH + 1 + hsGapCellsY);
        const jHsThinTop = Math.min(jChannelTop - 8, jHsThinBot + hsLipThickCellsY - 1);
        const jHsLipBot = jHsThinBot;
        const jHsLipTop = jHsThinTop;
        const jHsBodyBot = jHsThinBot;
        const jHsBodyTop = jHsThinTop;

        // Left exterior domain (i < iChamL) is solid wall outside left Door-side Exhaust plane
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < iChamL; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
        }

        // 1. Upper & Lower Linear Halogen Lamp Bank + Cooled Reflector Housing (non-fluid outer zones)
        for (let j = 0; j <= jLowerLampTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_LAMP_BANK;
          }
        }
        for (let j = jUpperLampBot; j < ny; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_LAMP_BANK;
          }
        }

        // 2. Upper (6) & Lower (7) Thin Transparent Quartz Chamber Walls
        //    Lower Quartz Wall (7) has a central opening at r = 0 for Central Shaft (32) + Central Cage/Ball Bearing
        const shaftHalfCells = Math.max(4, Math.min(7, Math.round(((gMm.heliosShaftDiaMm || 10.0) * 0.5e-3) / this.dx)));
        const bearRadCells = Math.max(shaftHalfCells + 5, Math.min(18, Math.round(((gMm.heliosBearingOutRadMm || 14.0) * 1e-3) / this.dx)));
        const iShaftL = iMidL - shaftHalfCells + 1;
        const iShaftR = iMidR + shaftHalfCells - 1;
        const iBearL = iMidL - bearRadCells + 1;
        const iBearR = iMidR + bearRadCells - 1;

        for (let j = jLowerQzBot; j <= jLowerQzTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            if (i >= iBearL && i <= iBearR) continue; // Central opening in Lower Quartz Wall (7)
            this.cellType[this.idx(i, j)] = CELL_HELIOS_QUARTZ_WALL;
          }
        }
        for (let j = jUpperQzBot; j <= jUpperQzTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_QUARTZ_WALL;
          }
        }

        // 3. 300 mm Rotating Silicon Wafer (2) suspended centrally in thin quartz channel
        for (let j = jWaferBotH; j <= jWaferTopH; j++) {
          for (let i = iWaferL; i <= iWaferR; i++) {
            this.cellType[this.idx(i, j)] = CELL_WAFER;
          }
        }

        // 4. 6-Segment Thin SiC Guide Ring / HotShield™ (US6752625B1 Fig. 1 & Fig. 4):
        //    - Thin wafer-scale SiC ring plate at j = jHsThinBot..jHsThinTop (2 vertical cells),
        //      covering from outer edge (iHsOutL/R) inward over the wafer outer edge (iHsLipInL/R)
        //    - Preserves at least 1 open fluid row (j = jWaferTopH + 1 .. jHsThinBot - 1) above wafer edge
        //    - Leaves the entire region below the thin ring (j < jHsThinBot) completely open fluid (v90: underside
        //      support structure is undisclosed and omitted so the thin SiC ring floats cleanly above wafer edge)
        for (let j = jHsThinBot; j <= jHsThinTop; j++) {
          for (let i = iHsOutL; i <= iHsLipInL; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_HOTSHIELD;
          }
          for (let i = iHsLipInR; i <= iHsOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_HOTSHIELD;
          }
        }

        // 5. Upper TGF Assembly (WO2009109896A1 Fig. 1–3, 6):
        //    - Upper Plenum (jPlenumBot..jPlenumTop) directly below Upper Quartz Wall (6), bounded by Collar Ring (38)
        //    - Porous Quartz Distribution Plate / Liner Plate (36) at jLinerBot..jLinerTop:
        //        * Solid outer rim (46): r = heliosLinerPorousRadMm .. heliosLinerRadMm (strictly impermeable solid)
        //        * Central porous array (42/44): solid quartz plate with discrete open vertical fluid pores
        //    - Collar Ring (38) sidewalls at jPlenumBot..jPlenumTop (strictly impermeable solid; TGF 18% injected eccentrically on right interior face)
        const plenumCellsY = 4;
        const jPlenumTop = jChannelTop;
        const jPlenumBot = Math.max(jWaferTopH + 12, jPlenumTop - plenumCellsY + 1);
        const jLinerTop = jPlenumBot - 1;
        const jLinerBot = Math.max(jWaferTopH + 9, jLinerTop - 1);

        const linerRadCells = Math.min(halfChamCells - 20, Math.max(halfWaferCells + 14, Math.round(((gMm.heliosLinerRadMm || 178.0) * 1e-3) / this.dx)));
        const porousRadCells = Math.min(linerRadCells - 14, Math.max(halfWaferCells - 12, Math.round(((gMm.heliosLinerPorousRadMm || 146.0) * 1e-3) / this.dx)));
        const iLinerL = Math.max(iChamL + 18, iMidL - linerRadCells + 1);
        const iLinerR = Math.min(nx - 19, iMidR + linerRadCells - 1);
        const iPorousL = Math.max(iLinerL + 10, iMidL - porousRadCells + 1);
        const iPorousR = Math.min(iLinerR - 10, iMidR + porousRadCells - 1);

        const collarOutCells = Math.min(linerRadCells - 2, Math.round(((gMm.heliosCollarOutRadMm || 174.0) * 1e-3) / this.dx));
        const collarInCells = Math.max(porousRadCells + 6, Math.min(collarOutCells - 5, Math.round(((gMm.heliosCollarInRadMm || 166.0) * 1e-3) / this.dx)));
        const iCollarL0 = Math.max(iLinerL + 1, iMidL - collarOutCells + 1);
        const iCollarL1 = Math.min(iPorousL - 4, iMidL - collarInCells);
        const iCollarR0 = Math.max(iPorousR + 4, iMidR + collarInCells);
        const iCollarR1 = Math.min(iLinerR - 1, iMidR + collarOutCells - 1);

        // Fill Liner Plate (36) as solid first, then carve regular vertical fluid pores across central porous zone (42/44)
        for (let j = jLinerBot; j <= jLinerTop; j++) {
          for (let i = iLinerL; i <= iLinerR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_LINER_PLATE;
          }
        }
        const linerHoleXMm = Array.isArray(gMm.heliosLinerHoleXMm) && gMm.heliosLinerHoleXMm.length > 0
          ? gMm.heliosLinerHoleXMm.slice()
          : [-138, -116.8, -95.5, -74.3, -53.1, -31.8, -10.6, 10.6, 31.8, 53.1, 74.3, 95.5, 116.8, 138];
        const tgfPorousHoles = [];
        for (let hk = 0; hk < linerHoleXMm.length; hk++) {
          const iH = Math.round((this.xCenter + linerHoleXMm[hk] * 1e-3) / this.dx);
          const i0 = Math.max(iPorousL + 1, iH - 1);
          const i1 = Math.min(iPorousR - 1, iH);
          if (i1 >= i0) {
            for (let j = jLinerBot; j <= jLinerTop; j++) {
              for (let i = i0; i <= i1; i++) {
                this.cellType[this.idx(i, j)] = CELL_FLUID;
              }
            }
            tgfPorousHoles.push([i0, i1]);
          }
        }

        // Solid Collar Ring (38) left & right sidewalls connecting Liner Plate (36) up to Upper Quartz Wall (6)
        for (let j = jPlenumBot; j <= jPlenumTop; j++) {
          for (let i = iCollarL0; i <= iCollarL1; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_COLLAR_RING;
          }
          for (let i = iCollarR0; i <= iCollarR1; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_COLLAR_RING;
          }
        }

        // 6. Lower Central Bearing Rotating Assembly (WO2009109896A1 Fig. 1) + Outer Stationary Quartz Ring Basement (PN 58600071 / US6752625B1 part 30):
        //    - Transparent rotating quartz Wafer Tray (22) carried by Ø~10 mm Central Shaft (32)
        //    - Stationary Quartz Ring Basement (30, r = 166..179 mm) spaced 4 mm radially outside Wafer Tray (22)
        //      at the same lower elevation, with open fluid channels both above (j > jRingBaseTop) & below (j < jRingBaseBot)
        //    - Central Cage / Ball Bearing inside Lower Quartz Wall (7) central opening (r = 0; NO outer-ring balls!)
        const trayRadCells = Math.min(halfChamCells - 24, Math.max(halfWaferCells + 6, Math.round(((gMm.heliosTrayRadiusMm || 162.0) * 1e-3) / this.dx)));
        const iTrayL = Math.max(iChamL + 20, iMidL - trayRadCells + 1);
        const iTrayR = Math.min(nx - 21, iMidR + trayRadCells - 1);
        const trayCellsY = Math.max(2, Math.min(3, Math.round(((gMm.heliosTrayThickMm || 2.4) * 1e-3) / this.dy)));
        const jTrayBot = Math.min(jWaferBotH - 9, jChannelBot + 6);
        const jTrayTop = Math.min(jWaferBotH - 6, jTrayBot + trayCellsY - 1);
        for (let j = jTrayBot; j <= jTrayTop; j++) {
          for (let i = iTrayL; i <= iTrayR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_WAFER_TRAY;
          }
        }

        // 6b. Tilting Quartz Support / Ring Basement (PN 58600071 / US6752625B1 part 30, 0 RPM):
        //     Positioned directly below 6×60° Thin SiC Guide Ring (jWaferBotH - 4 .. jWaferBotH - 2) and spaced 4 mm radially
        //     outside rotating Wafer Tray (22) with open flow above & below. Driven on Left (Door side) by external upper
        //     Tilt Cylinder pushing DOWN on Seesaw lever pivoting around Middle Fulcrum (58500059) so Left side lifts high
        //     enough for the Robot carrying the 780 µm wafer to enter underneath the Quartz Support onto the 3× sharp pins!
        const ringBaseInCells = Math.max(trayRadCells + 4, Math.round(((gMm.ringBasementInRadMm || 166.0) * 1e-3) / this.dx));
        const ringBaseOutCells = Math.min(halfChamCells - 16, Math.max(ringBaseInCells + 8, Math.round(((gMm.ringBasementOutRadMm || 179.0) * 1e-3) / this.dx)));
        const iRingBaseInL = iMidL - ringBaseInCells;
        const iRingBaseOutL = Math.max(iChamL + 12, iMidL - ringBaseOutCells + 1);
        const iRingBaseInR = iMidR + ringBaseInCells;
        const iRingBaseOutR = Math.min(nx - 13, iMidR + ringBaseOutCells - 1);
        const jRingBaseBot = Math.max(jTrayTop + 3, jWaferBotH - 4);
        const jRingBaseTop = Math.min(jHsThinBot - 2, jRingBaseBot + 2);
        for (let j = jRingBaseBot; j <= jRingBaseTop; j++) {
          for (let i = iRingBaseOutL; i <= iRingBaseInL; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_RING_BASEMENT;
          }
          for (let i = iRingBaseInR; i <= iRingBaseOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_RING_BASEMENT;
          }
        }

        // Central Rotating Shaft (32, Ø~10 mm) from lower drive (j=0) through Lower Quartz Wall opening up to Wafer Tray (22)
        for (let j = 0; j < jTrayBot; j++) {
          for (let i = iShaftL; i <= iShaftR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_CENTER_SHAFT;
          }
        }

        // Central Cage / Ball Bearing seated inside Lower Quartz Wall (7) central opening around Shaft (32)
        const jBearBot = jLowerQzBot;
        const jBearTop = Math.min(jTrayBot - 2, jChannelBot + 1);
        for (let j = jLowerQzBot; j <= jLowerQzTop; j++) {
          for (let i = iBearL; i < iShaftL; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_CAGE_BALL;
          }
          for (let i = iShaftR + 1; i <= iBearR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_CAGE_BALL;
          }
        }
        // Upper bearing collar shoulder protruding cleanly just above Lower Quartz Wall opening
        for (let j = jChannelBot; j <= jBearTop; j++) {
          for (let i = Math.min(iShaftL - 1, iBearL + 2); i < iShaftL; i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_CAGE_BALL;
          }
          for (let i = iShaftR + 1; i <= Math.max(iShaftR + 1, iBearR - 2); i++) {
            this.cellType[this.idx(i, j)] = CELL_HELIOS_CAGE_BALL;
          }
        }

        // Right-side Multi-Zone Porous Quartz Main Inlet Plate (26/60/61, Zones 66/67/68) -> Left Door-side ATM Exhaust (14)
        const jInletBotH = jChannelBot + 2;
        const jInletTopH = Math.max(jWaferTopH + 4, jLinerBot - 2);
        const heliosInletZones = [
          { id: 66, jBot: Math.min(jInletTopH, jWaferTopH + 2), jTop: jInletTopH, share: 0.42 }, // Upper zone (66)
          { id: 67, jBot: jWaferBotH, jTop: jWaferTopH, share: 0.16 },                           // Middle zone (67)
          { id: 68, jBot: jInletBotH, jTop: Math.max(jInletBotH, jWaferBotH - 2), share: 0.42 }  // Lower zone (68)
        ];
        const jExhBotH = jChannelBot + 2;
        const jExhTopH = jChannelTop - 2;

        this.geom = {
          W: this.W,
          Wchamber: Wcham,
          xChamL: this.xChamL,
          xCenter: this.xCenter,
          H,
          dx: this.dx,
          dy: this.dy,
          geomMm: gMm,
          chamberArch: 'mattson_helios',
          isMattsonHelios: true,
          isPyraAnneal: false,
          isTwinSite: false,
          isLaserDsa: false,
          isNestedBackside: false,
          isFourLayer: false,
          hasRotorCover: false,
          hasMwbc: false,
          jMwbcBot: ny, jMwbcTop: -1, iMwbcL: -1, iMwbcR: -1,
          heatingSide: 'double_sided_linear',
          hePorts: [],
          jHeFace: ny,
          lowerPurgePorts: [],
          windowPurgePorts: [],
          tgfPorts: tgfPorousHoles,
          tgfPorousHoles,
          linerHoleXMm,
          heliosInletZones,
          // Helios-specific WO2009109896A1 coordinates
          jLowerLampTop, jLowerQzBot, jLowerQzTop,
          jChannelBot, jChannelTop,
          jUpperQzBot, jUpperQzTop, jUpperLampBot,
          jPlenumBot, jPlenumTop,
          jLinerBot, jLinerTop,
          iLinerL, iLinerR, iPorousL, iPorousR,
          iCollarL0, iCollarL1, iCollarR0, iCollarR1,
          iHsOutL, iHsInL, iHsBodyInL, iHsLipInL, iHsLipInR, iHsBodyInR, iHsInR, iHsOutR,
          jHsBodyBot, jHsBodyTop, jHsLipBot, jHsLipTop, jHsThinBot, jHsThinTop,
          iTrayL, iTrayR, jTrayBot, jTrayTop,
          iRingBaseOutL, iRingBaseInL, iRingBaseInR, iRingBaseOutR, jRingBaseBot, jRingBaseTop,
          iShaftL, iShaftR,
          iBearL, iBearR, jBearBot, jBearTop,
          // Shared geometry coordinates
          iLampL: iChamL, iLampR: nx - 1, jWindowBot: jLowerQzBot, jWindowTop: jLowerQzTop,
          iCoolL: -1, iCoolR: -1, jCoolBot: ny,
          iChamL,
          iIns0: iChamL, iIns1: iChamL,
          iSvFlange: Math.max(10, iChamL - Math.round(22e-3 / this.dx)),
          iDoorTop: 0, iDoorBot: 0, iPlugEnd: 0,
          slitValveType: 'vulcan_lmotion',
          slitValveDoorFace: 'door_exhaust',
          svDeadDepthMm: 0,
          jSvBot: jExhBotH, jSvTop: jExhTopH,
          jWaferBot: jWaferBotH, jWaferTop: jWaferTopH,
          jLedgeBot: jWaferBotH, jUniRingBot: jWaferBotH, jSupportRingBot: jWaferBotH,
          jSupportRingOuterTop: jWaferTopH, jShoulderBot: jWaferBotH,
          jSuppBot: -1, jSuppTop: -1,
          jRcBot: -1, jRcTop: -1,
          jRotorBot: -1, jRotorTop: -1,
          iWaferL, iWaferR,
          iLedgeL: iWaferL, iLedgeR: iWaferR,
          iEdgeL: iHsOutL, iEdgeR: iHsOutR,
          iSuppRingOutL: iHsOutL, iSuppRingOutR: iHsOutR,
          iShldOutL: iHsOutL, iShldInL: iHsInL, iShldInR: iHsInR, iShldOutR: iHsOutR,
          iCylOutL: -1, iCylInL: -1, iCylInR: -1, iCylOutR: -1,
          iRcInL: -1, iRcInR: -1, iRcOutL: -1, iRcOutR: -1,
          iRotorL0: -1, iRotorL1: -1, iRotorR0: -1, iRotorR1: -1,
          iReflL: iChamL, iReflR: nx - 1,
          iSuppL: -1, iSuppR: -1,
          jInletBot: jInletBotH, jInletTop: jInletTopH,
          jExhSideBot: jExhBotH, jExhSideTop: jExhTopH,
          exhaustMode: 'door_side',
          upperVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * ((gMm.upperGapMm + gMm.lowerGapMm) * 1e-3),
          lowerVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * (gMm.lowerGapMm * 1e-3)
        };

        // Assign face flags
        this.uFlag.fill(FACE_INTERIOR);
        this.vFlag.fill(FACE_INTERIOR);
        for (let j = 0; j < ny; j++) {
          this.uFlag[this.uIdx(0, j)] = FACE_SOLID;
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
        }
        for (let i = 0; i < nx; i++) {
          this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
          this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 1; i < nx; i++) {
            const leftSolid = this.cellType[this.idx(i - 1, j)] !== CELL_FLUID;
            const rightSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (leftSolid || rightSolid) this.uFlag[this.uIdx(i, j)] = FACE_SOLID;
          }
        }
        for (let j = 1; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const botSolid = this.cellType[this.idx(i, j - 1)] !== CELL_FLUID;
            const topSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (botSolid || topSolid) this.vFlag[this.vIdx(i, j)] = FACE_SOLID;
          }
        }

        // Left Door-side ATM Exhaust (14) at i = iChamL (outward normal = -x)
        for (let j = jExhBotH; j <= jExhTopH; j++) {
          if (this.cellType[this.idx(iChamL, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(iChamL, j)] = FACE_OUTLET_TOP;
          }
        }

        // Right-side Multi-Zone Porous Quartz Main Gas Inlet (66/67/68) at i = nx (flowing leftward -x)
        for (const zDef of heliosInletZones) {
          for (let j = zDef.jBot; j <= zDef.jTop; j++) {
            if (this.cellType[this.idx(nx - 1, j)] === CELL_FLUID) {
              this.uFlag[this.uIdx(nx, j)] = FACE_INLET_TOP;
            }
          }
        }

        // Upper Plenum Eccentric TGF Inlet (40/54) entering through right Collar Ring notch (48) at i = iCollarR0
        for (let j = jPlenumBot; j <= jPlenumTop; j++) {
          if (this.cellType[this.idx(iCollarR0 - 1, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(iCollarR0, j)] = FACE_INLET_TOP;
          }
        }

        this._collectOutletFaces();

        // Fault 4 O2 micro-leak cells along left Door-side seal
        const leakCellsHelios = [];
        for (let j = jExhBotH; j <= jExhTopH; j++) {
          for (let i = iChamL; i <= Math.min(nx - 2, iChamL + 2); i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) leakCellsHelios.push(id);
          }
        }
        this.o2LeakCells = leakCellsHelios;
        this.o2LeakAreaM2 = leakCellsHelios.length * this.dx * this.dy;

        this.rebuildPoissonCoeffs();
        this.updateBoundaryVelocities();
        return;
      }

      if (isPyraAnneal) {
        // =========================================================================
        // AMAT PRODUCER® PYRA® ANNEAL (GERSHWIN) TWIN SITE ARCHITECTURE (chamberArch === 'pyra_anneal', v93):
        //   - Producer® Twin Chamber® (GT3) 完整雙站並排（Site A 左站 + Site B 右站，以中央腔壁區隔並於 Heater 上方製程間隙設局部連通通道）
        //   - 水平網域維持 nx = 492 × ny = 74；重新定義 Pyra 水平比例 dx = twinTotalWidthMm / 492（約 984 mm -> 2.00 mm/cell）
        //   - 版面由左至右：
        //       左外牆(對稱無側邊傳片口；Dual Slit Valves 位於正面) | Site A 製程腔（Heater 內側下方設排氣口 j=0）|
        //       中央實體腔壁 Common Chamber Wall（i = 250..263；j = 0..45 與 j = 60..73 為 CELL_WALL，
        //       僅於 Heater／晶圓上方製程間隙 j = 46..59 保留 14 格局部連通通道 CELL_FLUID，無中央排氣口）|
        //       Site B 製程腔（Heater 內側下方設排氣口 j=0）| 右外牆
        //   - 兩站各自於 heater 靠中心側外緣下方之腔底設有對稱排氣口（Site A i=217..236、Site B i=277..296，j=0），
        //     於腔底下方匯流後共用單一 PCV 蝶閥控壓排至乾泵；實機無雙層 Emissive Liner
        //   - 每站獨立配置：頂部 Matte Showerhead (50%/50% 均勻向下進氣 v<0)、300mm 晶圓、雙區電阻式陶瓷加熱盤 + Vacuum Chuck +
        //     中心支撐軸 + 3×Lift Pins（未公開細部尺寸為文獻／工程可調參數）
        // =========================================================================
        const twinTotalW = (gMm.twinTotalWidthMm || 984.0) * 1e-3;
        const iChamLPyra = 22; // Left margin exterior wall on Site A outer-left side (~44 mm)
        const cNxPyra = nx - iChamLPyra; // 470 cells = 940 mm Twin Chamber body
        this.dx = twinTotalW / nx;
        this.W = nx * this.dx;
        this.xChamL = iChamLPyra * this.dx;
        this.Wchamber = cNxPyra * this.dx;
        this.xCenter = this.xChamL + this.Wchamber * 0.5;
        this.effDepth = (Math.PI / 4) * (ch.chamberDiaMm * 1e-3); // Single-site cylindrical effective depth

        // Central Common Chamber Wall span between Site A & Site B (i = 250..263):
        //   v93: Solid Common Chamber Wall (CELL_WALL) above & below a local Inter-Site Passage above Heater/Wafer (j = 46..59, CELL_FLUID)
        const halfTwinCells = Math.floor(cNxPyra / 2); // 235
        const iTwinMidL = iChamLPyra + halfTwinCells - 1; // 256
        const iTwinMidR = iChamLPyra + halfTwinCells;     // 257
        const halfDivCells = 7; // 14 cells = 28 mm Common Chamber Wall thickness -> 228 cells per site exact symmetry
        const iDivL = iTwinMidL - halfDivCells + 1; // 250
        const iDivR = iTwinMidR + halfDivCells - 1; // 263

        const showerCellsY = Math.max(4, Math.round(((gMm.showerheadThickMm || 5.0) * 1e-3) / this.dy));
        const jShowerBot = ny - showerCellsY;
        const jPedTop = jWaferBot - 1;
        const pedCellsY = Math.max(10, Math.round(((gMm.pedestalThickMm || 12.0) * 1e-3) / this.dy));
        const jPedBot = Math.max(6, jPedTop - pedCellsY + 1);

        // Transfer-plane elevation reference (Producer Twin Chamber Dual Slit Valves sit on the front face,
        // NOT on the left cross-section wall; kept for Lift Pins transfer elevation and O2 leak band).
        const upperSpanPyra = jShowerBot - 1 - jWaferTop;
        const slitCellsPyra = Math.max(8, Math.min(upperSpanPyra - 3, Math.round((ch.inletSlitHeightMm * 1e-3) / this.dy)));
        const jSvBotPyra = jWaferTop + 2;
        const jSvTopPyra = Math.min(jShowerBot - 2, jSvBotPyra + slitCellsPyra - 1);
        const iSvFlangePyra = Math.max(6, iChamLPyra - Math.round(18e-3 / this.dx));

        // Left exterior domain (i < iChamLPyra): solid wall across ALL j (no left-side Slit Valve dead-zone pocket!)
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < iChamLPyra; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
        }

        // Build each Twin Site (Site A left, Site B right) strictly symmetrically (NO Dual-Layer Emissive Liners!)
        const buildTwinSite = (siteId, siteLabel, iSiteL, iSiteR) => {
          const siteSpan = iSiteR - iSiteL + 1; // 228 cells (456 mm)
          const halfSite = Math.floor(siteSpan / 2); // 114 cells
          const sMidL = iSiteL + halfSite - 1;
          const sMidR = iSiteL + halfSite;
          const sXCenter = (iSiteL + siteSpan * 0.5) * this.dx;

          const sHalfWafer = Math.min(halfSite - 20, Math.round((gMm.waferRadMm * 1e-3) / this.dx));
          const sWaferL = sMidL - sHalfWafer + 1;
          const sWaferR = sMidR + sHalfWafer - 1;

          const sHalfShower = Math.min(halfSite - 16, Math.round(((gMm.showerheadRadMm || 158.0) * 1e-3) / this.dx));
          const sShowerL = sMidL - sHalfShower + 1;
          const sShowerR = sMidR + sHalfShower - 1;

          const sHalfPed = Math.min(halfSite - 18, Math.round(((gMm.pedestalRadMm || 155.0) * 1e-3) / this.dx));
          const sPedL = sMidL - sHalfPed + 1;
          const sPedR = sMidR + sHalfPed - 1;

          const sHalfInnerZ = Math.min(sHalfWafer - 8, Math.round(((gMm.pedestalInnerZoneRadMm || 95.0) * 1e-3) / this.dx));
          const sInnerZoneL = sMidL - sHalfInnerZ + 1;
          const sInnerZoneR = sMidR + sHalfInnerZ - 1;

          const sHalfStem = Math.max(10, Math.min(sHalfInnerZ - 8, Math.round(((gMm.pedestalStemRadMm || 38.0) * 1e-3) / this.dx)));
          const sStemL = sMidL - sHalfStem + 1;
          const sStemR = sMidR + sHalfStem - 1;

          // 1. 300 mm Silicon Wafer
          for (let j = jWaferBot; j <= jWaferTop; j++) {
            for (let i = sWaferL; i <= sWaferR; i++) {
              this.cellType[this.idx(i, j)] = CELL_WAFER;
            }
          }
          // 2. Dual-Zone Resistive Ceramic Heater Pedestal
          for (let j = jPedBot; j <= jPedTop; j++) {
            for (let i = sPedL; i <= sPedR; i++) {
              this.cellType[this.idx(i, j)] = CELL_PYRA_PEDESTAL;
            }
          }
          // 3. Central Ceramic Pedestal Support Stem
          for (let j = 0; j < jPedBot; j++) {
            for (let i = sStemL; i <= sStemR; i++) {
              this.cellType[this.idx(i, j)] = CELL_PYRA_STEM;
            }
          }
          // 4. Top Matte Showerhead
          for (let j = jShowerBot; j < ny; j++) {
            for (let i = sShowerL; i <= sShowerR; i++) {
              this.cellType[this.idx(i, j)] = CELL_SHOWERHEAD;
            }
          }

          // Independent Inner-Bottom Exhaust port located on the center-facing side of each site's heater,
          // strictly between the heater outer edge and the closed center divider wall at chamber floor (j = 0):
          //   - Site A: right (inner) side of Site A heater (between sPedR and iSiteR)
          //   - Site B: left (inner) side of Site B heater (between iSiteL and sPedL)
          const innerGapSpan = siteId === 'A'
            ? Math.max(1, iSiteR - sPedR)
            : Math.max(1, sPedL - iSiteL);
          const exhWidthCells = Math.max(14, Math.min(22, Math.round(40e-3 / this.dx), innerGapSpan - 6)); // 20 cells = 40 mm per site
          const exhMarginFromPed = Math.max(2, Math.min(4, Math.floor((innerGapSpan - exhWidthCells) * 0.25))); // 4 cells clear of heater edge
          let sExhL;
          let sExhR;
          if (siteId === 'A') {
            sExhL = sPedR + exhMarginFromPed;
            sExhR = Math.min(iSiteR - 2, sExhL + exhWidthCells - 1);
          } else {
            sExhR = sPedL - exhMarginFromPed;
            sExhL = Math.max(iSiteL + 2, sExhR - exhWidthCells + 1);
          }
          const sXExhCenter = 0.5 * (sExhL + sExhR + 1) * this.dx;

          return {
            id: siteId,
            label: siteLabel,
            xCenter: sXCenter,
            iChamL: iSiteL,
            iChamR: iSiteR,
            iMidL: sMidL,
            iMidR: sMidR,
            iWaferL: sWaferL,
            iWaferR: sWaferR,
            iShowerL: sShowerL,
            iShowerR: sShowerR,
            iPedL: sPedL,
            iPedR: sPedR,
            iInnerZoneL: sInnerZoneL,
            iInnerZoneR: sInnerZoneR,
            iStemL: sStemL,
            iStemR: sStemR,
            iExhL: sExhL,
            iExhR: sExhR,
            xExhCenter: sXExhCenter
          };
        };

        const siteA = buildTwinSite('A', 'SITE A', iChamLPyra, iDivL - 1);
        const siteB = buildTwinSite('B', 'SITE B', iDivR + 1, nx - 1);

        // 5. Common Chamber Wall between Site A and Site B (i = 250..263) with Local Inter-Site Passage above Heater/Wafer (v93):
        //    - Upper solid wall (j = 60..ny-1, CELL_WALL) separates Site A & Site B Showerhead top zones (leaves >= 3 cells below jShowerBot = 67)
        //    - Local Inter-Site Passage (j = 46..59, 14/74 = 18.9% cavity height, in process gap above Heater jPedTop = 40 & Wafer jWaferTop = 43) stays CELL_FLUID
        //    - Lower solid wall (j = 0..45, CELL_WALL) separates Heater pedestals & lower floor bays (leaves >= 2 cells above jWaferTop = 43); NO central exhaust outlet
        const jPassBot = Math.max(jWaferTop + 3, jPedTop + 4); // j = 46 (above jWaferTop = 43 & jPedTop = 40)
        const jPassTop = Math.min(jShowerBot - 3, jPassBot + 13); // j = 59 (14 cells, below jShowerBot = 67)
        for (let j = 0; j < ny; j++) {
          const isPassageRow = j >= jPassBot && j <= jPassTop;
          for (let i = iDivL; i <= iDivR; i++) {
            this.cellType[this.idx(i, j)] = isPassageRow ? CELL_FLUID : CELL_WALL;
          }
        }

        const centerDivider = {
          iL: iDivL,
          iR: iDivR,
          jPassBot,
          jPassTop,
          xCenter: this.xCenter,
          isOpen: false,
          hasPassage: true
        };

        this.geom = {
          W: this.W,
          Wchamber: this.Wchamber,
          xChamL: this.xChamL,
          xCenter: this.xCenter,
          H,
          dx: this.dx,
          dy: this.dy,
          geomMm: gMm,
          chamberArch: 'pyra_anneal',
          isPyraAnneal: true,
          isTwinSite: true,
          twinSites: {
            A: siteA,
            B: siteB,
            centerDivider
          },
          isLaserDsa: false,
          isNestedBackside: false,
          isFourLayer: false,
          hasRotorCover: false,
          hasMwbc: false,
          jMwbcBot: ny, jMwbcTop: -1, iMwbcL: -1, iMwbcR: -1,
          heatingSide: 'pedestal_bottom',
          hePorts: [],
          jHeFace: ny,
          lowerPurgePorts: [],
          windowPurgePorts: [],
          // Pyra backward-compatible fields (Site A & Site B independent inner-bottom exhaust ports)
          iShowerL: siteA.iShowerL, iShowerR: siteA.iShowerR, jShowerBot,
          iPedL: siteA.iPedL, iPedR: siteA.iPedR, jPedBot, jPedTop,
          iInnerZoneL: siteA.iInnerZoneL, iInnerZoneR: siteA.iInnerZoneR,
          iStemL: siteA.iStemL, iStemR: siteA.iStemR,
          pyraExhLeft0: siteA.iExhL, pyraExhLeft1: siteA.iExhR,
          pyraExhRight0: siteB.iExhL, pyraExhRight1: siteB.iExhR,
          // Shared placeholders
          iLampL: -1, iLampR: -1, jWindowBot: -1, jWindowTop: -1,
          iCoolL: -1, iCoolR: -1, jCoolBot: ny,
          iChamL: iChamLPyra,
          iIns0: iChamLPyra, iIns1: iChamLPyra,
          iSvFlange: iSvFlangePyra,
          iDoorTop: 0, iDoorBot: 0, iPlugEnd: 0,
          slitValveType: 'vulcan_lmotion',
          slitValveDoorFace: 'flat',
          svDeadDepthMm: 0,
          jSvBot: jSvBotPyra, jSvTop: jSvTopPyra,
          jWaferBot, jWaferTop,
          jLedgeBot: jWaferBot, jUniRingBot: jWaferBot, jSupportRingBot: jPedBot, jSupportRingOuterTop: jWaferBot, jShoulderBot: jPedBot,
          jSuppBot: 0, jSuppTop: jPedBot - 1,
          jRcBot: -1, jRcTop: -1,
          jRotorBot: -1, jRotorTop: -1,
          iWaferL: siteA.iWaferL, iWaferR: siteA.iWaferR,
          iLedgeL: siteA.iWaferL, iLedgeR: siteA.iWaferR,
          iEdgeL: siteA.iPedL, iEdgeR: siteA.iPedR,
          iSuppRingOutL: siteA.iPedL, iSuppRingOutR: siteA.iPedR,
          iShldOutL: siteA.iPedL, iShldInL: siteA.iPedL, iShldInR: siteA.iPedR, iShldOutR: siteA.iPedR,
          iCylOutL: siteA.iStemL, iCylInL: siteA.iStemL, iCylInR: siteA.iStemR, iCylOutR: siteA.iStemR,
          iRcInL: -1, iRcInR: -1, iRcOutL: -1, iRcOutR: -1,
          iRotorL0: -1, iRotorL1: -1, iRotorR0: -1, iRotorR1: -1,
          iReflL: siteA.iShowerL, iReflR: siteB.iShowerR,
          iSuppL: siteA.iStemL, iSuppR: siteA.iStemR,
          jInletBot: jShowerBot, jInletTop: ny - 1,
          jExhSideBot: 0, jExhSideTop: jPedBot - 1,
          exhaustMode: 'dual_inner_bottom',
          upperVolumeM3: 2.0 * Math.PI * Math.pow(Wcham * 0.5, 2) * (ch.upperGapMm * 1e-3),
          lowerVolumeM3: 2.0 * Math.PI * Math.pow(Wcham * 0.5, 2) * (ch.lowerGapMm * 1e-3) * 0.45
        };

        // Assign face flags: all outer walls & solid interfaces default to FACE_SOLID
        this.uFlag.fill(FACE_INTERIOR);
        this.vFlag.fill(FACE_INTERIOR);
        for (let j = 0; j < ny; j++) {
          this.uFlag[this.uIdx(0, j)] = FACE_SOLID;
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
        }
        for (let i = 0; i < nx; i++) {
          this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
          this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 1; i < nx; i++) {
            const leftSolid = this.cellType[this.idx(i - 1, j)] !== CELL_FLUID;
            const rightSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (leftSolid || rightSolid) this.uFlag[this.uIdx(i, j)] = FACE_SOLID;
          }
        }
        for (let j = 1; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const botSolid = this.cellType[this.idx(i, j - 1)] !== CELL_FLUID;
            const topSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (botSolid || topSolid) this.vFlag[this.vIdx(i, j)] = FACE_SOLID;
          }
        }

        // Top Matte Showerhead uniform downward inlet faces on BOTH Site A and Site B (j = jShowerBot)
        for (const site of [siteA, siteB]) {
          for (let i = site.iShowerL; i <= site.iShowerR; i++) {
            if (this.cellType[this.idx(i, jShowerBot - 1)] === CELL_FLUID) {
              this.vFlag[this.vIdx(i, jShowerBot)] = FACE_INLET_TOP;
            }
          }
        }

        // Dual Site Inner-Bottom Exhaust Outlets at chamber floor (j = 0), converging below floor into a single shared PCV:
        //   - Site A: i = 217..236 (below Site A heater inner/right edge)
        //   - Site B: i = 277..296 (below Site B heater inner/left edge)
        //   - Center bridge (i = 250..263, j = 0) remains solid floor (NO central exhaust outlet)
        for (const site of [siteA, siteB]) {
          for (let i = site.iExhL; i <= site.iExhR; i++) {
            if (this.cellType[this.idx(i, 0)] === CELL_FLUID) {
              this.vFlag[this.vIdx(i, 0)] = FACE_OUTLET_TOP;
            }
          }
        }

        this._collectOutletFaces();

        // Fault 4 O2 micro-leak cells just inside Site A left outer wall at transfer-plane elevation
        // (left exterior i < iChamLPyra is fully CELL_WALL since Dual Slit Valves sit on the front face)
        const leakCellsPyra = [];
        for (let j = jSvBotPyra; j <= jSvTopPyra; j++) {
          for (let i = iChamLPyra; i <= Math.min(siteA.iWaferL - 1, iChamLPyra + 2); i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) leakCellsPyra.push(id);
          }
        }
        if (leakCellsPyra.length === 0) {
          for (let j = jSvBotPyra; j <= jSvTopPyra; j++) {
            for (let i = iChamLPyra; i <= Math.min(siteA.iWaferL - 1, iChamLPyra + 6); i++) {
              const id = this.idx(i, j);
              if (this.cellType[id] === CELL_FLUID) {
                leakCellsPyra.push(id);
                break;
              }
            }
          }
        }
        this.o2LeakCells = leakCellsPyra;
        this.o2LeakAreaM2 = leakCellsPyra.length * this.dx * this.dy;

        this.rebuildPoissonCoeffs();
        this.updateBoundaryVelocities();
        return;
      }

      if (isLaserDsa) {
        // =========================================================================
        // AMAT VANTAGE® ASTRA™ DSA CHAMBER ARCHITECTURE (chamberArch === 'laser_dsa'):
        //   - 主製程進氣（Gas Inlet）：設於右側，門的對面（3 點鐘方向，i = nx）
        //   - 排氣（Door-side Exhaust）：設於左側傳片門端（9 點鐘方向，i = iChamL）
        //   - 無 Shield Exhaust，無上下兩層 shield 圓周進氣，無 360° 外周排氣
        //   - 頂部雷射光學視窗（CELL_LASER_WINDOW）僅保留微量保護性 Window Purge
        //   - 300 mm 晶圓由 Heated Vacuum Chuck 均勻真空吸附並由 X-Y Scanning Stage 掃描（0 RPM）
        // =========================================================================
        const laserWinCellsY = Math.max(3, Math.round(((gMm.laserWindowThickMm || 3.0) * 1e-3) / this.dy));
        const jLaserWinBot = ny - laserWinCellsY;
        // Wide continuous top Quartz Window covering the full 300 mm wafer scan width (sealed, not interrupted by the external Gantry head)
        const halfLaserWinCells = Math.min(halfChamCells - 8, Math.round(((gMm.laserWindowHalfWidthMm || 158.0) * 1e-3) / this.dx));
        const iLaserWinL = iMidL - halfLaserWinCells + 1;
        const iLaserWinR = iMidR + halfLaserWinCells - 1;

        const halfChuckCells = Math.min(halfChamCells - 10, Math.round(((gMm.chuckRadMm || 162.0) * 1e-3) / this.dx));
        const iChuckL = iMidL - halfChuckCells + 1;
        const iChuckR = iMidR + halfChuckCells - 1;
        const jChuckTop = jWaferBot - 1;
        const chuckCellsY = Math.max(7, Math.round(((gMm.chuckThickMm || 10.5) * 1e-3) / this.dy));
        const jChuckBot = Math.max(4, jChuckTop - chuckCellsY + 1);

        const halfStageCells = Math.min(halfChuckCells - 10, Math.round(((gMm.stageHalfWidthMm || 128.0) * 1e-3) / this.dx));
        const iStageL = iMidL - halfStageCells + 1;
        const iStageR = iMidR + halfStageCells - 1;

        // Astra DSA has no top Window Purge: sealed continuous Quartz Window, no purge slots.
        const windowPurgePorts = [];

        // Right-side Main Process Gas Inlet (3 o'clock, opposite Door, i = nx)
        // and Left-side Door-side Exhaust (9 o'clock, Door side, i = iChamL)
        const slitCellsDsa = Math.max(8, Math.round((ch.inletSlitHeightMm * 1e-3) / this.dy));
        const jPortBotDsa = jWaferTop + 2;
        const jPortTopDsa = Math.min(jLaserWinBot - 3, jPortBotDsa + slitCellsDsa - 1);
        const jInletBotDsa = jPortBotDsa;
        const jInletTopDsa = jPortTopDsa;
        const jExhBotDsa = jPortBotDsa;
        const jExhTopDsa = jPortTopDsa;
        const jSvBotDsa = jPortBotDsa;
        const jSvTopDsa = jPortTopDsa;
        const iSvFlangeDsa = Math.max(10, iChamL - Math.round(25e-3 / this.dx));
        const iIns0Dsa = iChamL;
        const iIns1Dsa = iChamL;
        const svTypeDsa = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);

        // Left exterior domain (i < iChamL) is solid wall outside the left Door-side Exhaust plane
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < iChamL; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
        }

        // 1. 300 mm Silicon Wafer (CELL_WAFER)
        for (let j = jWaferBot; j <= jWaferTop; j++) {
          for (let i = iWaferL; i <= iWaferR; i++) {
            this.cellType[this.idx(i, j)] = CELL_WAFER;
          }
        }
        // 2. Heated Vacuum Chuck (CELL_HEATED_CHUCK) supporting full 300 mm wafer bottom
        for (let j = jChuckBot; j <= jChuckTop; j++) {
          for (let i = iChuckL; i <= iChuckR; i++) {
            this.cellType[this.idx(i, j)] = CELL_HEATED_CHUCK;
          }
        }
        // 3. X-Y Scanning Stage Base (CELL_XY_STAGE) beneath Heated Vacuum Chuck
        for (let j = 0; j < jChuckBot; j++) {
          for (let i = iStageL; i <= iStageR; i++) {
            this.cellType[this.idx(i, j)] = CELL_XY_STAGE;
          }
        }
        // 3b. Flush Chamber Floor / Stage Deck (CELL_XY_STAGE):
        //     Fill all remaining CELL_FLUID cells at j = 0 .. jChuckTop (= jWaferBot - 1) across
        //     i = iChamL .. nx - 1 (left/right of Heated Vacuum Chuck and beneath chuck overhangs)
        //     so the chamber floor is completely flush with the Chuck top surface with NO side recesses.
        //     Active fluid exists strictly at j >= jWaferBot.
        for (let j = 0; j <= jChuckTop; j++) {
          for (let i = iChamL; i < nx; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) {
              this.cellType[id] = CELL_XY_STAGE;
            }
          }
        }
        // 4. Top Laser Optics Window (CELL_LASER_WINDOW)
        for (let j = jLaserWinBot; j < ny; j++) {
          for (let i = iLaserWinL; i <= iLaserWinR; i++) {
            this.cellType[this.idx(i, j)] = CELL_LASER_WINDOW;
          }
        }

        // 5. Astra DSA Open-Top Quartz Riverbed Flow-Guide Insert (v98, 開放式塊狀石英河道導流槽):
        //    - NO flat perforated cover plate over the left Door-side Exhaust mouth (hasExhaustInsert = false).
        //    - Solid machined quartz trough bed + chamfered upstream entry ramp seated on the left flush deck
        //      between Heated Vacuum Chuck (6 mm clearance) and left Slit Valve / Door-side Exhaust sill (j = jWaferBot..jExhBotDsa-1),
        //      forming the floor of the open-top riverbed channel (flanking quartz riverbanks rise symmetrically in Top View x-z!).
        const iQuartzL = iChamL;
        const iQuartzR = Math.max(iChamL + 16, iChuckL - Math.max(5, Math.round(6.0e-3 / this.dx)));
        const jQuartzBot = jWaferBot;
        const jQuartzBedTop = Math.max(jQuartzBot, jExhBotDsa - 1);
        const jQuartzBankTop = Math.min(jExhTopDsa - 2, jExhBotDsa + Math.round((jExhTopDsa - jExhBotDsa) * 0.68));
        const rampCols = Math.max(4, Math.min(8, Math.round(6.0e-3 / this.dx)));
        for (let i = iQuartzL; i <= iQuartzR; i++) {
          const isRamp = i > (iQuartzR - rampCols);
          const jTopLoc = isRamp ? jQuartzBot : jQuartzBedTop;
          for (let j = jQuartzBot; j <= jTopLoc; j++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) {
              this.cellType[id] = CELL_WALL;
            }
          }
        }

        const iExhInsL = -1;
        const iExhInsR = -1;
        const jExhInsBot = -1;
        const jExhInsTop = -1;

        // 6. Astra DSA Stepped SiC Shadow Ring / Energy Blocker (v99, US7923280B2 / US7754518B2 / WO2009102600A1):
        //    - Material: SiC (user-confirmed)
        //    - Outer body sits on outer perimeter of Heated Vacuum Chuck (r = 152..164 mm, height ~3.4 mm <= 5 mm),
        //      leaving >= 3 mm clearance from left Open-Top Quartz Flow-Guide Trough (iQuartzR = 109 < iShadowOutL = 113).
        //    - Underside cutaway forms a thin overhang lip (<= 3 mm thick, ~1.4 mm) extending ~3 mm inward over the
        //      780 µm 300 mm wafer perimeter (r = 147..150 mm) at a contactless < 2 mm (~1.37 mm, 2 fluid cells) gap.
        const hasShadowRing = !!ch.hasShadowRing;
        let iShadowOutL = -1, iShadowBaseInL = -1, iShadowLipInL = -1;
        let iShadowLipInR = -1, iShadowBaseInR = -1, iShadowOutR = -1;
        let jShadowBot = -1, jShadowTop = -1, jShadowLipBot = -1, jShadowLipTop = -1;
        if (hasShadowRing) {
          const halfShadowOutCells = Math.min(halfChamCells - 8, Math.round(((gMm.shadowRingOutRadMm || 164.0) * 1e-3) / this.dx));
          const overlapCells = Math.max(2, Math.min(5, Math.round(((gMm.shadowRingOverlapMm || 3.0) * 1e-3) / this.dx)));
          const lipClearCellsY = Math.max(1, Math.min(3, Math.round(((gMm.shadowRingClearanceMm || 1.4) * 1e-3) / this.dy)));
          const lipThickCellsY = Math.max(2, Math.min(3, Math.round(((gMm.shadowRingLipThickMm || 1.4) * 1e-3) / this.dy)));

          iShadowOutL = Math.max(iQuartzR + 3, iMidL - halfShadowOutCells + 1);
          iShadowBaseInL = Math.max(iShadowOutL + 4, iWaferL - 2);
          iShadowLipInL = Math.min(iMidL - 20, iWaferL + overlapCells - 1);
          iShadowOutR = Math.min(nx - 8, iMidR + halfShadowOutCells - 1);
          iShadowBaseInR = Math.min(iShadowOutR - 4, iWaferR + 2);
          iShadowLipInR = Math.max(iMidR + 20, iWaferR - overlapCells + 1);

          jShadowBot = jWaferBot;
          jShadowLipBot = jWaferTop + 1 + lipClearCellsY;
          jShadowLipTop = Math.min(jExhTopDsa - 6, jShadowLipBot + lipThickCellsY - 1);
          jShadowTop = jShadowLipTop;

          // Outer SiC ring body seated on outer Heated Vacuum Chuck perimeter
          for (let j = jShadowBot; j <= jShadowTop; j++) {
            for (let i = iShadowOutL; i <= iShadowBaseInL; i++) {
              this.cellType[this.idx(i, j)] = CELL_DSA_SHADOW_RING;
            }
            for (let i = iShadowBaseInR; i <= iShadowOutR; i++) {
              this.cellType[this.idx(i, j)] = CELL_DSA_SHADOW_RING;
            }
          }
          // Thin cutaway inner overhang lip hovering < 2 mm above wafer outer perimeter
          for (let j = jShadowLipBot; j <= jShadowLipTop; j++) {
            for (let i = iShadowBaseInL + 1; i <= iShadowLipInL; i++) {
              this.cellType[this.idx(i, j)] = CELL_DSA_SHADOW_RING;
            }
            for (let i = iShadowLipInR; i < iShadowBaseInR; i++) {
              this.cellType[this.idx(i, j)] = CELL_DSA_SHADOW_RING;
            }
          }
        }

        this.geom = {
          W: this.W,
          Wchamber: Wcham,
          xChamL: this.xChamL,
          xCenter: this.xCenter,
          H,
          dx: this.dx,
          dy: this.dy,
          geomMm: gMm,
          chamberArch: 'laser_dsa',
          isLaserDsa: true,
          hasExhaustInsert: false,
          iExhInsL, iExhInsR, jExhInsBot, jExhInsTop,
          hasQuartzFlowGuide: true,
          iQuartzL, iQuartzR, jQuartzBot, jQuartzBedTop, jQuartzBankTop,
          hasShadowRing,
          shadowRingMaterial: hasShadowRing ? (ch.shadowRingMaterial || 'SiC') : null,
          iShadowOutL, iShadowBaseInL, iShadowLipInL,
          iShadowLipInR, iShadowBaseInR, iShadowOutR,
          jShadowBot, jShadowTop, jShadowLipBot, jShadowLipTop,
          isNestedBackside: false,
          isFourLayer: false,
          hasRotorCover: false,
          hasMwbc: false,
          jMwbcBot: ny, jMwbcTop: -1, iMwbcL: -1, iMwbcR: -1,
          heatingSide: 'laser_top',
          hePorts: [],
          jHeFace: ny,
          lowerPurgePorts: [],
          windowPurgePorts,
          iChuckL, iChuckR, jChuckBot, jChuckTop,
          iStageL, iStageR,
          iLaserWinL, iLaserWinR, jLaserWinBot,
          iLampL: -1, iLampR: -1, jWindowBot: -1, jWindowTop: -1,
          iCoolL: -1, iCoolR: -1, jCoolBot: ny,
          iChamL,
          iIns0: iIns0Dsa, iIns1: iIns1Dsa,
          iSvFlange: iSvFlangeDsa,
          iDoorTop: 0, iDoorBot: 0, iPlugEnd: 0,
          slitValveType: svTypeDsa,
          slitValveDoorFace: 'door_exhaust',
          svDeadDepthMm: 0,
          jSvBot: jSvBotDsa, jSvTop: jSvTopDsa,
          jWaferBot, jWaferTop,
          jLedgeBot: jWaferBot, jUniRingBot: jWaferBot, jSupportRingBot: jChuckBot, jSupportRingOuterTop: jWaferBot, jShoulderBot: jChuckBot,
          jSuppBot: 0, jSuppTop: jChuckBot - 1,
          jRcBot: -1, jRcTop: -1,
          jRotorBot: -1, jRotorTop: -1,
          iWaferL, iWaferR,
          iLedgeL: iWaferL, iLedgeR: iWaferR,
          iEdgeL: iChuckL, iEdgeR: iChuckR,
          iSuppRingOutL: iChuckL, iSuppRingOutR: iChuckR,
          iShldOutL: iChuckL, iShldInL: iChuckL, iShldInR: iChuckR, iShldOutR: iChuckR,
          iCylOutL: iStageL, iCylInL: iStageL, iCylInR: iStageR, iCylOutR: iStageR,
          iRcInL: -1, iRcInR: -1, iRcOutL: -1, iRcOutR: -1,
          iRotorL0: -1, iRotorL1: -1, iRotorR0: -1, iRotorR1: -1,
          iReflL: iWaferL, iReflR: iWaferR,
          iSuppL: iStageL, iSuppR: iStageR,
          jInletBot: jInletBotDsa, jInletTop: jInletTopDsa,
          jExhSideBot: jExhBotDsa, jExhSideTop: jExhTopDsa,
          exhaustMode: 'door_side',
          upperVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * (ch.upperGapMm * 1e-3),
          lowerVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * (ch.lowerGapMm * 1e-3) * 0.30
        };

        // Assign face flags: all outer walls & solid interfaces default to FACE_SOLID
        this.uFlag.fill(FACE_INTERIOR);
        this.vFlag.fill(FACE_INTERIOR);
        for (let j = 0; j < ny; j++) {
          this.uFlag[this.uIdx(0, j)] = FACE_SOLID;
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
        }
        for (let i = 0; i < nx; i++) {
          this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
          this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
        }
        for (let j = 0; j < ny; j++) {
          for (let i = 1; i < nx; i++) {
            const leftSolid = this.cellType[this.idx(i - 1, j)] !== CELL_FLUID;
            const rightSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (leftSolid || rightSolid) this.uFlag[this.uIdx(i, j)] = FACE_SOLID;
          }
        }
        for (let j = 1; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const botSolid = this.cellType[this.idx(i, j - 1)] !== CELL_FLUID;
            const topSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
            if (botSolid || topSolid) this.vFlag[this.vIdx(i, j)] = FACE_SOLID;
          }
        }

        // Left Door-side Exhaust (9 o'clock, Door side at i = iChamL, outward normal = -x)
        // NO Shield Exhaust and NO Perimeter Exhaust!
        for (let j = jExhBotDsa; j <= jExhTopDsa; j++) {
          if (this.cellType[this.idx(iChamL, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(iChamL, j)] = FACE_OUTLET_TOP;
          }
        }

        // Right Main Process Gas Inlet (3 o'clock, opposite Door at i = nx)
        for (let j = jInletBotDsa; j <= jInletTopDsa; j++) {
          if (this.cellType[this.idx(nx - 1, j)] === CELL_FLUID) {
            this.uFlag[this.uIdx(nx, j)] = FACE_INLET_TOP;
          }
        }

        this._collectOutletFaces();

        // O2 micro-leak cells right along left Door-side seal (Fault 4 support)
        const leakCellsDsa = [];
        for (let j = jSvBotDsa; j <= jSvTopDsa; j++) {
          for (let i = iChamL; i <= Math.min(nx - 2, iChamL + 2); i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) leakCellsDsa.push(id);
          }
        }
        this.o2LeakCells = leakCellsDsa;
        this.o2LeakAreaM2 = leakCellsDsa.length * this.dx * this.dy;

        this.rebuildPoissonCoeffs();
        this.updateBoundaryVelocities();
        return;
      }

      const hasMwbc = this.params.chamberId !== 'radiance_300' && this.params.mwbcKit !== false;

      // Upper cooling plate (Vulcan) & MWBC cover vertical cell spans
      const coolPlateCellsY = Math.max(3, Math.round(3.4e-3 / this.dy));
      const jCoolBot = isNested ? (ny - coolPlateCellsY) : ny;
      const mwbcCellsY = Math.max(2, Math.round(((ch.mwbcCoverThickMm || 2.25) * 1e-3) / this.dy));

      // Slit Valve Transfer Tunnel Recess on Left Wall (i = 0 .. iChamL - 1):
      //   - Vulcan (isNested, US8658947B2 / US8939760B2): 3 fixed quartz lift pins (144) stand on Lower Quartz Window (114)
      //     with tips at ~32.7 mm (just beneath Process wafer at 34.0 mm); during transfer the magnetic rotor lowers the
      //     4-layer support stack below the fixed pins so the robot blade enters through the Slit Valve UNDER the wafer
      //     to drop/pick it on the fixed pin tips. Thus Slit Valve floor aligns below the pin tips (jSupportRingBot ≈ 30.0 mm)
      //     and straddles the pin-tip / wafer plane up to ~41.9 mm (leaving upper throat open above Support Ring for Gas Insert flow).
      //   - Radiance: movable lift pins push wafer UP above stationary Rotor Cover into upper Slit Valve (jWaferTop + 2).
      const upperCells = (isNested ? jCoolBot : ny) - 1 - jWaferTop;
      const slitCells = Math.max(6, Math.min(upperCells - mwbcCellsY - 4, Math.round((ch.inletSlitHeightMm * 1e-3) / this.dy) + 1));
      const jSvBot = isNested ? jSupportRingBot : (jWaferTop + 2);
      const jSvTop = Math.min((isNested ? (jCoolBot - mwbcCellsY - 3) : ny - 4), jSvBot + slitCells - 1);

      // Gas Insert (Injection Cartridge 304 / Side Inlet 167) sits in Base Ring ceiling notch near chamber mouth
      const iIns0 = Math.max(16, iChamL - Math.round(17e-3 / this.dx));
      const iIns1 = iChamL - Math.max(3, Math.round(5e-3 / this.dx));
      const iSvFlange = Math.max(10, iChamL - Math.round(25e-3 / this.dx)); // Bolted seam between Base Ring & external SVB / 2-piece Insert

      const svType = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);
      const svDoorFace = this.params.slitValveDoorFace || 'flat';
      const slitHeightM = (jSvTop - jSvBot + 1) * this.dy;
      // Exact 1:1 physical 45° diagonal span for Centura inclined seat (US5226632A)
      const diagSpanI = Math.max(6, Math.min(22, Math.round(slitHeightM / this.dx)));
      const iDoorTop = svType === 'centura_45deg' ? Math.max(3, Math.round(5e-3 / this.dx)) : 0;
      const iDoorBot = svType === 'centura_45deg'
        ? Math.min(iIns0 - Math.max(5, Math.round(8e-3 / this.dx)), iDoorTop + diagSpanI)
        : 0;
      const iPlugEnd = Math.max(iDoorBot + 2, iIns0 - Math.max(5, Math.round(8e-3 / this.dx)));

      let fluidPocketColSum = 0;
      let fluidPocketRows = 0;
      for (let j = 0; j < ny; j++) {
        if (j < jSvBot || j > jSvTop) {
          for (let i = 0; i < iChamL; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
        } else {
          const frac = (jSvTop - j) / Math.max(1, jSvTop - jSvBot);
          const iSeat = svType === 'centura_45deg'
            ? Math.round(iDoorTop + frac * (iDoorBot - iDoorTop))
            : 0;
          const iLeftFluid = svDoorFace === 'plug' ? iPlugEnd : iSeat;
          for (let i = 0; i < iLeftFluid; i++) {
            this.cellType[this.idx(i, j)] = CELL_WALL;
          }
          fluidPocketColSum += Math.max(0, iChamL - iLeftFluid);
          fluidPocketRows++;
        }
      }
      const svDeadDepthMm = fluidPocketRows > 0
        ? (fluidPocketColSum / fluidPocketRows) * this.dx * 1000
        : 0;

      // 1. Silicon Wafer (CELL_WAFER): sits atop the Uni Ring (Vulcan) / Edge Ring (Radiance) inner bearing ledge!
      for (let j = jWaferBot; j <= jWaferTop; j++) {
        for (let i = iWaferL; i <= iWaferR; i++) {
          this.cellType[this.idx(i, j)] = CELL_WAFER;
        }
      }

      if (isFourLayer) {
        // 2a. Vulcan Layer 4 (Top): Uni Ring (CELL_UNI_RING)
        //   - Outer ring body flanking wafer, top surface flush with wafer top (jUniRingBot .. jWaferTop)
        for (let j = jUniRingBot; j <= jWaferTop; j++) {
          for (let i = iEdgeL; i < iWaferL; i++) {
            this.cellType[this.idx(i, j)] = CELL_UNI_RING;
          }
          for (let i = iWaferR + 1; i <= iEdgeR; i++) {
            this.cellType[this.idx(i, j)] = CELL_UNI_RING;
          }
        }
        //   - Inner bearing ledge directly supporting wafer bottom perimeter (jUniRingBot .. jWaferBot - 1)
        for (let j = jUniRingBot; j < jWaferBot; j++) {
          for (let i = iWaferL; i <= iLedgeL; i++) {
            this.cellType[this.idx(i, j)] = CELL_UNI_RING;
          }
          for (let i = iLedgeR; i <= iWaferR; i++) {
            this.cellType[this.idx(i, j)] = CELL_UNI_RING;
          }
        }

        // 2b. Vulcan Layer 3: Extended Stepped Support Ring (CELL_SUPPORT_RING)
        //   - Inner carrier shelf supporting Uni Ring directly beneath it (jSupportRingBot .. jUniRingBot - 1)
        for (let j = jSupportRingBot; j < jUniRingBot; j++) {
          for (let i = iEdgeL; i < iWaferL; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT_RING;
          }
          for (let i = iWaferR + 1; i <= iEdgeR; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT_RING;
          }
        }
        //   - Outer stepped-up cover deck extending past Uni Ring to chamberRadMm - 3 mm rotating wall gap
        //     (jSupportRingBot .. jSupportRingOuterTop, replacing the old stationary outer baffle!)
        for (let j = jSupportRingBot; j <= jSupportRingOuterTop; j++) {
          for (let i = iSuppRingOutL; i < iEdgeL; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT_RING;
          }
          for (let i = iEdgeR + 1; i <= iSuppRingOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT_RING;
          }
        }
        //   - Downward outer light-seal shoulder sleeving tightly outside Support Cylinder (jShoulderBot .. jSupportRingBot - 1)
        for (let j = jShoulderBot; j < jSupportRingBot; j++) {
          for (let i = iShldOutL; i <= iShldInL; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT_RING;
          }
          for (let i = iShldInR; i <= iShldOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT_RING;
          }
        }
      } else {
        // 2. Radiance Single-Piece Stepped Edge Ring (CELL_EDGE_RING, US6280183B1 / US10128144B2):
        //   (a) Outer ring body flanking wafer (jLedgeBot .. jWaferTop)
        for (let j = jLedgeBot; j <= jWaferTop; j++) {
          for (let i = iEdgeL; i < iWaferL; i++) {
            this.cellType[this.idx(i, j)] = CELL_EDGE_RING;
          }
          for (let i = iWaferR + 1; i <= iEdgeR; i++) {
            this.cellType[this.idx(i, j)] = CELL_EDGE_RING;
          }
        }
        //   (b) Inner bearing ledge directly supporting wafer bottom perimeter (jLedgeBot .. jWaferBot - 1)
        for (let j = jLedgeBot; j < jWaferBot; j++) {
          for (let i = iWaferL; i <= iLedgeL; i++) {
            this.cellType[this.idx(i, j)] = CELL_EDGE_RING;
          }
          for (let i = iLedgeR; i <= iWaferR; i++) {
            this.cellType[this.idx(i, j)] = CELL_EDGE_RING;
          }
        }
        //   (c) Downward outer light-seal shoulder sleeving outside rotating quartz support cylinder (jShoulderBot .. jLedgeBot - 1)
        for (let j = jShoulderBot; j < jLedgeBot; j++) {
          for (let i = iShldOutL; i <= iShldInL; i++) {
            this.cellType[this.idx(i, j)] = CELL_EDGE_RING;
          }
          for (let i = iShldInR; i <= iShldOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_EDGE_RING;
          }
        }
      }

      // 3. Concentric Rotor Cover (CELL_ROTOR_COVER) — Radiance ONLY!
      //    Vulcan has ZERO CELL_ROTOR_COVER cells; its rotating stepped Support Ring covers the outer annulus.
      let jRcTop = -1;
      let jRcBot = -1;
      if (hasRotorCover) {
        const baffleCellsY = Math.max(4, Math.round((gMm.outerBaffleThickMm * 1e-3) / this.dy));
        jRcTop = jWaferTop;
        jRcBot = Math.max(2, Math.min(jShoulderBot, jRcTop - baffleCellsY + 1));
        for (let j = jRcBot; j <= jRcTop; j++) {
          for (let i = iRcOutL; i <= iRcInL; i++) {
            this.cellType[this.idx(i, j)] = CELL_ROTOR_COVER;
          }
          for (let i = iRcInR; i <= iRcOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_ROTOR_COVER;
          }
        }
      }

      let jSuppBot = 0;
      let jSuppTop = jLedgeBot - 1;
      let jRotorBot = Math.max(2, Math.round(1.4e-3 / this.dy));
      let jRotorTop = Math.max(jRotorBot + 4, Math.min((jRcBot >= 0 ? jRcBot : jShoulderBot) - 3, Math.round(jWaferBot * 0.45)));
      let iRotorL0 = iChamL + Math.max(4, Math.round(5e-3 / this.dx));
      let iRotorL1 = hasRotorCover
        ? Math.max(iRotorL0, Math.min(iCylOutL - Math.max(4, Math.round(5e-3 / this.dx)), iRcInL))
        : iRotorL0;
      let iRotorR1 = iChamL + (cNx - 1 - (iRotorL0 - iChamL));
      let iRotorR0 = iChamL + (cNx - 1 - (iRotorL1 - iChamL));
      let iLampL = -1, iLampR = -1, jWindowBot = -1, jWindowTop = -1;
      let iCoolL = -1, iCoolR = -1;
      let jMwbcBot = jCoolBot, jMwbcTop = -1, iMwbcL = -1, iMwbcR = -1;
      let jMwbcGapBot = -1, jMwbcGapTop = -1;
      let mwbcHoles = [];
      let jReflPedTop = -1;
      let iPedL = -1, iPedR = -1;
      let hasRadianceRotorGroove = false;
      let jGrooveTop = -1, jGrooveLedgeBot = -1;
      let iStatorBayL0 = -1, iStatorBayL1 = -1, iStatorBayR0 = -1, iStatorBayR1 = -1;
      let iGrooveWallL0 = -1, iGrooveWallL1 = -1, iGrooveWallR0 = -1, iGrooveWallR1 = -1;
      let iGrooveL0 = -1, iGrooveL1 = -1, iGrooveR0 = -1, iGrooveR1 = -1;
      let iNoFlowL0 = -1, iNoFlowL1 = -1, iNoFlowR0 = -1, iNoFlowR1 = -1;
      let jNoFlowBot = -1, jNoFlowTop = -1;
      const isRadianceTop = !isNested && (ch.chamberArch || 'radiance_top') === 'radiance_top';

      if (isNested) {
        // =========================================================================
        // VULCAN ARCHITECTURE B (US7414224B2 / US6280183B1 / US8939760B2 / US10128144B2):
        //   - Nested bottom honeycomb lamphead (106) + lower quartz window (114) inside rotating support cylinder ID
        //   - Enlarged wide-ring magnetically levitated Rotor (CELL_ROTOR, r ~ 182-202 mm, y ~ 3-20.5 mm)
        //   - Rotating quartz Support Cylinder (CELL_SUPPORT, r ~ 188-198 mm) seated directly atop Rotor & supporting Support Ring
        //   - Extended stepped Support Ring (CELL_SUPPORT_RING) covering outer annulus to 3 mm wall gap + downward light-seal shoulder
        //   - Flush full-width upper water-cooled cooling/reflector plate (180) + optional MWBC quartz cover (28)
        // =========================================================================
        const halfLampCells = Math.min(halfWaferCells - 4, Math.round((gMm.nestedLampheadRadMm * 1e-3) / this.dx));
        iLampL = iMidL - halfLampCells + 1;
        iLampR = iMidR + halfLampCells - 1;
        jWindowTop = Math.max(12, jWaferBot - Math.round(8.5e-3 / this.dy));
        jWindowBot = Math.max(8, jWindowTop - Math.round(2.5e-3 / this.dy));
        for (let j = 0; j <= jWindowTop; j++) {
          for (let i = iLampL; i <= iLampR; i++) {
            this.cellType[this.idx(i, j)] = CELL_LAMPHEAD;
          }
        }

        // Layer 1 (Bottom): Enlarged wide-ring Magnetically Levitated Rotor (CELL_ROTOR)
        // Layer 2: Rotating quartz Support Cylinder (CELL_SUPPORT) atop Rotor, sleeved inside Support Ring downward shoulder
        jRotorBot = Math.max(3, Math.round((gMm.rotorBotMm * 1e-3) / this.dy));
        jRotorTop = Math.min(jShoulderBot - 4, Math.max(jRotorBot + 6, Math.round((gMm.rotorTopMm * 1e-3) / this.dy) - 1));
        jSuppBot = jRotorTop + 1;
        jSuppTop = jSupportRingBot - 1;

        const halfRotorOutCells = Math.min(halfChamCells - 4, Math.round((gMm.rotorOutRadMm * 1e-3) / this.dx));
        const halfRotorInCells = Math.max(halfLampCells + 4, Math.round((gMm.rotorInRadMm * 1e-3) / this.dx));
        iRotorL0 = Math.min(iCylOutL, iMidL - halfRotorOutCells + 1);
        iRotorL1 = Math.max(iCylInL, iMidL - halfRotorInCells);
        iRotorR0 = Math.min(iCylInR, iMidR + halfRotorInCells);
        iRotorR1 = Math.max(iCylOutR, iMidR + halfRotorOutCells - 1);

        for (let j = jSuppBot; j <= jSuppTop; j++) {
          for (let i = iCylOutL; i <= iCylInL; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT;
          }
          for (let i = iCylInR; i <= iCylOutR; i++) {
            this.cellType[this.idx(i, j)] = CELL_SUPPORT;
          }
        }
        for (let j = jRotorBot; j <= jRotorTop; j++) {
          for (let i = iRotorL0; i <= iRotorL1; i++) {
            this.cellType[this.idx(i, j)] = CELL_ROTOR;
          }
          for (let i = iRotorR0; i <= iRotorR1; i++) {
            this.cellType[this.idx(i, j)] = CELL_ROTOR;
          }
        }

        // Flush Full-Width Upper Water-Cooled Reflector/Cooling Plate (180)
        iCoolL = iChamL;
        iCoolR = nx - 1;
        for (let j = jCoolBot; j < ny; j++) {
          for (let i = iCoolL; i <= iCoolR; i++) {
            this.cellType[this.idx(i, j)] = CELL_COOL_PLATE;
          }
        }

        // MWBC Kit (US9449858B2 Fig. 4, v94):
        //   - Standoff Gap (44): j = jCoolBot - 1 (j = 69) remains laterally continuous CELL_FLUID across iMwbcL..iMwbcR
        //     so He injected from reflector plate (180) at jHeFace = jCoolBot (70) spreads laterally inside the gap.
        //   - Perforated Transparent Quartz Cover Plate (28): j = jCoolBot - mwbcCellsY .. jCoolBot - 2 (j = 67..68)
        //     with 22 evenly spaced schematic through-holes (3 cells = 3.0 mm wide, uniform 19-cell = 19.0 mm pitch;
        //     actual hole count & diameter undisclosed by OEM, schematic only).
        if (hasMwbc) {
          iMwbcL = iChamL;
          iMwbcR = nx - 1;
          jMwbcGapBot = jCoolBot - 1;
          jMwbcGapTop = jCoolBot - 1;
          jMwbcBot = jCoolBot - mwbcCellsY;
          jMwbcTop = Math.max(jMwbcBot, jCoolBot - 2);
          for (let j = jMwbcBot; j <= jMwbcTop; j++) {
            for (let i = iMwbcL; i <= iMwbcR; i++) {
              this.cellType[this.idx(i, j)] = CELL_MWBC_COVER;
            }
          }
          const holeW = 3;
          const holePitch = 19;
          const halfCenterWeb = 8; // 16-cell center solid web (i = 269..284) matches 16-cell web between all adjacent holes
          const rightHoles = [];
          const leftHoles = [];
          for (let i0 = iMidR + halfCenterWeb; i0 + holeW - 1 <= iMwbcR - 10; i0 += holePitch) {
            const i1 = i0 + holeW - 1;
            rightHoles.push([i0, i1]);
            const m0 = (iMidL + iMidR) - i1;
            const m1 = (iMidL + iMidR) - i0;
            if (m0 >= iMwbcL + 10) {
              leftHoles.push([m0, m1]);
            }
          }
          leftHoles.reverse();
          mwbcHoles = leftHoles.concat(rightHoles);
          for (const [h0, h1] of mwbcHoles) {
            for (let j = jMwbcBot; j <= jMwbcTop; j++) {
              for (let i = h0; i <= h1; i++) {
                this.cellType[this.idx(i, j)] = CELL_FLUID;
              }
            }
          }
        }
      } else {
        // RADIANCE TOP-HEATED ARCHITECTURE (US6157106A / EP1744356A1 / US20230107536A1 / US10845249B2 FIG. 1 / US6897131B2):
        // Machined lower chamber body forms a U-shaped Annular Rotor Groove (凹槽 / Annular Well 444) surrounding the
        // raised central water-cooled Reflector Pedestal (330/335). Inside the groove sits the magnetically levitated
        // Magnetic Rotor (438) directly supporting the bottom of the Rotating Quartz Support Cylinder (432/30), while
        // the External Magnetic Stator (130/448) sits outside the thin cylindrical stainless vacuum wall (108) in the
        // stepped atmospheric stator pocket (133) directly beneath the Rotor Cover mounting ledge (134).
        if (isRadianceTop && ch.id === 'radiance_300' && hasRotorCover && jRcBot > 0) {
          hasRadianceRotorGroove = true;
          jGrooveTop = Math.min(jRcBot, jShoulderBot) - 1; // j = 20 (14.33 mm, right beneath Rotor Cover & Edge Ring shoulder)
          jGrooveLedgeBot = Math.max(jGrooveTop - 4, Math.round(jGrooveTop * 0.78)); // j = 16 (3.4 mm stainless mounting ledge 134)

          // Stepped Chamber Upper Ledge (134) + External Atmospheric Stator Pocket (133) + Thin Cylindrical Vacuum Wall (108)
          const statorBayW = Math.max(12, Math.round(19e-3 / this.dx));   // 19 mm exterior stator bay
          const vacuumWallW = Math.max(3, Math.round(4e-3 / this.dx));    // 4 mm thin non-magnetic stainless vacuum sleeve (108)
          const outerGapW = Math.max(3, Math.round(4e-3 / this.dx));      // 4 mm contactless outer radial levitation gap
          const innerGapW = Math.max(2, Math.round(2e-3 / this.dx));      // 2 mm contactless inner radial levitation gap

          iStatorBayL0 = iChamL;
          iStatorBayL1 = Math.min(iRcInL - 10, iChamL + statorBayW - 1);
          iGrooveWallL0 = iStatorBayL1 + 1;
          iGrooveWallL1 = Math.min(iCylOutL - outerGapW - 8, iGrooveWallL0 + vacuumWallW - 1);
          iGrooveL0 = iGrooveWallL1 + 1;
          iGrooveL1 = iCylInL + innerGapW;

          iPedL = iGrooveL1 + 1;
          iPedR = iChamL + (cNx - 1 - (iPedL - iChamL));
          iGrooveR0 = iChamL + (cNx - 1 - (iGrooveL1 - iChamL));
          iGrooveR1 = iChamL + (cNx - 1 - (iGrooveL0 - iChamL));
          iGrooveWallR0 = iChamL + (cNx - 1 - (iGrooveWallL1 - iChamL));
          iGrooveWallR1 = iChamL + (cNx - 1 - (iGrooveWallL0 - iChamL));
          iStatorBayR0 = iChamL + (cNx - 1 - (iStatorBayL1 - iChamL));
          iStatorBayR1 = iChamL + (cNx - 1 - (iStatorBayL0 - iChamL));

          // Mark Chamber Upper Ledge (134), Thin Cylindrical Vacuum Wall (108), and External Stator Bay (133) as non-fluid CELL_WALL
          for (let j = 0; j <= jGrooveTop; j++) {
            for (let i = iStatorBayL0; i <= iGrooveWallL1; i++) {
              this.cellType[this.idx(i, j)] = CELL_WALL;
            }
            for (let i = iGrooveWallR0; i <= iStatorBayR1; i++) {
              this.cellType[this.idx(i, j)] = CELL_WALL;
            }
          }

          // Magnetic Rotor (CELL_ROTOR, 438) seated INSIDE the Chamber Annular Groove (凹槽),
          // levitating with contactless bottom (j = 0..2) & radial (outer 4 mm, inner 2 mm) vacuum clearances,
          // and extending directly underneath the Rotating Quartz Support Cylinder (iCylOutL..iCylInL) to support it!
          jRotorBot = Math.max(3, Math.round(2.0e-3 / this.dy));
          jRotorTop = Math.max(jRotorBot + 6, Math.min(jGrooveTop - 6, Math.round(8.8e-3 / this.dy)));
          iRotorL0 = iGrooveL0 + outerGapW;
          iRotorL1 = iCylInL;
          iRotorR0 = iChamL + (cNx - 1 - (iRotorL1 - iChamL));
          iRotorR1 = iChamL + (cNx - 1 - (iRotorL0 - iChamL));

          // Rotating Quartz Support Cylinder (CELL_SUPPORT, 432/30) seated directly ON TOP OF Magnetic Rotor (jSuppBot = jRotorTop + 1)
          jSuppBot = jRotorTop + 1;
          jSuppTop = jLedgeBot - 1;
          for (let j = jSuppBot; j <= jSuppTop; j++) {
            for (let i = iCylOutL; i <= iCylInL; i++) {
              this.cellType[this.idx(i, j)] = CELL_SUPPORT;
            }
            for (let i = iCylInR; i <= iCylOutR; i++) {
              this.cellType[this.idx(i, j)] = CELL_SUPPORT;
            }
          }
          for (let j = jRotorBot; j <= jRotorTop; j++) {
            for (let i = iRotorL0; i <= iRotorL1; i++) {
              this.cellType[this.idx(i, j)] = CELL_ROTOR;
            }
            for (let i = iRotorR0; i <= iRotorR1; i++) {
              this.cellType[this.idx(i, j)] = CELL_ROTOR;
            }
          }

          // Raised Central Water-Cooled Reflector Pedestal (330/335) bounded cleanly inside the inner groove walls (iPedL..iPedR)
          if (Number.isFinite(gMm.reflectorPedestalTopMm)) {
            jReflPedTop = Math.max(1, Math.min(jWaferBot - 3, Math.round((gMm.reflectorPedestalTopMm * 1e-3) / this.dy)));
            for (let j = 0; j <= jReflPedTop; j++) {
              for (let i = iPedL; i <= iPedR; i++) {
                this.cellType[this.idx(i, j)] = CELL_COOL_PLATE;
              }
            }
          }
        } else {
          // Fallback non-radiance_300 top-heated layout
          jSuppBot = 0;
          jSuppTop = jLedgeBot - 1;
          for (let j = jSuppBot; j <= jSuppTop; j++) {
            for (let i = iCylOutL; i <= iCylInL; i++) {
              this.cellType[this.idx(i, j)] = CELL_SUPPORT;
            }
            for (let i = iCylInR; i <= iCylOutR; i++) {
              this.cellType[this.idx(i, j)] = CELL_SUPPORT;
            }
          }

          if (iRotorL1 >= iRotorL0) {
            for (let j = jRotorBot; j <= jRotorTop; j++) {
              for (let i = iRotorL0; i <= iRotorL1; i++) {
                this.cellType[this.idx(i, j)] = CELL_ROTOR;
              }
              for (let i = iRotorR0; i <= iRotorR1; i++) {
                this.cellType[this.idx(i, j)] = CELL_ROTOR;
              }
            }
          }

          if (isRadianceTop && Number.isFinite(gMm.reflectorPedestalTopMm)) {
            iPedL = iCylInL + 1;
            iPedR = iCylInR - 1;
            jReflPedTop = Math.max(1, Math.min(jWaferBot - 3, Math.round((gMm.reflectorPedestalTopMm * 1e-3) / this.dy)));
            for (let j = 0; j <= jReflPedTop; j++) {
              for (let i = iPedL; i <= iPedR; i++) {
                this.cellType[this.idx(i, j)] = CELL_COOL_PLATE;
              }
            }
          }
        }

        // MWBC Kit (US9449858B2 Fig. 4): Transparent Quartz Reflector Cover (28) + Standoffs (33)
        // On Radiance with raised reflector pedestal, seat MWBC right atop the raised pedestal while
        // guaranteeing >= 2 fluid cells beneath jWaferBot so CFD stays strictly stable (0 NaN).
        if (hasMwbc) {
          iMwbcL = Math.max(iReflL, (iPedL >= 0 ? iPedL : (iCylInL + 1)));
          iMwbcR = Math.min(iReflR, (iPedR >= 0 ? iPedR : (iCylInR - 1)));
          if (isRadianceTop && jReflPedTop >= 1) {
            jMwbcBot = jReflPedTop + 1;
            jMwbcTop = Math.min(jWaferBot - 3, jReflPedTop + Math.max(1, Math.min(2, mwbcCellsY)));
            if (jMwbcTop < jMwbcBot) jMwbcTop = jMwbcBot;
          } else {
            jMwbcBot = 0;
            jMwbcTop = mwbcCellsY - 1;
          }
          for (let j = jMwbcBot; j <= jMwbcTop; j++) {
            for (let i = iMwbcL; i <= iMwbcR; i++) {
              this.cellType[this.idx(i, j)] = CELL_MWBC_COVER;
            }
          }
        }
      }

      // Inlet & Exhaust vertical alignment (Opposite side cross-flow per US8939760B2 Fig. 1A & US6897131B2)
      // On Vulcan, Slit Valve (148) aligns lower with the fixed lift-pin transfer plane, while right-side Exhaust (Port 166)
      // sits cleanly ABOVE the Support Ring & Wafer (jWaferTop + 1 ..) so cross-flow sweeps across the wafer surface without
      // short-circuiting beneath the rotating Support Ring.
      const jInletBot = jSvBot;
      const jInletTop = jSvTop;
      const jExhSideBot = isNested ? (jWaferTop + 1) : jSvBot;
      const jExhSideTop = isNested
        ? Math.min(jCoolBot - mwbcCellsY - 3, jExhSideBot + Math.max(8, slitCells - 3))
        : Math.min(ny - 3, jExhSideBot + slitCells - 2);

      // Authentic 2-Hole Upper Reflector He Quench ports on Vulcan (US8980767B2 / US8939760B2, v94):
      // Holes terminate at bottom of reflector plate (180, jHeFace = jCoolBot = 70) — NEVER through MWBC (28).
      // With MWBC installed, He enters the standoff gap (j = 69), spreads laterally, and exits through MWBC pores (j = 67..68).
      // Symmetric pair at r = ±0.422 * R_wafer (~±63 mm on 300mm wafer), strictly clear of P1–P7 pyrometers!
      const hePorts = [];
      const jHeFace = isNested ? jCoolBot : ny;
      if ((ch.heatingSide || 'top') === 'bottom') {
        const rHeCells = Math.max(12, Math.round(halfWaferCells * 0.422));
        hePorts.push(iMidL - rHeCells + 1, iMidR + rHeCells - 1);
      }

      // 下腔保護區惰性氣體 Purge 進氣口（工程可調參數：對稱雙口設於 j = 0 底面）：
      //   - Vulcan：無下腔 Purge，底面維持封閉。
      //   - Radiance：無下腔 Purge，底面維持封閉。
      const lowerPurgePorts = [];
      if (isNested && ch.id !== 'vulcan_300') {
        const iPurgeL1 = Math.max(iRotorL1 + 2, iLampL - 2);
        const iPurgeL0 = Math.max(iRotorL1 + 1, iPurgeL1 - 5);
        const iPurgeR0 = Math.min(iRotorR0 - 2, iLampR + 2);
        const iPurgeR1 = Math.min(iRotorR0 - 1, iPurgeR0 + 5);
        if (iPurgeL1 >= iPurgeL0) lowerPurgePorts.push([iPurgeL0, iPurgeL1]);
        if (iPurgeR1 >= iPurgeR0) lowerPurgePorts.push([iPurgeR0, iPurgeR1]);
      } else if (!isNested && ch.id !== 'radiance_300') {
        const iPurgeL0 = iChamL + 1;
        const iPurgeL1 = Math.max(iPurgeL0, Math.min(iRotorL0 - 1, iChamL + 4));
        const iPurgeR1 = nx - 2;
        const iPurgeR0 = Math.min(iPurgeR1, Math.max(iRotorR1 + 1, nx - 5));
        if (iPurgeL1 >= iPurgeL0) lowerPurgePorts.push([iPurgeL0, iPurgeL1]);
        if (iPurgeR1 >= iPurgeR0) lowerPurgePorts.push([iPurgeR0, iPurgeR1]);
      }

      this.geom = {
        W: this.W,
        Wchamber: Wcham,
        xChamL: this.xChamL,
        xCenter: this.xCenter,
        H,
        dx: this.dx,
        dy: this.dy,
        geomMm: gMm,
        chamberArch: ch.chamberArch || 'radiance_top',
        isNestedBackside: isNested,
        isFourLayer,
        hasRotorCover,
        hasMwbc,
        jMwbcBot, jMwbcTop, iMwbcL, iMwbcR,
        jMwbcGapBot, jMwbcGapTop, mwbcHoles,
        heatingSide: ch.heatingSide || 'top',
        hePorts,
        jHeFace,
        lowerPurgePorts,
        iLampL, iLampR, jWindowBot, jWindowTop,
        iCoolL, iCoolR, jCoolBot,
        jReflPedTop,
        iPedL, iPedR,
        hasRaisedReflectorPedestal: isRadianceTop && jReflPedTop >= 1,
        hasRadianceRotorGroove,
        jGrooveTop, jGrooveLedgeBot,
        iStatorBayL0, iStatorBayL1, iStatorBayR0, iStatorBayR1,
        iGrooveWallL0, iGrooveWallL1, iGrooveWallR0, iGrooveWallR1,
        iGrooveL0, iGrooveL1, iGrooveR0, iGrooveR1,
        iNoFlowL0, iNoFlowL1, iNoFlowR0, iNoFlowR1,
        jNoFlowBot, jNoFlowTop,
        iChamL,
        iIns0, iIns1,
        iSvFlange,
        iDoorTop, iDoorBot, iPlugEnd,
        slitValveType: svType,
        slitValveDoorFace: svDoorFace,
        svDeadDepthMm,
        jSvBot, jSvTop,
        jWaferBot, jWaferTop,
        jLedgeBot, jUniRingBot, jSupportRingBot, jSupportRingOuterTop, jShoulderBot,
        jSuppBot, jSuppTop,
        jRcBot, jRcTop,
        jRotorBot, jRotorTop,
        iWaferL, iWaferR,
        iLedgeL, iLedgeR,
        iEdgeL, iEdgeR,
        iSuppRingOutL, iSuppRingOutR,
        iShldOutL, iShldInL, iShldInR, iShldOutR,
        iCylOutL, iCylInL, iCylInR, iCylOutR,
        iRcInL, iRcInR,
        iRcOutL, iRcOutR,
        iRotorL0, iRotorL1,
        iRotorR0, iRotorR1,
        iReflL, iReflR,
        iSuppL, iSuppR,
        jInletBot, jInletTop,
        jExhSideBot, jExhSideTop,
        exhaustMode: ch.exhaustMode,
        upperVolumeM3: Math.PI * Math.pow(Wcham * 0.5, 2) * (ch.upperGapMm * 1e-3),
        lowerVolumeM3: Math.PI * Math.pow(ch.reflectorDiaMm * 0.5e-3, 2) * (ch.lowerGapMm * 1e-3)
      };

      // Assign face flags
      this.uFlag.fill(FACE_INTERIOR);
      this.vFlag.fill(FACE_INTERIOR);

      // Left (CLOSED Slit Valve Gate Door at i=0!) & Right domain walls (i=nx)
      for (let j = 0; j < ny; j++) {
        this.uFlag[this.uIdx(0, j)] = FACE_SOLID;
        this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
      }

      // Top & Bottom domain walls (bottom reflective cavity & rotor well are sealed)
      for (let i = 0; i < nx; i++) {
        this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
        this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
      }

      // Upper right process exhaust (Port 32 / 166) — directly above right baffle / Rotor Cover
      for (let j = jExhSideBot; j <= jExhSideTop; j++) {
        this.uFlag[this.uIdx(nx, j)] = FACE_OUTLET_TOP;
      }

      // Mark interior solid-adjacent faces
      for (let j = 0; j < ny; j++) {
        for (let i = 1; i < nx; i++) {
          const leftSolid = this.cellType[this.idx(i - 1, j)] !== CELL_FLUID;
          const rightSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
          if (leftSolid || rightSolid) {
            this.uFlag[this.uIdx(i, j)] = FACE_SOLID;
          }
        }
      }
      for (let j = 1; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const botSolid = this.cellType[this.idx(i, j - 1)] !== CELL_FLUID;
          const topSolid = this.cellType[this.idx(i, j)] !== CELL_FLUID;
          if (botSolid || topSolid) {
            this.vFlag[this.vIdx(i, j)] = FACE_SOLID;
          }
        }
      }

      // AMAT Centura® Radiance® (v97): Labyrinth zero-flux flow isolation across the narrow
      // Rotor Cover–Edge Ring mouth (j = jGrooveTop + 1 = jRcBot) and inner cylinder–pedestal gap
      // (j = jReflPedTop + 1). Keeps the Chamber Annular Groove (凹槽) visibly open around the
      // levitating Magnetic Rotor & Support Cylinder while blocking spurious 2D convective short-circuiting
      // down the 3 mm gap into the dead-ended sealed lower groove (lowerPurgeSlm = 0).
      if (hasRadianceRotorGroove && jGrooveTop >= 0) {
        const jMouth = jGrooveTop + 1;
        for (let i = iRcInL + 1; i <= iCylOutL - 1; i++) {
          this.vFlag[this.vIdx(i, jMouth)] = FACE_SOLID;
        }
        for (let i = iCylOutR + 1; i <= iRcInR - 1; i++) {
          this.vFlag[this.vIdx(i, jMouth)] = FACE_SOLID;
        }
        if (jReflPedTop >= 0 && iPedL > iCylInL + 1) {
          const jInnerMouth = jReflPedTop + 1;
          for (let i = iCylInL + 1; i <= iPedL - 1; i++) {
            this.vFlag[this.vIdx(i, jInnerMouth)] = FACE_SOLID;
          }
          for (let i = iPedR + 1; i <= iCylInR - 1; i++) {
            this.vFlag[this.vIdx(i, jInnerMouth)] = FACE_SOLID;
          }
        }
      }

      // Precompute left Slit Valve / O-ring O2 micro-leak injection cells (Fault 4)
      const leakCells = [];
      const iLeakStart = Math.max(0, Math.min(iChamL - 2, iSvFlange - 2));
      const iLeakEnd = Math.min(iChamL, iIns0 + 2);
      for (let j = jSvBot; j <= jSvTop; j++) {
        for (let i = iLeakStart; i <= iLeakEnd; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] === CELL_FLUID) leakCells.push(id);
        }
      }
      if (leakCells.length === 0) {
        for (let j = jSvBot; j <= jSvTop; j++) {
          for (let i = 0; i <= iChamL; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) {
              leakCells.push(id);
              break;
            }
          }
        }
      }
      this.o2LeakCells = leakCells;
      this.o2LeakAreaM2 = leakCells.length * this.dx * this.dy;

      this._collectOutletFaces();
      this.rebuildPoissonCoeffs();
      this.updateBoundaryVelocities();
    }

    /**
     * Collect all active outlet faces (domain boundary or interior solid-fluid boundary)
     * with outward normal direction (+1 or -1) for unified Neumann extrapolation & Dirichlet p=0 projection.
     */
    _collectOutletFaces() {
      const nx = this.nx;
      const ny = this.ny;
      const outU = [];
      const outV = [];
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i <= nx; i++) {
          const uid = this.uIdx(i, j);
          const fl = this.uFlag[uid];
          if (fl === FACE_OUTLET_TOP || fl === FACE_OUTLET_PURGE) {
            const leftFluid = i > 0 && this.cellType[this.idx(i - 1, j)] === CELL_FLUID;
            const rightFluid = i < nx && this.cellType[this.idx(i, j)] === CELL_FLUID;
            if (leftFluid && !rightFluid) outU.push({ i, j, uid, dir: 1 });
            else if (rightFluid && !leftFluid) outU.push({ i, j, uid, dir: -1 });
          }
        }
      }
      for (let j = 0; j <= ny; j++) {
        for (let i = 0; i < nx; i++) {
          const vid = this.vIdx(i, j);
          const fl = this.vFlag[vid];
          if (fl === FACE_OUTLET_TOP || fl === FACE_OUTLET_PURGE) {
            const botFluid = j > 0 && this.cellType[this.idx(i, j - 1)] === CELL_FLUID;
            const topFluid = j < ny && this.cellType[this.idx(i, j)] === CELL_FLUID;
            if (botFluid && !topFluid) outV.push({ i, j, vid, dir: 1 });
            else if (topFluid && !botFluid) outV.push({ i, j, vid, dir: -1 });
          }
        }
      }
      this.outletFacesU = outU;
      this.outletFacesV = outV;
    }

    /**
     * Precompute Poisson stencil neighbor masks & inverse diagonals for fast Red-Black SOR.
     */
    rebuildPoissonCoeffs() {
      const nx = this.nx;
      const ny = this.ny;
      const invDx2 = 1 / (this.dx * this.dx);
      const invDy2 = 1 / (this.dy * this.dy);

      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== CELL_FLUID) {
            this.pMask[id] = 0;
            this.pInvDiag[id] = 0;
            continue;
          }
          let diag = 0;
          let mask = 0;

          const fL = this.uFlag[this.uIdx(i, j)];
          if (fL === FACE_INTERIOR) { diag += invDx2; mask |= 1; }
          else if (fL === FACE_OUTLET_TOP || fL === FACE_OUTLET_PURGE) { diag += invDx2; }

          const fR = this.uFlag[this.uIdx(i + 1, j)];
          if (fR === FACE_INTERIOR) { diag += invDx2; mask |= 2; }
          else if (fR === FACE_OUTLET_TOP || fR === FACE_OUTLET_PURGE) { diag += invDx2; }

          const fD = this.vFlag[this.vIdx(i, j)];
          if (fD === FACE_INTERIOR) { diag += invDy2; mask |= 4; }
          else if (fD === FACE_OUTLET_TOP || fD === FACE_OUTLET_PURGE) { diag += invDy2; }

          const fU = this.vFlag[this.vIdx(i, j + 1)];
          if (fU === FACE_INTERIOR) { diag += invDy2; mask |= 8; }
          else if (fU === FACE_OUTLET_TOP || fU === FACE_OUTLET_PURGE) { diag += invDy2; }

          this.pMask[id] = mask;
          this.pInvDiag[id] = diag > 0 ? (1 / diag) : 0;
        }
      }
    }

    /**
     * Compute real volumetric flow rates from SLM & chamber pressure/temperature,
     * and populate parabolic laminar inlet profiles.
     */
    updateBoundaryVelocities() {
      const p = this.params;
      const g = this.geom;
      const nx = this.nx;
      const ny = this.ny;

      const Tw = p.waferTempC + 273.15;
      const Twin = p.windowTempC + 273.15;
      const Tmean = 0.55 * Twin + 0.45 * Tw;
      const ch = this.getChamber();
      const effPressureTorr = this.getEffectivePressureTorr();

      // Total process gas flow (Carrier MFC 81 + O2 MFC 80 + optional Vulcan Upper Reflector 2-hole He Quench in sccm + lowerPurgeSlm + DSA windowPurgeSlm)
      const o2Fraction = Math.min(0.5, Math.max(0, p.o2SetPpm * 1e-6));
      const o2FlowSlm = p.carrierFlowSlm * (o2Fraction / Math.max(0.5, 1.0 - o2Fraction));
      const totalTopSlm = Math.max(0.05, p.carrierFlowSlm + o2FlowSlm);
      const lowerPurgeSlm = (ch.id === 'radiance_300' || ch.id === 'vulcan_300' || g.isLaserDsa || g.isPyraAnneal || g.isMattsonHelios || g.isScreenFla || g.isVeecoLsa) ? 0 : Math.max(0, Math.min(20, Number(p.lowerPurgeSlm !== undefined ? p.lowerPurgeSlm : (ch.defaultLowerPurgeSlm || 2.0)) || 0));
      const windowPurgeSlm = 0; // Astra DSA has no top Window Purge
      const heQuenchSccm = (ch.heatingSide === 'bottom') ? Math.max(0, Math.min(500, p.heQuenchSccm || 0)) : 0;
      const heQuenchSlm = heQuenchSccm / 1000.0;
      const heMoleFrac = heQuenchSlm / Math.max(1e-6, totalTopSlm + heQuenchSlm);
      // Localized low-MW He (M=4, D_He ~ 3.6x D_N2) conductive boundary-layer enrichment in upper wafer-reflector gap
      const heGapFrac = heQuenchSccm > 0.5
        ? Math.min(0.45, heMoleFrac + 0.28 * (1 - Math.exp(-heQuenchSccm / 280)))
        : 0;

      this.heQuenchSccm = heQuenchSccm;
      this.heQuenchSlm = heQuenchSlm;
      this.heMoleFrac = heMoleFrac;
      this.heGapFrac = heGapFrac;
      this.lowerPurgeSlm = lowerPurgeSlm;
      this.windowPurgeSlm = windowPurgeSlm;
      this.gasProps = C.computeGasMixtureProperties
        ? C.computeGasMixtureProperties(p.gasId, effPressureTorr, Tmean, heMoleFrac, heGapFrac)
        : C.computeGasProperties(p.gasId, effPressureTorr, Tmean);

      // Convert SLM -> actual m^3/s at chamber (P_eff, Tmean)
      const scaleActBulk = (1 / 60000) * (C.STD_PRESS_TORR / Math.max(0.5, effPressureTorr)) * (Tmean / C.STD_TEMP_K);
      const qTopAct = totalTopSlm * scaleActBulk; // m^3/s
      const qHeAct = heQuenchSlm * scaleActBulk;  // m^3/s
      const qPurgeAct = lowerPurgeSlm * scaleActBulk; // m^3/s
      const qWinPurgeAct = windowPurgeSlm * scaleActBulk; // m^3/s

      // 2D planar volumetric flux per unit effective depth (m^2/s)
      const fluxTop2D = qTopAct / this.effDepth;
      const fluxHe2D = qHeAct / this.effDepth;
      const fluxPurge2D = qPurgeAct / this.effDepth;
      const fluxWinPurge2D = qWinPurgeAct / this.effDepth;
      this.fluxTop2D = fluxTop2D;

      this.uBC.fill(0);
      this.vBC.fill(0);

      // Veeco LSA101®: Open Atmospheric Ambient (~760 Torr) — NO forced inlet jets, NO N2 purge curtain, NO vacuum exhaust
      if (g.isVeecoLsa) {
        const lsaSt = this.lsaThermalModel ? (this.lsaState || this.lsaThermalModel.getState()) : null;
        const stageSpeedMS = lsaSt ? Math.min(0.40, Math.max(0.02, (lsaSt.scanSpeedMmS || 100) * 0.001)) : 0.12;
        this.insertMountTop = false;
        this.uInletAvg = 0;
        this.uJetPhysical = 0;
        this.insertDeltaPPa = 0;
        this.insertChoked = false;
        this.insertManifold = null;
        this.insertTiltRad = 0;
        this.uBulkRef = Math.max(0.06, stageSpeedMS * 0.45);
        this.qTopAct = 1e-4;
        this.qHeAct = 0;
        this.qPurgeAct = 0;
        this.windowPurgeSlm = 0;
        this.totalTopSlm = 0;
        this.totalExhaustSlm = 0;
        this.o2FlowSlm = 0;
        this.TmeanRef = Math.max(298.15, 0.72 * 298.15 + 0.28 * Tw);
        this.gasProps = C.computeGasMixtureProperties
          ? C.computeGasMixtureProperties('N2', 760.0, this.TmeanRef, 0, 0)
          : C.computeGasProperties('N2', 760.0, this.TmeanRef);
        return;
      }

      // SCREEN LA-3000-U (v102): Upper Annular Gas Ring fed by TWO symmetric 180° Gas Entry Points
      // (Left 50% at i = iChamL flowing +x, Right 50% at i = nx flowing -x) -> Left Gate-Valve-Side ATM Exhaust (-x)
      if (g.isScreenFla) {
        const jGrBot = Number.isFinite(g.jGasRingBot) ? g.jGasRingBot : g.jInletBot;
        const jGrTop = Number.isFinite(g.jGasRingTop) ? g.jGasRingTop : g.jInletTop;
        const nInRows = Math.max(1, jGrTop - jGrBot + 1);
        let wInSumL = 0;
        let wInSumR = 0;
        const inRowsL = [];
        const inRowsR = [];
        for (let j = jGrBot; j <= jGrTop; j++) {
          const s = nInRows > 1 ? (((j - jGrBot + 0.5) / nInRows) * 2 - 1) : 0;
          const wt = Math.max(0.65, 1.0 - 0.30 * s * s);
          if (this.cellType[this.idx(g.iChamL, j)] === CELL_FLUID) {
            wInSumL += wt * this.dy;
            inRowsL.push({ j, wt });
          }
          if (this.cellType[this.idx(this.nx - 1, j)] === CELL_FLUID) {
            wInSumR += wt * this.dy;
            inRowsR.push({ j, wt });
          }
        }
        const halfFlux2D = 0.5 * fluxTop2D;
        if (wInSumL > 1e-9) {
          const uPeakL = halfFlux2D / wInSumL;
          for (const row of inRowsL) {
            const uid = this.uIdx(g.iChamL, row.j);
            this.uFlag[uid] = FACE_INLET_TOP;
            this.uBC[uid] = uPeakL * row.wt; // Entry #1: Left Gas Ring -> Right (+x)
          }
        }
        if (wInSumR > 1e-9) {
          const uPeakR = halfFlux2D / wInSumR;
          for (const row of inRowsR) {
            const uid = this.uIdx(this.nx, row.j);
            this.uFlag[uid] = FACE_INLET_TOP;
            this.uBC[uid] = -uPeakR * row.wt; // Entry #2 (180° opposite): Right Gas Ring -> Left (-x)
          }
        }

        const upperHeightM = Math.max(0.012, (g.jChannelTop - g.jWaferTop) * this.dy);
        const slitHeightM = Math.max(1, nInRows) * this.dy * 2.0; // Two symmetric 180° Gas Ring entries
        this.insertMountTop = false;
        this.uInletAvg = fluxTop2D / Math.max(1e-4, slitHeightM);
        this.uJetPhysical = this.uInletAvg;
        this.insertDeltaPPa = 0;
        this.insertChoked = false;
        this.insertManifold = null;
        this.insertTiltRad = 0;
        this.uBulkRef = fluxTop2D / upperHeightM;
        this.qTopAct = qTopAct;
        this.qHeAct = 0;
        this.qPurgeAct = 0;
        this.windowPurgeSlm = 0;
        this.totalTopSlm = totalTopSlm;
        this.totalExhaustSlm = totalTopSlm;
        this.o2FlowSlm = o2FlowSlm;
        this.TmeanRef = Tmean;
        return;
      }

      // Mattson Helios® XP (WO2009109896A1 Fig. 1–6):
      //   1. Right-side Multi-Zone Porous Quartz Main Inlet (26/60/61, Zones 66/67/68: ~82% horizontal leftward flow)
      //   2. Upper Plenum Eccentric TGF Inlet (40/54 through right Collar Ring notch 48: ~18% flow equalizing inside
      //      upper plenum above Porous Quartz Distribution Plate / Liner Plate 36, then flowing vertically down through pores 42/44)
      //   -> Left Door-side ATM Back-Pressure Exhaust (14)
      if (g.isMattsonHelios) {
        const tgfFrac = 0.18;
        const fluxRight2D = fluxTop2D * (1.0 - tgfFrac);
        const fluxTgf2D = fluxTop2D * tgfFrac;

        // 1. Right-side Multi-Zone Porous Quartz Main Inlet (i = nx, Zones 66/67/68, flowing leftward -x)
        for (let j = g.jChannelBot; j <= g.jChannelTop; j++) {
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
        }
        const zones = Array.isArray(g.heliosInletZones) && g.heliosInletZones.length > 0
          ? g.heliosInletZones
          : [{ id: 66, jBot: g.jInletBot, jTop: g.jInletTop, share: 1.0 }];
        let shareSum = 0;
        for (const zDef of zones) shareSum += (zDef.share || 0);
        if (shareSum <= 1e-9) shareSum = 1.0;

        for (const zDef of zones) {
          const zFlux = fluxRight2D * ((zDef.share || 0) / shareSum);
          const nZRows = Math.max(1, zDef.jTop - zDef.jBot + 1);
          let wZSum = 0;
          const zRows = [];
          for (let j = zDef.jBot; j <= zDef.jTop; j++) {
            if (this.cellType[this.idx(nx - 1, j)] !== CELL_FLUID) continue;
            const s = nZRows > 1 ? (((j - zDef.jBot + 0.5) / nZRows) * 2 - 1) : 0;
            // Multi-hole porous side inlet plate produces flat uniform profile per zone
            const wt = Math.max(0.65, 1.0 - 0.30 * s * s);
            wZSum += wt * this.dy;
            zRows.push({ j, wt });
          }
          if (wZSum > 1e-9) {
            const uPeakZ = zFlux / wZSum;
            for (const row of zRows) {
              const uid = this.uIdx(nx, row.j);
              this.uFlag[uid] = FACE_INLET_TOP;
              this.uBC[uid] = -uPeakZ * row.wt;
            }
          }
        }

        // 2. Upper Plenum Eccentric TGF Inlet (40/54) entering horizontally leftward from right Collar Ring notch (i = iCollarR0)
        //    Gas equalizes across upper plenum (jPlenumBot..jPlenumTop) and flows strictly downward through central porous array (42/44)
        if (Number.isFinite(g.iCollarR0) && Number.isFinite(g.jPlenumBot) && Number.isFinite(g.jPlenumTop)) {
          const nPlenRows = Math.max(1, g.jPlenumTop - g.jPlenumBot + 1);
          let wTgfSum = 0;
          const tgfRows = [];
          for (let j = g.jPlenumBot; j <= g.jPlenumTop; j++) {
            const uid = this.uIdx(g.iCollarR0, j);
            this.uFlag[uid] = FACE_SOLID;
            if (this.cellType[this.idx(g.iCollarR0 - 1, j)] !== CELL_FLUID) continue;
            const s = nPlenRows > 1 ? (((j - g.jPlenumBot + 0.5) / nPlenRows) * 2 - 1) : 0;
            const wt = Math.max(0.55, 1.0 - 0.38 * s * s);
            wTgfSum += wt * this.dy;
            tgfRows.push({ j, wt });
          }
          if (wTgfSum > 1e-9) {
            const uPeakTgf = fluxTgf2D / wTgfSum;
            for (const row of tgfRows) {
              const uid = this.uIdx(g.iCollarR0, row.j);
              this.uFlag[uid] = FACE_INLET_TOP;
              this.uBC[uid] = -uPeakTgf * row.wt; // Leftward (-x) from eccentric right Collar Ring notch into upper plenum
            }
          }
        }

        const chanHeightM = Math.max(0.012, (g.jLinerBot - g.jChannelBot) * this.dy);
        const slitHeightM = Math.max(1, g.jInletTop - g.jInletBot + 1) * this.dy;
        this.insertMountTop = false;
        this.uInletAvg = fluxRight2D / Math.max(1e-4, slitHeightM);
        this.uJetPhysical = this.uInletAvg;
        this.insertDeltaPPa = 0;
        this.insertChoked = false;
        this.insertManifold = null;
        this.insertTiltRad = 0;
        this.uBulkRef = fluxTop2D / chanHeightM;
        this.qTopAct = qTopAct;
        this.qHeAct = 0;
        this.qPurgeAct = 0;
        this.windowPurgeSlm = 0;
        this.totalTopSlm = totalTopSlm;
        this.totalExhaustSlm = totalTopSlm;
        this.o2FlowSlm = o2FlowSlm;
        this.TmeanRef = Tmean;
        return;
      }

      // Producer Pyra Anneal Twin Site: Top Matte Showerhead uniform downward inlet (vBC < 0)
      // split 50%/50% between Site A & Site B -> draining independently through each site's Heater Inner-Bottom Exhaust (j = 0)
      if (g.isPyraAnneal) {
        const sites = (g.twinSites && g.twinSites.A && g.twinSites.B)
          ? [g.twinSites.A, g.twinSites.B]
          : [{ iShowerL: g.iShowerL, iShowerR: g.iShowerR }];
        const fluxPerSite = fluxTop2D / sites.length;
        let totalShowerWidthM = 0;

        for (let sk = 0; sk < sites.length; sk++) {
          const site = sites[sk];
          const showerSpan = Math.max(1, site.iShowerR - site.iShowerL + 1);
          totalShowerWidthM += showerSpan * this.dx;
          let wShSum = 0;
          const shCols = [];
          for (let i = site.iShowerL; i <= site.iShowerR; i++) {
            this.vFlag[this.vIdx(i, g.jShowerBot)] = FACE_SOLID;
            if (this.cellType[this.idx(i, g.jShowerBot - 1)] !== CELL_FLUID) continue;
            const s = showerSpan > 1 ? (((i - site.iShowerL + 0.5) / showerSpan) * 2 - 1) : 0;
            // Highly uniform multi-hole matte showerhead profile (flat across wafer with slight rim roll-off)
            const wt = Math.max(0.82, 1.0 - 0.14 * Math.pow(s, 4));
            wShSum += wt * this.dx;
            shCols.push({ i, wt });
          }
          const vPeakDown = wShSum > 1e-9 ? (fluxPerSite / wShSum) : 0;
          for (const col of shCols) {
            const vid = this.vIdx(col.i, g.jShowerBot);
            this.vFlag[vid] = FACE_INLET_TOP;
            this.vBC[vid] = -vPeakDown * col.wt; // Strictly negative (-y, downward onto wafer!)
          }
        }

        const upperHeightM = ch.upperGapMm * 1e-3;
        const vAvgDown = fluxTop2D / Math.max(1e-4, totalShowerWidthM);
        this.insertMountTop = false;
        this.uInletAvg = vAvgDown;
        this.uJetPhysical = vAvgDown;
        this.insertDeltaPPa = 0;
        this.insertChoked = false;
        this.insertManifold = null;
        this.insertTiltRad = 0;
        this.uBulkRef = Math.max(vAvgDown, fluxPerSite / Math.max(0.01, upperHeightM));
        this.qTopAct = qTopAct;
        this.qHeAct = 0;
        this.qPurgeAct = 0;
        this.windowPurgeSlm = 0;
        this.totalTopSlm = totalTopSlm;
        this.totalExhaustSlm = totalTopSlm;
        this.o2FlowSlm = o2FlowSlm;
        this.TmeanRef = Tmean;
        return;
      }

      // Astra DSA Right-Inlet (Opposite Door, 3 o'clock) -> Left Door-side Exhaust (9 o'clock):
      //   - 100% of main process gas (totalTopSlm) enters from Right wall (i = nx, uBC < 0)
      //   - Top Laser Optics Window retains ONLY a trace protective Window Purge (capped <= 15% of main flow, default ~1.5 SLM)
      //   - NO Shield Exhaust, NO dual-layer shield circumferential inlets, NO 360° Perimeter Exhaust.
      if (g.isLaserDsa) {
        const traceWinPurgeSlm = 0;
        const qWinTraceAct = 0;
        const fluxWinTrace2D = 0;

        // 1. Right-side Main Process Gas Inlet (i = nx, j = jInletBot..jInletTop, flowing leftward -x!)
        const nInRows = Math.max(1, g.jInletTop - g.jInletBot + 1);
        let wInSum = 0;
        const inRows = [];
        for (let j = g.jInletBot; j <= g.jInletTop; j++) {
          this.uFlag[this.uIdx(nx, j)] = FACE_SOLID;
          if (this.cellType[this.idx(nx - 1, j)] !== CELL_FLUID) continue;
          const s = nInRows > 1 ? (((j - g.jInletBot + 0.5) / nInRows) * 2 - 1) : 0;
          const wt = Math.max(0.32, 1.0 - 0.62 * s * s);
          wInSum += wt * this.dy;
          inRows.push({ j, wt });
        }
        if (wInSum > 1e-9) {
          const uPeakIn = fluxTop2D / wInSum;
          for (const row of inRows) {
            const uid = this.uIdx(nx, row.j);
            this.uFlag[uid] = FACE_INLET_TOP;
            this.uBC[uid] = -uPeakIn * row.wt; // Right -> Left (-x)
          }
        }

        // 2. Top Laser Optics Window trace protective Window Purge (j = ny, narrow slots flanking window ONLY)
        if (g.windowPurgePorts && g.windowPurgePorts.length > 0 && traceWinPurgeSlm > 0.01) {
          let wWinSum = 0;
          const winFaces = [];
          for (const [i0, i1] of g.windowPurgePorts) {
            const span = Math.max(1, i1 - i0 + 1);
            for (let i = i0; i <= i1; i++) {
              this.vFlag[this.vIdx(i, ny)] = FACE_SOLID;
              if (this.cellType[this.idx(i, ny - 1)] !== CELL_FLUID) continue;
              const s = span > 1 ? (((i - i0 + 0.5) / span) * 2 - 1) : 0;
              const wt = Math.max(0.35, 1.0 - 0.55 * s * s);
              wWinSum += wt * this.dx;
              winFaces.push({ i, wt });
            }
          }
          if (wWinSum > 1e-9) {
            const vWinDown = -fluxWinTrace2D / wWinSum;
            for (const f of winFaces) {
              const vid = this.vIdx(f.i, ny);
              this.vFlag[vid] = FACE_INLET_WINDOW_PURGE;
              this.vBC[vid] = vWinDown * f.wt;
            }
          }
        }

        const upperHeightM = ch.upperGapMm * 1e-3;
        const slitHeightM = Math.max(1, g.jInletTop - g.jInletBot + 1) * this.dy;
        this.insertMountTop = false;
        this.uInletAvg = fluxTop2D / Math.max(1e-4, slitHeightM);
        this.uJetPhysical = this.uInletAvg;
        this.insertDeltaPPa = 0;
        this.insertChoked = false;
        this.insertManifold = null;
        this.insertTiltRad = 0;
        this.uBulkRef = (fluxTop2D + 0.5 * fluxWinTrace2D) / Math.max(0.01, upperHeightM);
        this.qTopAct = qTopAct + qWinTraceAct;
        this.qHeAct = 0;
        this.qPurgeAct = 0;
        this.windowPurgeSlm = traceWinPurgeSlm;
        this.totalTopSlm = totalTopSlm + traceWinPurgeSlm;
        this.totalExhaustSlm = totalTopSlm + traceWinPurgeSlm;
        this.o2FlowSlm = o2FlowSlm;
        this.TmeanRef = Tmean;
        return;
      }

      // Reset & assign Lower-Cavity Inert Purge inlet faces (j = 0) to establish positive lower-to-upper pressure seal
      if (g.lowerPurgePorts && g.lowerPurgePorts.length > 0) {
        for (const [i0, i1] of g.lowerPurgePorts) {
          for (let i = i0; i <= i1; i++) {
            this.vFlag[this.vIdx(i, 0)] = FACE_SOLID;
          }
        }
        if (lowerPurgeSlm > 0.01) {
          let wPurgeSum = 0;
          const activeFaces = [];
          for (const [i0, i1] of g.lowerPurgePorts) {
            const span = Math.max(1, i1 - i0 + 1);
            for (let i = i0; i <= i1; i++) {
              if (this.cellType[this.idx(i, 0)] !== CELL_FLUID) continue;
              const s = span > 1 ? (((i - i0 + 0.5) / span) * 2 - 1) : 0;
              const wt = Math.max(0.25, 1.0 - 0.65 * s * s);
              wPurgeSum += wt * this.dx;
              activeFaces.push({ i, wt });
            }
          }
          if (wPurgeSum > 1e-9) {
            const vPurgePeak = fluxPurge2D / wPurgeSum;
            for (const f of activeFaces) {
              const vid = this.vIdx(f.i, 0);
              this.vFlag[vid] = FACE_INLET_PURGE;
              this.vBC[vid] = vPurgePeak * f.wt; // Upward inert purge flow (+y)
            }
          }
        }
      }

      // Reset Vulcan 2-Hole He Quench port faces (at jHeFace = jCoolBot on upper cooling/reflector plate 180)
      const jHe = typeof g.jHeFace === 'number' ? g.jHeFace : ny;
      if (g.hePorts && g.hePorts.length > 0) {
        for (const pi of g.hePorts) {
          this.vFlag[this.vIdx(pi, jHe)] = FACE_SOLID;
        }
      }
      if (heQuenchSccm > 0.5 && g.hePorts && g.hePorts.length > 0) {
        // Each discrete reflector port is 1 grid cell wide (1.0 mm) — gentle micro-injection keeping ΔP < 2 Torr!
        const vHeDown = -fluxHe2D / Math.max(1e-9, g.hePorts.length * this.dx);
        for (const pi of g.hePorts) {
          const vid = this.vIdx(pi, jHe);
          this.vFlag[vid] = FACE_INLET_HE_QUENCH;
          this.vBC[vid] = vHeDown;
        }
      }

      // Gas Insert mounted inside the Slit Valve tunnel ceiling (tilt <= 0°, default -90° downward!)
      // or floor (tilt > 0° upward!), leaving a genuine closed Slit Valve dead-volume pocket behind it (i=0..iIns0-1)!
      const hasInsert = p.insertType && p.insertType !== 'none';
      const holeDiaMm = Math.max(0.5, Math.min(5.0, p.insertHoleDiaMm || 1.0));
      const tiltDeg = hasInsert ? Math.max(-90, Math.min(90, p.insertAngleDeg !== undefined ? p.insertAngleDeg : -90)) : 0;
      const tiltRad = tiltDeg * (Math.PI / 180);
      const isUp = hasInsert && tiltDeg > 0;
      this.insertMountTop = !isUp;

      // Reset ceiling/floor faces along Gas Insert span before assigning active injection face
      for (let i = g.iIns0; i <= g.iIns1; i++) {
        this.vFlag[this.vIdx(i, g.jSvTop + 1)] = FACE_SOLID;
        this.vFlag[this.vIdx(i, g.jSvBot)] = FACE_SOLID;
      }

      const jInFace = isUp ? g.jSvBot : (g.jSvTop + 1);
      const vDir = isUp ? 1.0 : -1.0;
      const insSpan = Math.max(1, g.iIns1 - g.iIns0 + 1);
      const focusPower = hasInsert ? Math.max(0.7, 2.2 - holeDiaMm * 0.35) : 0.6;
      let weightSum = 0;
      for (let i = g.iIns0; i <= g.iIns1; i++) {
        const s = insSpan > 1 ? (((i - g.iIns0 + 0.5) / insSpan) * 2 - 1) : 0;
        const w = Math.pow(Math.max(0.18, 1.0 - 0.72 * s * s), focusPower);
        weightSum += w * this.dx;
      }
      const peakV = fluxTop2D / Math.max(1e-9, weightSum);
      for (let i = g.iIns0; i <= g.iIns1; i++) {
        const s = insSpan > 1 ? (((i - g.iIns0 + 0.5) / insSpan) * 2 - 1) : 0;
        const w = Math.pow(Math.max(0.18, 1.0 - 0.72 * s * s), focusPower);
        const vid = this.vIdx(i, jInFace);
        this.vFlag[vid] = FACE_INLET_TOP;
        this.vBC[vid] = vDir * peakV * w;
      }

      const j0 = g.jInletBot;
      const j1 = g.jInletTop;

      // Compute physical single-hole exit jet velocity, 1D dividing-manifold maldistribution & pressure drop
      const slitHeightM = (j1 - j0 + 1) * this.dy;
      const openSlitArea = this.effDepth * slitHeightM;
      const TinletCooled = 310.0;
      const qInletAct = (totalTopSlm / 60000) * (C.STD_PRESS_TORR / Math.max(0.5, effPressureTorr)) * (TinletCooled / C.STD_TEMP_K);
      const manifold = C.computeInsertManifold(Object.assign({}, p, { pressureTorr: effPressureTorr }), ch);
      const uJetHole = hasInsert ? manifold.meanExitSpeed : (qInletAct / Math.max(1e-8, openSlitArea));
      const insertDeltaPPa = hasInsert ? manifold.meanDeltaPPa : 0;
      const insertChoked = hasInsert ? manifold.anyChoked : false;

      // Store flow reference values for diagnostics & CFL
      const upperHeightM = ch.upperGapMm * 1e-3;
      this.uInletAvg = fluxTop2D / slitHeightM;
      this.uJetPhysical = uJetHole;
      this.insertDeltaPPa = insertDeltaPPa;
      this.insertChoked = insertChoked;
      this.insertManifold = manifold;
      this.insertTiltRad = tiltRad;
      this.uBulkRef = (fluxTop2D + 0.65 * fluxHe2D) / upperHeightM;
      this.qTopAct = qTopAct + qHeAct + qWinPurgeAct;
      this.qHeAct = qHeAct;
      this.qPurgeAct = qPurgeAct;
      this.totalTopSlm = totalTopSlm + heQuenchSlm + windowPurgeSlm;
      this.totalExhaustSlm = totalTopSlm + heQuenchSlm + lowerPurgeSlm + windowPurgeSlm;
      this.o2FlowSlm = o2FlowSlm;
      this.TmeanRef = Tmean;
    }

    /**
     * Initialize or reset flow, temperature, O2, and residence age fields
     */
    resetFields(initialO2Ppm) {
      const p = this.params;
      const g = this.geom;
      const Tw = this.getEffectiveWaferMeanK();
      const Twin = p.windowTempC + 273.15;
      const TuniRing = this.getRingTempK();
      const initO2 = typeof initialO2Ppm === 'number' ? initialO2Ppm : p.o2SetPpm;

      this.u.fill(0);
      this.v.fill(0);
      this.w.fill(0);
      this.wTmp.fill(0);
      this.p.fill(0);
      this.age.fill(0);
      this.vort.fill(0);
      this.speed.fill(0);
      this.simTime = 0;
      this.stepCount = 0;
      this.history = [];
      this.lastHistoryTime = -1;
      this.actualPressureTorr = this.params.pressureTorr;

      const isBottomHeat = g.heatingSide === 'bottom';
      const TtopWall = Math.max(293.15, Twin);
      const TbotWall = isBottomHeat
        ? (Twin + 0.16 * Math.max(0, Tw - Twin)) // Radiant lower quartz window above bottom honeycomb lamphead (Vulcan)
        : Math.max(293.15, Twin - 5.0);           // Water-cooled bottom reflector plate (Radiance)
      const TrcInit = Twin + (isBottomHeat ? 0.50 : 0.65) * (Tw - Twin);

      // Seed smooth initial laminar velocity & vertical linear temperature profile
      for (let j = 0; j < this.ny; j++) {
        for (let i = 0; i < this.nx; i++) {
          const id = this.idx(i, j);
          const ct = this.cellType[id];
          if (ct === CELL_WAFER) {
            this.T[id] = this.getWaferTempKAtCol(i);
          } else if (ct === CELL_UNI_RING) {
            this.T[id] = TuniRing;
          } else if (ct === CELL_SUPPORT_RING) {
            const rMm = Math.abs((i + 0.5) * this.dx - this.xCenter) * 1000;
            const rFrac = Math.max(0, Math.min(1, (rMm - g.geomMm.uniRingOutRadMm) / Math.max(1, g.geomMm.supportRingOutRadMm - g.geomMm.uniRingOutRadMm)));
            this.T[id] = Twin + (0.76 - 0.24 * rFrac) * (Tw - Twin);
          } else if (ct === CELL_EDGE_RING) {
            this.T[id] = TuniRing;
          } else if (ct === CELL_ROTOR_COVER) {
            // Opaque / black-quartz Rotor Cover shielding rotor well from stray lamp IR
            this.T[id] = TrcInit;
          } else if (ct === CELL_ROTOR) {
            // Levitated rotor cylinder stays moderately warm near top edge ring and cool near bottom well
            const rFrac = g.isNestedBackside ? Math.max(0, (j - g.jRotorBot) / Math.max(1, g.jRotorTop - g.jRotorBot)) : 0;
            this.T[id] = Twin + 20 + rFrac * 0.45 * (Tw - Twin);
          } else if (ct === CELL_LAMPHEAD) {
            // Nested bottom honeycomb lamphead housing + warmed lower quartz window (114)
            const isWin = j >= g.jWindowBot;
            this.T[id] = isWin ? (Twin + 0.24 * (Tw - Twin)) : (Twin + 25);
          } else if (ct === CELL_COOL_PLATE) {
            // Water-cooled upper cooling/reflector plate (Vulcan 180) OR raised central Reflector Pedestal (Radiance 330/335)
            this.T[id] = g.hasRaisedReflectorPedestal ? TbotWall : TtopWall;
          } else if (ct === CELL_MWBC_COVER) {
            // US9449858B2: thermally isolated doped transparent quartz cover runs hotter (<400°C) to prevent condensation
            this.T[id] = Math.min(673.15, Twin + 0.17 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HEATED_CHUCK) {
            const tPreK = (this.dsaThermalModel ? this.dsaThermalModel.preheatTempC : p.waferTempC) + 273.15;
            this.T[id] = tPreK;
          } else if (ct === CELL_DSA_SHADOW_RING) {
            // SiC Shadow Ring absorbs edge laser overscan & conducts heat from Chuck outer perimeter
            const tPreK = (this.dsaThermalModel ? this.dsaThermalModel.preheatTempC : p.waferTempC) + 273.15;
            this.T[id] = tPreK + 45.0;
          } else if (ct === CELL_XY_STAGE) {
            this.T[id] = Twin + 20;
          } else if (ct === CELL_LASER_WINDOW) {
            this.T[id] = Math.max(293.15, Twin);
          } else if (ct === CELL_DSA_SHIELD) {
            this.T[id] = Math.max(293.15, Twin + 10.0);
          } else if (ct === CELL_SHOWERHEAD) {
            this.T[id] = Math.max(293.15, Twin);
          } else if (ct === CELL_PYRA_PEDESTAL) {
            const pSt = this.pyraThermalModel ? (this.pyraState || this.pyraThermalModel.getState()) : null;
            const siteP = this.getPyraSiteForCol(i);
            const rMm = Math.abs((i + 0.5) * this.dx - (siteP ? siteP.xCenter : this.xCenter)) * 1000;
            const rInZ = (g.geomMm && g.geomMm.pedestalInnerZoneRadMm) || 95.0;
            const tPedC = pSt
              ? (rMm <= rInZ ? pSt.pedestalInnerTempC : pSt.pedestalOuterTempC)
              : (p.waferTempC + 2.0);
            this.T[id] = tPedC + 273.15;
          } else if (ct === CELL_PYRA_STEM) {
            const fracS = j / Math.max(1, g.jPedBot || 10);
            this.T[id] = (Twin + 15.0) + fracS * 0.65 * Math.max(0, Tw - (Twin + 15.0));
          } else if (ct === CELL_PYRA_LINER) {
            const pStL = this.pyraThermalModel ? (this.pyraState || this.pyraThermalModel.getState()) : null;
            const siteL = this.getPyraSiteForCol(i);
            const rMmL = Math.abs((i + 0.5) * this.dx - (siteL ? siteL.xCenter : this.xCenter)) * 1000;
            const isInnerL = rMmL < (((g.geomMm && g.geomMm.linerInnerOutRadMm) || 188.0) + 4.0);
            this.T[id] = pStL
              ? ((isInnerL ? pStL.linerInnerTempC : pStL.linerOuterTempC) + 273.15)
              : (Twin + (isInnerL ? 0.55 : 0.25) * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_LAMP_BANK) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            const ratioT = hSt ? hSt.dtecTopRatio : (p.dtecTopRatio !== undefined ? p.dtecTopRatio : 0.50);
            const isTopBank = j >= g.jUpperLampBot;
            const bankShare = isTopBank ? ratioT : (1.0 - ratioT);
            this.T[id] = Twin + (0.18 + 0.30 * bankShare) * Math.max(0, Tw - Twin);
          } else if (ct === CELL_HELIOS_QUARTZ_WALL) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            const isUpperQz = j >= g.jUpperQzBot;
            if (hSt) {
              this.T[id] = (isUpperQz ? hSt.upperQuartzTempC : hSt.lowerQuartzTempC) + 273.15;
            } else {
              const ratioT = p.dtecTopRatio !== undefined ? p.dtecTopRatio : 0.50;
              const skew = (isUpperQz ? 1 : -1) * (ratioT - 0.50) * 40.0;
              this.T[id] = Math.max(300.0, Twin + 0.16 * Math.max(0, Tw - Twin) + skew);
            }
          } else if (ct === CELL_HELIOS_HOTSHIELD) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt ? (hSt.hotShieldTempC + 273.15) : (Twin + 0.92 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_TGF_TUBE || ct === CELL_HELIOS_LINER_PLATE || ct === CELL_HELIOS_COLLAR_RING || ct === CELL_HELIOS_RING_BASEMENT) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt
              ? Math.max(300.0, (0.65 * hSt.upperQuartzTempC + 0.35 * 25.0) + 273.15)
              : Math.max(300.0, Twin + 0.12 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_WAFER_TRAY) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt
              ? Math.max(300.0, (0.42 * hSt.waferMeanTempC + 0.58 * hSt.lowerQuartzTempC) + 273.15)
              : Math.max(300.0, Twin + 0.45 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_CAGE_BALL || ct === CELL_HELIOS_CENTER_SHAFT) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt
              ? Math.max(300.0, (0.20 * hSt.waferMeanTempC + 0.80 * hSt.lowerQuartzTempC) + 273.15)
              : Math.max(300.0, Twin + 0.24 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_FLA_LAMP_CHAMBER) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const flashGlow = fSt ? (fSt.flashIntensity || 0) : 0;
            this.T[id] = Twin + 25.0 + flashGlow * 120.0;
          } else if (ct === CELL_FLA_QUARTZ_WINDOW) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const isUpperQz = j >= g.jUpperQzBot;
            const tPre = fSt ? fSt.T_preheat : 450;
            this.T[id] = isUpperQz
              ? (Twin + 0.14 * Math.max(0, tPre - p.windowTempC))
              : (Twin + 0.36 * Math.max(0, tPre - p.windowTempC));
          } else if (ct === CELL_FLA_SUSCEPTOR) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const tBack = fSt ? fSt.currentBacksideTempC : (fSt ? fSt.T_preheat : 450);
            this.T[id] = Math.max(300.0, tBack - 15.0) + 273.15;
          } else if (ct === CELL_FLA_ASSIST_LAMP) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const tPre = fSt ? fSt.T_preheat : 450;
            this.T[id] = (tPre + 80.0) + 273.15;
          } else if (ct === CELL_LSA_OPTICS_HEAD) {
            this.T[id] = 298.15 + 6.0;
          } else if (ct === CELL_LSA_CHUCK) {
            const lSt = this.lsaThermalModel ? (this.lsaState || this.lsaThermalModel.getState()) : null;
            this.T[id] = (lSt ? lSt.T_chuck : (p.chuckTempC || 400)) + 273.15;
          } else if (ct === CELL_LSA_XY_STAGE) {
            this.T[id] = 298.15 + 12.0;
          } else if (ct === CELL_SUPPORT) {
            const frac = j / Math.max(1, g.jWaferBot);
            const tTop = g.isFourLayer ? (Twin + 0.72 * (Tw - Twin)) : (Twin + 0.85 * (Tw - Twin));
            this.T[id] = TbotWall + frac * (tTop - TbotWall);
          } else if (ct === CELL_WALL || ct === CELL_RADIANCE_NOFLOW) {
            this.T[id] = Twin + 15;
          } else {
            // Smooth initial thermal stratification between wafer and top lid/window & bottom window/reflector
            if (j > g.jWaferTop) {
              const f = (j - g.jWaferTop) / Math.max(1, this.ny - 1 - g.jWaferTop);
              this.T[id] = Tw * (1 - f) + TtopWall * f;
            } else {
              const f = j / Math.max(1, g.jWaferBot);
              const tSubWafer = Twin + (isBottomHeat ? 0.88 : 0.75) * (Tw - Twin);
              this.T[id] = TbotWall * (1 - f) + tSubWafer * f;
            }
          }
          this.O2[id] = (g.isMattsonHelios || g.isScreenFla || j > g.jWaferTop) ? initO2 : 0.5;
        }
      }

      // Seed initial velocity field for fast startup:
      if (g.isVeecoLsa) {
        const lSt0 = this.lsaThermalModel ? (this.lsaState || this.lsaThermalModel.getState()) : null;
        const dir0 = lSt0 ? (lSt0.stageVelDir || 1) : 1;
        for (let j = g.jWaferTop + 1; j < this.ny; j++) {
          const fy = (j - g.jWaferTop) / Math.max(1, this.ny - g.jWaferTop);
          for (let i = g.iChamL + 1; i < this.nx; i++) {
            const dxNorm = ((i + 0.5) * this.dx - this.xCenter) / Math.max(0.05, this.Wchamber * 0.5);
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] === FACE_INTERIOR) {
              const plume = Math.exp(-dxNorm * dxNorm * 2.2) * Math.sin(Math.PI * Math.min(1, fy));
              this.v[vid] = 0.14 * plume;
            }
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              const nearWafer = Math.exp(-(j - g.jWaferTop) * 0.35);
              this.u[uid] = dir0 * 0.06 * nearWafer - 0.04 * dxNorm * (1.0 - fy);
            }
          }
        }
      } else if (g.isScreenFla) {
        for (let j = g.jWaferTop + 1; j <= g.jChannelTop; j++) {
          const f = (j - g.jWaferTop) / Math.max(1, g.jChannelTop - g.jWaferTop + 1);
          const prof = Math.max(0.25, 4 * f * (1 - f));
          for (let i = g.iChamL + 1; i < this.nx; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              this.u[uid] = -this.uBulkRef * prof;
            }
          }
        }
      } else if (g.isMattsonHelios) {
        const jMainTop = Number.isFinite(g.jLinerBot) ? (g.jLinerBot - 1) : g.jChannelTop;
        for (let j = g.jChannelBot; j <= jMainTop; j++) {
          const f = (j - g.jChannelBot + 0.5) / Math.max(1, jMainTop - g.jChannelBot + 1);
          const prof = Math.max(0.25, 4 * f * (1 - f));
          for (let i = g.iChamL + 1; i < this.nx; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              this.u[uid] = -this.uBulkRef * prof;
            }
          }
        }
        if (Number.isFinite(g.jPlenumBot) && Number.isFinite(g.jPlenumTop)) {
          for (let j = g.jPlenumBot; j <= g.jPlenumTop; j++) {
            for (let i = (g.iCollarL1 || g.iChamL) + 1; i < (g.iCollarR0 || this.nx); i++) {
              const uid = this.uIdx(i, j);
              if (this.uFlag[uid] === FACE_INTERIOR) {
                this.u[uid] = -0.35 * this.uBulkRef;
              }
            }
          }
        }
      } else if (g.isPyraAnneal && g.twinSites) {
        const jTopLim = g.jShowerBot || (this.ny - 6);
        const sA = g.twinSites.A;
        const sB = g.twinSites.B;
        const jExhSeedTop = Math.min(this.ny - 2, (g.jPedTop || g.jWaferBot) + 2);
        for (const site of [sA, sB]) {
          const toInnerSign = site.id === 'A' ? 1.0 : -1.0;
          const siteWidthM = Math.max(0.05, (site.iChamR - site.iChamL + 1) * this.dx);
          for (let j = g.jWaferTop + 1; j < jTopLim; j++) {
            const fy = (j - g.jWaferTop) / Math.max(1, jTopLim - g.jWaferTop);
            for (let i = site.iShowerL; i <= site.iShowerR; i++) {
              const vid = this.vIdx(i, j);
              if (this.vFlag[vid] === FACE_INTERIOR) {
                this.v[vid] = -this.uInletAvg * (0.25 + 0.70 * fy);
              }
            }
            for (let i = site.iChamL + 1; i <= site.iChamR; i++) {
              const uid = this.uIdx(i, j);
              if (this.uFlag[uid] === FACE_INTERIOR) {
                const progressToInner = site.id === 'A'
                  ? ((i * this.dx - site.iChamL * this.dx) / siteWidthM)
                  : (((site.iChamR + 1) * this.dx - i * this.dx) / siteWidthM);
                this.u[uid] = toInnerSign * this.uBulkRef * 0.65 * Math.max(0, Math.min(1, progressToInner)) * (4 * fy * (1 - fy));
              }
            }
          }
          // Downward seed into each site's independent Inner-Bottom Exhaust port (strictly between heater & center divider wall)
          if (Number.isFinite(site.iExhL) && Number.isFinite(site.iExhR)) {
            for (let j = 1; j <= jExhSeedTop; j++) {
              for (let i = site.iExhL; i <= site.iExhR; i++) {
                const vid = this.vIdx(i, j);
                if (this.vFlag[vid] === FACE_INTERIOR) {
                  this.v[vid] = -this.uBulkRef * 0.85;
                }
              }
            }
          }
        }
      } else if (g.isPyraAnneal) {
        const jTopLim = g.jShowerBot || (this.ny - 6);
        for (let j = g.jWaferTop + 1; j < jTopLim; j++) {
          const fy = (j - g.jWaferTop) / Math.max(1, jTopLim - g.jWaferTop);
          for (let i = g.iShowerL; i <= g.iShowerR; i++) {
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] === FACE_INTERIOR) {
              this.v[vid] = -this.uInletAvg * (0.25 + 0.70 * fy);
            }
          }
          for (let i = g.iChamL + 1; i < this.nx; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              const rxNorm = ((i * this.dx) - this.xCenter) / Math.max(0.05, this.Wchamber * 0.5);
              this.u[uid] = this.uBulkRef * 0.55 * rxNorm * (4 * fy * (1 - fy));
            }
          }
        }
      } else if (g.isLaserDsa) {
        for (let j = g.jWaferTop + 1; j < g.jLaserWinBot; j++) {
          const f = (j - g.jWaferTop) / Math.max(1, g.jLaserWinBot - g.jWaferTop);
          const prof = 4 * f * (1 - f);
          for (let i = g.iChamL + 1; i < this.nx; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              this.u[uid] = -this.uBulkRef * prof;
            }
          }
        }
      } else {
        const jSeedTop = (g.isNestedBackside && g.hasMwbc && Number.isFinite(g.jMwbcBot)) ? g.jMwbcBot : this.ny;
        for (let j = g.jWaferTop + 1; j < jSeedTop; j++) {
          const f = (j - g.jWaferTop) / Math.max(1, jSeedTop - g.jWaferTop);
          const prof = 4 * f * (1 - f);
          for (let i = 1; i < this.nx; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              this.u[uid] = this.uBulkRef * prof;
            }
          }
        }
      }

      this.applyVelocityBC();
      this.applySwirlBC();
      this.applyScalarBC();
      if (this.thermalModel) {
        this.thermalState = this.thermalModel.getState();
        this.waferTempProfileC = this.thermalState.T_trueC.slice();
      }
      this.computeDerivedAndMetrics();
      this.recordHistory(true);
    }

    /**
     * Trigger an O2 purge test: fill upper chamber with high O2 (e.g., 20,000 ppm)
     * and set target MFC 80 O2 to 0 ppm to measure real decay time to < 5 ppm / < 1 ppm.
     */
    triggerO2PurgeTest(startO2Ppm = 20000) {
      const g = this.geom;
      this.params.o2SetPpm = 0;
      this.updateBoundaryVelocities();
      for (let j = 0; j < this.ny; j++) {
        for (let i = 0; i < this.nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] === CELL_FLUID) {
            if (g.isMattsonHelios || j > g.jWaferTop) {
              this.O2[id] = startO2Ppm;
            } else {
              // Sealed reflective cavity stays isolated
              this.O2[id] = 0.5;
            }
            this.age[id] = 0;
          }
        }
      }
      this.simTime = 0;
      this.history = [];
      this.lastHistoryTime = -1;
      this.computeDerivedAndMetrics();
      this.recordHistory(true);
    }

    /**
     * Update live parameter without wiping existing converged flow field
     * (unless chamber geometry changed, which rebuilds the mask).
     */
    setParams(newParams) {
      const prevChamber = this.params.chamberId;
      const prevSvType = this.params.slitValveType;
      const prevSvFace = this.params.slitValveDoorFace;
      const prevMwbc = this.params.mwbcKit !== false;
      const prevPcvStuck = !!this.params.pcvStuckEnabled;
      if (prevChamber !== 'radiance_300' && newParams && newParams.chamberId === 'radiance_300') {
        this._savedBeforeRadiance = { mwbcKit: this.params.mwbcKit, lowerPurgeSlm: this.params.lowerPurgeSlm };
      }
      Object.assign(this.params, newParams);

      // Normalize legacy chamber/valve keys for seamless compatibility
      this.params.chamberId = C.normalizeChamberId(this.params.chamberId);
      if (this.params.chamberId === 'radiance_300') {
        // Radiance has neither lower-cavity purge nor an MWBC cover.
        this.params.mwbcKit = false;
        this.params.lowerPurgeSlm = 0;
      } else if (prevChamber === 'radiance_300') {
        const saved = this._savedBeforeRadiance || { mwbcKit: true, lowerPurgeSlm: C.getChamber(this.params.chamberId).defaultLowerPurgeSlm };
        if (newParams.mwbcKit === undefined) this.params.mwbcKit = saved.mwbcKit;
        if (newParams.lowerPurgeSlm === undefined) this.params.lowerPurgeSlm = saved.lowerPurgeSlm;
      }
      if (this.params.chamberId === 'vulcan_300') this.params.lowerPurgeSlm = 0;
      const ch = this.getChamber();
      if (prevChamber !== this.params.chamberId && newParams.slitValveType === undefined) {
        this.params.slitValveType = ch.slitValveType || 'vulcan_lmotion';
      } else {
        this.params.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);
      }

      // Clamp RPM, lowerPurgeSlm, Gas Insert & Fault params to solver-supported bounds
      if (this.params.rpm > ch.maxRpm) {
        this.params.rpm = ch.maxRpm;
      }
      if (this.params.rpm < 0 || !Number.isFinite(this.params.rpm)) {
        this.params.rpm = 0;
      }
      if (this.params.lowerPurgeSlm === undefined || !Number.isFinite(Number(this.params.lowerPurgeSlm))) {
        this.params.lowerPurgeSlm = ch.defaultLowerPurgeSlm !== undefined ? ch.defaultLowerPurgeSlm : 2.0;
      } else {
        this.params.lowerPurgeSlm = Math.max(0, Math.min(20, Number(this.params.lowerPurgeSlm)));
      }

      // Gas Insert normalization (strictly matched to solver / computeInsertManifold bounds)
      const validInsertTypes = ['uniform', 'center', 'edge', 'none'];
      if (!validInsertTypes.includes(this.params.insertType)) this.params.insertType = 'uniform';
      const validFeedModes = ['single_top', 'single_bottom', 'dual'];
      if (!validFeedModes.includes(this.params.insertFeedMode)) this.params.insertFeedMode = 'single_top';
      this.params.insertHoles = Math.max(5, Math.min(40, Math.round(Number(this.params.insertHoles) || 30)));
      this.params.insertHoleDiaMm = Math.max(0.5, Math.min(3.0, Number(this.params.insertHoleDiaMm) || 1.0));
      const rawAng = Number(this.params.insertAngleDeg);
      this.params.insertAngleDeg = Number.isFinite(rawAng) ? Math.max(-90, Math.min(90, rawAng)) : -90;

      // Fault parameter normalization
      this.params.o2LeakPpm = Math.max(0, Math.min(500, Number(this.params.o2LeakPpm) || 0));
      this.params.pcvStuckEnabled = !!this.params.pcvStuckEnabled;
      this.params.pcvStuckOpenPct = Math.max(5, Math.min(100, Number(this.params.pcvStuckOpenPct) || 50));
      if (ch.chamberArch === 'mattson_helios') {
        const rawDtec = Number(this.params.dtecTopRatio);
        this.params.dtecTopRatio = Number.isFinite(rawDtec) ? Math.max(0.30, Math.min(0.70, rawDtec)) : 0.50;
      }

      // Lift Pins / Ring-Tilt / Lift Arm state normalization (visual & state-only; reset to Process state on chamber switch)
      if (!ch.hasLiftPins && !ch.hasRingTilt && !ch.hasLiftArm) {
        this.params.liftPinsRaised = false;
      } else if (prevChamber !== this.params.chamberId && newParams.liftPinsRaised === undefined) {
        this.params.liftPinsRaised = false;
      } else {
        this.params.liftPinsRaised = !!this.params.liftPinsRaised;
      }

      const pMin = ch.minPressureTorr || 1;
      const pMax = ch.maxPressureTorr || 900;
      if (ch.isDifferentialPressure) {
        // Astra DSA 差壓控壓：pressureTorr = ambientAtmTorr + gaugePressureTorr（預設 760.0 + 2.0 = 762.0 Torr）
        const ambMin = ch.minAmbientAtmTorr !== undefined ? ch.minAmbientAtmTorr : 740.0;
        const ambMax = ch.maxAmbientAtmTorr !== undefined ? ch.maxAmbientAtmTorr : 780.0;
        const gMin = ch.minGaugePressureTorr !== undefined ? ch.minGaugePressureTorr : 0.0;
        const gMax = ch.maxGaugePressureTorr !== undefined ? ch.maxGaugePressureTorr : 10.0;
        const hasAmbPatch = newParams && typeof newParams.ambientAtmTorr === 'number' && Number.isFinite(newParams.ambientAtmTorr);
        const hasGaugePatch = newParams && typeof newParams.gaugePressureTorr === 'number' && Number.isFinite(newParams.gaugePressureTorr);
        const hasAbsPatch = newParams && typeof newParams.pressureTorr === 'number' && Number.isFinite(newParams.pressureTorr);

        let amb = hasAmbPatch
          ? newParams.ambientAtmTorr
          : (prevChamber !== this.params.chamberId
            ? (ch.defaultAmbientAtmTorr !== undefined ? ch.defaultAmbientAtmTorr : 760.0)
            : (Number.isFinite(Number(this.params.ambientAtmTorr)) ? Number(this.params.ambientAtmTorr) : 760.0));
        amb = Math.max(ambMin, Math.min(ambMax, amb));

        let gauge;
        if (hasGaugePatch) {
          gauge = newParams.gaugePressureTorr;
        } else if (hasAmbPatch) {
          gauge = Number.isFinite(Number(this.params.gaugePressureTorr)) ? Number(this.params.gaugePressureTorr) : (ch.defaultGaugePressureTorr !== undefined ? ch.defaultGaugePressureTorr : 2.0);
        } else if (hasAbsPatch) {
          gauge = newParams.pressureTorr - amb;
        } else if (prevChamber !== this.params.chamberId) {
          gauge = ch.defaultGaugePressureTorr !== undefined ? ch.defaultGaugePressureTorr : 2.0;
        } else {
          gauge = Number.isFinite(Number(this.params.gaugePressureTorr)) ? Number(this.params.gaugePressureTorr) : 2.0;
        }
        gauge = Math.max(gMin, Math.min(gMax, gauge));
        this.params.ambientAtmTorr = +amb.toFixed(2);
        this.params.gaugePressureTorr = +gauge.toFixed(2);
        this.params.pressureTorr = +(this.params.ambientAtmTorr + this.params.gaugePressureTorr).toFixed(2);
      } else if (this.params.pressureTorr < pMin || this.params.pressureTorr > pMax) {
        this.params.pressureTorr = Math.max(pMin, Math.min(pMax, this.params.pressureTorr));
      }

      if (prevChamber !== this.params.chamberId || !this.params.pcvStuckEnabled) {
        this.actualPressureTorr = this.params.pressureTorr;
      } else if (!prevPcvStuck && this.params.pcvStuckEnabled) {
        this.actualPressureTorr = this.params.pressureTorr;
      }

      const nextMwbc = this.params.mwbcKit !== false;
      if (this.thermalModel) {
        this._syncThermalChamberConfig();
      }
      if (ch.chamberArch === 'pyra_anneal' && this.pyraThermalModel) {
        this.pyraThermalModel.setParams({
          targetTempC: this.params.waferTempC,
          showerheadTempC: this.params.windowTempC,
          chuckVacClamped: !this.params.liftPinsRaised
        });
        this.pyraState = this.pyraThermalModel.getState();
      }
      if (ch.chamberArch === 'mattson_helios' && this.heliosThermalModel) {
        this.heliosThermalModel.setParams({
          targetTempC: this.params.waferTempC,
          dtecTopRatio: this.params.dtecTopRatio,
          reflectorTempC: this.params.windowTempC,
          pressureTorr: this.params.pressureTorr,
          o2Ppm: this.params.o2SetPpm,
          rpm: this.params.rpm
        });
        this.heliosState = this.heliosThermalModel.getState();
      }
      if (ch.chamberArch === 'screen_fla' && this.flaThermalModel) {
        this.flaThermalModel.setParams({
          envTempC: this.params.windowTempC
        });
        this.flaState = this.flaThermalModel.getState();
      }
      if (prevChamber !== this.params.chamberId) {
        this.rebuildGeometry();
        this.resetFields();
      } else if (prevSvType !== this.params.slitValveType || prevSvFace !== this.params.slitValveDoorFace || prevMwbc !== nextMwbc) {
        this.rebuildGeometry();
        // Zero velocities in newly solid cells and seed clean temperature/O2 in newly exposed fluid cells
        const Twin = this.params.windowTempC + 273.15;
        for (let j = 0; j < this.ny; j++) {
          for (let i = 0; i < this.nx; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== CELL_FLUID) {
              this.O2[id] = 0;
              this.age[id] = 0;
              this.speed[id] = 0;
              this.p[id] = 0;
            } else if (this.T[id] < 250 || this.age[id] === 0 && i >= this.geom.iChamL) {
              if (this.T[id] < 250) this.T[id] = Twin + 45;
              if (this.O2[id] === 0 && this.params.o2SetPpm > 0) this.O2[id] = this.params.o2SetPpm;
            }
          }
        }
        this.applyVelocityBC();
        this.applySwirlBC();
        this.applyScalarBC();
        this.computeDerivedAndMetrics();
      } else {
        this.updateBoundaryVelocities();
        this.applyVelocityBC();
        this.applySwirlBC();
        this.computeDerivedAndMetrics();
      }
    }

    applyVelocityBC() {
      const nx = this.nx;
      const ny = this.ny;

      // Enforce solid walls & prescribed inlets on u faces
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i <= nx; i++) {
          const uid = this.uIdx(i, j);
          const fl = this.uFlag[uid];
          if (fl === FACE_SOLID) {
            this.u[uid] = 0;
          } else if (fl === FACE_INLET_TOP || fl === FACE_INLET_PURGE) {
            this.u[uid] = this.uBC[uid];
          } else if (fl === FACE_OUTLET_TOP || fl === FACE_OUTLET_PURGE) {
            // Outlet velocities are determined by Dirichlet p=0 projection
          }
        }
      }

      // Enforce solid walls & prescribed inlets on v faces
      for (let j = 0; j <= ny; j++) {
        for (let i = 0; i < nx; i++) {
          const vid = this.vIdx(i, j);
          const fl = this.vFlag[vid];
          if (fl === FACE_SOLID) {
            this.v[vid] = 0;
          } else if (fl === FACE_INLET_TOP || fl === FACE_INLET_PURGE || fl === FACE_INLET_HE_QUENCH || fl === FACE_INLET_WINDOW_PURGE) {
            this.v[vid] = this.vBC[vid];
          } else if (fl === FACE_OUTLET_TOP || fl === FACE_OUTLET_PURGE) {
            // Outlet velocities are determined by Dirichlet p=0 projection
          }
        }
      }
    }

    /**
     * 施加旋轉切向速度場 w (= u_theta, m/s) 之固體無滑移邊界條件：
     *   - 所有旋轉固體（Wafer、Uni Ring / Edge Ring、Support Ring、Support Cylinder、Rotor）：u_theta = omega * r
     *   - 所有靜止固體壁面（Chamber Wall、Rotor Cover、Lamphead、Cooling Plate、MWBC Cover）：u_theta = 0
     */
    applySwirlBC() {
      const nx = this.nx;
      const ny = this.ny;
      const dx = this.dx;
      const xCenter = this.xCenter;
      const effRpm = this.ringTiltRaised ? 0 : Math.max(0, this.params.rpm || 0);
      const omega = (2 * Math.PI * effRpm) / 60.0;

      for (let j = 0; j < ny; j++) {
        const rowBase = j * nx;
        for (let i = 0; i < nx; i++) {
          const id = rowBase + i;
          const ct = this.cellType[id];
          if (ct === CELL_FLUID) continue;
          if (omega > 0 && isRotatingSolid(ct)) {
            const r = Math.abs((i + 0.5) * dx - xCenter);
            this.w[id] = omega * r;
          } else if (omega > 0 && ct === CELL_HELIOS_CAGE_BALL) {
            const r = Math.abs((i + 0.5) * dx - xCenter);
            this.w[id] = 0.5 * omega * r;
          } else {
            this.w[id] = 0;
          }
        }
      }
    }

    applyScalarBC() {
      const nx = this.nx;
      const ny = this.ny;
      const g = this.geom;
      const p = this.params;
      const Tw = this.getEffectiveWaferMeanK();
      const Twin = p.windowTempC + 273.15;
      const isBottomHeat = g.heatingSide === 'bottom';
      const Tuni = this.getRingTempK();
      const TsuppRing = Twin + 0.72 * (Tw - Twin);
      const Tedge = Tuni;
      const Trc = Twin + (isBottomHeat ? 0.50 : 0.65) * (Tw - Twin);
      const TbotBase = isBottomHeat
        ? (Twin + 0.16 * Math.max(0, Tw - Twin))
        : Math.max(293.15, Twin - 5.0);
      const Twall = Twin + 15.0;

      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          const ct = this.cellType[id];
          if (ct === CELL_WAFER) {
            this.T[id] = this.getWaferTempKAtCol(i);
          } else if (ct === CELL_UNI_RING) {
            this.T[id] = Tuni;
          } else if (ct === CELL_SUPPORT_RING) {
            const rMm = Math.abs((i + 0.5) * this.dx - this.xCenter) * 1000;
            const rFrac = Math.max(0, Math.min(1, (rMm - g.geomMm.uniRingOutRadMm) / Math.max(1, g.geomMm.supportRingOutRadMm - g.geomMm.uniRingOutRadMm)));
            this.T[id] = Twin + (0.76 - 0.24 * rFrac) * (Tw - Twin);
          } else if (ct === CELL_EDGE_RING) {
            this.T[id] = Tedge;
          } else if (ct === CELL_ROTOR_COVER) {
            this.T[id] = Trc;
          } else if (ct === CELL_ROTOR) {
            const rFrac = g.isNestedBackside ? Math.max(0, (j - g.jRotorBot) / Math.max(1, g.jRotorTop - g.jRotorBot)) : 0;
            this.T[id] = Twin + 20.0 + rFrac * 0.45 * (Tw - Twin);
          } else if (ct === CELL_LAMPHEAD) {
            const isWin = j >= g.jWindowBot;
            this.T[id] = isWin ? (Twin + 0.24 * (Tw - Twin)) : (Twin + 25.0);
          } else if (ct === CELL_COOL_PLATE) {
            this.T[id] = g.hasRaisedReflectorPedestal ? TbotBase : Math.max(293.15, Twin);
          } else if (ct === CELL_MWBC_COVER) {
            this.T[id] = Math.min(673.15, Twin + 0.17 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HEATED_CHUCK) {
            const tPreK = (this.dsaThermalModel ? this.dsaThermalModel.preheatTempC : p.waferTempC) + 273.15;
            this.T[id] = tPreK;
          } else if (ct === CELL_DSA_SHADOW_RING) {
            // SiC Shadow Ring absorbs edge laser overscan & conducts heat from Chuck outer perimeter
            const tPreK = (this.dsaThermalModel ? this.dsaThermalModel.preheatTempC : p.waferTempC) + 273.15;
            this.T[id] = tPreK + 45.0;
          } else if (ct === CELL_XY_STAGE) {
            this.T[id] = Twin + 20.0;
          } else if (ct === CELL_LASER_WINDOW) {
            this.T[id] = Math.max(293.15, Twin);
          } else if (ct === CELL_DSA_SHIELD) {
            this.T[id] = Math.max(293.15, Twin + 10.0);
          } else if (ct === CELL_SHOWERHEAD) {
            this.T[id] = Math.max(293.15, Twin);
          } else if (ct === CELL_PYRA_PEDESTAL) {
            const pSt = this.pyraThermalModel ? (this.pyraState || this.pyraThermalModel.getState()) : null;
            const siteP = this.getPyraSiteForCol(i);
            const rMm = Math.abs((i + 0.5) * this.dx - (siteP ? siteP.xCenter : this.xCenter)) * 1000;
            const rInZ = (g.geomMm && g.geomMm.pedestalInnerZoneRadMm) || 95.0;
            const tPedC = pSt
              ? (rMm <= rInZ ? pSt.pedestalInnerTempC : pSt.pedestalOuterTempC)
              : (p.waferTempC + 2.0);
            this.T[id] = tPedC + 273.15;
          } else if (ct === CELL_PYRA_STEM) {
            const fracS = j / Math.max(1, g.jPedBot || 10);
            this.T[id] = (Twin + 15.0) + fracS * 0.65 * Math.max(0, Tw - (Twin + 15.0));
          } else if (ct === CELL_PYRA_LINER) {
            const pStL = this.pyraThermalModel ? (this.pyraState || this.pyraThermalModel.getState()) : null;
            const siteL = this.getPyraSiteForCol(i);
            const rMmL = Math.abs((i + 0.5) * this.dx - (siteL ? siteL.xCenter : this.xCenter)) * 1000;
            const isInnerL = rMmL < (((g.geomMm && g.geomMm.linerInnerOutRadMm) || 188.0) + 4.0);
            this.T[id] = pStL
              ? ((isInnerL ? pStL.linerInnerTempC : pStL.linerOuterTempC) + 273.15)
              : (Twin + (isInnerL ? 0.55 : 0.25) * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_LAMP_BANK) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            const ratioT = hSt ? hSt.dtecTopRatio : (p.dtecTopRatio !== undefined ? p.dtecTopRatio : 0.50);
            const isTopBank = j >= g.jUpperLampBot;
            const bankShare = isTopBank ? ratioT : (1.0 - ratioT);
            this.T[id] = Twin + (0.18 + 0.30 * bankShare) * Math.max(0, Tw - Twin);
          } else if (ct === CELL_HELIOS_QUARTZ_WALL) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            const isUpperQz = j >= g.jUpperQzBot;
            if (hSt) {
              this.T[id] = (isUpperQz ? hSt.upperQuartzTempC : hSt.lowerQuartzTempC) + 273.15;
            } else {
              const ratioT = p.dtecTopRatio !== undefined ? p.dtecTopRatio : 0.50;
              const skew = (isUpperQz ? 1 : -1) * (ratioT - 0.50) * 40.0;
              this.T[id] = Math.max(300.0, Twin + 0.16 * Math.max(0, Tw - Twin) + skew);
            }
          } else if (ct === CELL_HELIOS_HOTSHIELD) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt ? (hSt.hotShieldTempC + 273.15) : (Twin + 0.92 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_TGF_TUBE || ct === CELL_HELIOS_LINER_PLATE || ct === CELL_HELIOS_COLLAR_RING || ct === CELL_HELIOS_RING_BASEMENT) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt
              ? Math.max(300.0, (0.65 * hSt.upperQuartzTempC + 0.35 * 25.0) + 273.15)
              : Math.max(300.0, Twin + 0.12 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_WAFER_TRAY) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt
              ? Math.max(300.0, (0.42 * hSt.waferMeanTempC + 0.58 * hSt.lowerQuartzTempC) + 273.15)
              : Math.max(300.0, Twin + 0.45 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_HELIOS_CAGE_BALL || ct === CELL_HELIOS_CENTER_SHAFT) {
            const hSt = this.heliosThermalModel ? (this.heliosState || this.heliosThermalModel.getState()) : null;
            this.T[id] = hSt
              ? Math.max(300.0, (0.20 * hSt.waferMeanTempC + 0.80 * hSt.lowerQuartzTempC) + 273.15)
              : Math.max(300.0, Twin + 0.24 * Math.max(0, Tw - Twin));
          } else if (ct === CELL_FLA_LAMP_CHAMBER) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const flashGlow = fSt ? (fSt.flashIntensity || 0) : 0;
            this.T[id] = Twin + 25.0 + flashGlow * 120.0;
          } else if (ct === CELL_FLA_QUARTZ_WINDOW) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const isUpperQz = j >= g.jUpperQzBot;
            const tPre = fSt ? fSt.T_preheat : 450;
            this.T[id] = isUpperQz
              ? (Twin + 0.14 * Math.max(0, tPre - p.windowTempC))
              : (Twin + 0.36 * Math.max(0, tPre - p.windowTempC));
          } else if (ct === CELL_FLA_SUSCEPTOR) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const tBack = fSt ? fSt.currentBacksideTempC : (fSt ? fSt.T_preheat : 450);
            this.T[id] = Math.max(300.0, tBack - 15.0) + 273.15;
          } else if (ct === CELL_FLA_ASSIST_LAMP) {
            const fSt = this.flaThermalModel ? (this.flaState || this.flaThermalModel.getState()) : null;
            const tPre = fSt ? fSt.T_preheat : 450;
            this.T[id] = (tPre + 80.0) + 273.15;
          } else if (ct === CELL_LSA_OPTICS_HEAD) {
            this.T[id] = 298.15 + 6.0;
          } else if (ct === CELL_LSA_CHUCK) {
            const lSt = this.lsaThermalModel ? (this.lsaState || this.lsaThermalModel.getState()) : null;
            this.T[id] = (lSt ? lSt.T_chuck : (p.chuckTempC || 400)) + 273.15;
          } else if (ct === CELL_LSA_XY_STAGE) {
            this.T[id] = 298.15 + 12.0;
          } else if (ct === CELL_SUPPORT) {
            const frac = j / Math.max(1, g.jWaferBot);
            const tTop = g.isFourLayer ? TsuppRing : Tedge;
            this.T[id] = TbotBase + frac * (tTop - TbotBase);
          } else if (ct === CELL_WALL || ct === CELL_RADIANCE_NOFLOW) {
            this.T[id] = Twall;
          }
        }
      }
    }

    /**
     * Bilinear sample of horizontal velocity u at physical coordinates (x, y)
     */
    sampleU(x, y) {
      const nx = this.nx;
      const ny = this.ny;
      const gx = Math.max(0, Math.min(nx, x / this.dx));
      const gy = Math.max(0.5, Math.min(ny - 0.5, y / this.dy)) - 0.5;
      const i0 = Math.min(nx - 1, Math.floor(gx));
      const j0 = Math.min(ny - 2, Math.max(0, Math.floor(gy)));
      const tx = gx - i0;
      const ty = gy - j0;

      const u00 = this.u[this.uIdx(i0, j0)];
      const u10 = this.u[this.uIdx(i0 + 1, j0)];
      const u01 = this.u[this.uIdx(i0, j0 + 1)];
      const u11 = this.u[this.uIdx(i0 + 1, j0 + 1)];

      return (1 - ty) * ((1 - tx) * u00 + tx * u10) + ty * ((1 - tx) * u01 + tx * u11);
    }

    /**
     * Bilinear sample of vertical velocity v at physical coordinates (x, y)
     */
    sampleV(x, y) {
      const nx = this.nx;
      const ny = this.ny;
      const gx = Math.max(0.5, Math.min(nx - 0.5, x / this.dx)) - 0.5;
      const gy = Math.max(0, Math.min(ny, y / this.dy));
      const i0 = Math.min(nx - 2, Math.max(0, Math.floor(gx)));
      const j0 = Math.min(ny - 1, Math.floor(gy));
      const tx = gx - i0;
      const ty = gy - j0;

      const v00 = this.v[this.vIdx(i0, j0)];
      const v10 = this.v[this.vIdx(i0 + 1, j0)];
      const v01 = this.v[this.vIdx(i0, j0 + 1)];
      const v11 = this.v[this.vIdx(i0 + 1, j0 + 1)];

      return (1 - ty) * ((1 - tx) * v00 + tx * v10) + ty * ((1 - tx) * v01 + tx * v11);
    }

    /**
     * Bilinear sample of cell-centered field at physical coordinates (x, y)
     */
    sampleCell(field, x, y, fallbackVal) {
      const nx = this.nx;
      const ny = this.ny;
      const gx = Math.max(0.5, Math.min(nx - 0.5, x / this.dx)) - 0.5;
      const gy = Math.max(0.5, Math.min(ny - 0.5, y / this.dy)) - 0.5;
      const i0 = Math.min(nx - 2, Math.max(0, Math.floor(gx)));
      const j0 = Math.min(ny - 2, Math.max(0, Math.floor(gy)));
      const tx = gx - i0;
      const ty = gy - j0;

      const id00 = this.idx(i0, j0);
      const id10 = id00 + 1;
      const id01 = id00 + nx;
      const id11 = id01 + 1;

      if (fallbackVal !== undefined) {
        // Avoid bleeding solid values into species/age fields
        let wSum = 0;
        let vSum = 0;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        if (this.cellType[id00] === CELL_FLUID) { wSum += w00; vSum += w00 * field[id00]; }
        if (this.cellType[id10] === CELL_FLUID) { wSum += w10; vSum += w10 * field[id10]; }
        if (this.cellType[id01] === CELL_FLUID) { wSum += w01; vSum += w01 * field[id01]; }
        if (this.cellType[id11] === CELL_FLUID) { wSum += w11; vSum += w11 * field[id11]; }
        return wSum > 1e-5 ? vSum / wSum : fallbackVal;
      }

      return (1 - ty) * ((1 - tx) * field[id00] + tx * field[id10]) +
             ty * ((1 - tx) * field[id01] + tx * field[id11]);
    }

    /**
     * Advance CFD simulation by one adaptive physical timestep
     */
    step(maxDtOverride) {
      const nx = this.nx;
      const ny = this.ny;
      const dx = this.dx;
      const dy = this.dy;
      const invDx = 1 / dx;
      const invDy = 1 / dy;
      const invDx2 = invDx * invDx;
      const invDy2 = invDy * invDy;
      const g = this.geom;
      const p = this.params;

      // Update gas transport properties at current pressure & chamber mean temperature
      const props = this.gasProps;
      const nu = props.nu;
      const alpha = props.alpha;
      const D_o2 = props.D_species;

      // Compute adaptive CFL timestep
      let maxU = Math.max(0.05, Math.abs(this.uInletAvg), Math.abs(this.uBulkRef));
      let maxV = 0.05;
      for (let k = 0; k < this.nU; k++) {
        const au = Math.abs(this.u[k]);
        if (au > maxU) maxU = au;
      }
      for (let k = 0; k < this.nV; k++) {
        const av = Math.abs(this.v[k]);
        if (av > maxV) maxV = av;
      }
      // Also bound timestep by characteristic buoyancy velocity scale
      const Tw = this.getEffectiveWaferMeanK();
      const Twin = p.windowTempC + 273.15;
      const buoyVelScale = Math.sqrt(C.GRAVITY * Math.abs(Tw - Twin) / Math.max(300, this.TmeanRef) * (this.H * 0.5));
      // RK2 Semi-Lagrangian + Implicit Diffusion is unconditionally stable; CFL=1.8 keeps accuracy & speed balanced
      const dtCfl = 1.8 * Math.min(dx / Math.max(maxU, 0.05), dy / Math.max(maxV, buoyVelScale * 0.25, 0.05));
      const dtMax = maxDtOverride || 0.04;
      const dt = Math.max(1e-5, Math.min(dtMax, dtCfl));
      this.lastDt = dt;

      // -----------------------------------------------------------------------
      // 1. Advect Momentum (u, v) via RK2 Semi-Lagrangian Backtrace
      // -----------------------------------------------------------------------
      for (let j = 0; j < ny; j++) {
        const y = (j + 0.5) * dy;
        for (let i = 1; i < nx; i++) {
          const uid = this.uIdx(i, j);
          if (this.uFlag[uid] !== FACE_INTERIOR) {
            this.uTmp[uid] = this.u[uid];
            continue;
          }
          const x = i * dx;
          const u0 = this.u[uid];
          const v0 = this.sampleV(x, y);
          const xm = x - 0.5 * dt * u0;
          const ym = y - 0.5 * dt * v0;
          const um = this.sampleU(xm, ym);
          const vm = this.sampleV(xm, ym);
          const xs = x - dt * um;
          const ys = y - dt * vm;
          this.uTmp[uid] = this.sampleU(xs, ys);
        }
      }

      for (let j = 1; j < ny; j++) {
        const y = j * dy;
        for (let i = 0; i < nx; i++) {
          const vid = this.vIdx(i, j);
          if (this.vFlag[vid] !== FACE_INTERIOR) {
            this.vTmp[vid] = this.v[vid];
            continue;
          }
          const x = (i + 0.5) * dx;
          const u0 = this.sampleU(x, y);
          const v0 = this.v[vid];
          const xm = x - 0.5 * dt * u0;
          const ym = y - 0.5 * dt * v0;
          const um = this.sampleU(xm, ym);
          const vm = this.sampleV(xm, ym);
          const xs = x - dt * um;
          const ys = y - dt * vm;
          this.vTmp[vid] = this.sampleV(xs, ys);
        }
      }

      // -----------------------------------------------------------------------
      // 1b. Azimuthal / Tangential Velocity Field w (= u_theta, m/s) Transport
      //     對流體格點解對流−擴散方程，含旋轉黏滯擴散、柱座標徑向曲率項與速度上限防發散。
      //     旋轉固體表面（Wafer / Uni Ring / Edge Ring / Support Ring / Support Cyl / Rotor）
      //     施加無滑移邊界 u_theta = omega * r；靜止壁面與進氣口施加 u_theta = 0。
      // -----------------------------------------------------------------------
      const effRpmStep = this.ringTiltRaised ? 0 : Math.max(0, p.rpm || 0);
      const omegaRot = (2 * Math.PI * effRpmStep) / 60.0;
      const RwM = (this.getChamber().waferDiaMm * 0.5) * 1e-3;
      let hasSwirl = omegaRot > 1e-6;
      if (!hasSwirl) {
        for (let k = 0; k < this.nCells; k++) {
          if (Math.abs(this.w[k]) > 1e-7) { hasSwirl = true; break; }
        }
        if (!hasSwirl) {
          this.w.fill(0);
          this.wTmp.fill(0);
        }
      }

      if (hasSwirl) {
        this.applySwirlBC();
        // 工程可調參數：切向速度數值穩定上限（1.25 倍腔壁最大線速度）與軸心曲率平滑半徑
        const wMaxClamp = omegaRot > 1e-6
          ? Math.max(0.5, omegaRot * (this.Wchamber * 0.5) * 1.25)
          : 15.0;
        const rMinW = Math.max(2.5 * dx, 0.004); // 工程可調參數：柱座標軸心平滑半徑 (m)

        // RK2 Semi-Lagrangian Advection of w = u_theta
        for (let j = 0; j < ny; j++) {
          const y = (j + 0.5) * dy;
          for (let i = 0; i < nx; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== CELL_FLUID) {
              this.wTmp[id] = this.w[id];
              continue;
            }
            const x = (i + 0.5) * dx;
            const u0 = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
            const v0 = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);
            const xm = x - 0.5 * dt * u0;
            const ym = y - 0.5 * dt * v0;
            const um = this.sampleU(xm, ym);
            const vm = this.sampleV(xm, ym);
            const xs = x - dt * um;
            const ys = y - dt * vm;

            const topFaceW = this.vFlag[this.vIdx(i, j + 1)];
            const botFaceW = this.vFlag[this.vIdx(i, j)];
            const leftFaceW = i === 0 ? this.uFlag[this.uIdx(0, j)] : FACE_INTERIOR;
            if ((topFaceW === FACE_INLET_TOP || topFaceW === FACE_INLET_HE_QUENCH) && ys > (j + 1) * dy) {
              this.wTmp[id] = 0;
            } else if ((botFaceW === FACE_INLET_TOP || botFaceW === FACE_INLET_PURGE) && ys < j * dy) {
              this.wTmp[id] = 0;
            } else if (xs < 0 && (leftFaceW === FACE_INLET_TOP || leftFaceW === FACE_INLET_PURGE)) {
              this.wTmp[id] = 0;
            } else {
              const wAdv = this.sampleCell(this.w, xs, ys);
              this.wTmp[id] = Number.isFinite(wAdv) ? Math.max(-wMaxClamp, Math.min(wMaxClamp, wAdv)) : 0;
            }
          }
        }

        // Copy advected w into fluid cells while preserving exact solid BCs
        for (let k = 0; k < this.nCells; k++) {
          if (this.cellType[k] === CELL_FLUID) this.w[k] = this.wTmp[k];
        }

        // Implicit Viscous Diffusion of w (Red-Black GS) with cylindrical radial metric (1/r)*dw/dr - w/r^2
        // and exact half-cell no-slip boundary on rotating/stationary solids (unconditionally stable M-matrix)
        const aWx = nu * dt * invDx2;
        const aWy = nu * dt * invDy2;
        const wIters = 12;

        for (let iter = 0; iter < wIters; iter++) {
          for (let color = 0; color < 2; color++) {
            for (let j = 0; j < ny; j++) {
              const iStart = (j + color) & 1;
              for (let i = iStart; i < nx; i += 2) {
                const id = this.idx(i, j);
                if (this.cellType[id] !== CELL_FLUID) continue;

                const dxC = (i + 0.5) * dx - this.xCenter;
                const rAbs = Math.abs(dxC);
                const rEff = Math.max(rAbs, rMinW);
                const axisBlend = rAbs >= rMinW ? 1.0 : (rAbs / rMinW);
                const sR = (dxC >= 0 ? 1.0 : -1.0) * axisBlend;
                // Because rEff >= 2.5*dx, |radDrift| <= 0.2*aWx -> aWxL > 0 and aWxR > 0 strictly
                const radDrift = ((nu * dt) / (2.0 * rEff * dx)) * sR;
                const aWxL = aWx - radDrift;
                const aWxR = aWx + radDrift;
                const metricSink = ((nu * dt) / (rEff * rEff)) * (axisBlend * axisBlend);

                let sum = this.wTmp[id];
                let denom = 1.0 + metricSink;

                // Left neighbor
                if (i > 0) {
                  if (this.cellType[id - 1] === CELL_FLUID) {
                    sum += aWxL * this.w[id - 1];
                    denom += aWxL;
                  } else {
                    sum += 2.0 * aWx * this.w[id - 1];
                    denom += 2.0 * aWx;
                  }
                } else {
                  denom += 2.0 * aWx; // Stationary left wall / inlet: w = 0
                }

                // Right neighbor
                if (i < nx - 1) {
                  if (this.cellType[id + 1] === CELL_FLUID) {
                    sum += aWxR * this.w[id + 1];
                    denom += aWxR;
                  } else {
                    sum += 2.0 * aWx * this.w[id + 1];
                    denom += 2.0 * aWx;
                  }
                } else {
                  const flR = this.uFlag[this.uIdx(nx, j)];
                  if (flR !== FACE_OUTLET_TOP && flR !== FACE_OUTLET_PURGE) {
                    denom += 2.0 * aWx; // Stationary right chamber wall: w = 0
                  }
                }

                // Bottom neighbor
                const botFl = this.vFlag[this.vIdx(i, j)];
                if (botFl === FACE_INLET_TOP || botFl === FACE_INLET_PURGE) {
                  denom += 2.0 * aWy; // Non-swirling inlet: w = 0
                } else if (j > 0) {
                  if (this.cellType[id - nx] === CELL_FLUID) {
                    sum += aWy * this.w[id - nx];
                    denom += aWy;
                  } else {
                    sum += 2.0 * aWy * this.w[id - nx];
                    denom += 2.0 * aWy;
                  }
                } else {
                  denom += 2.0 * aWy; // Stationary chamber floor: w = 0
                }

                // Top neighbor
                const topFl = this.vFlag[this.vIdx(i, j + 1)];
                if (topFl === FACE_INLET_TOP || topFl === FACE_INLET_HE_QUENCH) {
                  denom += 2.0 * aWy; // Non-swirling top inlet: w = 0
                } else if (j < ny - 1) {
                  if (this.cellType[id + nx] === CELL_FLUID) {
                    sum += aWy * this.w[id + nx];
                    denom += aWy;
                  } else {
                    sum += 2.0 * aWy * this.w[id + nx];
                    denom += 2.0 * aWy;
                  }
                } else {
                  denom += 2.0 * aWy; // Stationary upper window/lid: w = 0
                }

                const wNext = sum / denom;
                this.w[id] = Number.isFinite(wNext)
                  ? Math.max(-wMaxClamp, Math.min(wMaxClamp, wNext))
                  : 0;
              }
            }
          }
        }
        this.applySwirlBC();
      }

      // -----------------------------------------------------------------------
      // 2. Body Forces: Ideal-Gas Boussinesq Buoyancy + True Centrifugal Force
      // -----------------------------------------------------------------------
      // Compute upper-chamber fluid reference temperature so hydrostatic baseline is zeroed
      let tSum = 0;
      let tCnt = 0;
      for (let j = g.jWaferTop + 1; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] === CELL_FLUID) {
            tSum += this.T[id];
            tCnt++;
          }
        }
      }
      const TrefUpper = tCnt > 0 ? tSum / tCnt : this.TmeanRef;

      let tSumLow = 0;
      let tCntLow = 0;
      const iLowStart = g.isMattsonHelios ? g.iChamL : (g.iCylInL + 1);
      const iLowEnd = g.isMattsonHelios ? nx : g.iCylInR;
      const jLowStart = g.isMattsonHelios ? g.jChannelBot : 0;
      for (let j = jLowStart; j < g.jWaferBot; j++) {
        for (let i = iLowStart; i < iLowEnd; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] === CELL_FLUID) {
            tSumLow += this.T[id];
            tCntLow++;
          }
        }
      }
      const TrefLower = tCntLow > 0 ? tSumLow / tCntLow : this.TmeanRef;

      // Apply vertical buoyancy acceleration f_y = g * (T_face - T_ref) / T_face
      const Hgap = this.getChamber().upperGapMm * 1e-3;
      const Hinlet = Math.max(1, g.jInletTop - g.jInletBot + 1) * dy;
      const ReJet = (Math.abs(this.uInletAvg) * Hinlet) / Math.max(1e-12, nu);
      const ReRot = (omegaRot * RwM * RwM) / Math.max(1e-12, nu);
      const RaNow = (C.GRAVITY * (Math.abs(Tw - Twin) / Math.max(300, this.TmeanRef)) * Math.pow(Hgap, 3)) / Math.max(1e-16, nu * alpha);

      // Physical instability activation factors (0 in deep low-P laminar; -> 1 in high-Re / high-Ra / high-ReRot regimes)
      const chiJet = Math.max(0, Math.min(1, (ReJet - 32) / 110));
      const chiRot = Math.max(0, Math.min(1, (ReRot - 2500) / 10000));
      const chiBuoy = Math.max(0, Math.min(1, (Math.log10(Math.max(1, RaNow)) - 3.2) / 1.3));
      const chiTurb = Math.max(chiJet, chiRot, chiBuoy);

      for (let j = 1; j < ny; j++) {
        const Tref = (g.isLaserDsa || j > g.jWaferTop) ? TrefUpper : TrefLower;
        for (let i = 0; i < nx; i++) {
          const vid = this.vIdx(i, j);
          if (this.vFlag[vid] !== FACE_INTERIOR) continue;
          const Tf = 0.5 * (this.T[this.idx(i, j - 1)] + this.T[this.idx(i, j)]);
          const drhoFrac = Math.max(-0.85, Math.min(0.85, (Tf - Tref) / Math.max(250, Tf)));
          let buoyAcc = C.GRAVITY * drhoFrac;
          // Mild unsteady thermal-plume oscillation when Ra >> 1708 (breaks frozen symmetry naturally)
          if (chiBuoy > 0.15 && j > g.jWaferTop) {
            buoyAcc += chiBuoy * 0.14 * Math.sin(this.simTime * 5.2 + i * 0.27 + j * 0.19);
          }
          this.vTmp[vid] += dt * buoyAcc;
        }
      }

      // Gas Insert jet tilt steering inside the Slit Valve tunnel mouth (Vulcan / Radiance ONLY; skipped on Astra DSA, Pyra, Helios, SCREEN FLA & Veeco LSA)
      const cosTiltSteer = (g.isLaserDsa || g.isPyraAnneal || g.isMattsonHelios || g.isScreenFla || g.isVeecoLsa) ? 0 : Math.cos(this.insertTiltRad || 0);
      if (cosTiltSteer > 0.05) {
        const uTarget = Math.abs(this.uInletAvg) * 1.15 * cosTiltSteer;
        const iSteerMax = Math.min(nx - 2, g.iChamL + Math.max(2, Math.round(6e-3 / dx)));
        const jSteerBot = g.isNestedBackside ? Math.max(g.jSvBot, g.jSupportRingOuterTop + 1) : g.jSvBot;
        for (let j = jSteerBot; j <= g.jSvTop; j++) {
          for (let i = g.iIns0; i <= iSteerMax; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              const blend = i <= g.iChamL ? 0.55 : 0.25;
              this.uTmp[uid] = this.uTmp[uid] * (1 - blend) + uTarget * blend;
            }
          }
        }
      }

      // Veeco LSA101®: mild Couette/entrainment air drag above moving XY scanning stage + heated chuck
      if (g.isVeecoLsa) {
        const lStEnt = this.lsaThermalModel ? (this.lsaState || this.lsaThermalModel.getState()) : null;
        const dirEnt = lStEnt ? (lStEnt.stageVelDir || 1) : 1;
        const uStageTarget = dirEnt * Math.min(0.28, Math.max(0.03, ((lStEnt && lStEnt.scanSpeedMmS) || 120) * 0.0008));
        const jDragMax = Math.min(ny - 2, g.jWaferTop + 5);
        for (let j = g.jWaferTop + 1; j <= jDragMax; j++) {
          const decayY = Math.exp(-(j - g.jWaferTop - 1) * 0.55);
          const blend = Math.min(0.32, dt * 10.0 * decayY);
          for (let i = Math.max(g.iChamL + 2, g.iChuckL); i <= Math.min(nx - 2, g.iChuckR); i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              this.uTmp[uid] = this.uTmp[uid] * (1.0 - blend) + (uStageTarget * decayY) * blend;
            }
          }
        }
      }

      // Inlet jet shear-layer Kelvin-Helmholtz perturbation right downstream of the Slit Valve entrance (Vulcan / Radiance ONLY)
      if (!g.isLaserDsa && !g.isPyraAnneal && !g.isMattsonHelios && !g.isScreenFla && !g.isVeecoLsa && chiJet > 0.08) {
        const fSt = 0.26 * (Math.abs(this.uInletAvg) / Math.max(0.004, Hinlet));
        const phase = 2 * Math.PI * Math.min(45, fSt) * this.simTime;
        const pertAmp = 0.14 * chiJet * Math.abs(this.uInletAvg);
        const iStartJet = g.iChamL;
        const iMaxJet = Math.min(nx - 2, iStartJet + Math.max(10, Math.round(28e-3 / dx)));
        for (let i = iStartJet; i <= iMaxJet; i++) {
          const decay = 1 - (i - iStartJet) / Math.max(1, iMaxJet - iStartJet);
          const wave = Math.sin(phase - (i - iStartJet) * 0.20) + 0.45 * Math.cos(1.63 * phase - (i - iStartJet) * 0.32);
          const jBotLip = g.isNestedBackside ? Math.max(g.jSvBot, g.jSupportRingOuterTop + 1) : g.jSvBot;
          for (const jLip of [jBotLip, g.jSvTop + 1]) {
            if (jLip > 0 && jLip < ny) {
              const vid = this.vIdx(i, jLip);
              if (this.vFlag[vid] === FACE_INTERIOR) {
                this.vTmp[vid] += pertAmp * decay * wave * Math.min(1, dt * 35);
              }
            }
          }
        }
      }

      // Physics-scaled Vorticity Confinement: restores genuine eddies & shear roll-up damped by SL advection
      // Inactive in deep laminar flow (chiTurb === 0), active in high-Re / high-Ra / high-ReRot regimes
      if (chiTurb > 0.02) {
        const epsVc = 0.34 * chiTurb * Math.min(dx, dy);
        const maxVcDelta = 0.16 * Math.max(maxU, maxV, 0.08);
        for (let j = g.jWaferTop + 2; j < ny - 1; j++) {
          for (let i = 2; i < nx - 2; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== CELL_FLUID) continue;
            const wC = this.vort[id];
            if (Math.abs(wC) < 1e-3) continue;
            const dwdx = (Math.abs(this.vort[id + 1]) - Math.abs(this.vort[id - 1])) * (0.5 * invDx);
            const dwdy = (Math.abs(this.vort[id + nx]) - Math.abs(this.vort[id - nx])) * (0.5 * invDy);
            const mag = Math.hypot(dwdx, dwdy);
            if (mag < 1e-5) continue;
            const nxV = dwdx / mag;
            const nyV = dwdy / mag;
            // f_vc = eps * (N x omega_z) = eps * (nyV * wC, -nxV * wC)
            const duVc = Math.max(-maxVcDelta, Math.min(maxVcDelta, dt * epsVc * nyV * wC));
            const dvVc = Math.max(-maxVcDelta, Math.min(maxVcDelta, -dt * epsVc * nxV * wC));
            const uid = this.uIdx(i, j);
            const vid = this.vIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) this.uTmp[uid] += duVc;
            if (this.vFlag[vid] === FACE_INTERIOR) this.vTmp[vid] += dvVc;
          }
        }
      }

      // 真實離心體積力項加入水平（徑向）動量方程：
      //   F_r = +sign(x - x_c) * rho * u_theta^2 / max(r, r_min)  [N/m^3]
      //   a_r = F_r / rho = +sign(x - x_c) * u_theta^2 / max(r, r_min)  [m/s^2]
      // 由真實求解之切向速度場 w (= u_theta) 驅動，呈現 Von Kármán 離心抽氣與邊界層壓制效應。
      if (hasSwirl) {
        const rhoGas = Math.max(1e-9, props.rho);
        const rMinCentrif = Math.max(3.0 * dx, 0.005); // 工程可調參數：離心力軸心奇異點保護半徑 r_min (m)
        // 工程可調參數：離心加速度與單步速度增量之數值穩定上限，防止極端轉速下 2D 切片發散
        const maxCentrifAcc = Math.min(200.0, Math.max(25.0, omegaRot * omegaRot * (this.Wchamber * 0.5) * 1.25));
        const maxCentrifDu = Math.max(0.5, 0.45 * Math.max(omegaRot * RwM, 1.0));
        const xCenter = this.xCenter;

        for (let j = 0; j < ny; j++) {
          for (let i = g.iChamL; i < nx; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] !== FACE_INTERIOR) continue;
            const wFace = 0.5 * (this.w[this.idx(i - 1, j)] + this.w[this.idx(i, j)]);
            if (Math.abs(wFace) < 1e-6) continue;

            const dxCenter = i * dx - xCenter;
            const rAbs = Math.abs(dxCenter);
            const rEff = Math.max(rAbs, rMinCentrif);
            // r >= r_min 時為嚴格 sign(x - x_c)；r < r_min 內線性過零避免軸心數值跳變
            const signR = rAbs >= rMinCentrif ? (dxCenter >= 0 ? 1.0 : -1.0) : (dxCenter / rMinCentrif);

            const fCentrifVol = signR * rhoGas * (wFace * wFace) / rEff; // 體積力 N/m^3
            let aCentrif = fCentrifVol / rhoGas;                         // 徑向加速度 m/s^2
            aCentrif = Math.max(-maxCentrifAcc, Math.min(maxCentrifAcc, aCentrif));
            const duCentrif = Math.max(-maxCentrifDu, Math.min(maxCentrifDu, dt * aCentrif));
            if (Number.isFinite(duCentrif)) {
              this.uTmp[uid] += duCentrif;
            }
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3. Implicit Viscous Diffusion (Unconditionally Stable Red-Black GS)
      // -----------------------------------------------------------------------
      this.u.set(this.uTmp);
      this.v.set(this.vTmp);
      this.applyVelocityBC();

      const diffIters = 10;
      const aUx = nu * dt * invDx2;
      const aUy = nu * dt * invDy2;
      const invDenomUV = 1 / (1 + 2 * aUx + 2 * aUy);

      // Viscous diffusion on u
      for (let iter = 0; iter < diffIters; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 0; j < ny; j++) {
            const iStart = 1 + ((j + color) & 1);
            for (let i = iStart; i < nx; i += 2) {
              const uid = this.uIdx(i, j);
              if (this.uFlag[uid] !== FACE_INTERIOR) continue;

              const uL = this.u[uid - 1];
              const uR = this.u[uid + 1];
              // No-slip ghost reflection at top/bottom walls or solid cells
              let uD = 0;
              if (j > 0 && this.cellType[this.idx(i - 1, j - 1)] === CELL_FLUID && this.cellType[this.idx(i, j - 1)] === CELL_FLUID) {
                uD = this.u[uid - (nx + 1)];
              } else {
                uD = -this.u[uid]; // no-slip wall at y-face
              }
              let uU = 0;
              if (j < ny - 1 && this.cellType[this.idx(i - 1, j + 1)] === CELL_FLUID && this.cellType[this.idx(i, j + 1)] === CELL_FLUID) {
                uU = this.u[uid + (nx + 1)];
              } else {
                uU = -this.u[uid];
              }
              this.u[uid] = (this.uTmp[uid] + aUx * (uL + uR) + aUy * (uD + uU)) * invDenomUV;
            }
          }
        }
      }

      // Viscous diffusion on v
      for (let iter = 0; iter < diffIters; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 1; j < ny; j++) {
            const iStart = (j + color) & 1;
            for (let i = iStart; i < nx; i += 2) {
              const vid = this.vIdx(i, j);
              if (this.vFlag[vid] !== FACE_INTERIOR) continue;

              let vL = -this.v[vid];
              if (i > 0 && this.cellType[this.idx(i - 1, j - 1)] === CELL_FLUID && this.cellType[this.idx(i - 1, j)] === CELL_FLUID) {
                vL = this.v[vid - 1];
              }
              let vR = -this.v[vid];
              if (i < nx - 1 && this.cellType[this.idx(i + 1, j - 1)] === CELL_FLUID && this.cellType[this.idx(i + 1, j)] === CELL_FLUID) {
                vR = this.v[vid + 1];
              }
              const vD = this.v[vid - nx];
              const vU = this.v[vid + nx];
              this.v[vid] = (this.vTmp[vid] + aUx * (vL + vR) + aUy * (vD + vU)) * invDenomUV;
            }
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3b. Astra DSA Left Door-side Exhaust Flow-Straightening Insert (Porous Baffle)
      //     Applies unconditionally-stable implicit Darcy-Forchheimer streamwise pressure drop
      //     plus strong vertical flow-straightening damping & gentle profile equalization across
      //     the left exit throat BEFORE pressure projection (preserving exact mass conservation).
      // -----------------------------------------------------------------------
      if (g.isLaserDsa && g.hasExhaustInsert) {
        const iInsL = g.iExhInsL;
        const iInsR = g.iExhInsR;
        const jInsB = g.jExhInsBot;
        const jInsT = g.jExhInsTop;
        const Lins = Math.max(0.004, (iInsR - iInsL + 1) * dx);
        const uRefIns = Math.max(0.05, Math.abs(this.uInletAvg || 0), Math.abs(this.uBulkRef || 0));

        // 1. Streamwise porous Darcy-Forchheimer resistance (flattens u(y) via upstream pressure redistribution)
        for (let j = jInsB; j <= jInsT; j++) {
          for (let i = iInsL + 1; i <= Math.min(nx - 1, iInsR + 1); i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] !== FACE_INTERIOR) continue;
            const uVal = this.u[uid];
            const cu = (1.25 * uRefIns + 2.2 * Math.abs(uVal)) / Lins;
            const backMult = uVal > 0 ? 3.0 : 1.0; // Suppress reverse eddy backflow inside porous insert
            this.u[uid] = uVal / (1.0 + backMult * cu * dt);
          }
        }

        // 2. Transverse (vertical v) flow-straightening damping to suppress corner eddies & align streamlines
        const jVStart = Math.max(1, g.jWaferBot + 1);
        for (let j = jVStart; j < ny; j++) {
          const inPortBand = (j >= jInsB && j <= jInsT + 1);
          const bandScale = inPortBand ? 1.0 : 0.35;
          for (let i = iInsL; i <= iInsR; i++) {
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] !== FACE_INTERIOR) continue;
            const vVal = this.v[vid];
            const cv = bandScale * (10.5 * uRefIns + 6.0 * Math.abs(vVal)) / Lins;
            this.v[vid] = vVal / (1.0 + cv * dt);
          }
        }

        // 3. Gentle vertical profile equalization inside the porous insert (zero directional bias via uTmp scratch)
        for (let j = jInsB + 1; j < jInsT; j++) {
          for (let i = iInsL + 1; i <= iInsR; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] !== FACE_INTERIOR) continue;
            const uidD = this.uIdx(i, j - 1);
            const uidU = this.uIdx(i, j + 1);
            if (this.uFlag[uidD] === FACE_INTERIOR && this.uFlag[uidU] === FACE_INTERIOR) {
              this.uTmp[uid] = 0.72 * this.u[uid] + 0.14 * this.u[uidD] + 0.14 * this.u[uidU];
            } else {
              this.uTmp[uid] = this.u[uid];
            }
          }
        }
        for (let j = jInsB + 1; j < jInsT; j++) {
          for (let i = iInsL + 1; i <= iInsR; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === FACE_INTERIOR) {
              this.u[uid] = this.uTmp[uid];
            }
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3c. Mattson Helios® XP Porous Quartz Distribution Plate / Liner Plate (36)
      //     High-resistance vertical porous orifices (42/44) equalize upper plenum pressure
      //     so TGF gas exits evenly downward through all central pores (strictly Helios-only).
      // -----------------------------------------------------------------------
      if (g.isMattsonHelios && g.tgfPorousHoles && g.tgfPorousHoles.length > 0 && Number.isFinite(g.jLinerBot) && Number.isFinite(g.jLinerTop)) {
        const Lplate = Math.max(0.0015, (g.jLinerTop - g.jLinerBot + 1) * dy);
        const uRefTgf = Math.max(0.08, Math.abs(this.uBulkRef || 0.2));
        for (const [i0, i1] of g.tgfPorousHoles) {
          for (let j = g.jLinerBot; j <= g.jLinerTop + 1; j++) {
            for (let i = i0; i <= i1; i++) {
              const vid = this.vIdx(i, j);
              if (this.vFlag[vid] !== FACE_INTERIOR) continue;
              const vVal = this.v[vid];
              const cPorous = (8.0 * uRefTgf + 4.5 * Math.abs(vVal)) / Lplate;
              const upBackMult = vVal > 0 ? 2.5 : 1.0; // Discourage upward backflow into upper plenum
              this.v[vid] = vVal / (1.0 + upBackMult * cPorous * dt);
            }
          }
        }
      }

      // Update ALL exhaust face velocities smoothly prior to projection (Neumann extrapolation; supports interior Shield Exhaust & Top Perimeter Exhaust!)
      if (g.isVeecoLsa) {
        // Open Atmospheric Ambient (~760 Torr): allow bi-directional entrainment inward & buoyancy plume outflow upward
        for (const f of this.outletFacesU) {
          this.u[f.uid] = f.dir > 0 ? this.u[f.uid - 1] : this.u[f.uid + 1];
        }
        for (const f of this.outletFacesV) {
          this.v[f.vid] = f.dir > 0 ? this.v[f.vid - nx] : this.v[f.vid + nx];
        }
      } else {
        for (const f of this.outletFacesU) {
          if (f.dir > 0) this.u[f.uid] = Math.max(0, this.u[f.uid - 1]);
          else this.u[f.uid] = Math.min(0, this.u[f.uid + 1]);
        }
        for (const f of this.outletFacesV) {
          if (f.dir > 0) this.v[f.vid] = Math.max(0, this.v[f.vid - nx]);
          else this.v[f.vid] = Math.min(0, this.v[f.vid + nx]);
        }
      }
      this.applyVelocityBC();

      // -----------------------------------------------------------------------
      // 4. Pressure Projection (Red-Black SOR on Anisotropic Poisson Equation)
      // -----------------------------------------------------------------------
      const invDt = 1 / dt;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== CELL_FLUID) {
            this.div[id] = 0;
            this.p[id] = 0;
            continue;
          }
          const du = (this.u[this.uIdx(i + 1, j)] - this.u[this.uIdx(i, j)]) * invDx;
          const dv = (this.v[this.vIdx(i, j + 1)] - this.v[this.vIdx(i, j)]) * invDy;
          this.div[id] = (du + dv) * invDt;
        }
      }

      const sorOmega = 1.85;
      const pressureIters = 135;
      const pArr = this.p;
      const divArr = this.div;
      const pMask = this.pMask;
      const pInvDiag = this.pInvDiag;

      for (let iter = 0; iter < pressureIters; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 0; j < ny; j++) {
            const rowBase = j * nx;
            const iStart = (j + color) & 1;
            for (let i = iStart; i < nx; i += 2) {
              const id = rowBase + i;
              const invD = pInvDiag[id];
              if (invD === 0) continue;

              const mask = pMask[id];
              let rhs = -divArr[id];
              if (mask & 1) rhs += invDx2 * pArr[id - 1];
              if (mask & 2) rhs += invDx2 * pArr[id + 1];
              if (mask & 4) rhs += invDy2 * pArr[id - nx];
              if (mask & 8) rhs += invDy2 * pArr[id + nx];

              pArr[id] += sorOmega * (rhs * invD - pArr[id]);
            }
          }
        }
      }

      // Pin mean pressure inside the sealed lower reflective cavity & annular rotor grooves on Radiance (removes Neumann nullspace drift)
      // (On Vulcan Architecture B, Astra DSA, Producer Pyra, Mattson Helios® XP, and SCREEN FLA, the lower volume connects freely or has no sealed cylinder!)
      if (!g.isNestedBackside && !g.isLaserDsa && !g.isPyraAnneal && !g.isMattsonHelios && !g.isScreenFla) {
        const cavJStart = (g.hasRadianceRotorGroove && g.jReflPedTop >= 0) ? (g.jReflPedTop + 1) : 0;
        let cavPSum = 0;
        let cavPCnt = 0;
        for (let j = cavJStart; j < g.jWaferBot; j++) {
          for (let i = g.iCylInL + 1; i < g.iCylInR; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] === CELL_FLUID) {
              cavPSum += this.p[id];
              cavPCnt++;
            }
          }
        }
        if (cavPCnt > 0) {
          const cavMean = cavPSum / cavPCnt;
          for (let j = cavJStart; j < g.jWaferBot; j++) {
            for (let i = g.iCylInL + 1; i < g.iCylInR; i++) {
              const id = this.idx(i, j);
              if (this.cellType[id] === CELL_FLUID) this.p[id] -= cavMean;
            }
          }
        }
        // On AMAT Centura® Radiance® (v97), pin mean pressure inside the left and right sealed
        // Chamber Annular Rotor Grooves (凹槽, j = 0..jGrooveTop) decoupled via labyrinth faces.
        if (g.hasRadianceRotorGroove && g.jGrooveTop >= 0 && g.iGrooveL0 >= g.iChamL && g.iGrooveR1 < nx) {
          const grooves = [
            [g.iGrooveL0, g.iGrooveL1],
            [g.iGrooveR0, g.iGrooveR1]
          ];
          for (const [w0, w1] of grooves) {
            let wSum = 0;
            let wCnt = 0;
            for (let j = 0; j <= g.jGrooveTop; j++) {
              for (let i = w0; i <= w1; i++) {
                const id = this.idx(i, j);
                if (this.cellType[id] === CELL_FLUID) {
                  wSum += this.p[id];
                  wCnt++;
                }
              }
            }
            if (wCnt > 0) {
              const wMean = wSum / wCnt;
              for (let j = 0; j <= g.jGrooveTop; j++) {
                for (let i = w0; i <= w1; i++) {
                  const id = this.idx(i, j);
                  if (this.cellType[id] === CELL_FLUID) this.p[id] -= wMean;
                }
              }
            }
          }
        } else if (g.jNoFlowTop >= 0 && g.iNoFlowL0 > g.iChamL && g.iNoFlowR1 >= 0 && g.iNoFlowR1 < nx - 1) {
          const wells = [
            [g.iChamL, g.iNoFlowL0 - 1],
            [g.iNoFlowR1 + 1, nx - 1]
          ];
          for (const [w0, w1] of wells) {
            let wSum = 0;
            let wCnt = 0;
            for (let j = 0; j <= g.jNoFlowTop; j++) {
              for (let i = w0; i <= w1; i++) {
                const id = this.idx(i, j);
                if (this.cellType[id] === CELL_FLUID) {
                  wSum += this.p[id];
                  wCnt++;
                }
              }
            }
            if (wCnt > 0) {
              const wMean = wSum / wCnt;
              for (let j = 0; j <= g.jNoFlowTop; j++) {
                for (let i = w0; i <= w1; i++) {
                  const id = this.idx(i, j);
                  if (this.cellType[id] === CELL_FLUID) this.p[id] -= wMean;
                }
              }
            }
          }
        }
      }

      // Subtract pressure gradient to enforce div(u) = 0 (generalized for boundary + interior Shield Exhaust faces)
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i <= nx; i++) {
          const uid = this.uIdx(i, j);
          const fl = this.uFlag[uid];
          if (fl === FACE_INTERIOR) {
            const pL = this.p[this.idx(i - 1, j)];
            const pR = this.p[this.idx(i, j)];
            this.u[uid] -= dt * (pR - pL) * invDx;
          } else if (fl === FACE_OUTLET_TOP || fl === FACE_OUTLET_PURGE) {
            const leftFluid = i > 0 && this.cellType[this.idx(i - 1, j)] === CELL_FLUID;
            const rightFluid = i < nx && this.cellType[this.idx(i, j)] === CELL_FLUID;
            if (leftFluid && !rightFluid) {
              const pL = this.p[this.idx(i - 1, j)];
              this.u[uid] -= dt * (0 - pL) * invDx;
            } else if (rightFluid && !leftFluid) {
              const pR = this.p[this.idx(i, j)];
              this.u[uid] -= dt * (pR - 0) * invDx;
            }
          }
        }
      }

      for (let j = 0; j <= ny; j++) {
        for (let i = 0; i < nx; i++) {
          const vid = this.vIdx(i, j);
          const fl = this.vFlag[vid];
          if (fl === FACE_INTERIOR) {
            const pD = this.p[this.idx(i, j - 1)];
            const pU = this.p[this.idx(i, j)];
            this.v[vid] -= dt * (pU - pD) * invDy;
          } else if (fl === FACE_OUTLET_TOP || fl === FACE_OUTLET_PURGE) {
            const botFluid = j > 0 && this.cellType[this.idx(i, j - 1)] === CELL_FLUID;
            const topFluid = j < ny && this.cellType[this.idx(i, j)] === CELL_FLUID;
            if (botFluid && !topFluid) {
              const pD = this.p[this.idx(i, j - 1)];
              this.v[vid] -= dt * (0 - pD) * invDy;
            } else if (topFluid && !botFluid) {
              const pU = this.p[this.idx(i, j)];
              this.v[vid] -= dt * (pU - 0) * invDy;
            }
          }
        }
      }

      this.applyVelocityBC();

      // -----------------------------------------------------------------------
      // 5. Thermal Energy Transport (RK2 Advection + Implicit Thermal Diffusion)
      // -----------------------------------------------------------------------
      const TinletK = 298.15; // 25°C MFC gas supply
      const isBottomHeat = g.heatingSide === 'bottom';
      const TtopBoundK = Math.max(293.15, Twin); // Top water-cooled reflector/quench lid (Vulcan) or upper quartz window (Radiance)
      const TbotBoundK = isBottomHeat
        ? (Twin + 0.16 * Math.max(0, Tw - Twin)) // Warmed lower quartz window above bottom honeycomb lamphead (Vulcan)
        : Math.max(293.15, Twin - 5.0);          // Water-cooled bottom reflector plate (Radiance)
      const TwallK = Twin + 15.0;

      for (let j = 0; j < ny; j++) {
        const y = (j + 0.5) * dy;
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== CELL_FLUID) {
            this.TTmp[id] = this.T[id];
            continue;
          }
          const x = (i + 0.5) * dx;
          const u0 = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
          const v0 = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);
          const xm = x - 0.5 * dt * u0;
          const ym = y - 0.5 * dt * v0;
          const um = this.sampleU(xm, ym);
          const vm = this.sampleV(xm, ym);
          const xs = x - dt * um;
          const ys = y - dt * vm;

          const topFaceT = this.vFlag[this.vIdx(i, j + 1)];
          const topInlet = topFaceT === FACE_INLET_TOP || topFaceT === FACE_INLET_HE_QUENCH || topFaceT === FACE_INLET_WINDOW_PURGE;
          const botFaceT = this.vFlag[this.vIdx(i, j)];
          const botInlet = botFaceT === FACE_INLET_TOP || botFaceT === FACE_INLET_PURGE;
          const leftFaceT = this.uFlag[this.uIdx(i, j)];
          const leftInlet = leftFaceT === FACE_INLET_TOP || leftFaceT === FACE_INLET_PURGE;
          const rightFaceT = this.uFlag[this.uIdx(i + 1, j)];
          const rightInlet = rightFaceT === FACE_INLET_TOP || rightFaceT === FACE_INLET_PURGE;
          if ((topInlet && ys > (j + 1) * dy) ||
              (botInlet && ys < j * dy) ||
              (leftInlet && xs < i * dx) ||
              (rightInlet && xs > (i + 1) * dx)) {
            this.TTmp[id] = TinletK;
          } else {
            this.TTmp[id] = this.sampleCell(this.T, xs, ys);
          }
        }
      }

      this.T.set(this.TTmp);
      const aTx = alpha * dt * invDx2;
      const aTy = alpha * dt * invDy2;
      const tIters = 12;

      for (let iter = 0; iter < tIters; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 0; j < ny; j++) {
            const iStart = (j + color) & 1;
            for (let i = iStart; i < nx; i += 2) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== CELL_FLUID) continue;

              let sum = this.TTmp[id];
              let denom = 1.0;

              // Left neighbor
              const flLT = this.uFlag[this.uIdx(i, j)];
              if (flLT === FACE_INLET_TOP || flLT === FACE_INLET_PURGE) {
                sum += aTx * TinletK;
                denom += aTx;
              } else if (flLT === FACE_OUTLET_TOP || flLT === FACE_OUTLET_PURGE) {
                // Zero-gradient outflow
              } else if (i > 0) {
                sum += aTx * this.T[id - 1];
                denom += aTx;
              } else {
                sum += aTx * TwallK;
                denom += aTx;
              }

              // Right neighbor
              const flRT = this.uFlag[this.uIdx(i + 1, j)];
              if (flRT === FACE_INLET_TOP || flRT === FACE_INLET_PURGE) {
                sum += aTx * TinletK;
                denom += aTx;
              } else if (flRT === FACE_OUTLET_TOP || flRT === FACE_OUTLET_PURGE) {
                // Zero-gradient outflow
              } else if (i < nx - 1) {
                sum += aTx * this.T[id + 1];
                denom += aTx;
              } else {
                sum += aTx * TwallK;
                denom += aTx;
              }

              // Bottom neighbor (Lower Quartz Window on Vulcan / Reflector Plate on Radiance / Slit Valve Floor Gas Insert)
              if (this.vFlag[this.vIdx(i, j)] === FACE_INLET_TOP) {
                sum += aTy * TinletK;
                denom += aTy;
              } else if (j > 0) {
                sum += aTy * this.T[id - nx];
                denom += aTy;
              } else {
                const fl = this.vFlag[this.vIdx(i, 0)];
                if (fl === FACE_INLET_PURGE) {
                  sum += aTy * TinletK;
                  denom += aTy;
                } else if (fl !== FACE_OUTLET_TOP && fl !== FACE_OUTLET_PURGE) {
                  sum += aTy * TbotBoundK;
                  denom += aTy;
                }
              }

              // Top neighbor (Water-cooled Upper Reflector Lid / Vulcan He Quench Ports / DSA Window Inlet & Perimeter Exhaust / Quartz Window / Ceiling Gas Insert)
              const topFlagT = this.vFlag[this.vIdx(i, j + 1)];
              if (topFlagT === FACE_INLET_TOP || topFlagT === FACE_INLET_HE_QUENCH || topFlagT === FACE_INLET_WINDOW_PURGE) {
                sum += aTy * TinletK;
                denom += aTy;
              } else if (topFlagT === FACE_OUTLET_TOP || topFlagT === FACE_OUTLET_PURGE) {
                // Zero-gradient outflow at top peripheral exhaust
              } else if (j < ny - 1) {
                sum += aTy * this.T[id + nx];
                denom += aTy;
              } else {
                sum += aTy * TtopBoundK;
                denom += aTy;
              }

              this.T[id] = sum / denom;
            }
          }
        }
      }
      this.applyScalarBC();

      // -----------------------------------------------------------------------
      // 6. O2 Species Concentration Transport (ppm) + Local Residence Age (s)
      // -----------------------------------------------------------------------
      const o2InTop = p.o2SetPpm;
      const o2InPurge = 0.05; // Ultra-pure N2 purge

      for (let j = 0; j < ny; j++) {
        const y = (j + 0.5) * dy;
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== CELL_FLUID) {
            this.O2Tmp[id] = 0;
            this.ageTmp[id] = 0;
            continue;
          }
          const x = (i + 0.5) * dx;
          const u0 = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
          const v0 = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);
          const xm = x - 0.5 * dt * u0;
          const ym = y - 0.5 * dt * v0;
          const um = this.sampleU(xm, ym);
          const vm = this.sampleV(xm, ym);
          const xs = x - dt * um;
          const ys = y - dt * vm;

          const topFaceO2 = this.vFlag[this.vIdx(i, j + 1)];
          const topInlet = topFaceO2 === FACE_INLET_TOP;
          const topHeInlet = topFaceO2 === FACE_INLET_HE_QUENCH || topFaceO2 === FACE_INLET_WINDOW_PURGE;
          const botFaceO2 = this.vFlag[this.vIdx(i, j)];
          const botInlet = botFaceO2 === FACE_INLET_TOP;
          const botPurgeInlet = botFaceO2 === FACE_INLET_PURGE;
          const leftFaceO2 = this.uFlag[this.uIdx(i, j)];
          const rightFaceO2 = this.uFlag[this.uIdx(i + 1, j)];
          if ((topHeInlet && ys > (j + 1) * dy) || (botPurgeInlet && ys < j * dy)) {
            this.O2Tmp[id] = o2InPurge;
            this.ageTmp[id] = 0;
          } else if ((topInlet && ys > (j + 1) * dy) ||
              (botInlet && ys < j * dy) ||
              (leftFaceO2 === FACE_INLET_TOP && xs < i * dx) ||
              (rightFaceO2 === FACE_INLET_TOP && xs > (i + 1) * dx)) {
            this.O2Tmp[id] = o2InTop;
            this.ageTmp[id] = 0;
          } else {
            this.O2Tmp[id] = Math.max(0, this.sampleCell(this.O2, xs, ys, this.O2[id]));
            this.ageTmp[id] = Math.max(0, this.sampleCell(this.age, xs, ys, this.age[id]) + dt);
          }
        }
      }

      // Fault 4: O2 Micro-Leak source term at left Slit Valve / O-ring seal (0..500 ppm equivalent)
      const o2LeakPpm = Math.max(0, Math.min(500, p.o2LeakPpm || 0));
      if (o2LeakPpm > 0.01 && this.o2LeakCells && this.o2LeakCells.length > 0 && this.o2LeakAreaM2 > 1e-12) {
        const sO2Leak = (o2LeakPpm * Math.max(1e-6, this.fluxTop2D || 0.01)) / this.o2LeakAreaM2;
        const dO2 = dt * sO2Leak;
        for (let lk = 0; lk < this.o2LeakCells.length; lk++) {
          const lid = this.o2LeakCells[lk];
          this.O2Tmp[lid] = Math.min(210000, this.O2Tmp[lid] + dO2);
        }
      }

      // Implicit binary diffusion for O2 and residence age (zero-flux at walls, Dirichlet at inlets)
      this.O2.set(this.O2Tmp);
      this.age.set(this.ageTmp);
      const aDx = D_o2 * dt * invDx2;
      const aDy = D_o2 * dt * invDy2;
      const sIters = 8;

      for (let iter = 0; iter < sIters; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 0; j < ny; j++) {
            const iStart = (j + color) & 1;
            for (let i = iStart; i < nx; i += 2) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== CELL_FLUID) continue;

              let sumO = this.O2Tmp[id];
              let sumA = this.ageTmp[id];
              let denom = 1.0;

              // Left
              const flLD = this.uFlag[this.uIdx(i, j)];
              if (flLD === FACE_INLET_TOP) {
                sumO += aDx * o2InTop;
                denom += aDx;
              } else if (flLD === FACE_INLET_PURGE) {
                sumO += aDx * o2InPurge;
                denom += aDx;
              } else if (i > 0 && this.cellType[id - 1] === CELL_FLUID) {
                sumO += aDx * this.O2[id - 1];
                sumA += aDx * this.age[id - 1];
                denom += aDx;
              }

              // Right
              const flRD = this.uFlag[this.uIdx(i + 1, j)];
              if (flRD === FACE_INLET_TOP) {
                sumO += aDx * o2InTop;
                denom += aDx;
              } else if (flRD === FACE_INLET_PURGE) {
                sumO += aDx * o2InPurge;
                denom += aDx;
              } else if (i < nx - 1 && this.cellType[id + 1] === CELL_FLUID) {
                sumO += aDx * this.O2[id + 1];
                sumA += aDx * this.age[id + 1];
                denom += aDx;
              }

              // Bottom
              const botFlagD = this.vFlag[this.vIdx(i, j)];
              if (botFlagD === FACE_INLET_TOP) {
                sumO += aDy * o2InTop;
                denom += aDy;
              } else if (botFlagD === FACE_INLET_PURGE) {
                sumO += aDy * o2InPurge;
                denom += aDy;
              } else if (j > 0 && this.cellType[id - nx] === CELL_FLUID) {
                sumO += aDy * this.O2[id - nx];
                sumA += aDy * this.age[id - nx];
                denom += aDy;
              }

              // Top
              const topFlagD = this.vFlag[this.vIdx(i, j + 1)];
              if (topFlagD === FACE_INLET_TOP) {
                sumO += aDy * o2InTop;
                denom += aDy;
              } else if (topFlagD === FACE_INLET_HE_QUENCH || topFlagD === FACE_INLET_WINDOW_PURGE) {
                sumO += aDy * o2InPurge;
                denom += aDy;
              } else if (j < ny - 1 && this.cellType[id + nx] === CELL_FLUID) {
                sumO += aDy * this.O2[id + nx];
                sumA += aDy * this.age[id + nx];
                denom += aDy;
              }

              this.O2[id] = Math.max(0, sumO / denom);
              this.age[id] = Math.min(300, Math.max(0, sumA / denom));
            }
          }
        }
      }

      this.simTime += dt;
      this.stepCount++;

      // Fault 5: Dynamic Chamber Pressure Integration when PCV is Stuck (dP/dt = (Q_in - S_eff(u_stuck) * P) / V_eff)
      // Uses exact exponential relaxation toward P_eq = Q_in / S_eff (unconditionally stable for any dt)
      if (p.pcvStuckEnabled) {
        const chNow = this.getChamber();
        const TpcvK = 325.0;
        const slmTot = this.totalExhaustSlm || this.totalTopSlm || p.carrierFlowSlm;
        const qInTorrLps = (slmTot / 60.0) * C.STD_PRESS_TORR * (TpcvK / C.STD_TEMP_K);
        const sPump = chNow.pumpSpeedLps || 220;
        const cMax = chNow.valveCmaxLps || 450;
        const kValve = 4.6;
        const uStuck = Math.max(0.05, Math.min(1.0, (p.pcvStuckOpenPct || 50) / 100.0));
        const fcStuck = (Math.exp(kValve * uStuck) - 1.0) / (Math.exp(kValve) - 1.0);
        const cValve = Math.max(1e-4, cMax * fcStuck);
        const sEff = (sPump * cValve) / (sPump + cValve);
        const vEffL = this.chamberGasVolumeL || 12.0; // 工程可調參數：腔體等效儲氣體積 V_eff [L]
        const pEq = qInTorrLps / Math.max(1e-5, sEff);
        const decay = Math.exp((-dt * sEff) / Math.max(0.5, vEffL));
        const pNext = pEq + (this.actualPressureTorr - pEq) * decay;
        const pFloor = chNow.isAtmospheric ? (this.atmExhaustFloorTorr || 600.0) : 0.5;
        const pCeil = this.chamberReliefMaxTorr || 950.0;
        this.actualPressureTorr = Math.max(pFloor, Math.min(pCeil, pNext));
        this.updateBoundaryVelocities();
        this.applyVelocityBC();
      } else {
        this.actualPressureTorr = p.pressureTorr;
      }

      // Refresh gas properties periodically with true volume-averaged chamber temperature (including Vulcan 2-hole He gap enrichment!)
      const effPNow = this.getEffectivePressureTorr();
      this.TmeanRef = TrefUpper;
      this.gasProps = C.computeGasMixtureProperties
        ? C.computeGasMixtureProperties(p.gasId, effPNow, TrefUpper, this.heMoleFrac || 0, this.heGapFrac || 0)
        : C.computeGasProperties(p.gasId, effPNow, TrefUpper);

      // Extract convective heat flux and advance coupled thermal model
      // (Veeco LSA101® advances LSAThermalModel; SCREEN LA-3000-F advances FLAThermalModel; Mattson Helios® XP advances HeliosThermalModel;
      //  Producer Pyra advances PyraThermalModel; Astra DSA advances DSAThermalModel; Vulcan/Radiance advance 7-zone RTPThermalModel)
      if (g.isVeecoLsa) {
        if (this.lsaThermalModel) {
          this.lsaState = this.lsaThermalModel.step(dt);
        }
        const TroomK = 298.15;
        for (let j = g.jStageTop + 1; j < ny; j++) {
          const idL = this.idx(g.iChamL, j);
          if (this.cellType[idL] === CELL_FLUID && this.u[this.uIdx(g.iChamL, j)] > 0) {
            this.T[idL] = 0.7 * this.T[idL] + 0.3 * TroomK;
          }
          const idR = this.idx(nx - 1, j);
          if (this.cellType[idR] === CELL_FLUID && this.u[this.uIdx(nx, j)] < 0) {
            this.T[idR] = 0.7 * this.T[idR] + 0.3 * TroomK;
          }
        }
        this.applyScalarBC();
      } else if (g.isScreenFla) {
        if (this.flaThermalModel) {
          this.flaState = this.liftArmRaised ? this.flaThermalModel.getState() : this.flaThermalModel.step(dt);
          if (this.liftArmRaised && this.flaState) {
            this.flaState = Object.assign({}, this.flaState, { flashIntensity: 0, phaseId: 'preheat' });
          }
        }
        this.applyScalarBC();
      } else if (g.isMattsonHelios) {
        if (this.heliosThermalModel) {
          const radialFlux = this.computeHeliosRadialConvectiveFlux();
          this.heliosState = this.heliosThermalModel.step(dt, {
            radialConvFluxWm2: radialFlux,
            gasTempC: Math.max(25, TrefUpper - 273.15),
            reflectorTempC: p.windowTempC,
            pressureTorr: effPNow,
            o2Ppm: this.metrics && Number.isFinite(this.metrics.o2MeanPpm) ? this.metrics.o2MeanPpm : p.o2SetPpm,
            rpm: p.rpm
          });
        }
        this.applyScalarBC();
      } else if (g.isPyraAnneal) {
        if (this.pyraThermalModel) {
          const radialFlux = this.computePyraRadialConvectiveFlux();
          this.pyraState = this.pyraThermalModel.step(dt, {
            radialConvFluxWm2: radialFlux,
            gasTempC: Math.max(25, TrefUpper - 273.15),
            showerheadTempC: p.windowTempC,
            chuckVacClamped: !this.liftPinsRaised
          });
        }
        this.applyScalarBC();
      } else if (g.isLaserDsa) {
        if (this.dsaThermalModel) {
          this.dsaState = this.dsaThermalModel.step(dt);
        }
        this.applyScalarBC();
      } else {
        this.computeZoneConvectiveFlux();
        if (this.thermalModel) {
          this.thermalState = this.thermalModel.step(dt, {
            zoneFluxWm2: this.zoneConvFluxWm2,
            ringFluxWm2: this.ringConvFluxWm2,
            envTempC: p.windowTempC
          });
          this.waferTempProfileC = this.thermalState.T_trueC.slice();
          this.applyScalarBC();
        }
      }

      this.computeDerivedAndMetrics();
      this.recordHistory(false);
    }

    /**
     * Compute vorticity, speed magnitude, dimensionless numbers (Re, Gr, Ra, Ri, Kn, Pe),
     * wafer radial boundary-layer profiles, uniformity WIWNU%, PCV valve opening %, etc.
     */
    computeDerivedAndMetrics() {
      const nx = this.nx;
      const ny = this.ny;
      const dx = this.dx;
      const dy = this.dy;
      const g = this.geom;
      const p = this.params;
      const ch = this.getChamber();
      const props = this.gasProps;

      let maxSpeed = 0;
      let maxSwirlSpeed = 0;
      let minP = Infinity;
      let maxP = -Infinity;
      let maxVort = 0;
      let maxAge = 0;
      let upperO2Sum = 0;
      let upperO2Max = 0;
      let upperFluidCnt = 0;
      let upperPSum = 0;
      let upperPCnt = 0;
      let lowerPSum = 0;
      let lowerPCnt = 0;
      let lowerO2Sum = 0;
      let lowerO2Cnt = 0;
      let maxDiv = 0;

      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== CELL_FLUID) {
            this.speed[id] = 0;
            this.vort[id] = 0;
            continue;
          }
          const uc = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
          const vc = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);
          const sp = Math.hypot(uc, vc);
          this.speed[id] = sp;
          if (sp > maxSpeed) maxSpeed = sp;

          const aw = Math.abs(this.w[id]);
          if (aw > maxSwirlSpeed) maxSwirlSpeed = aw;

          // Vorticity dv/dx - du/dy
          let dvdx = 0;
          if (i > 0 && i < nx - 1) {
            const vL = 0.5 * (this.v[this.vIdx(i - 1, j)] + this.v[this.vIdx(i - 1, j + 1)]);
            const vR = 0.5 * (this.v[this.vIdx(i + 1, j)] + this.v[this.vIdx(i + 1, j + 1)]);
            dvdx = (vR - vL) / (2 * dx);
          }
          let dudy = 0;
          if (j > 0 && j < ny - 1) {
            const uD = 0.5 * (this.u[this.uIdx(i, j - 1)] + this.u[this.uIdx(i + 1, j - 1)]);
            const uU = 0.5 * (this.u[this.uIdx(i, j + 1)] + this.u[this.uIdx(i + 1, j + 1)]);
            dudy = (uU - uD) / (2 * dy);
          }
          const w = dvdx - dudy;
          this.vort[id] = w;
          if (Math.abs(w) > maxVort) maxVort = Math.abs(w);

          const pPa = this.p[id] * props.rho;
          if (pPa < minP) minP = pPa;
          if (pPa > maxP) maxP = pPa;

          if (this.age[id] > maxAge) maxAge = this.age[id];

          const dCheck = Math.abs(
            (this.u[this.uIdx(i + 1, j)] - this.u[this.uIdx(i, j)]) / dx +
            (this.v[this.vIdx(i, j + 1)] - this.v[this.vIdx(i, j)]) / dy
          );
          if (dCheck > maxDiv) maxDiv = dCheck;

          if (j > g.jWaferTop) {
            upperO2Sum += this.O2[id];
            if (this.O2[id] > upperO2Max) upperO2Max = this.O2[id];
            upperFluidCnt++;
            if (i >= g.iChamL) {
              upperPSum += pPa;
              upperPCnt++;
            }
          } else if (i >= g.iChamL) {
            // 下腔保護區平均壓力量測區域（與旋轉間隙通聯之下腔／轉子井流體）：
            //   - Vulcan：Support Ring 下方整體下腔與轉子井（j < jSupportRingBot）
            //   - Radiance：轉子蓋環下方且位於支撐筒外側之轉子井區（j < jRcBot 且 i < iCylOutL || i > iCylOutR）
            const inLowerProtZone = g.isNestedBackside
              ? (j < g.jSupportRingBot)
              : (j < g.jRcBot && (i < g.iCylOutL || i > g.iCylOutR));
            if (inLowerProtZone) {
              lowerPSum += pPa;
              lowerPCnt++;
              lowerO2Sum += this.O2[id];
              lowerO2Cnt++;
            }
          }
        }
      }

      // Characteristic upper-gap geometry & temperature reference needed for boundary-layer uniformity physics
      const waferMeanTempC = this.getEffectiveWaferMeanK() - 273.15;
      const mwbcCoverTempC = Math.min(400, p.windowTempC + 0.17 * Math.max(0, waferMeanTempC - p.windowTempC));
      const Hgap = (g.isNestedBackside && g.hasMwbc)
        ? Math.max(0.012, (ch.upperGapMm - (ch.mwbcCoverThickMm || 2.25)) * 1e-3)
        : (ch.upperGapMm * 1e-3);
      const Hinlet = Math.max(1, g.jInletTop - g.jInletBot + 1) * dy;
      const topSurfTempC = (g.isNestedBackside && g.hasMwbc) ? mwbcCoverTempC : p.windowTempC;
      const dT = Math.abs(waferMeanTempC - topSurfTempC);
      const Tref = Math.max(300, this.TmeanRef);
      const omega = (2 * Math.PI * Math.max(0, p.rpm || 0)) / 60.0;
      const Rw = (ch.waferDiaMm * 0.5) * 1e-3;

      // Extract Wafer Surface Boundary-Layer Radial Profile (at ~2 mm above wafer top)
      const jProbe = Math.min(ny - 2, g.jWaferTop + Math.max(2, Math.round(2e-3 / dy)));
      const jProbe2 = Math.min(ny - 2, g.jWaferTop + 1);
      const profile = [];
      let qFluxSum = 0;
      let qFluxSqSum = 0;
      let swirlProbeSum = 0;
      let shearThetaSum = 0;

      const xProfileCenter = (g.isPyraAnneal && g.twinSites && g.twinSites.A)
        ? g.twinSites.A.xCenter
        : this.xCenter;

      for (let i = g.iWaferL; i <= g.iWaferR; i++) {
        const id1 = this.idx(i, jProbe2);
        const id2 = this.idx(i, jProbe);
        const rM = (i + 0.5) * dx - xProfileCenter;
        const rMm = rM * 1000;
        const vel = this.speed[id2];
        const uWallNear = 0.5 * (this.u[this.uIdx(i, jProbe2)] + this.u[this.uIdx(i + 1, jProbe2)]);
        const wNear1 = this.w[id1];
        const wNear2 = this.w[id2];
        const wWall = omega * Math.abs(rM);
        // 晶圓近壁切向剪率 gamma_theta = |du_theta / dy|_wall (1/s) 與橫流剪率 gamma_xy (1/s)
        const gammaTheta = Math.abs(wWall - wNear1) / (0.5 * dy);
        const gammaXy = Math.abs(uWallNear) / (0.5 * dy);
        const tempC = this.T[id2] - 273.15;
        const o2 = this.O2[id1];
        const TwCol = this.getWaferTempKAtCol(i);
        // Convective wall heat flux q'' = k * (T_wafer(r) - T_near) / (0.5 * dy) (W/m^2)
        const qFlux = props.k * Math.max(0, TwCol - this.T[id1]) / (0.5 * dy);
        qFluxSum += qFlux;
        qFluxSqSum += qFlux * qFlux;
        swirlProbeSum += Math.abs(wNear2);
        shearThetaSum += gammaTheta;
        profile.push({ rMm, rM, vel, wVel: wNear2, wNear1, gammaTheta, gammaXy, tempC, waferTempC: TwCol - 273.15, o2, qFlux });
      }

      const nProf = Math.max(1, profile.length);
      const qMean = qFluxSum / nProf;
      const qVarStatic = Math.max(0, qFluxSqSum / nProf - qMean * qMean);
      const wiwnuStaticPct = qMean > 1e-3 ? (Math.sqrt(qVarStatic) / qMean) * 100 : 0;
      const meanWaferSwirl = swirlProbeSum / nProf;
      const meanTangentialShear = shearThetaSum / nProf;

      // =========================================================================
      // 物理基準旋轉均勻性指標（取代舊版無物理依據之經驗式 rpm / (rpm + 35)）：
      //   物理意義：晶圓在非對稱橫向流場（+r 與 -r 熱通量不同）中旋轉時，
      //   周向不對稱熱通量分量之平滑程度由三個真實物理機制共同決定：
      //     (1) 邊界層實測切向流／橫流速度比 S_swirl(r) = |u_theta| / (|V_xy| + nu / H_gap)
      //     (2) 晶圓壁面切向剪率／橫流剪率比 Gamma_theta(r) = gamma_theta / (gamma_xy + nu / H_gap^2)
      //     (3) 晶圓熱容慣性對流體旋轉頻率之一階諧波衰減：omega_fluid(r) * tau_th_wafer，
      //         其中 omega_fluid(r) = |u_theta(r, y_1)| / max(|r|, r_min) 取自真實求解之 w 場，
      //         tau_th_wafer = (rho_Si * cp_Si * t_Si) / h_eff 為 300mm 矽晶圓表面熱響應時間常數。
      //   綜合無因次旋轉均化數 Omega_rot(r) 經一階諧波衰減公式：
      //     alpha_avg(r) = 1 - 1 / sqrt(1 + Omega_rot(r)^2)
      //   將非對稱分量平滑至周向平均 q_sym(r) = 0.5*(q(+r)+q(-r))，同時完整保留真實徑向（中心至邊緣）差異。
      //   當 rpm = 0 時 w = 0、gamma_theta = 0 => Omega_rot = 0 => alpha_avg = 0（嚴格退化為靜止分佈）。
      // =========================================================================
      const rhoCpSi = 1.63e6; // 工程可調參數：高溫矽晶圓體積熱容 rho_Si * cp_Si [J/(m^3·K)]
      const tWaferSi = 7.75e-4; // 工程可調參數：標準 300mm 矽晶圓厚度 [m]
      const epsEffEst = (this.thermalModel && typeof this.thermalModel.waferEmissivity === 'number')
        ? this.thermalModel.waferEmissivity
        : 0.65; // 工程可調參數：矽晶圓輻射放射率估計值
      const TwMeanK = Math.max(300, waferMeanTempC + 273.15);
      const hConvMean = qMean / Math.max(20.0, dT);
      const hRadLin = 4.0 * epsEffEst * 5.670374e-8 * Math.pow(TwMeanK, 3);
      const hEffWafer = Math.max(15.0, hConvMean + hRadLin);
      const tauThWafer = (rhoCpSi * tWaferSi) / hEffWafer; // 矽晶圓表面熱慣性時間常數 [s]
      const cShearMix = 0.50; // 工程可調參數：壁面切向剪率對周向混合貢獻權重
      const cThermalAvg = 0.25; // 工程可調參數：晶圓熱慣性諧波平滑係數
      const rMinRot = Math.max(0.01, 4.0 * dx); // 工程可調參數：近軸心角速度平滑半徑 [m]
      const velFloor = Math.max(0.02, props.nu / Math.max(0.01, Hgap));
      const shearFloor = Math.max(1.0, props.nu / Math.max(1e-4, Hgap * Hgap));

      let qRotVarSum = 0;
      for (let k = 0; k < nProf; k++) {
        const pt = profile[k];
        const mirror = nProf - 1 - k;
        const qSym = 0.5 * (pt.qFlux + profile[mirror].qFlux);

        const sSwirl = Math.abs(pt.wVel) / (pt.vel + velFloor);
        const sShear = pt.gammaTheta / (pt.gammaXy + shearFloor);
        const omegaFluidLocal = Math.abs(pt.wNear1) / Math.max(Math.abs(pt.rM), rMinRot);
        const omegaThermal = omegaFluidLocal * tauThWafer;
        const omegaRotEff = Math.hypot(sSwirl, cShearMix * sShear, cThermalAvg * omegaThermal);
        const rotAvgWeight = omegaRotEff > 1e-6 ? (1.0 - 1.0 / Math.sqrt(1.0 + omegaRotEff * omegaRotEff)) : 0.0;

        const qEff = pt.qFlux * (1.0 - rotAvgWeight) + qSym * rotAvgWeight;
        pt.qFluxEff = qEff;
        pt.rotAvgWeight = rotAvgWeight;
        const d = qEff - qMean;
        qRotVarSum += d * d;
      }
      const wiwnuPct = qMean > 1e-3 ? (Math.sqrt(qRotVarSum / nProf) / qMean) * 100 : 0;

      // 上下腔平均壓差與防倒灌狀態（Pa）：
      //   定義：deltaP_upperLowerPa = P_lower_avg - P_upper_avg
      //   下腔相對上腔為正 (> 0) 時代表下腔保護區壓力較高，氣體由下往上經旋轉間隙外逸、有利阻止上腔製程氣體／O2 倒灌；
      //   為零或負 (<= 0) 時代表缺乏正向壓差屏障，上腔製程氣體／O2 可能倒灌至下方轉子／下石英窗區。
      const upperMeanPPa = upperPCnt > 0 ? (upperPSum / upperPCnt) : 0;
      const lowerMeanPPa = lowerPCnt > 0 ? (lowerPSum / lowerPCnt) : 0;
      const deltaP_upperLowerPa = (lowerPCnt > 0 && upperPCnt > 0) ? (lowerMeanPPa - upperMeanPPa) : 0;
      const lowerO2MeanPpm = lowerO2Cnt > 0 ? (lowerO2Sum / lowerO2Cnt) : 0;
      const backstreamDpThreshPa = 0.01; // 工程可調參數：正壓防倒灌判定壓差門檻 (Pa)
      const activeLowerPurgeSlm = this.lowerPurgeSlm || 0;
      let backstreamStatus = '可能倒灌';
      let backstreamLevel = 'alert'; // good | warn | alert
      if (deltaP_upperLowerPa >= backstreamDpThreshPa && activeLowerPurgeSlm > 0.05) {
        backstreamStatus = '正壓防護中';
        backstreamLevel = 'good';
      } else if (deltaP_upperLowerPa > 0 && activeLowerPurgeSlm > 0.05) {
        backstreamStatus = '弱正壓 (臨界)';
        backstreamLevel = 'warn';
      }

      // Characteristic Dimensionless Numbers (using effective upper gap H_gap & inlet slit H_inlet)
      const Re = (this.uBulkRef * Hgap) / Math.max(1e-12, props.nu);
      // Effective jet Reynolds number reflects Gas Insert orifice constriction (higher u_jet through smaller holes!)
      const hasInsert = p.insertType && p.insertType !== 'none';
      const dJetChar = hasInsert ? ((p.insertHoleDiaMm || 1.0) * 1e-3) : Hinlet;
      const uJetChar = hasInsert ? Math.min(this.uInletAvg * 4.5, this.uJetPhysical || this.uInletAvg) : this.uInletAvg;
      const ReJet = Math.max(
        (this.uInletAvg * Hinlet) / Math.max(1e-12, props.nu),
        (uJetChar * dJetChar) / Math.max(1e-12, props.nu)
      );
      const ReRot = (omega * Rw * Rw) / Math.max(1e-12, props.nu);
      const Gr = (C.GRAVITY * (dT / Tref) * Math.pow(Hgap, 3)) / Math.max(1e-16, props.nu * props.nu);
      const Ra = Gr * props.Pr;
      const Ri = Gr / Math.max(1e-4, Re * Re);
      const Pe = Re * props.Pr;
      const Kn = props.meanFreePath / Hgap;

      // Residence time & theoretical 99.97% purge estimate (20,000 -> 5 ppm is ln(4000) ~ 8.3 tau for CSTR, ~2.8-4 tau for laminar plug flow)
      const tauUpper = g.upperVolumeM3 / Math.max(1e-9, this.qTopAct);
      // Mixing factor increases when buoyancy rolls trap gas (Ri > 5)
      const mixingFactor = Ri > 10 ? 6.5 : (Ri > 1 ? 4.5 : 3.2);
      const estPurge5ppmSec = tauUpper * mixingFactor;

      // PCV (Pressure Control Valve 84) realistic MKS/VAT equal-percentage butterfly throttle model:
      // 1. Exhaust gas cools down in water-cooled exhaust manifold to ~325 K before reaching PCV
      const TpcvK = 325.0;
      const effPressureTorr = this.getEffectivePressureTorr();
      const slmTotal = this.totalExhaustSlm || this.totalTopSlm || p.carrierFlowSlm;
      const qPcvLps = (slmTotal / 60.0) * (C.STD_PRESS_TORR / Math.max(0.5, effPressureTorr)) * (TpcvK / C.STD_TEMP_K);
      // 2. Series conductance: 1/S_eff = 1/S_pump + 1/C_valve(theta)
      const sPump = ch.pumpSpeedLps || 220;
      const cMax = ch.valveCmaxLps || 450;
      const maxSysLps = (sPump * cMax) / (sPump + cMax);

      const kValve = 4.6; // Equal-percentage butterfly curve steepness (VAT 612 / MKS 253B)
      const ekMinus1 = Math.exp(kValve) - 1.0;

      let pcvOpenPct;
      let qTotalLps;
      let pumpOverloaded;
      const pressureDriftTorr = effPressureTorr - p.pressureTorr;
      let pcvAlarm = false;
      let pcvAlarmText = '';

      if (p.pcvStuckEnabled) {
        pcvOpenPct = Math.max(5.0, Math.min(100.0, p.pcvStuckOpenPct || 50.0));
        const uStuck = pcvOpenPct / 100.0;
        const fcStuck = (Math.exp(kValve * uStuck) - 1.0) / ekMinus1;
        const cStuck = Math.max(1e-4, cMax * fcStuck);
        const sEffStuck = (sPump * cStuck) / (sPump + cStuck);
        qTotalLps = sEffStuck;
        pcvAlarm = true;
        if (pressureDriftTorr > 1.5) pcvAlarmText = 'PCV 卡滯 · 高壓飄移';
        else if (pressureDriftTorr < -1.5) pcvAlarmText = 'PCV 卡滯 · 低壓飄移';
        else pcvAlarmText = 'PCV 卡滯鎖定';
        pumpOverloaded = Math.abs(pressureDriftTorr) > 2.0 || (pcvOpenPct >= 99 && qPcvLps >= maxSysLps * 0.99);
      } else {
        pumpOverloaded = qPcvLps >= maxSysLps * 0.99;
        let uOpen = 1.0;
        if (!pumpOverloaded) {
          const cReq = (qPcvLps * sPump) / Math.max(1e-6, sPump - qPcvLps);
          const fc = Math.max(0, Math.min(1, cReq / cMax));
          uOpen = Math.log(1.0 + fc * ekMinus1) / kValve;
        }
        pcvOpenPct = Math.min(100, Math.max(2.0, uOpen * 100));
        qTotalLps = qPcvLps;
      }
      const pcvAngleDeg = (pcvOpenPct / 100) * 90.0;
      const maxPumpLps = maxSysLps < 10 ? +maxSysLps.toFixed(1) : Math.round(maxSysLps);

      // Flow Regime Classification (accounts for bulk Re, inlet jet shear Re_jet, rotating-disk Re_rot, buoyancy Ra/Ri)
      let regime = '強制對流層流';
      let regimeEn = 'Forced Laminar Cross-Flow';
      let regimeLevel = 'good'; // good | warn | alert
      if (g.isVeecoLsa) {
        regime = '開放常壓自然對流＋掃描帶動';
        regimeEn = 'Open ATM Buoyancy + Stage Entrainment';
        regimeLevel = 'good';
        pcvOpenPct = 0;
        pumpOverloaded = false;
        pcvAlarm = false;
        pcvAlarmText = '';
      } else if (Kn > 0.01) {
        regime = '滑移流區 (極低壓)';
        regimeEn = 'Slip-Flow Regime (Kn > 0.01)';
        regimeLevel = 'warn';
      } else if (Ra > 1708 && Ri > 10 && ReRot > 8000) {
        regime = '浮力＋旋轉混合擾流';
        regimeEn = 'Buoyancy + Rotational Eddies';
        regimeLevel = 'alert';
      } else if (Ra > 1708 && Ri > 10) {
        regime = '浮力對流擾流';
        regimeEn = 'Buoyancy-Dominated Rolls';
        regimeLevel = 'alert';
      } else if (ReRot > 10000 || ReJet > 140) {
        regime = '剪力／旋轉渦流擾動';
        regimeEn = 'Shear / Rotational Eddies';
        regimeLevel = 'alert';
      } else if (Ra > 1708 && Ri > 1.0) {
        regime = '混合對流區';
        regimeEn = 'Mixed Convection';
        regimeLevel = 'warn';
      } else if (Re > 150 || ReJet > 65 || ReRot > 3500) {
        regime = '微擾過渡流 (局部渦流)';
        regimeEn = 'Transitional / Local Eddies';
        regimeLevel = 'warn';
      }

      this.metrics = {
        Re,
        ReJet,
        ReRot,
        Gr,
        Ra,
        Ri,
        Pe,
        Kn,
        Pr: props.Pr,
        rho: props.rho,
        mu: props.mu,
        nu: props.nu,
        k: props.k,
        uBulk: this.uBulkRef,
        uInlet: this.uInletAvg,
        uJetHole: this.uJetPhysical || this.uInletAvg,
        insertDeltaPPa: this.insertDeltaPPa || 0,
        insertChoked: !!this.insertChoked,
        insertManifold: this.insertManifold || null,
        maxSpeed,
        maxSwirlSpeed,
        meanWaferSwirl,
        meanTangentialShear,
        deltaPPa: isFinite(maxP - minP) ? (maxP - minP) : 0,
        minPPa: isFinite(minP) ? minP : 0,
        maxPPa: isFinite(maxP) ? maxP : 0,
        lowerPurgeSlm: activeLowerPurgeSlm,
        upperMeanPPa,
        lowerMeanPPa,
        deltaP_upperLowerPa,
        lowerO2MeanPpm,
        backstreamStatus,
        backstreamLevel,
        maxVort,
        maxAge,
        tauUpper,
        estPurge5ppmSec,
        o2MeanPpm: upperFluidCnt > 0 ? upperO2Sum / upperFluidCnt : p.o2SetPpm,
        o2MaxPpm: upperO2Max,
        wiwnuPct,
        wiwnuStaticPct,
        qMeanFlux: qMean,
        pcvOpenPct,
        pcvAngleDeg,
        qTotalLps,
        qInflowLps: qPcvLps,
        maxPumpLps,
        pumpOverloaded,
        actualPressureTorr: effPressureTorr,
        setpointPressureTorr: p.pressureTorr,
        isDifferentialPressure: !!ch.isDifferentialPressure,
        ambientAtmTorr: Number.isFinite(p.ambientAtmTorr) ? p.ambientAtmTorr : 760.0,
        gaugePressureTorr: Number.isFinite(p.gaugePressureTorr) ? p.gaugePressureTorr : 2.0,
        actualGaugePressureTorr: +(effPressureTorr - (Number.isFinite(p.ambientAtmTorr) ? p.ambientAtmTorr : 760.0)).toFixed(2),
        pressureDriftTorr,
        pcvStuckEnabled: !!p.pcvStuckEnabled,
        pcvStuckOpenPct: Math.max(5, Math.min(100, p.pcvStuckOpenPct || 50)),
        pcvAlarm,
        pcvAlarmText,
        o2LeakPpm: Math.max(0, Math.min(500, p.o2LeakPpm || 0)),
        regime,
        regimeEn,
        regimeLevel,
        maxDiv,
        mwbcKit: !!g.hasMwbc,
        liftPinsRaised: this.liftPinsRaised,
        mwbcCoverTempC,
        waferMeanTempC,
        thermal: (!g.isLaserDsa && !g.isPyraAnneal && !g.isMattsonHelios && !g.isScreenFla && !g.isVeecoLsa && this.thermalModel) ? (this.thermalState || this.thermalModel.getState()) : null,
        dsa: (g.isLaserDsa && this.dsaThermalModel) ? (this.dsaState || this.dsaThermalModel.getState()) : null,
        pyra: (g.isPyraAnneal && this.pyraThermalModel) ? (this.pyraState || this.pyraThermalModel.getState()) : null,
        helios: (g.isMattsonHelios && this.heliosThermalModel) ? (this.heliosState || this.heliosThermalModel.getState()) : null,
        fla: (g.isScreenFla && this.flaThermalModel) ? (this.flaState || this.flaThermalModel.getState()) : null,
        lsa: (g.isVeecoLsa && this.lsaThermalModel) ? (this.lsaState || this.lsaThermalModel.getState()) : null,
        windowPurgeSlm: this.windowPurgeSlm || 0,
        zoneConvFluxWm2: Array.from(this.zoneConvFluxWm2),
        profile
      };
    }

    recordHistory(force) {
      const interval = Math.max(0.02, Math.min(0.25, (this.metrics.tauUpper || 1) * 0.08));
      if (!force && (this.simTime - this.lastHistoryTime) < interval) return;
      this.lastHistoryTime = this.simTime;
      const th = (!this.geom.isLaserDsa && !this.geom.isPyraAnneal && !this.geom.isMattsonHelios && !this.geom.isScreenFla && !this.geom.isVeecoLsa && this.thermalModel)
        ? (this.thermalState || this.thermalModel.getState())
        : null;
      const py = (this.geom.isPyraAnneal && this.pyraThermalModel)
        ? (this.pyraState || this.pyraThermalModel.getState())
        : null;
      const hel = (this.geom.isMattsonHelios && this.heliosThermalModel)
        ? (this.heliosState || this.heliosThermalModel.getState())
        : null;
      const fla = (this.geom.isScreenFla && this.flaThermalModel)
        ? (this.flaState || this.flaThermalModel.getState())
        : null;
      const lsa = (this.geom.isVeecoLsa && this.lsaThermalModel)
        ? (this.lsaState || this.lsaThermalModel.getState())
        : null;
      this.history.push({
        t: this.simTime,
        o2Mean: this.metrics.o2MeanPpm,
        o2Max: this.metrics.o2MaxPpm,
        waferTempC: lsa ? lsa.T_peak_surface : (fla ? fla.currentSurfaceTempC : (hel ? hel.waferMeanTempC : (py ? py.waferMeanTempC : (th ? th.meanTempC : this.params.waferTempC)))),
        targetTempC: lsa ? lsa.T_chuck : (fla ? fla.T_peak_surface : this.params.waferTempC),
        radialDeltaTC: lsa ? lsa.deltaT_front_back : (fla ? fla.deltaT_front_back : (hel ? hel.radialDeltaTC : (py ? py.radialDeltaTC : (th ? th.radialDeltaTC : 0)))),
        pressureTorr: this.getEffectivePressureTorr()
      });
      if (this.history.length > 260) {
        this.history.shift();
      }
    }

    /**
     * Query physical quantities at normalized chamber position (fx, fy in [0,1])
     * where fy=0 is bottom reflector and fy=1 is top quartz window.
     */
    probeAt(fx, fy) {
      const i = Math.max(0, Math.min(this.nx - 1, Math.floor(fx * this.nx)));
      const j = Math.max(0, Math.min(this.ny - 1, Math.floor(fy * this.ny)));
      const id = this.idx(i, j);
      const ct = this.cellType[id];
      const xMm = ((i + 0.5) * this.dx - this.xCenter) * 1000;
      const yFromWaferMm = ((j + 0.5) * this.dy - (this.geom.jWaferTop + 1) * this.dy) * 1000;
      const inSvPocket = ct === CELL_FLUID && i < this.geom.iChamL;
      const inSvPlug = ct === CELL_WALL && i < this.geom.iChamL && j >= this.geom.jSvBot && j <= this.geom.jSvTop &&
        this.geom.slitValveDoorFace === 'plug' && i >= this.geom.iDoorBot && i < this.geom.iPlugEnd;
      const svLabel = this.geom.slitValveType === 'centura_45deg'
        ? 'Centura 45° 斜座死區 (Slit Valve Pocket)'
        : 'Vulcan SVB 閥箱死區 (L-Motion Pocket)';

      const labels = [
        '氣體流場 (Fluid)',
        '腔體壁面 (Wall)',
        '矽晶圓 (Wafer)',
        '邊緣環 (Edge Ring · 承載台階與遮光肩部)',
        '旋轉石英支撐筒 (Support Cylinder · 坐落於磁浮轉子上方台階)',
        '轉子蓋環 (Rotor Cover)',
        this.geom.isNestedBackside
          ? '磁浮轉子 (Rotor · 寬環磁浮轉子)'
          : (this.geom.hasRadianceRotorGroove
            ? '磁浮轉子 (Magnetic Rotor 438 · 置於腔體環形凹槽內，承載石英支撐筒)'
            : '磁浮轉子 (Magnetic Rotor)'),
        '內嵌下燈頭 / 下石英窗 (106/114)',
        this.geom.hasRaisedReflectorPedestal ? '中央水冷反射台座與鍍鎳反射板 (330/335 · 5 mm 反射腔)' : '上水冷反射急冷板 (180)',
        this.geom.isNestedBackside
          ? 'MWBC 多孔透明石英蓋板 (28 · 孔數孔徑未揭露，示意 · US9449858B2)'
          : 'MWBC 透明石英反射防護蓋板 (US9449858B2)',
        '均勻環 (Uni Ring · 晶圓承載台階)',
        '支撐環 (Support Ring · 外延覆蓋至腔壁 3mm 間隙＋遮光肩部)',
        '加熱真空吸盤 (Heated Vacuum Chuck · 100–500°C 預熱 / 真空吸附)',
        'X-Y 掃描平台底座 / 齊平腔底 (X-Y Stage & Flush Deck)',
        '頂部大寬度連續石英視窗 (Quartz Window · 腔外移動式 Gantry 垂直雷射掃描)',
        '腔體壁面 (Wall)',
        '頂部 Matte Showerhead 均勻進氣盤 (Showerhead Inlet)',
        '雙區電阻式陶瓷加熱盤 + Vacuum Chuck (Inner r=0–95mm / Outer r=95–155mm)',
        '陶瓷加熱盤中心支撐軸 (Pedestal Stem)',
        '腔體壁面 (Chamber Wall)',
        '雙面線性鹵素燈與冷卻反射罩區 (Linear Halogen Lamp Bank)',
        '薄型透明石英反應腔壁 (Thin Quartz Chamber Wall)',
        '6-Segment 薄型 SiC Guide Ring / HotShield™ (6×60° · US6752625B1)',
        '上方氙氣閃光燈室與鏡面反射板 (Xenon Flash Lamp Array + Reflector)',
        '透明石英腔窗 (Upper / Lower Quartz Window)',
        '固定式石英凸點承載板 (Fixed Quartz Bump Plate · 表面微凸點托住晶圓背面 · 0 RPM 靜止)',
        '下方輔助預熱鹵素燈室 (Lower Halogen Assist Heating · 200–600°C)',
        'Rofin CO₂ 10.6 µm 光學模組 (Optical Module)',
        '4 層加熱晶圓吸盤 (Top Plate / Heater / Insulator / Cooling Plate · US7731798B2)',
        'XY 掃描平台 (XY Scanning Stage · 25–1000 mm/s)',
        '上方 TGF 進氣管 (TGF Tube · 40)',
        '旋轉透明石英晶圓托盤 (Rotating Quartz Wafer Tray · 22)',
        '中心軸承與保持架 (Central Cage / Ball Bearing)',
        '多孔石英分氣板 / Liner Plate (36 · 中心多孔 42/44 + 實心緣 46)',
        '開口環形石英領環 (Collar Ring · 38)',
        '中心旋轉軸心 (Wafer Tray Central Shaft · 32, Ø~10 mm)',
        '腔體內部無流動結構區 (Rotor Cover 內側 / Edge Ring 下方至腔底)',
        'SiC 邊緣遮蔽環 (SiC Shadow Ring / Energy Blocker 226 · 覆蓋晶圓外緣 3 mm · US7923280B2)',
        '可單邊傾斜石英環托盤 (Quartz Ring-Tilt Tray / Ring Basement 30 · PN 58600071 · 右側 Fulcrum 支點 ＋ 左側門端單邊升降 22/27)'
      ];
      const uc = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
      const vc = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);

      const inDsaExhInsert = !!(this.geom && this.geom.isLaserDsa && this.geom.hasExhaustInsert &&
        ct === CELL_FLUID &&
        i >= this.geom.iExhInsL && i <= this.geom.iExhInsR &&
        j >= this.geom.jExhInsBot && j <= this.geom.jExhInsTop);
      const inDsaQuartzBed = !!(this.geom && this.geom.isLaserDsa && this.geom.hasQuartzFlowGuide &&
        ct === CELL_WALL &&
        i >= this.geom.iQuartzL && i <= this.geom.iQuartzR &&
        j >= this.geom.jQuartzBot && j <= this.geom.jQuartzBedTop);
      const inDsaQuartzChannel = !!(this.geom && this.geom.isLaserDsa && this.geom.hasQuartzFlowGuide &&
        ct === CELL_FLUID &&
        i >= this.geom.iQuartzL && i <= this.geom.iQuartzR &&
        j > this.geom.jQuartzBedTop && j <= this.geom.jExhSideTop);
      const inVulcanMwbcGap = !!(this.geom && this.geom.isNestedBackside && this.geom.hasMwbc &&
        ct === CELL_FLUID &&
        i >= this.geom.iMwbcL && i <= this.geom.iMwbcR &&
        j >= this.geom.jMwbcGapBot && j <= this.geom.jMwbcGapTop);
      const inVulcanMwbcHole = !!(this.geom && this.geom.isNestedBackside && this.geom.hasMwbc &&
        ct === CELL_FLUID &&
        i >= this.geom.iMwbcL && i <= this.geom.iMwbcR &&
        j >= this.geom.jMwbcBot && j <= this.geom.jMwbcTop);

      const inRadGrooveFluid = !!(this.geom && this.geom.hasRadianceRotorGroove &&
        ct === CELL_FLUID && j <= this.geom.jGrooveTop &&
        ((i >= this.geom.iGrooveL0 && i <= this.geom.iGrooveL1) ||
         (i >= this.geom.iGrooveR0 && i <= this.geom.iGrooveR1)));
      const inRadStatorBay = !!(this.geom && this.geom.hasRadianceRotorGroove &&
        ct === CELL_WALL && j < this.geom.jGrooveLedgeBot &&
        ((i >= this.geom.iStatorBayL0 && i <= this.geom.iStatorBayL1) ||
         (i >= this.geom.iStatorBayR0 && i <= this.geom.iStatorBayR1)));
      const inRadGrooveWall = !!(this.geom && this.geom.hasRadianceRotorGroove &&
        ct === CELL_WALL && j <= this.geom.jGrooveTop && !inRadStatorBay &&
        ((i >= this.geom.iStatorBayL0 && i <= this.geom.iGrooveWallL1) ||
         (i >= this.geom.iGrooveWallR0 && i <= this.geom.iStatorBayR1)));

      let regionNameOut = inDsaExhInsert
        ? '排氣整流 Insert 區 (Door-side Exhaust Insert)'
        : (inDsaQuartzBed
          ? '塊狀透明石英導流槽底 (Quartz Flow-Guide Insert · 河道槽塊示意)'
          : (inDsaQuartzChannel
            ? '開放式石英河道導流通道 (Quartz Flow-Guide Channel · 通往左側排氣口)'
            : (inVulcanMwbcGap
              ? '反射板—MWBC 支撐間隙 Standoff Gap (44 · He 橫向擴散 · 推定)'
              : (inVulcanMwbcHole
                ? 'MWBC 蓋板穿孔流道 (28 · 孔數孔徑未揭露，示意 · He 經孔擴散推定)'
                : (inRadGrooveFluid
                  ? '腔體環形轉子凹槽 (Chamber Annular Rotor Groove 444 · 非接觸磁浮真空空間)'
                  : (inRadStatorBay
                    ? '外部磁浮定子室與線圈 (External Magnetic Stator 130/448 · 大氣側)'
                    : (inRadGrooveWall
                      ? '腔體轉子凹槽不鏽鋼薄壁／安裝台階 (Chamber Groove Wall 108 / Ledge 134)'
                      : (inSvPocket ? svLabel : (inSvPlug ? '傳片閥凸台隔熱門 (Door Plug)' : (labels[ct] || 'Chamber'))))))))));
      let xMmOut = xMm;

      if (this.geom && this.geom.isPyraAnneal && this.geom.twinSites) {
        const cd = this.geom.twinSites.centerDivider;
        const inCenterDiv = cd && i >= cd.iL && i <= cd.iR;
        if (inCenterDiv) {
          xMmOut = ((i + 0.5) * this.dx - cd.xCenter) * 1000;
          const inPassage = ct === CELL_FLUID &&
            Number.isFinite(cd.jPassBot) && Number.isFinite(cd.jPassTop) &&
            j >= cd.jPassBot && j <= cd.jPassTop;
          regionNameOut = inPassage
            ? 'Heater 上方局部連通通道 / Passage'
            : '中央腔壁 (Common Chamber Wall)';
        } else {
          const siteP = this.getPyraSiteForCol(i);
          if (siteP) {
            xMmOut = ((i + 0.5) * this.dx - siteP.xCenter) * 1000;
            const inInnerBottomExh = ct === CELL_FLUID &&
              Number.isFinite(siteP.iExhL) && Number.isFinite(siteP.iExhR) &&
              i >= siteP.iExhL && i <= siteP.iExhR &&
              j < (this.geom.jPedBot || this.geom.jWaferBot);
            if (inInnerBottomExh) {
              regionNameOut = `${siteP.label} · Heater 內側下方排氣口 (匯流至共用單一 PCV → Pump)`;
            } else {
              regionNameOut = `${siteP.label} · ${regionNameOut}`;
            }
          }
        }
      }

      return {
        i, j,
        cellType: ct,
        regionName: regionNameOut,
        xMm: xMmOut,
        yFromWaferMm,
        u: ct === CELL_FLUID ? uc : 0,
        v: ct === CELL_FLUID ? vc : 0,
        w: (ct === CELL_FLUID || isRotatingSolid(ct) || ct === CELL_HELIOS_CAGE_BALL) ? this.w[id] : 0,
        speed: ct === CELL_FLUID ? this.speed[id] : 0,
        tempC: this.T[id] - 273.15,
        deltaPPa: ct === CELL_FLUID ? this.p[id] * this.gasProps.rho : 0,
        o2Ppm: ct === CELL_FLUID ? this.O2[id] : 0,
        vort: ct === CELL_FLUID ? this.vort[id] : 0,
        ageSec: ct === CELL_FLUID ? this.age[id] : 0
      };
    }
  }

  global.RTPCFDSolver = RTPCFDSolver;
  global.RTPFlags = {
    CELL_FLUID, CELL_WALL, CELL_WAFER, CELL_EDGE_RING, CELL_SUPPORT, CELL_ROTOR_COVER, CELL_ROTOR, CELL_LAMPHEAD, CELL_COOL_PLATE, CELL_MWBC_COVER, CELL_UNI_RING, CELL_SUPPORT_RING,
    CELL_HEATED_CHUCK, CELL_XY_STAGE, CELL_LASER_WINDOW, CELL_DSA_SHIELD,
    CELL_SHOWERHEAD, CELL_PYRA_PEDESTAL, CELL_PYRA_STEM, CELL_PYRA_LINER,
    CELL_HELIOS_LAMP_BANK, CELL_HELIOS_QUARTZ_WALL, CELL_HELIOS_HOTSHIELD,
    CELL_HELIOS_TGF_TUBE, CELL_HELIOS_WAFER_TRAY, CELL_HELIOS_CAGE_BALL,
    CELL_HELIOS_LINER_PLATE, CELL_HELIOS_COLLAR_RING, CELL_HELIOS_CENTER_SHAFT, CELL_HELIOS_RING_BASEMENT,
    CELL_FLA_LAMP_CHAMBER, CELL_FLA_QUARTZ_WINDOW, CELL_FLA_SUSCEPTOR, CELL_FLA_ASSIST_LAMP,
    CELL_LSA_OPTICS_HEAD, CELL_LSA_CHUCK, CELL_LSA_XY_STAGE,
    CELL_RADIANCE_NOFLOW, CELL_DSA_SHADOW_RING,
    FACE_INTERIOR, FACE_SOLID, FACE_INLET_TOP, FACE_OUTLET_TOP, FACE_INLET_PURGE, FACE_OUTLET_PURGE, FACE_INLET_HE_QUENCH, FACE_INLET_WINDOW_PURGE
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
