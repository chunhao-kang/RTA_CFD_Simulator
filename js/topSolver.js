/**
 * 2D Top-Down (x-z Horizontal Plane) MAC Staggered-Grid CFD Solver
 * for AMAT Vantage® Vulcan® / Centura® Radiance® RTP Chambers.
 *
 * Models the depth-averaged horizontal gas flow above the rotating silicon wafer:
 *   - Circular chamber geometry with left slit-valve multi-nozzle laminar injection
 *   - Supports both Side Exhaust (US6897131B2) and 360° Circumferential Base-Ring Exhaust
 *   - Depth-averaged Navier-Stokes with implicit Hele-Shaw channel friction,
 *     rotating-wafer Couette azimuthal swirl traction, and von Karman radial centrifugal pumping
 *   - Coupled horizontal Temperature T(x,z), O2 concentration (ppm), Vorticity, and Residence Age
 */
(function (global) {
  'use strict';

  const C = global.RTPConstants;

  const TOP_FLUID = 0;
  const TOP_WALL = 1;

  const REG_ANNULUS = 0;
  const REG_WAFER = 1;
  const REG_EDGE_RING = 2;
  const REG_ROTOR_COVER = 3;
  const REG_SLIT_VALVE = 4;
  const REG_SUPPORT_RING = 5;
  const REG_HEATED_CHUCK = 6;
  const REG_PYRA_PEDESTAL = 7;
  const REG_PYRA_LINER_CHANNEL = 8;
  const REG_HELIOS_HOTSHIELD = 9;
  const REG_FLA_SUSCEPTOR = 10;
  const REG_LSA_CHUCK = 11;

  const TFACE_INTERIOR = 0;
  const TFACE_SOLID = 1;
  const TFACE_INLET = 2;
  const TFACE_OUTLET = 3;

  class TopDownCFDSolver {
    constructor(params, options) {
      this.n = 104; // 104 x 104 square grid covering circular chamber + left 9 o'clock closed Slit Valve pocket
      this.nCells = this.n * this.n;
      this.nU = (this.n + 1) * this.n;
      this.nV = this.n * (this.n + 1);
      this.dsaThermalModel = (options && options.dsaThermalModel) || (params && params.dsaThermalModel) || null;
      this.pyraThermalModel = (options && options.pyraThermalModel) || (params && params.pyraThermalModel) || null;
      this.heliosThermalModel = (options && options.heliosThermalModel) || (params && params.heliosThermalModel) || null;
      this.flaThermalModel = (options && options.flaThermalModel) || (params && params.flaThermalModel) || null;
      this.lsaThermalModel = (options && options.lsaThermalModel) || (params && params.lsaThermalModel) || null;

      // Masks
      this.cellType = new Uint8Array(this.nCells);
      this.regionType = new Uint8Array(this.nCells);
      this.baseRingSink = new Uint8Array(this.nCells);
      this.exhaustInsertMask = new Uint8Array(this.nCells); // Legacy DSA perforated insert mask (unused in v98)
      this.hasExhaustInsert = false;
      this.exhaustInsert = null;
      this.quartzGuideMask = new Uint8Array(this.nCells);   // Astra DSA (v98): Solid quartz riverbed side-bank cells
      this.quartzChannelMask = new Uint8Array(this.nCells); // Astra DSA (v98): Open converging quartz riverbed channel cells
      this.hasQuartzFlowGuide = false;
      this.quartzFlowGuide = null;
      this.inletSource = new Float32Array(this.nCells); // Volumetric depth-averaged Gas Insert source (1/s)
      this.purgeSource = new Float32Array(this.nCells); // Volumetric depth-averaged Lower-Cavity Purge upwelling along 360° rotating gap (1/s)
      this.uFlag = new Uint8Array(this.nU);
      this.vFlag = new Uint8Array(this.nV);
      this.uBC = new Float32Array(this.nU);

      // Staggered velocities (u = x-axis left->right, v = z-axis bottom->top)
      this.u = new Float32Array(this.nU);
      this.v = new Float32Array(this.nV);
      this.uTmp = new Float32Array(this.nU);
      this.vTmp = new Float32Array(this.nV);

      // Cell-centered fields
      this.p = new Float32Array(this.nCells);
      this.div = new Float32Array(this.nCells);
      this.T = new Float32Array(this.nCells);
      this.TTmp = new Float32Array(this.nCells);
      this.O2 = new Float32Array(this.nCells);
      this.O2Tmp = new Float32Array(this.nCells);
      this.age = new Float32Array(this.nCells);
      this.ageTmp = new Float32Array(this.nCells);
      this.vort = new Float32Array(this.nCells);
      this.speed = new Float32Array(this.nCells);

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
        heQuenchSccm: 0,
        o2SetPpm: 50,
        waferTempC: 1050,
        windowTempC: 60,
        rpm: 240,
        dtecTopRatio: initCh.defaultDtecTopRatio !== undefined ? initCh.defaultDtecTopRatio : 0.50,
        liftPinsRaised: false,
        mwbcKit: true,
        exhaustArcDeg: null,
        slitValveType: initCh.slitValveType || 'vulcan_lmotion',
        slitValveDoorFace: 'flat',
        insertType: 'uniform', // uniform | center | edge | none
        insertHoles: 30,
        insertHoleDiaMm: 1.0,
        insertAngleDeg: -90,
        insertFeedMode: 'single_top', // single_top | single_bottom | dual
        o2LeakPpm: 0,
        pcvStuckEnabled: false,
        pcvStuckOpenPct: 50
      }, params || {});
      this.params.chamberId = C.normalizeChamberId(this.params.chamberId);
      if (this.params.chamberId === 'radiance_300') {
        this.params.mwbcKit = false;
        this.params.lowerPurgeSlm = 0;
      }
      if (this.params.chamberId === 'vulcan_300') this.params.lowerPurgeSlm = 0;
      this.params.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, initCh.slitValveType);
      this.params.liftPinsRaised = !!((initCh.hasLiftPins || initCh.hasRingTilt || initCh.hasLiftArm) && this.params.liftPinsRaised);
      if (this.params.dsaThermalModel) delete this.params.dsaThermalModel;
      if (this.params.pyraThermalModel) delete this.params.pyraThermalModel;
      if (this.params.heliosThermalModel) delete this.params.heliosThermalModel;
      if (this.params.flaThermalModel) delete this.params.flaThermalModel;
      if (this.params.lsaThermalModel) delete this.params.lsaThermalModel;
      if (this.params.thermalModel) delete this.params.thermalModel;
      if (initCh.isDifferentialPressure) {
        const ambMin = initCh.minAmbientAtmTorr !== undefined ? initCh.minAmbientAtmTorr : 740.0;
        const ambMax = initCh.maxAmbientAtmTorr !== undefined ? initCh.maxAmbientAtmTorr : 780.0;
        const gMin = initCh.minGaugePressureTorr !== undefined ? initCh.minGaugePressureTorr : 0.0;
        const gMax = initCh.maxGaugePressureTorr !== undefined ? initCh.maxGaugePressureTorr : 10.0;
        this.params.ambientAtmTorr = Math.max(ambMin, Math.min(ambMax, Number(this.params.ambientAtmTorr) || 760.0));
        this.params.gaugePressureTorr = Math.max(gMin, Math.min(gMax, Number(this.params.gaugePressureTorr !== undefined ? this.params.gaugePressureTorr : 2.0)));
        this.params.pressureTorr = +(this.params.ambientAtmTorr + this.params.gaugePressureTorr).toFixed(2);
      }
      this.actualPressureTorr = this.params.pressureTorr;
      this.o2LeakCells = [];
      this.o2LeakAreaM2 = 0;

      this.simTime = 0;
      this.gasProps = null;
      this.metrics = {
        maxSpeed: 0.1,
        minPPa: 0,
        maxPPa: 0,
        maxVort: 1,
        o2MeanPpm: 0,
        o2MaxPpm: 0,
        maxAge: 1,
        waferTempNuPct: 0
      };

      this.rebuildGeometry();
      this.resetFields();
    }

    idx(i, j) { return j * this.n + i; }
    uIdx(i, j) { return j * (this.n + 1) + i; }
    vIdx(i, j) { return j * this.n + i; }

    getChamber() {
      return C.getChamber(this.params.chamberId);
    }

    get liftPinsRaised() {
      const ch = this.getChamber();
      return !!(ch && ch.hasLiftPins && this.params.liftPinsRaised);
    }

    get ringTiltRaised() {
      const ch = this.getChamber();
      return !!(ch && ch.hasRingTilt && this.params.liftPinsRaised);
    }

    get liftArmRaised() {
      const ch = this.getChamber();
      return !!(ch && ch.hasLiftArm && this.params.liftPinsRaised);
    }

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
        rotationStopped: raised || ringTiltRaised || liftArmRaised
      };
    }

    attachDSAThermalModel(dsaModel) {
      this.dsaThermalModel = dsaModel || null;
    }

    attachPyraThermalModel(pyraModel) {
      this.pyraThermalModel = pyraModel || null;
    }

    attachHeliosThermalModel(heliosModel) {
      this.heliosThermalModel = heliosModel || null;
    }

    attachFLAThermalModel(flaModel) {
      this.flaThermalModel = flaModel || null;
    }

    attachLSAThermalModel(lsaModel) {
      this.lsaThermalModel = lsaModel || null;
    }

    getEffectivePressureTorr() {
      if (this.params.pcvStuckEnabled && Number.isFinite(this.actualPressureTorr)) {
        return this.actualPressureTorr;
      }
      return this.params.pressureTorr;
    }

    setEffectivePressureTorr(pTorr) {
      if (typeof pTorr === 'number' && Number.isFinite(pTorr) && pTorr >= 0.5) {
        const prev = this.actualPressureTorr;
        this.actualPressureTorr = pTorr;
        if (Math.abs(pTorr - prev) > 0.05) {
          this.updateBoundaryVelocities();
        }
      }
    }

    rebuildGeometry() {
      const ch = this.getChamber();
      const gMm = C.computeChamberGeometryMm(ch);
      const n = this.n;
      this.geomMm = gMm;
      this.isVeecoLsa = !!gMm.isVeecoLsa;
      this.isScreenFla = !!gMm.isScreenFla;
      this.isMattsonHelios = !!gMm.isMattsonHelios;
      this.isPyraAnneal = !!gMm.isPyraAnneal;
      this.isLaserDsa = !!gMm.isLaserDsa;
      this.isFourLayer = !!gMm.isFourLayer;
      this.hasOuterBaffle = !!gMm.hasOuterBaffle;
      this.D = ch.chamberDiaMm * 1e-3;
      this.R = gMm.chamberRadMm * 1e-3;
      this.Rwafer = gMm.waferRadMm * 1e-3;
      this.Rsusceptor = (gMm.susceptorRadMm || 163.0) * 1e-3;
      this.RhsIn = (gMm.hotShieldInRadMm || 143.0) * 1e-3;
      this.RhsOut = (gMm.hotShieldOutRadMm || 176.0) * 1e-3;
      this.RringBaseIn = (gMm.ringBasementInRadMm || 166.0) * 1e-3;
      this.RringBaseOut = (gMm.ringBasementOutRadMm || 179.0) * 1e-3;
      this.RsegNail = (gMm.segmentRestNailPcrMm || 172.5) * 1e-3;
      this.RsharpPin = (gMm.sharpPinPcrMm || 105.0) * 1e-3;
      this.Rtray = (gMm.heliosTrayRadiusMm || 162.0) * 1e-3;
      this.Rliner = (gMm.heliosLinerRadMm || 178.0) * 1e-3;
      this.RlinerPorous = (gMm.heliosLinerPorousRadMm || 146.0) * 1e-3;
      this.RcollarIn = (gMm.heliosCollarInRadMm || 166.0) * 1e-3;
      this.RcollarOut = (gMm.heliosCollarOutRadMm || 174.0) * 1e-3;
      this.heliosCollarNotchDegStart = gMm.heliosCollarNotchDegStart !== undefined ? gMm.heliosCollarNotchDegStart : 22;
      this.heliosCollarNotchDegEnd = gMm.heliosCollarNotchDegEnd !== undefined ? gMm.heliosCollarNotchDegEnd : 54;
      this.Rshaft = (gMm.heliosShaftDiaMm || 10.0) * 0.5e-3;
      this.RbearingOut = (gMm.heliosBearingOutRadMm || 14.0) * 1e-3;
      this.heliosBearingBallCount = gMm.heliosBearingBallCount || 10;
      this.Rchuck = (gMm.chuckRadMm || gMm.edgeOutRadMm) * 1e-3;
      this.Rwin = (gMm.laserWindowHalfWidthMm || 158.0) * 1e-3;
      this.Rshowerhead = (gMm.showerheadRadMm || 158.0) * 1e-3;
      this.Rpedestal = (gMm.pedestalRadMm || 155.0) * 1e-3;
      this.RinnerZone = (gMm.pedestalInnerZoneRadMm || 95.0) * 1e-3;
      this.RlinerInIn = (gMm.linerInnerInRadMm || 184.0) * 1e-3;
      this.RlinerInOut = (gMm.linerInnerOutRadMm || 188.0) * 1e-3;
      this.RlinerOutIn = (gMm.linerOuterInRadMm || 200.0) * 1e-3;
      this.RlinerOutOut = (gMm.linerOuterOutRadMm || 204.0) * 1e-3;
      this.RledgeIn = gMm.ledgeInRadMm * 1e-3;
      this.RsuppRingIn = (gMm.supportRingInRadMm || gMm.waferRadMm) * 1e-3;
      this.RsuppRingOut = (gMm.supportRingOutRadMm || gMm.edgeOutRadMm) * 1e-3;
      this.RrotorIn = (gMm.rotorInRadMm || gMm.supportCylInRadMm) * 1e-3;
      this.RrotorOut = (gMm.rotorOutRadMm || gMm.supportCylOutRadMm) * 1e-3;
      this.RcylIn = gMm.supportCylInRadMm * 1e-3;
      this.RcylOut = gMm.supportCylOutRadMm * 1e-3;
      this.RshldIn = gMm.shoulderInRadMm * 1e-3;
      this.RshldOut = (gMm.shoulderOutRadMm || gMm.edgeOutRadMm) * 1e-3;
      this.Redge = gMm.edgeOutRadMm * 1e-3;
      const hasMwbc = this.params.chamberId !== 'radiance_300' && !this.isLaserDsa && !this.isPyraAnneal && !this.isMattsonHelios && !this.isScreenFla && !this.isVeecoLsa && (this.params.mwbcKit !== false);
      this.hasMwbc = hasMwbc;
      this.RbaffleIn = gMm.outerBaffleInRadMm * 1e-3;
      this.RrcIn = this.RbaffleIn;
      this.Hgap = this.isVeecoLsa
        ? ((ch.openAirGapMm || 42.0) * 1e-3)
        : ((this.isLaserDsa || this.isPyraAnneal || this.isMattsonHelios || this.isScreenFla)
          ? (ch.upperGapMm * 1e-3)
          : ((ch.chamberArch === 'nested_backside' && hasMwbc)
            ? Math.max(0.012, (ch.upperGapMm - (ch.mwbcCoverThickMm || 2.25)) * 1e-3)
            : (ch.upperGapMm * 1e-3)));

      // Veeco LSA101®: Open Atmospheric Ambient (~760 Torr) Scanning Platform — NO sealed vacuum wall, NO purge curtain!
      if (this.isVeecoLsa) {
        this.twinSites = null;
        this.Ldom = this.D * 1.12; // ~582 mm open square atmospheric scanning domain
        this.dx = this.Ldom / n;
        this.cx = this.Ldom * 0.5;
        this.cz = this.Ldom * 0.5;
        this.slitValveType = 'vulcan_lmotion';
        this.slitValveDoorFace = 'open_ambient';
        this.svHalfW = this.Rwafer;
        this.xSvDoor = 0;
        this.xSvFlange = 0;
        this.xSvFluidLeft = 0;
        this.exhaustMode = 'open_ambient';
        this.exhaustArcDeg = 360;
        this.dsaInletArcDeg = 0;
        this.flaInletArcDeg = 0;

        this.cellType.fill(TOP_WALL);
        this.regionType.fill(REG_ANNULUS);
        this.baseRingSink.fill(0);
        this.exhaustInsertMask.fill(0);
        this.hasExhaustInsert = false;
        this.exhaustInsert = null;
        this.inletSource.fill(0);
        this.purgeSource.fill(0);

        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          for (let i = 1; i < n - 1; i++) {
            const x = (i + 0.5) * this.dx - this.cx;
            const r = Math.hypot(x, z);
            const id = this.idx(i, j);
            this.cellType[id] = TOP_FLUID;
            if (r <= this.Rwafer) this.regionType[id] = REG_WAFER;
            else if (r <= this.Rchuck) this.regionType[id] = REG_LSA_CHUCK;
            else this.regionType[id] = REG_ANNULUS;
          }
        }

        this.uFlag.fill(TFACE_SOLID);
        this.vFlag.fill(TFACE_SOLID);
        this.inletFaces = [];
        this.outletFaces = [];
        this.outletVFaces = [];

        for (let j = 1; j < n - 1; j++) {
          for (let i = 2; i < n - 1; i++) {
            this.uFlag[this.uIdx(i, j)] = TFACE_INTERIOR;
          }
          // Left & right open atmospheric ambient boundaries (p = 0)
          const uidL = this.uIdx(1, j);
          this.uFlag[uidL] = TFACE_OUTLET;
          this.outletFaces.push({ i: 1, j, uid: uidL, dir: -1 });
          const uidR = this.uIdx(n - 1, j);
          this.uFlag[uidR] = TFACE_OUTLET;
          this.outletFaces.push({ i: n - 1, j, uid: uidR, dir: 1 });
        }
        for (let j = 2; j < n - 1; j++) {
          for (let i = 1; i < n - 1; i++) {
            this.vFlag[this.vIdx(i, j)] = TFACE_INTERIOR;
          }
        }
        for (let i = 1; i < n - 1; i++) {
          // Bottom & top open atmospheric ambient boundaries (p = 0)
          const vidB = this.vIdx(i, 1);
          this.vFlag[vidB] = TFACE_OUTLET;
          this.outletVFaces.push({ i, j: 1, vid: vidB, dir: -1 });
          const vidT = this.vIdx(i, n - 1);
          this.vFlag[vidT] = TFACE_OUTLET;
          this.outletVFaces.push({ i, j: n - 1, vid: vidT, dir: 1 });
        }

        this.rFluidMax = this.R;
        this.rSinkInner = this.R;
        this.updateBoundaryVelocities();
        return;
      }

      // Producer Pyra Anneal Twin Site (v92: Two distinct circular cavities Site A left + Site B right,
      // separated by solid central Common Chamber Wall TOP_WALL, linked at center by a narrow Inter-Site Passage,
      // with Inner-Bottom Exhaust sinks retained on Site A 3 o'clock & Site B 9 o'clock outside heater pedestals):
      // Strictly isolated to isPyraAnneal so Vulcan / Radiance / Astra DSA / Helios / FLA / LSA remain cell-for-cell identical!
      if (this.isPyraAnneal) {
        const pitchM = (gMm.twinSitePitchMm || 508.0) * 1e-3;
        const halfPitchM = pitchM * 0.5;
        this.Ldom = 1.04; // 1040 mm square domain -> dx = 10.0 mm/cell exact, fits both 430mm chambers + central partition & narrow passage
        this.dx = this.Ldom / n;
        this.cx = this.Ldom * 0.5;
        this.cz = this.Ldom * 0.5;
        const cxA = this.cx - halfPitchM;
        const cxB = this.cx + halfPitchM;
        const cz = this.cz;
        const rFluidMaxPyra = this.R - 0.6 * this.dx; // 209 mm per circular cavity (diameter 418 mm)
        // v92: Narrow central Inter-Site Passage half-height (~37.6 mm -> ~75.2 mm tall = 18.0% of circular cavity diameter, 8 grid cells)
        const bridgeHalfZ = rFluidMaxPyra * 0.18;
        const bridgeHalfChordX = Math.sqrt(Math.max(0, rFluidMaxPyra * rFluidMaxPyra - bridgeHalfZ * bridgeHalfZ));

        // Inner-Bottom Exhaust port centers (Site A 3 o'clock inner side; Site B 9 o'clock inner side)
        // positioned immediately outside each heater pedestal (r = 155 mm) inside each circular cavity (r <= 209 mm)
        const exhRadOffsetM = Math.min(rFluidMaxPyra - 0.025, this.Rpedestal + 0.027); // 182 mm from site center
        const exhPortRadM = 0.038; // 38 mm effective sink radius (~36 sink cells per site for smooth convergence)
        const exhAx = cxA + exhRadOffsetM;
        const exhBx = cxB - exhRadOffsetM;

        this.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);
        this.slitValveDoorFace = this.params.slitValveDoorFace || 'flat';
        this.svHalfW = this.Rwafer + 0.014;
        this.xSvDoor = Math.max(2.0 * this.dx, cxA - this.R - 0.02);
        this.xSvFlange = this.xSvDoor;
        this.xSvFluidLeft = this.xSvDoor;
        this.exhaustMode = 'dual_inner_bottom';
        this.exhaustArcDeg = 360;
        this.dsaInletArcDeg = ch.inletArcDeg || 26;

        this.twinSites = {
          A: { id: 'A', label: 'SITE A', cx: cxA, cz, exhX: exhAx, exhZ: cz, exhRad: exhPortRadM },
          B: { id: 'B', label: 'SITE B', cx: cxB, cz, exhX: exhBx, exhZ: cz, exhRad: exhPortRadM },
          pitch: pitchM,
          halfPitch: halfPitchM,
          centerBridge: {
            cx: this.cx,
            cz,
            halfZ: bridgeHalfZ,
            xL: cxA + bridgeHalfChordX,
            xR: cxB - bridgeHalfChordX,
            gapXL: cxA + rFluidMaxPyra,
            gapXR: cxB - rFluidMaxPyra
          },
          centerDivider: {
            cx: this.cx,
            cz,
            halfZ: bridgeHalfZ,
            xL: cxA + rFluidMaxPyra,
            xR: cxB - rFluidMaxPyra,
            isOpen: false,
            hasPassage: true
          }
        };

        this.cellType.fill(TOP_WALL);
        this.regionType.fill(REG_ANNULUS);
        this.baseRingSink.fill(0);
        this.exhaustInsertMask.fill(0);
        this.hasExhaustInsert = false;
        this.exhaustInsert = null;
        this.inletSource.fill(0);
        this.purgeSource.fill(0);

        for (let j = 0; j < n; j++) {
          const zRel = (j + 0.5) * this.dx - cz;
          for (let i = 0; i < n; i++) {
            const xPhys = (i + 0.5) * this.dx;
            const rA = Math.hypot(xPhys - cxA, zRel);
            const rB = Math.hypot(xPhys - cxB, zRel);
            const inSiteA = rA <= rFluidMaxPyra;
            const inSiteB = rB <= rFluidMaxPyra;
            // v92: Narrow central Inter-Site Passage (TOP_FLUID) connecting Site A & Site B; rest of central region stays TOP_WALL
            const inCenterBridge = xPhys >= cxA && xPhys <= cxB && Math.abs(zRel) <= bridgeHalfZ;
            if (!inSiteA && !inSiteB && !inCenterBridge) continue;

            const id = this.idx(i, j);
            this.cellType[id] = TOP_FLUID;
            const rMin = Math.min(rA, rB);
            if (rMin <= this.Rwafer) {
              this.regionType[id] = REG_WAFER;
            } else if (rMin <= this.Rpedestal) {
              this.regionType[id] = REG_PYRA_PEDESTAL;
            } else {
              this.regionType[id] = REG_PYRA_LINER_CHANNEL;
            }

            // Dual Site Inner-Bottom Exhaust sinks (preserved at each heater's inner side; NO center sink):
            //   - Site A: 3 o'clock inner side just outside heater pedestal
            //   - Site B: 9 o'clock inner side just outside heater pedestal
            if (inSiteA && rA > this.Rpedestal && Math.hypot(xPhys - exhAx, zRel) <= exhPortRadM) {
              this.baseRingSink[id] = 1;
            } else if (inSiteB && rB > this.Rpedestal && Math.hypot(xPhys - exhBx, zRel) <= exhPortRadM) {
              this.baseRingSink[id] = 1;
            }
          }
        }

        this.uFlag.fill(TFACE_SOLID);
        this.vFlag.fill(TFACE_SOLID);
        this.inletFaces = [];
        this.outletFaces = [];
        this.outletVFaces = [];

        for (let j = 0; j < n; j++) {
          for (let i = 1; i < n; i++) {
            if (this.cellType[this.idx(i - 1, j)] === TOP_FLUID && this.cellType[this.idx(i, j)] === TOP_FLUID) {
              this.uFlag[this.uIdx(i, j)] = TFACE_INTERIOR;
            }
          }
        }
        for (let j = 1; j < n; j++) {
          for (let i = 0; i < n; i++) {
            if (this.cellType[this.idx(i, j - 1)] === TOP_FLUID && this.cellType[this.idx(i, j)] === TOP_FLUID) {
              this.vFlag[this.vIdx(i, j)] = TFACE_INTERIOR;
            }
          }
        }

        this.rFluidMax = rFluidMaxPyra;
        this.rSinkInner = rFluidMaxPyra;
        this.updateBoundaryVelocities();
        return;
      }

      this.twinSites = null;

      // Mattson Helios® XP (WO2009109896A1 Fig. 2 & Fig. 3): Square / rectangular thin quartz reaction chamber
      // Strictly isolated to isMattsonHelios so Astra DSA and all other 5 tools remain cell-for-cell identical!
      if (this.isMattsonHelios) {
        this.Ldom = this.D * 1.25;
        this.dx = this.Ldom / n;
        this.cx = this.Ldom * 0.5;
        this.cz = this.Ldom * 0.5;

        this.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);
        this.slitValveDoorFace = this.params.slitValveDoorFace || 'flat';
        this.svHalfW = this.Rwafer + 0.014;
        this.xSvDoor = Math.max(2.0 * this.dx, this.cx - this.R - 0.02);
        this.xSvFlange = this.xSvDoor;
        this.xSvFluidLeft = this.xSvDoor;

        this.exhaustMode = ch.exhaustMode;
        this.exhaustArcDeg = (typeof this.params.exhaustArcDeg === 'number' && this.params.exhaustArcDeg > 0)
          ? this.params.exhaustArcDeg
          : (ch.exhaustArcDeg || 24);
        this.dsaInletArcDeg = ch.inletArcDeg || 28;
        this.flaInletArcDeg = ch.inletArcDeg || 28;

        const cxH = this.cx;
        const czH = this.cz;
        const halfW = this.R - 1.1 * this.dx;
        const halfH = this.R - 1.1 * this.dx;
        const cornerR = 0.08 * this.R; // Subtle rounded inner corners matching WO2009109896A1 Fig. 3
        const straightHalfZ = Math.max(0.04, halfH - cornerR - 0.5 * this.dx);
        // Right multi-zone porous side inlet plate (26/60/61) spans most of the square right wall height
        const heliosInletHalfZ = Math.min(straightHalfZ, halfH * 0.84);
        // Left door-side atmospheric back-pressure exhaust (14) centered on a moderate central portion of the left wall
        const heliosExhHalfZ = Math.min(straightHalfZ, Math.max(halfH * 0.34, this.R * Math.sin(this.exhaustArcDeg * (Math.PI / 180))));

        this.heliosHalfW = halfW;
        this.heliosHalfH = halfH;
        this.heliosCornerRad = cornerR;
        this.heliosInletHalfZ = heliosInletHalfZ;
        this.heliosExhHalfZ = heliosExhHalfZ;
        this.RrcOut = halfW;

        this.cellType.fill(TOP_WALL);
        this.regionType.fill(REG_ANNULUS);
        this.baseRingSink.fill(0);
        this.exhaustInsertMask.fill(0);
        this.hasExhaustInsert = false;
        this.exhaustInsert = null;
        this.inletSource.fill(0);
        this.purgeSource.fill(0);

        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - czH;
          const az = Math.abs(z);
          if (az > halfH) continue;
          const qz = az - (halfH - cornerR);
          for (let i = 1; i < n - 1; i++) {
            const x = (i + 0.5) * this.dx - cxH;
            const ax = Math.abs(x);
            if (ax > halfW) continue;
            const qx = ax - (halfW - cornerR);
            if (qx > 0 && qz > 0 && Math.hypot(qx, qz) > cornerR) continue;

            const id = this.idx(i, j);
            this.cellType[id] = TOP_FLUID;
            const r = Math.hypot(x, z);
            if (r >= this.RhsIn && r <= this.RhsOut) this.regionType[id] = REG_HELIOS_HOTSHIELD;
            else if (r <= this.Rwafer) this.regionType[id] = REG_WAFER;
            else this.regionType[id] = REG_ANNULUS;
          }
        }

        this.uFlag.fill(TFACE_SOLID);
        this.vFlag.fill(TFACE_SOLID);
        this.inletFaces = [];
        this.outletFaces = [];
        this.outletVFaces = [];

        // Vertical u-faces: interior fluid, Left Door-side Exhaust (14), and Right Porous Side Inlet Plate (26/60/61)
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - czH;
          for (let i = 1; i < n; i++) {
            const leftFluid = this.cellType[this.idx(i - 1, j)] === TOP_FLUID;
            const rightFluid = this.cellType[this.idx(i, j)] === TOP_FLUID;
            const uid = this.uIdx(i, j);
            if (leftFluid && rightFluid) {
              this.uFlag[uid] = TFACE_INTERIOR;
            } else if (!leftFluid && rightFluid) {
              // Left square wall: Door-side atmospheric back-pressure exhaust (14), outward normal = -x
              const x = i * this.dx - cxH;
              if (x < 0 && Math.abs(z) <= heliosExhHalfZ) {
                this.uFlag[uid] = TFACE_OUTLET;
                this.outletFaces.push({ i, j, uid, dir: -1 });
              }
            } else if (leftFluid && !rightFluid) {
              // Right square wall: Multi-layer porous side inlet plate (26/60/61), flowing leftward (-x)
              const x = i * this.dx - cxH;
              if (x > 0 && Math.abs(z) <= heliosInletHalfZ) {
                this.uFlag[uid] = TFACE_INLET;
                this.inletFaces.push({ i, j, uid, z, ang: Math.atan2(z, x) });
              }
            }
          }
        }

        // Horizontal v-faces: top & bottom walls of the square quartz chamber are completely solid (NO curved-arc outlet V-faces!)
        for (let j = 1; j < n; j++) {
          for (let i = 1; i < n - 1; i++) {
            const botFluid = this.cellType[this.idx(i, j - 1)] === TOP_FLUID;
            const topFluid = this.cellType[this.idx(i, j)] === TOP_FLUID;
            if (botFluid && topFluid) {
              this.vFlag[this.vIdx(i, j)] = TFACE_INTERIOR;
            }
          }
        }

        this.rFluidMax = halfW;
        this.rSinkInner = halfW;
        this.updateBoundaryVelocities();
        return;
      }

      // Expanded domain width leaves ~64 mm on left (9 o'clock) for authentic Vulcan SVB / Centura 45° Slit Valve housing
      this.Ldom = this.D * 1.25;
      this.dx = this.Ldom / n;
      this.cx = this.Ldom - this.R - 2.2 * this.dx;
      this.cz = this.Ldom * 0.5;

      // Platform-specific Slit Valve geometry (Vulcan L-Motion SVB vs Centura 45° inclined seat)
      this.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);
      this.slitValveDoorFace = this.params.slitValveDoorFace || 'flat';
      this.svHalfW = this.Rwafer + 0.014; // ~328 mm wide for 300mm wafer, ~228 mm for 200mm wafer

      const svDepthFull = this.slitValveType === 'centura_45deg' ? (this.D * 0.130) : (this.D * 0.148);
      this.xSvDoor = Math.max(2.0 * this.dx, this.cx - this.R - svDepthFull); // Outer sealed gate door position
      this.xSvFlange = this.cx - this.R - this.D * 0.068; // Bolted Base Ring / SVB flange seam
      this.xSvFluidLeft = this.slitValveDoorFace === 'plug'
        ? Math.min(this.cx - this.R - 0.014, this.cx - this.R - this.D * 0.044)
        : this.xSvDoor;

      this.exhaustMode = ch.exhaustMode;
      this.exhaustArcDeg = (typeof this.params.exhaustArcDeg === 'number' && this.params.exhaustArcDeg > 0)
        ? this.params.exhaustArcDeg
        : (ch.exhaustArcDeg || 16);
      this.dsaInletArcDeg = ch.inletArcDeg || 26;
      this.flaInletArcDeg = ch.inletArcDeg || 28;

      const cx = this.cx;
      const cz = this.cz;
      const rFluidMax = this.R - 1.1 * this.dx;
      this.RrcOut = rFluidMax;

      this.cellType.fill(TOP_WALL);
      this.regionType.fill(REG_ANNULUS);
      this.baseRingSink.fill(0);
      this.exhaustInsertMask.fill(0);
      this.hasExhaustInsert = false;
      this.exhaustInsert = null;
      this.quartzGuideMask.fill(0);
      this.quartzChannelMask.fill(0);
      this.hasQuartzFlowGuide = false;
      this.quartzFlowGuide = null;
      this.inletSource.fill(0);
      this.purgeSource.fill(0);

      for (let j = 0; j < n; j++) {
        const z = (j + 0.5) * this.dx - cz;
        for (let i = 0; i < n; i++) {
          const x = (i + 0.5) * this.dx - cx;
          const xPhys = (i + 0.5) * this.dx;
          const r = Math.hypot(x, z);
          const id = this.idx(i, j);
          if (r <= rFluidMax) {
            this.cellType[id] = TOP_FLUID;
            if (r <= this.Rwafer) this.regionType[id] = REG_WAFER;
            else if (this.isScreenFla) {
              this.regionType[id] = r <= this.Rsusceptor ? REG_FLA_SUSCEPTOR : REG_ANNULUS;
            } else if (this.isPyraAnneal) {
              this.regionType[id] = r <= this.Rpedestal ? REG_PYRA_PEDESTAL : REG_PYRA_LINER_CHANNEL;
              if (r >= this.Rpedestal) this.baseRingSink[id] = 1;
            } else if (this.isMattsonHelios) {
              this.regionType[id] = (r >= this.RhsIn && r <= this.RhsOut) ? REG_HELIOS_HOTSHIELD : REG_ANNULUS;
            } else if (this.isLaserDsa) {
              this.regionType[id] = r <= this.Rchuck ? REG_HEATED_CHUCK : REG_ANNULUS;
            } else if (r <= this.Redge) this.regionType[id] = REG_EDGE_RING;
            else if (this.isFourLayer) {
              // Vulcan: rotating stepped Support Ring covers the outer annulus up to chamberRad - 3 mm wall gap (NO Rotor Cover!)
              this.regionType[id] = r <= this.RsuppRingOut ? REG_SUPPORT_RING : REG_ANNULUS;
            } else if (r <= this.RbaffleIn) this.regionType[id] = REG_ANNULUS;
            else this.regionType[id] = REG_ROTOR_COVER;
          } else if (!this.isLaserDsa && !this.isPyraAnneal && !this.isMattsonHelios && !this.isScreenFla && xPhys >= this.xSvFluidLeft && x <= 0 && Math.abs(z) <= this.svHalfW) {
            // Closed Slit Valve recessed transfer tunnel pocket at 9 o'clock (Vulcan / Radiance ONLY)
            this.cellType[id] = TOP_FLUID;
            this.regionType[id] = REG_SLIT_VALVE;
          }
        }
      }

      const exhaustHalfAngle = this.exhaustArcDeg * (Math.PI / 180);
      const dsaInletHalfAngle = this.dsaInletArcDeg * (Math.PI / 180);
      const flaInletHalfAngle = this.flaInletArcDeg * (Math.PI / 180);

      // Astra DSA (v98): Sculpted Open-Top Quartz Riverbed Flow-Guide Block near Left 9 o'clock Slit Valve / Door-side Exhaust
      //   - Outer arc hugs chamber inner wall (rFluidMax); inner arc keeps 6 mm clearance outside Heated Vacuum Chuck (rGuideIn).
      //   - Central open converging river channel (河道) smoothly funnels gas from wide wafer-side mouth (±42°)
      //     directly into the 100% open Door-side Exhaust opening (±20°), with NO flat perforated cover plate!
      //   - Flanking upper & lower curved quartz embankments (up to ±58°) are solid TOP_WALL boundaries in CFD.
      if (this.isLaserDsa) {
        const shOverlapM = ((ch.shadowRingOverlapMm || 3.0) * 1e-3);
        this.hasShadowRing = !!ch.hasShadowRing;
        this.RshadowIn = Math.max(0.10, this.Rwafer - shOverlapM);
        this.RshadowOut = ((ch.shadowRingOutRadMm || 164.0) * 1e-3);
        const rGuideIn = Math.min(rFluidMax - 0.020, Math.max(this.Rchuck + 0.006, this.RshadowOut + 0.004));
        const rGuideOut = rFluidMax;
        const bankOuterRad = 58 * (Math.PI / 180);
        const mouthHalfRad = 42 * (Math.PI / 180);
        const wMouthHalf = rGuideIn * Math.sin(mouthHalfRad);
        const wExitHalf = rGuideOut * Math.sin(exhaustHalfAngle);
        let bankCount = 0;

        for (let j = 0; j < n; j++) {
          const z = (j + 0.5) * this.dx - cz;
          for (let i = 0; i < n; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const x = (i + 0.5) * this.dx - cx;
            if (x >= 0) continue;
            const r = Math.hypot(x, z);
            if (r < rGuideIn || r > rGuideOut) continue;
            const angFromNegX = Math.abs(Math.atan2(z, -x));
            if (angFromNegX > bankOuterRad) continue;
            const t = Math.max(0, Math.min(1, (r - rGuideIn) / Math.max(1e-6, rGuideOut - rGuideIn)));
            const sCurve = 0.5 - 0.5 * Math.cos(Math.PI * t);
            const halfChanZ = wMouthHalf * (1 - sCurve) + wExitHalf * sCurve;
            if (Math.abs(z) > halfChanZ) {
              this.cellType[id] = TOP_WALL;
              this.quartzGuideMask[id] = 1;
              bankCount++;
            } else {
              this.quartzChannelMask[id] = 1;
            }
          }
        }
        if (bankCount > 0) {
          this.hasQuartzFlowGuide = true;
          this.quartzFlowGuide = {
            rInner: rGuideIn,
            rOuter: rGuideOut,
            bankOuterRad,
            mouthHalfRad,
            exhaustHalfAngle,
            wMouthHalf,
            wExitHalf
          };
        }
      }

      // Face flags
      this.uFlag.fill(TFACE_SOLID);
      this.vFlag.fill(TFACE_SOLID);

      this.inletFaces = [];
      this.outletFaces = [];
      this.outletVFaces = [];

      for (let j = 0; j < n; j++) {
        const z = (j + 0.5) * this.dx - cz;
        for (let i = 1; i < n; i++) {
          const leftFluid = this.cellType[this.idx(i - 1, j)] === TOP_FLUID;
          const rightFluid = this.cellType[this.idx(i, j)] === TOP_FLUID;
          const uid = this.uIdx(i, j);

          if (leftFluid && rightFluid) {
            this.uFlag[uid] = TFACE_INTERIOR;
          } else if (this.isPyraAnneal) {
            // Producer Pyra drains symmetrically through 360° perimeter baseRingSink; outer circular wall is solid
          } else if (this.isScreenFla && !leftFluid && rightFluid) {
            // SCREEN LA-3000-U (v102): Left 9 o'clock Gate-Valve-Side ATM Exhaust Port (outward normal = -x)
            const x = i * this.dx - cx;
            const angFromNegX = Math.abs(Math.atan2(z, -x));
            if (x < 0 && angFromNegX <= exhaustHalfAngle) {
              this.uFlag[uid] = TFACE_OUTLET;
              this.outletFaces.push({ i, j, uid, dir: -1 });
            }
          } else if (this.isScreenFla && leftFluid && !rightFluid) {
            // SCREEN LA-3000-U (v102): Right 3 o'clock wall is solid (360° upper Gas Ring supplies via inletSource; Exhaust is at Left Gate Valve!)
          } else if (this.isLaserDsa && !leftFluid && rightFluid) {
            // Astra DSA: Left 9 o'clock Door-side Exhaust (outward normal = -x)
            const x = i * this.dx - cx;
            const angFromNegX = Math.abs(Math.atan2(z, -x));
            if (x < 0 && angFromNegX <= exhaustHalfAngle) {
              this.uFlag[uid] = TFACE_OUTLET;
              this.outletFaces.push({ i, j, uid, dir: -1 });
            }
          } else if (this.isLaserDsa && leftFluid && !rightFluid) {
            // Astra DSA: Right 3 o'clock Main Process Gas Inlet (opposite Door, flowing leftward -x)
            const x = i * this.dx - cx;
            const angFromPosX = Math.abs(Math.atan2(z, x));
            if (x > 0 && angFromPosX <= dsaInletHalfAngle) {
              this.uFlag[uid] = TFACE_INLET;
              this.inletFaces.push({ i, j, uid, z, ang: Math.atan2(z, x) });
            }
          } else if (!this.isLaserDsa && leftFluid && !rightFluid) {
            const x = i * this.dx - cx;
            const angFromPosX = Math.abs(Math.atan2(z, x));
            if (x > 0 && angFromPosX <= exhaustHalfAngle) {
              this.uFlag[uid] = TFACE_OUTLET;
              this.outletFaces.push({ i, j, uid, dir: 1 });
            }
          }
        }
      }

      for (let j = 1; j < n; j++) {
        const z = j * this.dx - cz;
        for (let i = 0; i < n; i++) {
          const botFluid = this.cellType[this.idx(i, j - 1)] === TOP_FLUID;
          const topFluid = this.cellType[this.idx(i, j)] === TOP_FLUID;
          const vid = this.vIdx(i, j);
          if (botFluid && topFluid) {
            this.vFlag[vid] = TFACE_INTERIOR;
          } else if (this.isPyraAnneal) {
            // Producer Pyra drains symmetrically through 360° perimeter baseRingSink; outer circular wall is solid
          } else if (this.isLaserDsa && botFluid !== topFluid) {
            // Astra DSA: Curved boundary faces along Left 9 o'clock Door-side Exhaust arc
            const x = (i + 0.5) * this.dx - cx;
            const angFromNegX = Math.abs(Math.atan2(z, -x));
            if (x < 0 && angFromNegX <= exhaustHalfAngle) {
              this.vFlag[vid] = TFACE_OUTLET;
              this.outletVFaces.push({ i, j, vid, dir: botFluid ? 1 : -1 });
            }
          } else if (!this.isLaserDsa && botFluid !== topFluid) {
            const x = (i + 0.5) * this.dx - cx;
            const angFromPosX = Math.abs(Math.atan2(z, x));
            if (x > 0 && angFromPosX <= exhaustHalfAngle) {
              this.vFlag[vid] = TFACE_OUTLET;
              this.outletVFaces.push({ i, j, vid, dir: botFluid ? 1 : -1 });
            }
          }
        }
      }

      this.rFluidMax = rFluidMax;
      this.rSinkInner = rFluidMax;

      // Astra DSA (v98): Real fab chamber has NO flat perforated cover plate over the left 9 o'clock Door-side Exhaust arc.
      // Keep exhaust opening cleanly unobstructed (hasExhaustInsert = false).
      if (this.isLaserDsa) {
        this.hasExhaustInsert = false;
        this.exhaustInsert = null;
      }

      this.updateBoundaryVelocities();
    }

    updateBoundaryVelocities() {
      const p = this.params;
      const ch = this.getChamber();
      const Tw = p.waferTempC + 273.15;
      const Twin = p.windowTempC + 273.15;
      const Tmean = 0.55 * Twin + 0.45 * Tw;
      const effPressureTorr = this.getEffectivePressureTorr();

      const o2Frac = Math.min(0.5, Math.max(0, p.o2SetPpm * 1e-6));
      const o2FlowSlm = p.carrierFlowSlm * (o2Frac / Math.max(0.5, 1 - o2Frac));
      const totalTopSlm = Math.max(0.05, p.carrierFlowSlm + o2FlowSlm);
      const lowerPurgeSlm = (ch.id === 'radiance_300' || ch.id === 'vulcan_300' || this.isLaserDsa || this.isPyraAnneal || this.isMattsonHelios || this.isScreenFla) ? 0 : Math.max(0, Math.min(20, Number(p.lowerPurgeSlm !== undefined ? p.lowerPurgeSlm : (ch.defaultLowerPurgeSlm || 2.0)) || 0));
      const heQuenchSccm = (ch.heatingSide === 'bottom') ? Math.max(0, Math.min(500, p.heQuenchSccm || 0)) : 0;
      const heQuenchSlm = heQuenchSccm / 1000.0;
      const heMoleFrac = heQuenchSlm / Math.max(1e-6, totalTopSlm + heQuenchSlm);
      const heGapFrac = heQuenchSccm > 0.5
        ? Math.min(0.45, heMoleFrac + 0.28 * (1 - Math.exp(-heQuenchSccm / 280)))
        : 0;

      this.heQuenchSccm = heQuenchSccm;
      this.heQuenchSlm = heQuenchSlm;
      this.heMoleFrac = heMoleFrac;
      this.heGapFrac = heGapFrac;
      this.lowerPurgeSlm = lowerPurgeSlm;
      this.gasProps = C.computeGasMixtureProperties
        ? C.computeGasMixtureProperties(p.gasId, effPressureTorr, Tmean, heMoleFrac, heGapFrac)
        : C.computeGasProperties(p.gasId, effPressureTorr, Tmean);

      // Actual 3D volumetric flow rate -> 2D horizontal depth-averaged flux Q_2D = Q_act / H_gap
      const scaleAct = (1 / 60000) * (C.STD_PRESS_TORR / Math.max(0.5, effPressureTorr)) * (Tmean / C.STD_TEMP_K);
      const qTopAct = totalTopSlm * scaleAct;
      const qHeAct = heQuenchSlm * scaleAct;
      const qPurgeAct = lowerPurgeSlm * scaleAct;
      const flux2D = qTopAct / this.Hgap; // m^2/s
      const fluxHe2D = qHeAct / this.Hgap;
      const fluxPurge2D = qPurgeAct / this.Hgap;
      this.flux2D = flux2D;

      this.uBC.fill(0);

      // SCREEN LA-3000-U (v102): 360° Upper Annular Gas Ring fed by TWO symmetric 180° Gas Entry Points
      // (Left 9 o'clock 50% + Right 3 o'clock 50% -> uniform perimeter ring nozzles -> Left 9 o'clock Gate-Valve-Side Exhaust)
      if (this.isScreenFla) {
        const n = this.n;
        this.insertManifold = null;
        this.insertOrifices = [];
        this.heNozzles = [];
        this.inletSource.fill(0);
        this.purgeSource.fill(0);
        this.inletSourceCells = [];

        const rOuterRing = this.rFluidMax || (this.R - 1.1 * this.dx);
        const rInnerRing = Math.max(this.Rsusceptor + 0.008, rOuterRing - 2.4 * this.dx);
        let ringSum = 0;
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const x = (i + 0.5) * this.dx - this.cx;
            const r = Math.hypot(x, z);
            if (r < rInnerRing || r > rOuterRing) continue;
            const ang = Math.atan2(z, x);
            // 180° symmetric modulation peaking at 10 o'clock (+150° = 5π/6) & diagonal 4 o'clock (-30° = -π/6) dual Gas Ring entries!
            const ang10 = (5.0 * Math.PI) / 6.0;
            const wRing = 1.0 + 0.22 * Math.cos(2.0 * (ang - ang10));
            this.inletSource[id] = wRing;
            ringSum += wRing * this.dx * this.dx;
          }
        }
        if (ringSum > 1e-9) {
          const ringScale = flux2D / ringSum;
          for (let j = 1; j < n - 1; j++) {
            for (let i = 1; i < n - 1; i++) {
              const id = this.idx(i, j);
              if (this.inletSource[id] > 0) {
                this.inletSource[id] *= ringScale;
                this.inletSourceCells.push({ i, j, id, src: this.inletSource[id] });
              }
            }
          }
        }

        this.uBulkRef = flux2D / Math.max(0.05, this.D * 0.85);
        this.qTopAct = qTopAct;
        this.qPurgeAct = 0;
        this.TmeanRef = Tmean;

        const leakCellsFla = [];
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          if (Math.abs(z) > this.Rwafer * 0.45) continue;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const x = (i + 0.5) * this.dx - this.cx;
            if (x < -this.R + 3.2 * this.dx) leakCellsFla.push(id);
          }
        }
        this.o2LeakCells = leakCellsFla;
        this.o2LeakAreaM2 = leakCellsFla.length * this.dx * this.dx;
        return;
      }

      // Mattson Helios® XP: Right 3 o'clock uniform ATM Gas Inlet (82% horizontal) + upper TGF Tube (18% multi-hole along x-axis)
      // -> Left 9 o'clock Door-side Exhaust (STEAG/AST US5965047A route) + rotating 300 mm wafer swirl
      if (this.isMattsonHelios) {
        const n = this.n;
        this.insertManifold = null;
        this.insertOrifices = [];
        this.heNozzles = [];
        this.inletSource.fill(0);
        this.purgeSource.fill(0);
        this.inletSourceCells = [];

        const tgfFrac = 0.18;
        const fluxRight2D = flux2D * (1.0 - tgfFrac);
        const fluxTgf2D = flux2D * tgfFrac;

        // Vertical multi-zone porous side inlet plate (26/60/61) flush along square right wall (82% of total flow)
        const inHalfZ = Math.max(0.04, this.heliosInletHalfZ || (this.R * 0.80));
        let wInSum = 0;
        const inWeights = [];
        for (const f of this.inletFaces) {
          const sNorm = Math.max(-1, Math.min(1, f.z / inHalfZ));
          const wt = Math.max(0.65, 1.0 - 0.30 * sNorm * sNorm);
          wInSum += wt * this.dx;
          inWeights.push(wt);
        }
        if (wInSum > 1e-9) {
          const uPeakIn = fluxRight2D / wInSum;
          for (let k = 0; k < this.inletFaces.length; k++) {
            this.uBC[this.inletFaces[k].uid] = -uPeakIn * inWeights[k];
          }
        }

        // Uniform downward area source distributed strictly inside the central porous array (42/44)
        // of Porous Quartz Distribution Plate / Liner Plate (36), ZERO source in solid outer rim (46)!
        const rPorousMax = Math.max(0.04, this.RlinerPorous || 0.146);
        let tgfRawSum = 0;
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const xRel = (i + 0.5) * this.dx - this.cx;
            const rDist = Math.hypot(xRel, z);
            if (rDist > rPorousMax) continue; // Strictly zero source outside porous array (solid rim 46)
            const rNorm = rDist / rPorousMax;
            const wArea = Math.max(0.78, 1.0 - 0.18 * Math.pow(rNorm, 4));
            this.inletSource[id] = wArea;
            tgfRawSum += wArea * this.dx * this.dx;
          }
        }
        if (tgfRawSum > 1e-9) {
          const tgfScale = fluxTgf2D / tgfRawSum;
          for (let j = 1; j < n - 1; j++) {
            for (let i = 1; i < n - 1; i++) {
              const id = this.idx(i, j);
              if (this.inletSource[id] > 0) {
                this.inletSource[id] *= tgfScale;
                this.inletSourceCells.push({ i, j, id, src: this.inletSource[id] });
              }
            }
          }
        }

        this.uBulkRef = flux2D / Math.max(0.05, this.D * 0.85);
        this.qTopAct = qTopAct;
        this.qPurgeAct = 0;
        this.TmeanRef = Tmean;

        const leakCellsHelios = [];
        const xLeftBoundH = -(this.heliosHalfW || this.R);
        const zExhLimH = this.heliosExhHalfZ || (this.Rwafer * 0.45);
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          if (Math.abs(z) > zExhLimH) continue;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const x = (i + 0.5) * this.dx - this.cx;
            if (x < xLeftBoundH + 3.2 * this.dx) leakCellsHelios.push(id);
          }
        }
        this.o2LeakCells = leakCellsHelios;
        this.o2LeakAreaM2 = leakCellsHelios.length * this.dx * this.dx;
        return;
      }

      // Producer Pyra Anneal Twin Site: Dual Top Matte Showerheads (50% Site A / 50% Site B)
      // uniform circular area injection draining independently to each site's Heater Inner-Bottom Exhaust
      if (this.isPyraAnneal) {
        const n = this.n;
        this.insertManifold = null;
        this.insertOrifices = [];
        this.heNozzles = [];
        this.inletSource.fill(0);
        this.purgeSource.fill(0);
        this.inletSourceCells = [];

        const rSh = this.Rshowerhead || 0.158;
        const sites = (this.twinSites && this.twinSites.A && this.twinSites.B)
          ? [this.twinSites.A, this.twinSites.B]
          : [{ cx: this.cx, cz: this.cz }];
        const fluxPerSite = flux2D / sites.length;

        for (let sk = 0; sk < sites.length; sk++) {
          const site = sites[sk];
          let rawSum = 0;
          const siteCells = [];
          for (let j = 1; j < n - 1; j++) {
            const z = (j + 0.5) * this.dx - site.cz;
            for (let i = 1; i < n - 1; i++) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== TOP_FLUID) continue;
              const x = (i + 0.5) * this.dx - site.cx;
              const r = Math.hypot(x, z);
              if (r <= rSh) {
                const rFrac = r / Math.max(1e-4, rSh);
                const w = Math.max(0.84, 1.0 - 0.14 * Math.pow(rFrac, 4));
                rawSum += w * this.dx * this.dx;
                siteCells.push({ i, j, id, w });
              }
            }
          }
          const scaleSh = fluxPerSite / Math.max(1e-9, rawSum);
          for (let k = 0; k < siteCells.length; k++) {
            const cCell = siteCells[k];
            const srcVal = cCell.w * scaleSh;
            this.inletSource[cCell.id] += srcVal;
            this.inletSourceCells.push({ i: cCell.i, j: cCell.j, id: cCell.id, src: this.inletSource[cCell.id] });
          }
        }

        this.uBulkRef = fluxPerSite / Math.max(0.05, Math.PI * this.Rwafer);
        this.qTopAct = qTopAct;
        this.qPurgeAct = 0;
        this.TmeanRef = Tmean;

        // Fault 4 O2 micro-leak cells along Dual Slit Valves (front 6 o'clock edge of Site A & Site B)
        const leakCellsPyra = [];
        for (const site of sites) {
          for (let j = 1; j < n - 1; j++) {
            const z = (j + 0.5) * this.dx - site.cz;
            if (z > -this.R + 3.2 * this.dx) continue;
            for (let i = 1; i < n - 1; i++) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== TOP_FLUID) continue;
              const x = (i + 0.5) * this.dx - site.cx;
              if (Math.abs(x) <= this.Rwafer * 0.45) leakCellsPyra.push(id);
            }
          }
        }
        this.o2LeakCells = leakCellsPyra;
        this.o2LeakAreaM2 = leakCellsPyra.length * this.dx * this.dx;
        return;
      }

      // Veeco LSA101®: Open Atmospheric Ambient (~760 Torr) — NO forced inlet jets, NO N2 purge curtain!
      if (this.isVeecoLsa) {
        this.insertManifold = null;
        this.insertOrifices = [];
        this.heNozzles = [];
        this.inletSource.fill(0);
        this.purgeSource.fill(0);
        this.inletSourceCells = [];
        const lsaSt = this.lsaThermalModel ? this.lsaThermalModel.getState() : null;
        const stageSpd = lsaSt ? Math.min(0.35, Math.max(0.03, (lsaSt.scanSpeedMmS || 100) * 0.0008)) : 0.09;
        this.uBulkRef = stageSpd;
        this.qTopAct = 1e-4;
        this.qPurgeAct = 0;
        this.windowPurgeSlm = 0;
        this.TmeanRef = Math.max(298.15, 0.72 * 298.15 + 0.28 * Tw);
        this.gasProps = C.computeGasMixtureProperties
          ? C.computeGasMixtureProperties('N2', 760.0, this.TmeanRef, 0, 0)
          : C.computeGasProperties('N2', 760.0, this.TmeanRef);
        this.o2LeakCells = [];
        this.o2LeakAreaM2 = 0;
        return;
      }

      // Astra DSA: Right-side (3 o'clock, opposite Door) Main Process Gas Inlet -> Left-side (9 o'clock) Door-side Exhaust
      //   - 100% of main process gas enters via Right 3 o'clock TFACE_INLET boundary (uBC < 0, flowing right-to-left)
      //   - Top Laser Optics Window retains ONLY a trace protective Window Purge (purgeSource around Rwin, <= 15% of main flow)
      //   - NO Shield Exhaust, NO dual-layer shield inlets, NO 360° Perimeter Exhaust
      if (this.isLaserDsa) {
        const n = this.n;
        this.insertManifold = null;
        this.insertOrifices = [];
        this.heNozzles = [];
        this.inletSource.fill(0);
        this.purgeSource.fill(0);
        this.inletSourceCells = [];

        // 1. Parabolic leftward (-x) profile across Right 3 o'clock Main Gas Inlet faces
        const dsaInletHalfRad = (this.dsaInletArcDeg || 26) * (Math.PI / 180);
        let wInSum = 0;
        const inWeights = [];
        for (const f of this.inletFaces) {
          const sNorm = dsaInletHalfRad > 1e-4 ? (f.ang / dsaInletHalfRad) : 0;
          const wt = Math.max(0.32, 1.0 - 0.62 * sNorm * sNorm);
          wInSum += wt * this.dx;
          inWeights.push(wt);
        }
        if (wInSum > 1e-9) {
          const uPeakIn = flux2D / wInSum;
          for (let k = 0; k < this.inletFaces.length; k++) {
            this.uBC[this.inletFaces[k].uid] = -uPeakIn * inWeights[k];
          }
        }

        // Astra DSA has no top Window Purge source.
        const traceWinPurgeSlm = 0;
        const qWinTraceAct = traceWinPurgeSlm * scaleAct;
        const fluxWinTrace2D = qWinTraceAct / this.Hgap;
        if (traceWinPurgeSlm > 0.01) {
          const sigmaWin = Math.max(1.2 * this.dx, 0.008);
          let pRawSum = 0;
          for (let j = 1; j < n - 1; j++) {
            const z = (j + 0.5) * this.dx - this.cz;
            for (let i = 1; i < n - 1; i++) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== TOP_FLUID) continue;
              const x = (i + 0.5) * this.dx - this.cx;
              const dr = Math.hypot(x, z) - this.Rwin;
              if (Math.abs(dr) > 3.0 * sigmaWin) continue;
              const w = Math.exp(-0.5 * (dr * dr) / (sigmaWin * sigmaWin));
              if (w > 1e-4) {
                this.purgeSource[id] = w;
                pRawSum += w * this.dx * this.dx;
              }
            }
          }
          if (pRawSum > 1e-9) {
            const pScale = fluxWinTrace2D / pRawSum;
            for (let k = 0; k < this.nCells; k++) {
              if (this.purgeSource[k] > 0) this.purgeSource[k] *= pScale;
            }
          }
        }

        this.uBulkRef = (flux2D + 0.5 * fluxWinTrace2D) / Math.max(0.05, this.D * 0.85);
        this.qTopAct = qTopAct + qWinTraceAct;
        this.qPurgeAct = qWinTraceAct;
        this.windowPurgeSlm = traceWinPurgeSlm;
        this.TmeanRef = Tmean;

        // Fault 4 O2 micro-leak cells along left Door-side seal
        const leakCellsDsa = [];
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          if (Math.abs(z) > this.Rwafer * 0.42) continue;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const x = (i + 0.5) * this.dx - this.cx;
            if (x < -this.R + 3.2 * this.dx) leakCellsDsa.push(id);
          }
        }
        this.o2LeakCells = leakCellsDsa;
        this.o2LeakAreaM2 = leakCellsDsa.length * this.dx * this.dx;
        return;
      }

      const inletHalfAngle = 32 * (Math.PI / 180);
      const insertType = p.insertType || 'uniform';
      const nHoles = Math.max(5, Math.min(40, p.insertHoles || 30));
      const holeDiaMm = Math.max(0.5, Math.min(5.0, p.insertHoleDiaMm || 1.0));
      const tiltDeg = Math.max(-90, Math.min(90, p.insertAngleDeg !== undefined ? p.insertAngleDeg : -90));
      const absSinTilt = Math.abs(Math.sin((tiltDeg * Math.PI) / 180));

      // Solve exact 1D internal Dividing Manifold flow distribution across all N orifices
      // (single-end directional feed creates friction drop vs dead-end static pressure regain!)
      const manifold = C.computeInsertManifold(Object.assign({}, p, { pressureTorr: effPressureTorr }), this.getChamber());
      this.insertManifold = manifold;

      // Build discrete orifice metadata along the STRAIGHT linear Gas Insert bar (Injection Cartridge 304, US8888916B2)
      // mounted vertically across the 9 o'clock Slit Valve tunnel throat at constant x = xInsert!
      // Hole k=0 is TOP (+insertHalfZ, +z), k=N-1 is BOTTOM (-insertHalfZ, -z)
      this.insertOrifices = [];
      this.inletSource.fill(0);
      this.inletSourceCells = [];
      this.xInsert = this.cx - this.R - this.D * 0.022; // Straight bar seated in Base Ring ceiling notch (~9.5mm left of chamber circle)
      this.insertHalfZ = Math.min(this.svHalfW - 1.5 * this.dx, this.Rwafer * 0.88); // ~264 mm straight linear array across 300mm wafer
      const diffuseFactor = 1.0 + 1.15 * absSinTilt;
      const sigmaX = Math.max(0.85 * this.dx, 0.005);
      const sigmaZ = Math.max(0.75 * this.dx, holeDiaMm * 1e-3 * 0.85 * diffuseFactor);

      if (insertType !== 'none' && manifold.hasInsert) {
        for (let k = 0; k < manifold.N; k++) {
          const s = manifold.N > 1 ? (1 - (2 * k) / (manifold.N - 1)) : 0; // +1 top .. -1 bottom
          const mh = manifold.holes[k];
          const xHole = this.xInsert;
          const zHole = this.cz + s * this.insertHalfZ;
          const ang = Math.atan2(zHole - this.cz, this.cx - xHole);
          this.insertOrifices.push({
            index: k,
            s,
            ang,
            x: xHole,
            z: zHole,
            dMm: mh.dMm,
            ratio: mh.ratio,
            exitSpeed: mh.exitSpeed,
            effSpeed: mh.effSpeed,
            deltaPPa: mh.deltaPPa,
            choked: mh.choked,
            areaWeight: mh.ratio
          });
        }
      }

      // Deposit distributed volumetric mass source S_mass(i,j) along straight Gas Insert bar inside the Slit Valve throat!
      const n = this.n;
      let rawSum = 0;
      for (let j = 1; j < n - 1; j++) {
        const z = (j + 0.5) * this.dx;
        if (Math.abs(z - this.cz) > this.svHalfW + this.dx) continue;
        for (let i = 1; i < n - 1; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== TOP_FLUID) continue;
          const x = (i + 0.5) * this.dx;
          if (x > this.cx - this.R * 0.68) continue;

          let w = 0;
          if (insertType === 'none') {
            const dx0 = x - this.xInsert;
            const zRel = (z - this.cz) / Math.max(1e-4, this.insertHalfZ);
            if (Math.abs(zRel) <= 1.0 && Math.abs(dx0) < 2.2 * this.dx) {
              w = Math.exp(-0.5 * (dx0 * dx0) / (sigmaX * sigmaX)) * Math.max(0.2, 1 - 0.7 * zRel * zRel);
            }
          } else {
            for (const h of this.insertOrifices) {
              const dxh = x - h.x;
              const dzh = z - h.z;
              if (Math.abs(dxh) > 3.0 * sigmaX || Math.abs(dzh) > 3.2 * sigmaZ) continue;
              w += h.ratio * Math.exp(-0.5 * ((dxh * dxh) / (sigmaX * sigmaX) + (dzh * dzh) / (sigmaZ * sigmaZ)));
            }
          }
          if (w > 1e-4) {
            this.inletSource[id] = w;
            rawSum += w * this.dx * this.dx;
          }
        }
      }

      const srcScale = flux2D / Math.max(1e-9, rawSum);
      for (let j = 1; j < n - 1; j++) {
        for (let i = 1; i < n - 1; i++) {
          const id = this.idx(i, j);
          if (this.inletSource[id] > 0) {
            this.inletSource[id] *= srcScale;
          }
        }
      }

      // Authentic 2-Hole Vulcan Upper Reflector He Quench Port coordinates (US8980767B2):
      // Symmetric pair at x = cx ± 0.422 * R_wafer (~±63.3 mm) on z = cz, matching Side View 1-to-1 and clear of P1–P7!
      this.heNozzles = [];
      if (ch.heatingSide === 'bottom') {
        const rHe = this.Rwafer * 0.422;
        this.heNozzles.push(
          { x: this.cx - rHe, z: this.cz, id: 'He1' },
          { x: this.cx + rHe, z: this.cz, id: 'He2' }
        );
      }

      // Deposit Vulcan Upper Reflector 2-Hole He Quench micro-source over wafer when active!
      if (heQuenchSccm > 0.5 && this.heNozzles.length > 0) {
        const sigmaHe = Math.max(0.85 * this.dx, 0.007);
        const heRaw = new Float32Array(this.nCells);
        let heRawSum = 0;
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const x = (i + 0.5) * this.dx;
            let w = 0;
            for (const nz of this.heNozzles) {
              const dxh = x - nz.x;
              const dzh = z - nz.z;
              const d2 = dxh * dxh + dzh * dzh;
              if (d2 > 9 * sigmaHe * sigmaHe) continue;
              w += Math.exp(-0.5 * d2 / (sigmaHe * sigmaHe));
            }
            if (w > 1e-4) {
              heRaw[id] = w;
              heRawSum += w * this.dx * this.dx;
            }
          }
        }
        const heScale = fluxHe2D / Math.max(1e-9, heRawSum);
        for (let k = 0; k < this.nCells; k++) {
          if (heRaw[k] > 0) this.inletSource[k] += heRaw[k] * heScale;
        }
      }

      for (let j = 1; j < n - 1; j++) {
        for (let i = 1; i < n - 1; i++) {
          const id = this.idx(i, j);
          if (this.inletSource[id] > 0) {
            this.inletSourceCells.push({ i, j, id, src: this.inletSource[id] });
          }
        }
      }

      // 下腔惰性氣體 Purge 經 360° 旋轉間隙上湧至上視流場（維持與剖面求解器一致之質量守恆與 O2 稀釋效應）：
      //   - Vulcan：沿 Support Ring 外緣與腔壁間 3 mm 旋轉間隙均勻上湧
      //   - Radiance：沿 Edge Ring 與 Rotor Cover 間 3 mm 旋轉間隙均勻上湧
      this.purgeSource.fill(0);
      if (lowerPurgeSlm > 0.01) {
        const rGapCenter = this.isFourLayer
          ? Math.min(this.rFluidMax - 0.6 * this.dx, this.RsuppRingOut)
          : (0.5 * (this.Redge + this.RbaffleIn));
        const sigmaGap = Math.max(0.85 * this.dx, 0.004); // 工程可調參數：上視圖旋轉間隙上湧環帶寬度 (m)
        let pRawSum = 0;
        for (let j = 1; j < n - 1; j++) {
          const z = (j + 0.5) * this.dx - this.cz;
          for (let i = 1; i < n - 1; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID || this.regionType[id] === REG_SLIT_VALVE) continue;
            const x = (i + 0.5) * this.dx - this.cx;
            const dr = Math.hypot(x, z) - rGapCenter;
            if (Math.abs(dr) > 3.0 * sigmaGap) continue;
            const w = Math.exp(-0.5 * (dr * dr) / (sigmaGap * sigmaGap));
            if (w > 1e-4) {
              this.purgeSource[id] = w;
              pRawSum += w * this.dx * this.dx;
            }
          }
        }
        if (pRawSum > 1e-9) {
          const pScale = fluxPurge2D / pRawSum;
          for (let k = 0; k < this.nCells; k++) {
            if (this.purgeSource[k] > 0) this.purgeSource[k] *= pScale;
          }
        }
      }

      this.uBulkRef = (flux2D + 0.65 * fluxHe2D + 0.35 * fluxPurge2D) / (this.D * 0.85);
      this.qTopAct = qTopAct + qHeAct;
      this.qPurgeAct = qPurgeAct;
      this.TmeanRef = Tmean;

      // Identify left Slit Valve / O-ring O2 micro-leak cells for Top-Down view (Fault 4)
      const leakCells = [];
      for (let j = 1; j < n - 1; j++) {
        for (let i = 1; i < n - 1; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== TOP_FLUID || this.regionType[id] !== REG_SLIT_VALVE) continue;
          const x = (i + 0.5) * this.dx;
          if (x <= this.xInsert + 1.5 * this.dx) {
            leakCells.push(id);
          }
        }
      }
      this.o2LeakCells = leakCells;
      this.o2LeakAreaM2 = leakCells.length * this.dx * this.dx;
    }

    resetFields(initialO2Ppm) {
      const p = this.params;
      const Tw = p.waferTempC + 273.15;
      const Twin = p.windowTempC + 273.15;
      const initO2 = typeof initialO2Ppm === 'number' ? initialO2Ppm : p.o2SetPpm;

      this.u.fill(0);
      this.v.fill(0);
      this.p.fill(0);
      this.age.fill(0);
      this.vort.fill(0);
      this.speed.fill(0);
      this.simTime = 0;
      this.actualPressureTorr = this.params.pressureTorr;

      for (let j = 0; j < this.n; j++) {
        for (let i = 0; i < this.n; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== TOP_FLUID) {
            this.T[id] = Twin + 15;
            this.O2[id] = 0;
            continue;
          }
          const reg = this.regionType[id];
          if (reg === REG_WAFER) this.T[id] = 0.50 * Tw + 0.50 * Twin;
          else if (reg === REG_FLA_SUSCEPTOR) this.T[id] = 0.42 * Tw + 0.58 * Twin;
          else if (reg === REG_HELIOS_HOTSHIELD) this.T[id] = 0.46 * Tw + 0.54 * Twin;
          else if (reg === REG_EDGE_RING) this.T[id] = 0.42 * Tw + 0.58 * Twin;
          else if (reg === REG_SUPPORT_RING) this.T[id] = 0.36 * Tw + 0.64 * Twin;
          else if (reg === REG_ROTOR_COVER) this.T[id] = 0.34 * Tw + 0.66 * Twin;
          else if (reg === REG_SLIT_VALVE) this.T[id] = Twin + 12;
          else this.T[id] = Twin + 25;

          this.O2[id] = initO2;
        }
      }

      // Seed mild initial flow for rapid startup:
      //   - Producer Pyra Twin Site: flow inside Site A -> Site A 3 o'clock Inner-Bottom Exhaust;
      //     flow inside Site B -> Site B 9 o'clock Inner-Bottom Exhaust (isolated sites)
      //   - Astra DSA: horizontal right-to-left (-x) cross-flow from right Gas Inlet to left Door-side Exhaust
      //   - Vulcan / Radiance: horizontal left-to-right cross-flow
      if (this.isPyraAnneal && this.twinSites) {
        const sA = this.twinSites.A;
        const sB = this.twinSites.B;
        const rScale = Math.max(0.08, this.R);
        for (let j = 0; j < this.n; j++) {
          const zPhys = (j + 0.5) * this.dx;
          for (let i = 1; i < this.n; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) {
              const xPhys = i * this.dx;
              const site = xPhys < this.cx ? sA : sB;
              const dxE = (site.exhX !== undefined ? site.exhX : this.cx) - xPhys;
              const dzE = (site.exhZ !== undefined ? site.exhZ : this.cz) - zPhys;
              const dist = Math.max(0.02, Math.hypot(dxE, dzE));
              this.u[uid] = this.uBulkRef * 0.55 * (dxE / dist) * Math.min(1, dist / rScale + 0.25);
            }
          }
        }
        for (let j = 1; j < this.n; j++) {
          const zPhys = j * this.dx;
          for (let i = 0; i < this.n; i++) {
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] === TFACE_INTERIOR) {
              const xPhys = (i + 0.5) * this.dx;
              const site = xPhys < this.cx ? sA : sB;
              const dxE = (site.exhX !== undefined ? site.exhX : this.cx) - xPhys;
              const dzE = (site.exhZ !== undefined ? site.exhZ : this.cz) - zPhys;
              const dist = Math.max(0.02, Math.hypot(dxE, dzE));
              this.v[vid] = this.uBulkRef * 0.45 * (dzE / dist) * Math.min(1, dist / rScale + 0.20);
            }
          }
        }
      } else if (this.isPyraAnneal) {
        for (let j = 0; j < this.n; j++) {
          const rz = (j + 0.5) * this.dx - this.cz;
          for (let i = 1; i < this.n; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) {
              const rx = i * this.dx - this.cx;
              const r = Math.hypot(rx, rz);
              const rf = Math.min(1, r / Math.max(0.05, this.R));
              this.u[uid] = r > 1e-4 ? (this.uBulkRef * 0.65 * rf * (rx / r)) : 0;
            }
          }
        }
        for (let j = 1; j < this.n; j++) {
          const rz = j * this.dx - this.cz;
          for (let i = 0; i < this.n; i++) {
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] === TFACE_INTERIOR) {
              const rx = (i + 0.5) * this.dx - this.cx;
              const r = Math.hypot(rx, rz);
              const rf = Math.min(1, r / Math.max(0.05, this.R));
              this.v[vid] = r > 1e-4 ? (this.uBulkRef * 0.65 * rf * (rz / r)) : 0;
            }
          }
        }
      } else if (this.isVeecoLsa) {
        const lsaSt0 = this.lsaThermalModel ? this.lsaThermalModel.getState() : null;
        const dir0 = lsaSt0 ? (lsaSt0.stageVelDir || 1) : 1;
        for (let j = 1; j < this.n - 1; j++) {
          for (let i = 2; i < this.n - 1; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) {
              this.u[uid] = dir0 * 0.04;
            }
          }
        }
      } else if (this.isMattsonHelios) {
        for (let j = 0; j < this.n; j++) {
          for (let i = 1; i < this.n; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) {
              this.u[uid] = -this.uBulkRef * 0.7;
            } else if (this.uFlag[uid] === TFACE_INLET) {
              this.u[uid] = this.uBC[uid];
            }
          }
        }
      } else if (this.isLaserDsa) {
        for (let j = 0; j < this.n; j++) {
          for (let i = 1; i < this.n; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) {
              this.u[uid] = -this.uBulkRef * 0.7;
            } else if (this.uFlag[uid] === TFACE_INLET) {
              this.u[uid] = this.uBC[uid];
            }
          }
        }
      } else {
        for (let j = 0; j < this.n; j++) {
          for (let i = 1; i < this.n; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) {
              this.u[uid] = this.uBulkRef * 0.7;
            } else if (this.uFlag[uid] === TFACE_INLET) {
              this.u[uid] = this.uBC[uid];
            }
          }
        }
      }

      this.computeDerived();
    }

    triggerO2PurgeTest(startO2Ppm = 20000) {
      this.params.o2SetPpm = 0;
      this.updateBoundaryVelocities();
      for (let k = 0; k < this.nCells; k++) {
        if (this.cellType[k] === TOP_FLUID) {
          this.O2[k] = startO2Ppm;
          this.age[k] = 0;
        }
      }
      this.simTime = 0;
      this.computeDerived();
    }

    setParams(newParams) {
      const prevChamber = this.params.chamberId;
      const prevArc = this.exhaustArcDeg;
      const prevSvType = this.params.slitValveType;
      const prevSvFace = this.params.slitValveDoorFace;
      const prevMwbc = this.params.mwbcKit !== false;
      if (prevChamber !== 'radiance_300' && newParams && newParams.chamberId === 'radiance_300') {
        this._savedBeforeRadiance = { mwbcKit: this.params.mwbcKit, lowerPurgeSlm: this.params.lowerPurgeSlm };
      }
      Object.assign(this.params, newParams);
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
      if (this.params.rpm > ch.maxRpm) this.params.rpm = ch.maxRpm;
      if (this.params.lowerPurgeSlm === undefined || !Number.isFinite(Number(this.params.lowerPurgeSlm))) {
        this.params.lowerPurgeSlm = ch.defaultLowerPurgeSlm !== undefined ? ch.defaultLowerPurgeSlm : 2.0;
      } else {
        this.params.lowerPurgeSlm = Math.max(0, Math.min(20, Number(this.params.lowerPurgeSlm)));
      }
      const pMin = ch.minPressureTorr || 1;
      const pMax = ch.maxPressureTorr || 900;
      if (ch.isDifferentialPressure) {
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

      // Normalize Gas Insert & Fault parameters consistently with RTPCFDSolver
      const validInsertTypes = ['uniform', 'center', 'edge', 'none'];
      if (!validInsertTypes.includes(this.params.insertType)) this.params.insertType = 'uniform';
      const validFeedModes = ['single_top', 'single_bottom', 'dual'];
      if (!validFeedModes.includes(this.params.insertFeedMode)) this.params.insertFeedMode = 'single_top';
      this.params.insertHoles = Math.max(5, Math.min(40, Math.round(Number(this.params.insertHoles) || 30)));
      this.params.insertHoleDiaMm = Math.max(0.5, Math.min(3.0, Number(this.params.insertHoleDiaMm) || 1.0));
      const rawAng = Number(this.params.insertAngleDeg);
      this.params.insertAngleDeg = Number.isFinite(rawAng) ? Math.max(-90, Math.min(90, rawAng)) : -90;
      this.params.o2LeakPpm = Math.max(0, Math.min(500, Number(this.params.o2LeakPpm) || 0));
      this.params.pcvStuckEnabled = !!this.params.pcvStuckEnabled;
      this.params.pcvStuckOpenPct = Math.max(5, Math.min(100, Number(this.params.pcvStuckOpenPct) || 50));
      if (ch.chamberArch === 'mattson_helios') {
        const rawDtec = Number(this.params.dtecTopRatio);
        this.params.dtecTopRatio = Number.isFinite(rawDtec) ? Math.max(0.30, Math.min(0.70, rawDtec)) : 0.50;
      }
      if (!ch.hasLiftPins && !ch.hasRingTilt && !ch.hasLiftArm) {
        this.params.liftPinsRaised = false;
      } else if (prevChamber !== this.params.chamberId && newParams.liftPinsRaised === undefined) {
        this.params.liftPinsRaised = false;
      } else {
        this.params.liftPinsRaised = !!this.params.liftPinsRaised;
      }
      if (!this.params.pcvStuckEnabled || prevChamber !== this.params.chamberId) {
        this.actualPressureTorr = this.params.pressureTorr;
      }

      // When switching chamber without explicit overrides, reset to chamber defaults
      if (prevChamber !== this.params.chamberId) {
        if (newParams.exhaustArcDeg === undefined) this.params.exhaustArcDeg = ch.exhaustArcDeg || 16;
        if (newParams.slitValveType === undefined) this.params.slitValveType = ch.slitValveType || 'vulcan_lmotion';
      } else {
        this.params.slitValveType = C.normalizeSlitValveType(this.params.slitValveType, ch.slitValveType);
      }

      const targetArc = (typeof this.params.exhaustArcDeg === 'number' && this.params.exhaustArcDeg > 0)
        ? this.params.exhaustArcDeg
        : (ch.exhaustArcDeg || 16);
      const nextMwbc = this.params.mwbcKit !== false;

      if (prevChamber !== this.params.chamberId) {
        this.rebuildGeometry();
        this.resetFields();
      } else if (Math.abs(targetArc - prevArc) > 0.1 || prevSvType !== this.params.slitValveType || prevSvFace !== this.params.slitValveDoorFace || prevMwbc !== nextMwbc) {
        this.rebuildGeometry();
        const Twin = this.params.windowTempC + 273.15;
        for (let k = 0; k < this.nCells; k++) {
          if (this.cellType[k] !== TOP_FLUID) {
            this.T[k] = Twin + 15;
            this.O2[k] = 0;
            this.age[k] = 0;
            this.speed[k] = 0;
            this.p[k] = 0;
          } else if (this.T[k] < 250) {
            this.T[k] = Twin + 12;
            this.O2[k] = this.params.o2SetPpm;
          }
        }
        this.applyVelocityBC();
      } else {
        this.updateBoundaryVelocities();
        this.applyVelocityBC();
      }
    }

    applyVelocityBC() {
      for (let k = 0; k < this.nU; k++) {
        const fl = this.uFlag[k];
        if (fl === TFACE_SOLID) this.u[k] = 0;
        else if (fl === TFACE_INLET) this.u[k] = this.uBC[k];
      }
      for (let k = 0; k < this.nV; k++) {
        if (this.vFlag[k] === TFACE_SOLID) this.v[k] = 0;
      }
    }

    sampleU(x, z) {
      const n = this.n;
      const gx = Math.max(0, Math.min(n, x / this.dx));
      const gz = Math.max(0.5, Math.min(n - 0.5, z / this.dx)) - 0.5;
      const i0 = Math.min(n - 1, Math.floor(gx));
      const j0 = Math.min(n - 2, Math.max(0, Math.floor(gz)));
      const tx = gx - i0;
      const tz = gz - j0;
      const u00 = this.u[this.uIdx(i0, j0)];
      const u10 = this.u[this.uIdx(i0 + 1, j0)];
      const u01 = this.u[this.uIdx(i0, j0 + 1)];
      const u11 = this.u[this.uIdx(i0 + 1, j0 + 1)];
      return (1 - tz) * ((1 - tx) * u00 + tx * u10) + tz * ((1 - tx) * u01 + tx * u11);
    }

    sampleV(x, z) {
      const n = this.n;
      const gx = Math.max(0.5, Math.min(n - 0.5, x / this.dx)) - 0.5;
      const gz = Math.max(0, Math.min(n, z / this.dx));
      const i0 = Math.min(n - 2, Math.max(0, Math.floor(gx)));
      const j0 = Math.min(n - 1, Math.floor(gz));
      const tx = gx - i0;
      const tz = gz - j0;
      const v00 = this.v[this.vIdx(i0, j0)];
      const v10 = this.v[this.vIdx(i0 + 1, j0)];
      const v01 = this.v[this.vIdx(i0, j0 + 1)];
      const v11 = this.v[this.vIdx(i0 + 1, j0 + 1)];
      return (1 - tz) * ((1 - tx) * v00 + tx * v10) + tz * ((1 - tx) * v01 + tx * v11);
    }

    sampleCell(field, x, z, fallbackVal) {
      const n = this.n;
      const gx = Math.max(0.5, Math.min(n - 0.5, x / this.dx)) - 0.5;
      const gz = Math.max(0.5, Math.min(n - 0.5, z / this.dx)) - 0.5;
      const i0 = Math.min(n - 2, Math.max(0, Math.floor(gx)));
      const j0 = Math.min(n - 2, Math.max(0, Math.floor(gz)));
      const tx = gx - i0;
      const tz = gz - j0;

      const id00 = this.idx(i0, j0);
      const id10 = id00 + 1;
      const id01 = id00 + n;
      const id11 = id01 + 1;

      let wSum = 0;
      let vSum = 0;
      const w00 = (1 - tx) * (1 - tz);
      const w10 = tx * (1 - tz);
      const w01 = (1 - tx) * tz;
      const w11 = tx * tz;
      if (this.cellType[id00] === TOP_FLUID) { wSum += w00; vSum += w00 * field[id00]; }
      if (this.cellType[id10] === TOP_FLUID) { wSum += w10; vSum += w10 * field[id10]; }
      if (this.cellType[id01] === TOP_FLUID) { wSum += w01; vSum += w01 * field[id01]; }
      if (this.cellType[id11] === TOP_FLUID) { wSum += w11; vSum += w11 * field[id11]; }
      return wSum > 1e-5 ? vSum / wSum : fallbackVal;
    }

    /**
     * Advance horizontal 2D CFD simulation by physical timestep dt (can sync with cross-section dt)
     */
    step(dtOverride) {
      const n = this.n;
      const dx = this.dx;
      const invDx = 1 / dx;
      const invDx2 = invDx * invDx;
      const p = this.params;
      const props = this.gasProps;
      const nu = props.nu;
      const alpha = props.alpha;
      const D_o2 = props.D_species;
      const cx = this.cx;
      const cz = this.cz;

      // Adaptive CFL timestep (pause wafer/tray Couette swirl on Mattson Helios during single-side Ring-Tilt transfer)
      const effRpm = this.ringTiltRaised ? 0 : Math.max(0, p.rpm || 0);
      const omega = (2 * Math.PI * effRpm) / 60;
      const diskTipSpeed = omega * this.Rwafer;
      let maxVel = Math.max(0.05, this.uBulkRef, diskTipSpeed * 0.45);
      for (let k = 0; k < this.nU; k++) {
        const a = Math.abs(this.u[k]);
        if (a > maxVel) maxVel = a;
      }
      for (let k = 0; k < this.nV; k++) {
        const a = Math.abs(this.v[k]);
        if (a > maxVel) maxVel = a;
      }
      const dtCfl = 1.8 * (dx / maxVel);
      const dt = Math.max(1e-5, Math.min(dtOverride || 0.04, dtCfl));

      // -----------------------------------------------------------------------
      // 1. RK2 Semi-Lagrangian Momentum Advection
      // -----------------------------------------------------------------------
      for (let j = 0; j < n; j++) {
        const z = (j + 0.5) * dx;
        for (let i = 1; i < n; i++) {
          const uid = this.uIdx(i, j);
          if (this.uFlag[uid] !== TFACE_INTERIOR) {
            this.uTmp[uid] = this.u[uid];
            continue;
          }
          const x = i * dx;
          const u0 = this.u[uid];
          const v0 = this.sampleV(x, z);
          const xm = x - 0.5 * dt * u0;
          const zm = z - 0.5 * dt * v0;
          const um = this.sampleU(xm, zm);
          const vm = this.sampleV(xm, zm);
          this.uTmp[uid] = this.sampleU(x - dt * um, z - dt * vm);
        }
      }

      for (let j = 1; j < n; j++) {
        const z = j * dx;
        for (let i = 0; i < n; i++) {
          const vid = this.vIdx(i, j);
          if (this.vFlag[vid] !== TFACE_INTERIOR) {
            this.vTmp[vid] = this.v[vid];
            continue;
          }
          const x = (i + 0.5) * dx;
          const u0 = this.sampleU(x, z);
          const v0 = this.v[vid];
          const xm = x - 0.5 * dt * u0;
          const zm = z - 0.5 * dt * v0;
          const um = this.sampleU(xm, zm);
          const vm = this.sampleV(xm, zm);
          this.vTmp[vid] = this.sampleV(x - dt * um, z - dt * vm);
        }
      }

      // -----------------------------------------------------------------------
      // 2. Depth-Averaged Wall Friction + Rotating Wafer Couette Swirl + Centrifugal Pump
      // -----------------------------------------------------------------------
      const ReRot = (omega * this.Rwafer * this.Rwafer) / Math.max(1e-12, nu);
      const ReJetTop = (this.uBulkRef * 1.8 * this.Hgap) / Math.max(1e-12, nu);
      const chiTop = Math.max(
        Math.max(0, Math.min(1, (ReJetTop - 30) / 110)),
        Math.max(0, Math.min(1, (ReRot - 2200) / 10000))
      );

      // Effective vertical drag coefficient: laminar 12*nu/H^2 + Ekman shear at high RPM
      const gammaWall = (12 * nu) / (this.Hgap * this.Hgap) + 0.22 * Math.sqrt((nu * Math.max(0, omega)) / (this.Hgap * this.Hgap));
      // Average swirl coupling ratio across upper gap
      const swirlFrac = 0.24 + 0.24 / (1 + 0.012 * Math.sqrt(ReRot));
      const centrifCoeff = 0.055 / (1 + 0.005 * Math.sqrt(ReRot));

      const rRotOuter = this.isMattsonHelios ? this.Rwafer : (this.isFourLayer ? this.RsuppRingOut : this.Redge);
      for (let j = 0; j < n; j++) {
        const rz = (j + 0.5) * dx - cz;
        for (let i = 1; i < n; i++) {
          const uid = this.uIdx(i, j);
          if (this.uFlag[uid] !== TFACE_INTERIOR) continue;
          const rx = i * dx - cx;
          const r = Math.hypot(rx, rz);
          let uTarget = 0;
          let fCentrif = 0;
          if (r <= rRotOuter && omega > 0.01) {
            const diskMask = r <= this.Rwafer
              ? 1.0
              : Math.max(0, 1 - (r - this.Rwafer) / Math.max(1e-4, rRotOuter - this.Rwafer));
            uTarget = -swirlFrac * omega * rz * diskMask;
            fCentrif = centrifCoeff * omega * omega * rx * diskMask;
          }
          const drag = gammaWall * dt;
          this.uTmp[uid] = (this.uTmp[uid] + dt * fCentrif + drag * uTarget) / (1 + drag);
        }
      }

      for (let j = 1; j < n; j++) {
        const rz = j * dx - cz;
        for (let i = 0; i < n; i++) {
          const vid = this.vIdx(i, j);
          if (this.vFlag[vid] !== TFACE_INTERIOR) continue;
          const rx = (i + 0.5) * dx - cx;
          const r = Math.hypot(rx, rz);
          let vTarget = 0;
          let fCentrif = 0;
          if (r <= rRotOuter && omega > 0.01) {
            const diskMask = r <= this.Rwafer
              ? 1.0
              : Math.max(0, 1 - (r - this.Rwafer) / Math.max(1e-4, rRotOuter - this.Rwafer));
            vTarget = swirlFrac * omega * rx * diskMask;
            fCentrif = centrifCoeff * omega * omega * rz * diskMask;
          }
          const drag = gammaWall * dt;
          this.vTmp[vid] = (this.vTmp[vid] + dt * fCentrif + drag * vTarget) / (1 + drag);
        }
      }

      // Physics-scaled Vorticity Confinement + Inlet Multi-Nozzle Shear Perturbation in Top-Down Plane
      // Preserves corner recirculation vortices, swirling wakes & unsteady eddies at high Re / high ReRot
      if (chiTop > 0.03) {
        const epsVc = 0.36 * chiTop * dx;
        const maxVcDelta = 0.16 * Math.max(maxVel, 0.06);
        for (let j = 2; j < n - 2; j++) {
          for (let i = 2; i < n - 2; i++) {
            const id = this.idx(i, j);
            if (this.cellType[id] !== TOP_FLUID) continue;
            const wC = this.vort[id];
            if (Math.abs(wC) < 1e-3) continue;
            const dwdx = (Math.abs(this.vort[id + 1]) - Math.abs(this.vort[id - 1])) * (0.5 * invDx);
            const dwdz = (Math.abs(this.vort[id + n]) - Math.abs(this.vort[id - n])) * (0.5 * invDx);
            const mag = Math.hypot(dwdx, dwdz);
            if (mag < 1e-5) continue;
            const nxV = dwdx / mag;
            const nzV = dwdz / mag;
            const duVc = Math.max(-maxVcDelta, Math.min(maxVcDelta, dt * epsVc * nzV * wC));
            const dvVc = Math.max(-maxVcDelta, Math.min(maxVcDelta, -dt * epsVc * nxV * wC));
            const uid = this.uIdx(i, j);
            const vid = this.vIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR) this.uTmp[uid] += duVc;
            if (this.vFlag[vid] === TFACE_INTERIOR) this.vTmp[vid] += dvVc;
          }
        }

        // Mild Strouhal shear fluctuation just downstream of Gas Insert orifices (skipped on Pyra, Helios, SCREEN FLA & Veeco LSA)
        if (!this.isPyraAnneal && !this.isMattsonHelios && !this.isScreenFla && !this.isVeecoLsa) {
          const pertAmp = 0.10 * chiTop * Math.max(this.uBulkRef, 0.05);
          for (const sc of this.inletSourceCells) {
            const i = Math.min(n - 3, sc.i + 2);
            const vid = this.vIdx(i, sc.j);
            if (this.vFlag[vid] === TFACE_INTERIOR) {
              const zAng = ((sc.j + 0.5) * dx - cz) / this.R;
              this.vTmp[vid] += pertAmp * Math.sin(this.simTime * 11.0 + zAng * 9.0) * Math.min(1, dt * 25);
            }
          }
        }
      }

      // Veeco LSA101®: mild stage-motion entrainment over moving wafer + heated chuck & gentle radial buoyancy inflow
      if (this.isVeecoLsa) {
        const lsaStE = this.lsaThermalModel ? this.lsaThermalModel.getState() : null;
        const offXM = lsaStE ? (lsaStE.stageOffsetXMm * 1e-3) : 0;
        const offZM = lsaStE ? (lsaStE.stageOffsetZMm * 1e-3) : 0;
        const dirE = lsaStE ? (lsaStE.stageVelDir || 1) : 1;
        const uEntrain = dirE * Math.min(0.24, Math.max(0.03, ((lsaStE && lsaStE.scanSpeedMmS) || 120) * 0.0007));
        const rChuckM = this.Rchuck || 0.159;
        const blend = Math.min(0.22, dt * 6.0);
        for (let j = 1; j < n - 1; j++) {
          const zW = (j + 0.5) * dx - (cz + offZM);
          for (let i = 2; i < n - 1; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] !== TFACE_INTERIOR) continue;
            const xW = i * dx - (cx + offXM);
            const rW = Math.hypot(xW, zW);
            const mask = rW <= rChuckM ? 1.0 : Math.exp(-Math.pow((rW - rChuckM) / 0.06, 2));
            // Gentle ambient entrainment inward toward hot plume + moving stage drag
            const rxCenter = i * dx - cx;
            const uInflow = -0.045 * (rxCenter / Math.max(0.08, this.R));
            this.uTmp[uid] = this.uTmp[uid] * (1.0 - blend) + (uEntrain * mask + uInflow * (1.0 - 0.5 * mask)) * blend;
          }
        }
        for (let j = 2; j < n - 1; j++) {
          const rzCenter = j * dx - cz;
          for (let i = 1; i < n - 1; i++) {
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] !== TFACE_INTERIOR) continue;
            const vInflow = -0.045 * (rzCenter / Math.max(0.08, this.R));
            this.vTmp[vid] = this.vTmp[vid] * (1.0 - blend) + vInflow * blend;
          }
        }
      }

      // Momentum kick from active gas inlet (Vulcan / Radiance Gas Insert ONLY; skipped on Astra DSA, Pyra, Helios, SCREEN FLA & Veeco LSA)
      if (!this.isLaserDsa && !this.isPyraAnneal && !this.isMattsonHelios && !this.isScreenFla && !this.isVeecoLsa) {
        for (const sc of this.inletSourceCells) {
          const uidR = this.uIdx(sc.i + 1, sc.j);
          if (this.uFlag[uidR] === TFACE_INTERIOR) {
            const uJetKick = sc.src * dx * 0.55;
            this.uTmp[uidR] += (uJetKick - this.uTmp[uidR]) * Math.min(0.45, dt * 18);
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3. Implicit Horizontal Viscous Diffusion (Red-Black GS)
      // -----------------------------------------------------------------------
      this.u.set(this.uTmp);
      this.v.set(this.vTmp);
      this.applyVelocityBC();

      const aVis = nu * dt * invDx2;
      const invDenVis = 1 / (1 + 4 * aVis);
      for (let iter = 0; iter < 8; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 1; j < n - 1; j++) {
            const iStart = 1 + ((j + color) & 1);
            for (let i = iStart; i < n - 1; i += 2) {
              const uid = this.uIdx(i, j);
              if (this.uFlag[uid] !== TFACE_INTERIOR) continue;
              const uL = this.u[uid - 1];
              const uR = this.u[uid + 1];
              const uD = this.uFlag[uid - (n + 1)] === TFACE_INTERIOR ? this.u[uid - (n + 1)] : -this.u[uid];
              const uU = this.uFlag[uid + (n + 1)] === TFACE_INTERIOR ? this.u[uid + (n + 1)] : -this.u[uid];
              this.u[uid] = (this.uTmp[uid] + aVis * (uL + uR + uD + uU)) * invDenVis;
            }
          }
        }
      }
      for (let iter = 0; iter < 8; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 1; j < n - 1; j++) {
            const iStart = 1 + ((j + color) & 1);
            for (let i = iStart; i < n - 1; i += 2) {
              const vid = this.vIdx(i, j);
              if (this.vFlag[vid] !== TFACE_INTERIOR) continue;
              const vL = this.vFlag[vid - 1] === TFACE_INTERIOR ? this.v[vid - 1] : -this.v[vid];
              const vR = this.vFlag[vid + 1] === TFACE_INTERIOR ? this.v[vid + 1] : -this.v[vid];
              const vD = this.v[vid - n];
              const vU = this.v[vid + n];
              this.v[vid] = (this.vTmp[vid] + aVis * (vL + vR + vD + vU)) * invDenVis;
            }
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3b. Astra DSA Left 9 o'clock Door-side Exhaust Flow-Straightening Insert
      //     Applies unconditionally-stable implicit Darcy-Forchheimer streamwise resistance,
      //     strong cross-stream (z) straightening damping & gentle cross-stream smoothing
      //     before pressure projection (preserving exact mass conservation).
      // -----------------------------------------------------------------------
      if (this.isLaserDsa && this.hasExhaustInsert && this.exhaustInsert) {
        const ins = this.exhaustInsert;
        const mask = this.exhaustInsertMask;
        const Lins = Math.max(0.01, ins.thicknessM);
        const uRefIns = Math.max(0.05, this.uBulkRef || 0.1);
        const iMin = Math.max(1, ins.iExhInsL);
        const iMax = Math.min(n - 1, ins.iExhInsR + 1);
        const jMin = Math.max(1, ins.jExhInsBot);
        const jMax = Math.min(n - 2, ins.jExhInsTop);

        // 1. Streamwise (-x) Darcy-Forchheimer porous resistance + backflow suppression
        for (let j = jMin; j <= jMax; j++) {
          for (let i = iMin; i <= iMax; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] !== TFACE_INTERIOR) continue;
            if (!mask[this.idx(i - 1, j)] && !mask[this.idx(i, j)]) continue;
            const uVal = this.u[uid];
            const cu = (1.15 * uRefIns + 2.1 * Math.abs(uVal)) / Lins;
            const backMult = uVal > 0 ? 3.0 : 1.0;
            this.u[uid] = uVal / (1.0 + backMult * cu * dt);
          }
        }

        // 2. Cross-stream (z) straightening damping to align exit streamlines & suppress corner eddies
        for (let j = jMin; j <= Math.min(n - 1, jMax + 1); j++) {
          for (let i = Math.max(0, ins.iExhInsL); i <= Math.min(n - 1, ins.iExhInsR); i++) {
            const vid = this.vIdx(i, j);
            if (this.vFlag[vid] !== TFACE_INTERIOR) continue;
            if (!mask[this.idx(i, j - 1)] && !mask[this.idx(i, j)]) continue;
            const vVal = this.v[vid];
            const cv = (9.5 * uRefIns + 5.5 * Math.abs(vVal)) / Lins;
            this.v[vid] = vVal / (1.0 + cv * dt);
          }
        }

        // 3. Gentle cross-stream (z) velocity profile equalization across exhaust width (via uTmp scratch)
        for (let j = jMin + 1; j < jMax; j++) {
          for (let i = iMin; i <= iMax; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] !== TFACE_INTERIOR) continue;
            if (!mask[this.idx(i - 1, j)] && !mask[this.idx(i, j)]) continue;
            const uidD = this.uIdx(i, j - 1);
            const uidU = this.uIdx(i, j + 1);
            if (this.uFlag[uidD] === TFACE_INTERIOR && this.uFlag[uidU] === TFACE_INTERIOR) {
              this.uTmp[uid] = 0.72 * this.u[uid] + 0.14 * this.u[uidD] + 0.14 * this.u[uidU];
            } else {
              this.uTmp[uid] = this.u[uid];
            }
          }
        }
        for (let j = jMin + 1; j < jMax; j++) {
          for (let i = iMin; i <= iMax; i++) {
            const uid = this.uIdx(i, j);
            if (this.uFlag[uid] === TFACE_INTERIOR && (mask[this.idx(i - 1, j)] || mask[this.idx(i, j)])) {
              this.u[uid] = this.uTmp[uid];
            }
          }
        }
      }

      // Extrapolate outlet face velocities smoothly before projection (supports both Right +x and Left -x outlets)
      if (this.isVeecoLsa) {
        // Open Atmospheric Ambient (~760 Torr): allow bi-directional entrainment & natural outflow across open borders
        for (const f of this.outletFaces) {
          this.u[f.uid] = f.dir < 0 ? this.u[f.uid + 1] : this.u[f.uid - 1];
        }
        for (const f of this.outletVFaces) {
          this.v[f.vid] = f.dir > 0 ? this.v[f.vid - n] : this.v[f.vid + n];
        }
      } else {
        for (const f of this.outletFaces) {
          if (f.dir < 0) this.u[f.uid] = Math.min(0, this.u[f.uid + 1]);
          else this.u[f.uid] = Math.max(0, this.u[f.uid - 1]);
        }
        for (const f of this.outletVFaces) {
          if (f.dir > 0) this.v[f.vid] = Math.max(0, this.v[f.vid - n]);
          else this.v[f.vid] = Math.min(0, this.v[f.vid + n]);
        }
      }
      this.applyVelocityBC();

      // -----------------------------------------------------------------------
      // 4. Pressure Projection Poisson Solve (Red-Black SOR)
      //    Base-ring mode includes 360° annular vertical-drain conductance sink!
      // -----------------------------------------------------------------------
      const invDt = 1 / dt;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== TOP_FLUID) {
            this.div[id] = 0;
            this.p[id] = 0;
            continue;
          }
          const du = (this.u[this.uIdx(i + 1, j)] - this.u[this.uIdx(i, j)]) * invDx;
          const dv = (this.v[this.vIdx(i, j + 1)] - this.v[this.vIdx(i, j)]) * invDx;
          this.div[id] = (du + dv - this.inletSource[id] - this.purgeSource[id]) * invDt;
        }
      }

      // Conductance of 360° base-ring downward exhaust slots (scales naturally with invDx2)
      const sinkDiag = 0.55 * invDx2;
      const sorOmega = 1.76;
      const pIters = 70;

      for (let iter = 0; iter < pIters; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 1; j < n - 1; j++) {
            const iStart = 1 + ((j + color) & 1);
            for (let i = iStart; i < n - 1; i += 2) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== TOP_FLUID) continue;

              let diag = this.baseRingSink[id] ? sinkDiag : 0;
              let rhs = -this.div[id];

              const fL = this.uFlag[this.uIdx(i, j)];
              if (fL === TFACE_INTERIOR) { diag += invDx2; rhs += invDx2 * this.p[id - 1]; }
              else if (fL === TFACE_OUTLET) { diag += invDx2; }

              const fR = this.uFlag[this.uIdx(i + 1, j)];
              if (fR === TFACE_INTERIOR) { diag += invDx2; rhs += invDx2 * this.p[id + 1]; }
              else if (fR === TFACE_OUTLET) { diag += invDx2; }

              const fD = this.vFlag[this.vIdx(i, j)];
              if (fD === TFACE_INTERIOR) { diag += invDx2; rhs += invDx2 * this.p[id - n]; }
              else if (fD === TFACE_OUTLET) { diag += invDx2; }

              const fU = this.vFlag[this.vIdx(i, j + 1)];
              if (fU === TFACE_INTERIOR) { diag += invDx2; rhs += invDx2 * this.p[id + n]; }
              else if (fU === TFACE_OUTLET) { diag += invDx2; }

              if (diag > 0) {
                const pNew = rhs / diag;
                this.p[id] += sorOmega * (pNew - this.p[id]);
              }
            }
          }
        }
      }

      // Project velocity field
      for (let j = 0; j < n; j++) {
        for (let i = 1; i < n; i++) {
          const uid = this.uIdx(i, j);
          const fl = this.uFlag[uid];
          if (fl === TFACE_INTERIOR) {
            this.u[uid] -= dt * (this.p[this.idx(i, j)] - this.p[this.idx(i - 1, j)]) * invDx;
          } else if (fl === TFACE_OUTLET) {
            const leftFluid = this.cellType[this.idx(i - 1, j)] === TOP_FLUID;
            if (leftFluid) this.u[uid] -= dt * (0 - this.p[this.idx(i - 1, j)]) * invDx;
            else this.u[uid] -= dt * (this.p[this.idx(i, j)] - 0) * invDx;
          }
        }
      }
      for (let j = 1; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const vid = this.vIdx(i, j);
          const fl = this.vFlag[vid];
          if (fl === TFACE_INTERIOR) {
            this.v[vid] -= dt * (this.p[this.idx(i, j)] - this.p[this.idx(i, j - 1)]) * invDx;
          } else if (fl === TFACE_OUTLET) {
            const botFluid = this.cellType[this.idx(i, j - 1)] === TOP_FLUID;
            if (botFluid) this.v[vid] -= dt * (0 - this.p[this.idx(i, j - 1)]) * invDx;
            else this.v[vid] -= dt * (this.p[this.idx(i, j)] - 0) * invDx;
          }
        }
      }
      this.applyVelocityBC();

      // -----------------------------------------------------------------------
      // 5. Coupled Horizontal Temperature, O2 Concentration & Residence Age
      // -----------------------------------------------------------------------
      const Tw = p.waferTempC + 273.15;
      const Twin = p.windowTempC + 273.15;
      const TinletK = 298.15;
      const o2In = p.o2SetPpm;

      for (let j = 0; j < n; j++) {
        const z = (j + 0.5) * dx;
        for (let i = 0; i < n; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== TOP_FLUID) {
            this.TTmp[id] = Twin + 15;
            this.O2Tmp[id] = 0;
            this.ageTmp[id] = 0;
            continue;
          }
          const x = (i + 0.5) * dx;
          const u0 = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
          const v0 = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);
          const xm = x - 0.5 * dt * u0;
          const zm = z - 0.5 * dt * v0;
          const um = this.sampleU(xm, zm);
          const vm = this.sampleV(xm, zm);
          const xs = x - dt * um;
          const zs = z - dt * vm;

          // Check if backtrace originates from left or right inlet face
          const isLeftInlet = this.uFlag[this.uIdx(i, j)] === TFACE_INLET;
          const isRightInlet = this.uFlag[this.uIdx(i + 1, j)] === TFACE_INLET;
          if ((isLeftInlet && xs < i * dx) || (isRightInlet && xs > (i + 1) * dx)) {
            this.TTmp[id] = TinletK;
            this.O2Tmp[id] = o2In;
            this.ageTmp[id] = 0;
          } else {
            this.TTmp[id] = this.sampleCell(this.T, xs, zs, this.T[id]);
            this.O2Tmp[id] = Math.max(0, this.sampleCell(this.O2, xs, zs, this.O2[id]));
            this.ageTmp[id] = Math.min(300, Math.max(0, this.sampleCell(this.age, xs, zs, this.age[id]) + dt));
          }
        }
      }

      // Fault 4: O2 Micro-Leak at left Slit Valve / O-ring seal in Top-Down plane
      const o2LeakPpm = Math.max(0, Math.min(500, p.o2LeakPpm || 0));
      if (o2LeakPpm > 0.01 && this.o2LeakCells && this.o2LeakCells.length > 0 && this.o2LeakAreaM2 > 1e-12) {
        const sO2Leak = (o2LeakPpm * Math.max(1e-6, this.flux2D || 0.01)) / this.o2LeakAreaM2;
        const dO2 = dt * sO2Leak;
        for (let lk = 0; lk < this.o2LeakCells.length; lk++) {
          const lid = this.o2LeakCells[lk];
          this.O2Tmp[lid] = Math.min(210000, this.O2Tmp[lid] + dO2);
        }
      }

      // Implicit horizontal diffusion + vertical thermal exchange with wafer & quartz window
      this.T.set(this.TTmp);
      this.O2.set(this.O2Tmp);
      this.age.set(this.ageTmp);

      const aT = alpha * dt * invDx2;
      const aD = D_o2 * dt * invDx2;
      // Vertical thermal relaxation rate in upper gap (accounts for warmer MWBC transparent quartz cover on Vulcan!)
      const isVulcanMwbc = this.hasMwbc && this.getChamber().heatingSide === 'bottom';
      const TtopEff = isVulcanMwbc ? Math.min(673.15, Twin + 0.17 * Math.max(0, Tw - Twin)) : Twin;
      const dT = Math.abs(Tw - TtopEff);
      const Ra = (C.GRAVITY * (dT / Math.max(300, this.TmeanRef)) * Math.pow(this.Hgap, 3)) / Math.max(1e-16, nu * alpha);
      const NuEff = 1.0 + 0.14 * Math.pow(Math.max(0, Ra / 1708 - 1), 0.33);
      const vertRateT = (8 * alpha * NuEff) / (this.Hgap * this.Hgap);
      const vRelax = vertRateT * dt;

      const TeqWafer = 0.54 * Tw + 0.46 * TtopEff;
      const TeqEdge = 0.44 * Tw + 0.56 * TtopEff;
      const TeqSupportRing = 0.37 * Tw + 0.63 * TtopEff; // Rotating stepped Support Ring outer extension deck on Vulcan
      const TeqRotorCover = 0.36 * Tw + 0.64 * Twin; // Preheating over opaque/black-quartz Rotor Cover on Radiance
      const TeqSlitValve = Twin + 12; // Water-cooled closed Slit Valve pocket housing
      const TeqAnn = Twin + 28;
      const dsaPreK = this.isLaserDsa
        ? ((this.dsaThermalModel ? this.dsaThermalModel.preheatTempC : p.waferTempC) + 273.15)
        : Tw;
      const TeqChuck = 0.48 * dsaPreK + 0.52 * Twin;
      const pyraStTop = this.isPyraAnneal && this.pyraThermalModel ? this.pyraThermalModel.getState() : null;
      const TeqPyraPed = pyraStTop ? (0.50 * (pyraStTop.pedestalOuterTempC + 273.15) + 0.50 * Twin) : (0.48 * Tw + 0.52 * Twin);
      const TeqPyraLiner = pyraStTop ? (0.45 * (pyraStTop.linerInnerTempC + 273.15) + 0.55 * Twin) : (Twin + 28);
      const heliosStTop = this.isMattsonHelios && this.heliosThermalModel ? this.heliosThermalModel.getState() : null;
      const TeqHeliosHs = heliosStTop ? (0.50 * (heliosStTop.hotShieldTempC + 273.15) + 0.50 * Twin) : (0.46 * Tw + 0.54 * Twin);
      const flaPreK = this.isScreenFla
        ? ((this.flaThermalModel ? this.flaThermalModel.preheatTempC : p.waferTempC) + 273.15)
        : Tw;
      const TeqFlaSusc = 0.44 * flaPreK + 0.56 * Twin;
      const lsaStTop = this.isVeecoLsa && this.lsaThermalModel ? this.lsaThermalModel.getState() : null;
      const lsaChuckK = this.isVeecoLsa
        ? ((lsaStTop ? lsaStTop.T_chuck : (p.chuckTempC || 400)) + 273.15)
        : Tw;
      const lsaAmbK = 298.15;
      const lsaOffXMm = lsaStTop ? lsaStTop.stageOffsetXMm : 0;
      const lsaOffZMm = lsaStTop ? lsaStTop.stageOffsetZMm : 0;

      for (let iter = 0; iter < 8; iter++) {
        for (let color = 0; color < 2; color++) {
          for (let j = 1; j < n - 1; j++) {
            const zMm = (this.isLaserDsa || this.isPyraAnneal || this.isMattsonHelios || this.isScreenFla || this.isVeecoLsa) ? (((j + 0.5) * dx - cz) * 1000.0) : 0;
            const iStart = 1 + ((j + color) & 1);
            for (let i = iStart; i < n - 1; i += 2) {
              const id = this.idx(i, j);
              if (this.cellType[id] !== TOP_FLUID) continue;

              const reg = this.regionType[id];
              let Teq;
              if (this.isVeecoLsa) {
                const xMm = ((i + 0.5) * dx - cx) * 1000.0;
                const rOnWafer = Math.hypot(xMm - lsaOffXMm, zMm - lsaOffZMm);
                if (rOnWafer <= this.Rwafer * 1000.0) {
                  const twLocalK = (this.lsaThermalModel && typeof this.lsaThermalModel.sampleTopSurfaceTempC === 'function')
                    ? (this.lsaThermalModel.sampleTopSurfaceTempC(xMm, zMm) + 273.15)
                    : lsaChuckK;
                  Teq = 0.58 * twLocalK + 0.42 * lsaAmbK;
                } else if (rOnWafer <= this.Rchuck * 1000.0) {
                  Teq = 0.44 * lsaChuckK + 0.56 * lsaAmbK;
                } else {
                  Teq = lsaAmbK + 6.0;
                }
              } else if (this.isScreenFla && reg === REG_WAFER) {
                const xMm = ((i + 0.5) * dx - cx) * 1000.0;
                const rMm = Math.hypot(xMm, zMm);
                const twLocalK = (this.flaThermalModel && typeof this.flaThermalModel.sampleWaferSurfaceTempC === 'function')
                  ? (this.flaThermalModel.sampleWaferSurfaceTempC(rMm) + 273.15)
                  : flaPreK;
                Teq = 0.56 * twLocalK + 0.44 * Twin;
              } else if (reg === REG_FLA_SUSCEPTOR) {
                Teq = TeqFlaSusc;
              } else if (this.isMattsonHelios && reg === REG_WAFER) {
                const xMm = ((i + 0.5) * dx - cx) * 1000.0;
                const rMm = Math.hypot(xMm, zMm);
                const twLocalK = (this.heliosThermalModel && typeof this.heliosThermalModel.sampleWaferTempC === 'function')
                  ? (this.heliosThermalModel.sampleWaferTempC(rMm) + 273.15)
                  : Tw;
                Teq = 0.56 * twLocalK + 0.44 * Twin;
              } else if (reg === REG_FLA_SUSCEPTOR) {
          regionName = '石英凸點板外緣上方流場 (Quartz Bump Plate · 0 RPM 靜止)';
        } else if (reg === REG_HELIOS_HOTSHIELD) {
                Teq = TeqHeliosHs;
              } else if (this.isPyraAnneal && reg === REG_WAFER) {
                const xPhys = (i + 0.5) * dx;
                const zPhys = (j + 0.5) * dx;
                let rMm;
                if (this.twinSites && this.twinSites.A && this.twinSites.B) {
                  const rA = Math.hypot(xPhys - this.twinSites.A.cx, zPhys - this.twinSites.A.cz);
                  const rB = Math.hypot(xPhys - this.twinSites.B.cx, zPhys - this.twinSites.B.cz);
                  rMm = Math.min(rA, rB) * 1000.0;
                } else {
                  const xMm = (xPhys - cx) * 1000.0;
                  rMm = Math.hypot(xMm, zMm);
                }
                const twLocalK = (this.pyraThermalModel && typeof this.pyraThermalModel.sampleWaferTempC === 'function')
                  ? (this.pyraThermalModel.sampleWaferTempC(rMm) + 273.15)
                  : Tw;
                Teq = 0.58 * twLocalK + 0.42 * Twin;
              } else if (reg === REG_FLA_SUSCEPTOR) {
          regionName = '石英凸點板外緣上方流場 (Quartz Bump Plate · 0 RPM 靜止)';
        } else if (reg === REG_HELIOS_HOTSHIELD) {
          regionName = '6×60° 薄型 SiC Guide Ring / HotShield™ (可單邊傾斜 Ring-Tilt 托盤 58600071 ＋ 右側 Fulcrum 58500059/29 ＋ 左側門端單邊升降)';
        } else if (reg === REG_PYRA_PEDESTAL) {
                Teq = TeqPyraPed;
              } else if (reg === REG_PYRA_LINER_CHANNEL) {
                Teq = TeqPyraLiner;
              } else if (this.isLaserDsa && reg === REG_WAFER) {
                const xMm = ((i + 0.5) * dx - cx) * 1000.0;
                const twLocalK = (this.dsaThermalModel && typeof this.dsaThermalModel.sampleTopSurfaceTempC === 'function')
                  ? (this.dsaThermalModel.sampleTopSurfaceTempC(xMm, zMm) + 273.15)
                  : dsaPreK;
                Teq = 0.56 * twLocalK + 0.44 * Twin;
              } else if (reg === REG_HEATED_CHUCK) {
                Teq = TeqChuck;
              } else {
                Teq = reg === REG_WAFER ? TeqWafer
                  : (reg === REG_EDGE_RING ? TeqEdge
                    : (reg === REG_SUPPORT_RING ? TeqSupportRing
                      : (reg === REG_ROTOR_COVER ? TeqRotorCover
                        : (reg === REG_SLIT_VALVE ? TeqSlitValve : TeqAnn))));
              }

              const sInRate = this.inletSource[id] * dt;
              const sPurgeRate = this.purgeSource[id] * dt;
              const TpurgeUpK = this.isLaserDsa ? TinletK : (0.65 * Twin + 0.35 * Tw); // DSA 為頂部微量光學窗吹掃；RTP 為下腔惰氣 Purge 上湧
              const o2InPurge = 0.05;
              let sumT = this.TTmp[id] + vRelax * Teq + sInRate * TinletK + sPurgeRate * TpurgeUpK;
              let denT = 1.0 + vRelax + sInRate + sPurgeRate;
              let sumO = this.O2Tmp[id] + sInRate * o2In + sPurgeRate * o2InPurge;
              let sumA = this.ageTmp[id]; // fresh inlet / purge gas has age 0
              let denD = 1.0 + sInRate + sPurgeRate;

              // Left
              const fL = this.uFlag[this.uIdx(i, j)];
              if (fL === TFACE_INTERIOR) {
                sumT += aT * this.T[id - 1]; denT += aT;
                sumO += aD * this.O2[id - 1]; sumA += aD * this.age[id - 1]; denD += aD;
              } else if (fL === TFACE_INLET) {
                sumT += aT * TinletK; denT += aT;
                sumO += aD * o2In; denD += aD;
              } else if (fL === TFACE_SOLID) {
                sumT += aT * (Twin + 15); denT += aT;
              }

              // Right
              const fR = this.uFlag[this.uIdx(i + 1, j)];
              if (fR === TFACE_INTERIOR) {
                sumT += aT * this.T[id + 1]; denT += aT;
                sumO += aD * this.O2[id + 1]; sumA += aD * this.age[id + 1]; denD += aD;
              } else if (fR === TFACE_INLET) {
                sumT += aT * TinletK; denT += aT;
                sumO += aD * o2In; denD += aD;
              } else if (fR === TFACE_SOLID) {
                sumT += aT * (Twin + 15); denT += aT;
              }

              // Down
              const fD = this.vFlag[this.vIdx(i, j)];
              if (fD === TFACE_INTERIOR) {
                sumT += aT * this.T[id - n]; denT += aT;
                sumO += aD * this.O2[id - n]; sumA += aD * this.age[id - n]; denD += aD;
              } else if (fD === TFACE_SOLID) {
                sumT += aT * (Twin + 15); denT += aT;
              }

              // Up
              const fU = this.vFlag[this.vIdx(i, j + 1)];
              if (fU === TFACE_INTERIOR) {
                sumT += aT * this.T[id + n]; denT += aT;
                sumO += aD * this.O2[id + n]; sumA += aD * this.age[id + n]; denD += aD;
              } else if (fU === TFACE_SOLID) {
                sumT += aT * (Twin + 15); denT += aT;
              }

              this.T[id] = sumT / denT;
              this.O2[id] = Math.max(0, sumO / denD);
              this.age[id] = Math.min(300, Math.max(0, sumA / denD));
            }
          }
        }
      }

      this.simTime += dt;
      this.computeDerived();
    }

    computeDerived() {
      const n = this.n;
      const dx = this.dx;
      const rho = this.gasProps.rho;

      let maxSpeed = 0;
      let minP = Infinity;
      let maxP = -Infinity;
      let maxVort = 0;
      let maxAge = 0;
      let o2Sum = 0;
      let o2Max = 0;
      let fluidCnt = 0;
      let wTSum = 0;
      let wTSqSum = 0;
      let wCnt = 0;

      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const id = this.idx(i, j);
          if (this.cellType[id] !== TOP_FLUID) {
            this.speed[id] = 0;
            this.vort[id] = 0;
            continue;
          }
          const uc = 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]);
          const vc = 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]);
          const sp = Math.hypot(uc, vc);
          this.speed[id] = sp;
          if (sp > maxSpeed) maxSpeed = sp;

          // Vorticity dv/dx - du/dz
          let dvdx = 0;
          if (i > 0 && i < n - 1) {
            const vL = 0.5 * (this.v[this.vIdx(i - 1, j)] + this.v[this.vIdx(i - 1, j + 1)]);
            const vR = 0.5 * (this.v[this.vIdx(i + 1, j)] + this.v[this.vIdx(i + 1, j + 1)]);
            dvdx = (vR - vL) / (2 * dx);
          }
          let dudz = 0;
          if (j > 0 && j < n - 1) {
            const uD = 0.5 * (this.u[this.uIdx(i, j - 1)] + this.u[this.uIdx(i + 1, j - 1)]);
            const uU = 0.5 * (this.u[this.uIdx(i, j + 1)] + this.u[this.uIdx(i + 1, j + 1)]);
            dudz = (uU - uD) / (2 * dx);
          }
          const w = dvdx - dudz;
          this.vort[id] = w;
          if (Math.abs(w) > maxVort) maxVort = Math.abs(w);

          const pPa = this.p[id] * rho;
          if (pPa < minP) minP = pPa;
          if (pPa > maxP) maxP = pPa;

          if (this.age[id] > maxAge) maxAge = this.age[id];
          o2Sum += this.O2[id];
          if (this.O2[id] > o2Max) o2Max = this.O2[id];
          fluidCnt++;

          if (this.regionType[id] === REG_WAFER) {
            const tc = this.T[id] - 273.15;
            wTSum += tc;
            wTSqSum += tc * tc;
            wCnt++;
          }
        }
      }

      const wTMean = wCnt > 0 ? wTSum / wCnt : 300;
      const wTVar = wCnt > 0 ? Math.max(0, wTSqSum / wCnt - wTMean * wTMean) : 0;

      this.metrics = {
        maxSpeed,
        minPPa: isFinite(minP) ? minP : 0,
        maxPPa: isFinite(maxP) ? maxP : 0,
        deltaPPa: isFinite(maxP - minP) ? (maxP - minP) : 0,
        maxVort,
        maxAge,
        o2MeanPpm: fluidCnt > 0 ? o2Sum / fluidCnt : 0,
        o2MaxPpm: o2Max,
        lowerPurgeSlm: this.lowerPurgeSlm || 0,
        waferTempNuPct: wTMean > 1 ? (Math.sqrt(wTVar) / wTMean) * 100 : 0
      };
    }

    probeAt(fx, fz) {
      const i = Math.max(0, Math.min(this.n - 1, Math.floor(fx * this.n)));
      const j = Math.max(0, Math.min(this.n - 1, Math.floor(fz * this.n)));
      const id = this.idx(i, j);
      const xMm = ((i + 0.5) * this.dx - this.cx) * 1000;
      const zMm = ((j + 0.5) * this.dx - this.cz) * 1000;
      const rMm = Math.hypot(xMm, zMm);
      const thetaDeg = Math.atan2(zMm, xMm) * (180 / Math.PI);

      const isFluid = this.cellType[id] === TOP_FLUID;
      const isNested = this.getChamber().chamberArch === 'nested_backside';
      const isLaserDsa = this.getChamber().chamberArch === 'laser_dsa';
      const isPyraAnneal = this.getChamber().chamberArch === 'pyra_anneal';
      const isMattsonHelios = this.getChamber().chamberArch === 'mattson_helios';
      const isScreenFla = this.getChamber().chamberArch === 'screen_fla';
      const isVeecoLsa = this.getChamber().chamberArch === 'veeco_lsa';
      const gMm = this.geomMm || C.computeChamberGeometryMm(this.getChamber());
      let xMmOut = xMm;
      let rMmOut = rMm;
      let thetaDegOut = thetaDeg;
      let pyraSitePrefix = '';
      let inCenterPassage = false;
      let inCenterWall = false;
      if (isPyraAnneal && this.twinSites && this.twinSites.A && this.twinSites.B) {
        const xPhys = (i + 0.5) * this.dx;
        const zPhys = (j + 0.5) * this.dx;
        const cd = this.twinSites.centerDivider;
        const dA = Math.hypot(xPhys - this.twinSites.A.cx, zPhys - this.twinSites.A.cz);
        const dB = Math.hypot(xPhys - this.twinSites.B.cx, zPhys - this.twinSites.B.cz);
        const site = dA <= dB ? this.twinSites.A : this.twinSites.B;
        pyraSitePrefix = `${site.label} · `;
        if (isFluid && !this.baseRingSink[id] && cd && xPhys >= cd.xL && xPhys <= cd.xR && Math.abs(zPhys - cd.cz) <= (cd.halfZ || this.R)) {
          inCenterPassage = true;
          xMmOut = (xPhys - cd.cx) * 1000;
          rMmOut = Math.hypot(xMmOut, zMm);
          thetaDegOut = Math.atan2(zMm, xMmOut) * (180 / Math.PI);
        } else if (!isFluid && cd && xPhys >= cd.xL - 0.02 && xPhys <= cd.xR + 0.02 && Math.abs(zPhys - cd.cz) <= this.R) {
          inCenterWall = true;
          xMmOut = (xPhys - cd.cx) * 1000;
          rMmOut = Math.hypot(xMmOut, zMm);
          thetaDegOut = Math.atan2(zMm, xMmOut) * (180 / Math.PI);
        } else {
          xMmOut = (xPhys - site.cx) * 1000;
          rMmOut = Math.hypot(xMmOut, zMm);
          thetaDegOut = Math.atan2(zMm, xMmOut) * (180 / Math.PI);
        }
      }
      let regionName = (isPyraAnneal && inCenterWall)
        ? '中央腔壁 (Common Chamber Wall)'
        : ((isLaserDsa && this.quartzGuideMask && this.quartzGuideMask[id])
          ? '塊狀透明石英導流堤岸 (Quartz Flow-Guide Block · 河道側壁示意)'
          : '腔體外殼 (Chamber Wall)');
      if (isFluid) {
        const reg = this.regionType[id];
        if (isVeecoLsa) {
          const lStP = this.lsaThermalModel ? this.lsaThermalModel.getState() : null;
          const offX = lStP ? lStP.stageOffsetXMm : 0;
          const offZ = lStP ? lStP.stageOffsetZMm : 0;
          const rWaferRel = Math.hypot(xMm - offX, zMm - offZ);
          if (Math.abs(xMm) <= 8 && Math.abs(zMm) <= 18) {
            regionName = '固定式 CO₂ 10.6 µm 線光束作用區 + 10 kHz 測溫視場';
          } else if (rWaferRel <= this.Rwafer * 1000.0) {
            regionName = '移動式 300 mm 晶圓上方 (隨 XY 平台與加熱 Chuck 掃描)';
          } else if (rWaferRel <= this.Rchuck * 1000.0) {
            regionName = '移動式加熱晶圓吸盤外緣 (Heated Wafer Chuck)';
          } else {
            regionName = '開放式常壓周圍氣氛 (Open ATM Ambient ~760 Torr · 自然對流＋掃描帶動)';
          }
        } else if (isPyraAnneal && inCenterPassage) {
          regionName = 'Heater 上方局部連通通道（Inter-Site Passage）';
        } else if (isPyraAnneal && this.baseRingSink[id]) {
          regionName = `${pyraSitePrefix}Heater 內側下方排氣口 (下方匯流 → 共用單一 PCV → Pump)`;
        } else if (reg === REG_WAFER) {
          if (isScreenFla) {
            regionName = '300 mm 靜止晶圓上方流場 (SCREEN LA-3000-U · 氙氣閃光燈脈衝)';
          } else if (isMattsonHelios) {
            regionName = '300 mm 旋轉晶圓上方流場 (Mattson Helios® XP · 雙面線性燈)';
          } else if (isPyraAnneal) {
            const rInZ = gMm.pedestalInnerZoneRadMm || 95;
            regionName = rMmOut <= rInZ
              ? `${pyraSitePrefix}Matte Showerhead 晶圓內區 (Inner Zone)`
              : `${pyraSitePrefix}Matte Showerhead 晶圓外區 (Outer Zone)`;
          } else if (isLaserDsa) {
            const rWinMm = gMm.laserWindowHalfWidthMm || 72;
            if (rMm <= rWinMm) regionName = '大寬度連續石英視窗下方 (Quartz Window · 腔外移動式 Gantry 垂直雷射掃描)';
            else regionName = '300 mm 晶圓上方層流區 (Over Wafer · 右進左排)';
          } else {
            regionName = '晶圓上方流場 (Over Wafer)';
          }
        } else if (reg === REG_FLA_SUSCEPTOR) {
          regionName = '石英凸點板外緣上方流場 (Quartz Bump Plate · 0 RPM 靜止)';
        } else if (reg === REG_HELIOS_HOTSHIELD) {
          regionName = '6×60° 薄型 SiC Guide Ring / HotShield™ (可單邊傾斜 Ring-Tilt 托盤 58600071 ＋ 右側 Fulcrum 58500059/29 ＋ 左側門端單邊升降)';
        } else if (reg === REG_PYRA_PEDESTAL) {
          regionName = `${pyraSitePrefix}雙區電阻陶瓷加熱盤外緣 (Pedestal Outer Edge)`;
        } else if (reg === REG_PYRA_LINER_CHANNEL) {
          regionName = `${pyraSitePrefix}腔體外環流道 (流向 Heater 內側下方排氣口)`;
        } else if (reg === REG_HEATED_CHUCK) {
          if (isLaserDsa && this.hasShadowRing && rMm >= (this.RshadowIn * 1000) && rMm <= (this.RshadowOut * 1000)) {
            regionName = 'SiC 邊緣遮蔽環 (SiC Shadow Ring 226 · 外圈 3× Shadow Pins 232 · US7923280B2)';
          } else {
            regionName = '加熱真空吸盤外緣上方 (Over Heated Vacuum Chuck)';
          }
        } else if (reg === REG_EDGE_RING) {
          regionName = isNested
            ? 'Uni Ring 上方（下為 Support Ring 內側承載區）'
            : '邊緣環上方 (Over Edge Ring)';
        } else if (reg === REG_SUPPORT_RING) {
          if (rMm >= gMm.supportCylInRadMm && rMm <= gMm.supportCylOutRadMm) {
            regionName = 'Support Ring 外延覆蓋區（下對應 Support Cylinder / Rotor）';
          } else if (rMm > gMm.supportCylOutRadMm && rMm <= gMm.shoulderOutRadMm) {
            regionName = 'Support Ring 外延覆蓋區（下對應遮光肩部 / Rotor 外緣）';
          } else if (rMm >= gMm.rotorInRadMm && rMm <= gMm.rotorOutRadMm) {
            regionName = 'Support Ring 外延覆蓋區（下對應寬環磁浮 Rotor）';
          } else {
            regionName = 'Support Ring 外側延伸覆蓋區 (Over Support Ring)';
          }
        } else if (reg === REG_ROTOR_COVER) {
          regionName = '轉子蓋環上方 (Over Rotor Cover)';
        } else if (reg === REG_SLIT_VALVE) {
          regionName = this.slitValveType === 'centura_45deg'
            ? 'Centura 45° 斜向閥座死區 (Slit Valve)'
            : 'Vulcan L-Motion 獨立閥箱死區 (SVB)';
        } else {
          regionName = isScreenFla
            ? '環形 Gas Ring（180° 雙進氣點）→ 左側 Gate Valve 側常壓排氣流道 (LA-3000-U)'
            : (isMattsonHelios
              ? '薄型石英反應腔水平流道 (ATM · 右進左排 · STEAG/AST 路線)'
              : (isLaserDsa
                ? ((this.quartzChannelMask && this.quartzChannelMask[id])
                  ? '開放式石英河道導流通道 (Quartz Flow-Guide Channel · 通往左側排氣口)'
                  : '腔體外環流道 (DSA Outer Chamber Flow · 右進左排)')
                : (isNested
                  ? 'Support Ring—腔壁 3mm 旋轉間隙 (Wall Gap)'
                  : '邊緣環—遮板窄間隙 (Annular Gap)')));
        }
      }

      const uc = isFluid ? 0.5 * (this.u[this.uIdx(i, j)] + this.u[this.uIdx(i + 1, j)]) : 0;
      const vc = isFluid ? 0.5 * (this.v[this.vIdx(i, j)] + this.v[this.vIdx(i, j + 1)]) : 0;

      return {
        isFluid,
        regionName,
        xMm: xMmOut, zMm, rMm: rMmOut, thetaDeg: thetaDegOut,
        u: uc,
        v: vc,
        speed: isFluid ? this.speed[id] : 0,
        tempC: this.T[id] - 273.15,
        deltaPPa: isFluid ? this.p[id] * this.gasProps.rho : 0,
        o2Ppm: isFluid ? this.O2[id] : 0,
        vort: isFluid ? this.vort[id] : 0,
        ageSec: isFluid ? this.age[id] : 0
      };
    }
  }

  global.TopDownCFDSolver = TopDownCFDSolver;
  global.TopDownFlags = {
    TOP_FLUID, TOP_WALL, REG_ANNULUS, REG_WAFER, REG_EDGE_RING, REG_ROTOR_COVER, REG_SLIT_VALVE, REG_SUPPORT_RING, REG_HEATED_CHUCK, REG_PYRA_PEDESTAL, REG_PYRA_LINER_CHANNEL, REG_HELIOS_HOTSHIELD, REG_FLA_SUSCEPTOR, REG_LSA_CHUCK,
    TFACE_INTERIOR, TFACE_SOLID, TFACE_INLET, TFACE_OUTLET
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
