/**
 * High-DPI 2D Cross-Section CFD Renderer for AMAT Vantage® Vulcan® / Centura® Radiance® RTP Chambers
 * Renders:
 *   - Bilinear upscaled CFD colormaps (Velocity, Temperature, Pressure, O2, Vorticity, Stagnation Age)
 *   - RK2-advected Lagrangian flow tracer particles
 *   - Subsampled velocity vector arrows
 *   - Marching-squares thermal isotherms
 *   - Authentic US7414224B2 Vulcan / US6897131B2 Radiance chamber CAD overlay (Lamphead, Quartz Window,
 *     Wafer, Stepped Edge Ring with Ledge & Outer Shoulder, Rotating Quartz Support Cylinder,
 *     Maglev Coils, Vulcan Outer Annular Baffle / Radiance Rotor Cover, Reflector Plate, 7 Pyrometers,
 *     Slit-Valve Inlet, Exhaust Port, animated PCV Butterfly Valve)
 *   - Interactive hover probe reticle
 */
(function (global) {
  'use strict';

  const CM = global.RTPColormaps;
  const F = global.RTPFlags;

  class ChamberRenderer {
    constructor(canvas, solver) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.solver = solver;

      // Offscreen buffer for exact nx x ny heatmap pixels
      this.fieldCanvas = document.createElement('canvas');
      this.fieldCanvas.width = solver.nx;
      this.fieldCanvas.height = solver.ny;
      this.fieldCtx = this.fieldCanvas.getContext('2d');
      this.imgData = this.fieldCtx.createImageData(solver.nx, solver.ny);

      // Display configuration
      this.viewMode = 'velocity'; // velocity | temperature | pressure | o2 | vorticity | stagnation
      this.showParticles = true;
      this.showVectors = true;
      this.showStreamlines = true;
      this.showIsotherms = true;
      this.showAnnotations = true;

      // Fluid chamber viewport rect in CSS pixels (computed on each resize/render)
      this.chamberRect = { x: 80, y: 78, w: 600, h: 240 };

      // Tracer particles in physical coordinates (meters)
      this.particles = [];
      this.initParticles(420);

      // Animation phase for rotating wafer visual cues
      this.rotPhase = 0;

      // Mouse hover state
      this.hover = null; // { fx, fy, canvasX, canvasY }
      this.scaleRange = { min: 0, max: 1, label: '', unit: '' };
    }

    initParticles(count) {
      this.particles = [];
      for (let i = 0; i < count; i++) {
        this.particles.push(this.createParticle(true));
      }
    }

    createParticle(randomDomain) {
      const s = this.solver;
      const g = s.geom;
      let x, y;
      let isHe = false;
      let isPurge = false;
      if (randomDomain) {
        for (let tries = 0; tries < 25; tries++) {
          x = Math.random() * s.W;
          // Spawn tracer particles in active fluid volume (on Helios both upper & lower thin quartz channels are active; on SCREEN FLA upper channel above wafer!)
          if (g.isVeecoLsa && Number.isFinite(g.jStageTop)) {
            x = g.xChamL + Math.random() * g.Wchamber;
            y = (g.jStageTop + 1 + Math.random() * Math.max(1, s.ny - g.jStageTop - 2)) * s.dy;
          } else if (g.isScreenFla && Number.isFinite(g.jWaferTop) && Number.isFinite(g.jChannelTop)) {
            x = g.xChamL + Math.random() * g.Wchamber;
            y = (g.jWaferTop + 1 + Math.random() * Math.max(1, g.jChannelTop - g.jWaferTop)) * s.dy;
          } else if (g.isMattsonHelios && Number.isFinite(g.jChannelBot) && Number.isFinite(g.jChannelTop)) {
            x = g.xChamL + Math.random() * g.Wchamber;
            y = (g.jChannelBot + Math.random() * Math.max(1, g.jChannelTop - g.jChannelBot + 1)) * s.dy;
          } else {
            y = (g.jWaferTop + 1 + Math.random() * (s.ny - g.jWaferTop - 1)) * s.dy;
          }
          const ci = Math.min(s.nx - 1, Math.floor(x / s.dx));
          const cj = Math.min(s.ny - 1, Math.floor(y / s.dy));
          if (s.cellType[s.idx(ci, cj)] === F.CELL_FLUID) break;
        }
      } else if (g.isVeecoLsa) {
        // Veeco LSA101®: Open Atmospheric Ambient (~760 Torr) natural convection + stage entrainment
        // Spawn gently near left/right open ambient entrainment edges or just above heated chuck
        const rLsa = Math.random();
        if (rLsa < 0.35) {
          x = g.xChamL + (0.6 + Math.random() * 2.5) * s.dx;
          y = (g.jStageTop + 2 + Math.random() * Math.max(1, (g.jOpticsBot || (s.ny - 12)) - g.jStageTop - 4)) * s.dy;
        } else if (rLsa < 0.70) {
          x = s.W - (0.6 + Math.random() * 2.5) * s.dx;
          y = (g.jStageTop + 2 + Math.random() * Math.max(1, (g.jOpticsBot || (s.ny - 12)) - g.jStageTop - 4)) * s.dy;
        } else {
          x = g.xChamL + (0.1 + 0.8 * Math.random()) * g.Wchamber;
          y = (g.jWaferTop + 1.5 + Math.random() * 6.0) * s.dy;
        }
      } else if (g.isScreenFla) {
        // SCREEN LA-3000-U (v102): Annular Gas Ring (fed out-of-plane at 10 o'clock & diagonal 4 o'clock)
        // spraying inward from upper perimeter ring -> Left 9 o'clock Gate-Valve-Side ATM Exhaust
        const jGrBot = Number.isFinite(g.jGasRingBot) ? g.jGasRingBot : g.jInletBot;
        const jGrTop = Number.isFinite(g.jGasRingTop) ? g.jGasRingTop : g.jInletTop;
        const rndSide = Math.random();
        if (rndSide < 0.42) {
          x = g.xChamL + (0.35 + Math.random() * 0.85) * s.dx;
        } else if (rndSide < 0.84) {
          x = s.W - (0.35 + Math.random() * 0.85) * s.dx;
        } else {
          // Projected 10 o'clock / 4 o'clock ring nozzles across upper span
          const sign = Math.random() < 0.5 ? -1 : 1;
          x = g.xCenter + sign * (0.78 + Math.random() * 0.12) * (g.Wchamber * 0.5);
        }
        y = (jGrBot + Math.random() * Math.max(1, jGrTop - jGrBot + 1)) * s.dy;
      } else if (g.isMattsonHelios) {
        // Mattson Helios® XP (WO2009109896A1): Right 3-zone porous inlet (82%) + Upper Plenum TGF & porous plate (18%)
        const rndH = Math.random();
        if (rndH < 0.09 && Number.isFinite(g.iCollarR0) && Number.isFinite(g.jPlenumBot) && Number.isFinite(g.jPlenumTop)) {
          x = (g.iCollarR0 - 0.35 - Math.random() * 0.5) * s.dx;
          y = (g.jPlenumBot + Math.random() * Math.max(1, g.jPlenumTop - g.jPlenumBot + 1)) * s.dy;
        } else if (rndH < 0.18 && g.tgfPorousHoles && g.tgfPorousHoles.length > 0 && Number.isFinite(g.jLinerBot)) {
          const span = g.tgfPorousHoles[Math.floor(Math.random() * g.tgfPorousHoles.length)];
          x = (span[0] + Math.random() * (span[1] - span[0] + 1)) * s.dx;
          y = (g.jLinerBot - 0.35 - Math.random() * 0.45) * s.dy;
        } else if (Array.isArray(g.heliosInletZones) && g.heliosInletZones.length > 0) {
          const zPick = g.heliosInletZones[Math.floor(Math.random() * g.heliosInletZones.length)];
          x = s.W - (0.35 + Math.random() * 0.65) * s.dx;
          y = (zPick.jBot + Math.random() * Math.max(1, zPick.jTop - zPick.jBot + 1)) * s.dy;
        } else {
          x = s.W - (0.35 + Math.random() * 0.65) * s.dx;
          y = (g.jInletBot + Math.random() * Math.max(1, g.jInletTop - g.jInletBot + 1)) * s.dy;
        }
      } else if (g.isPyraAnneal) {
        // Producer Pyra Twin Site: spawn 50%/50% uniformly across Site A & Site B Top Matte Showerheads (v < 0)
        const siteSpawn = (g.twinSites && g.twinSites.A && g.twinSites.B)
          ? (Math.random() < 0.5 ? g.twinSites.A : g.twinSites.B)
          : g;
        const iShL = Number.isFinite(siteSpawn.iShowerL) ? siteSpawn.iShowerL : g.iWaferL;
        const iShR = Number.isFinite(siteSpawn.iShowerR) ? siteSpawn.iShowerR : g.iWaferR;
        const jShB = Number.isFinite(g.jShowerBot) ? g.jShowerBot : (s.ny - 6);
        x = (iShL + Math.random() * Math.max(1, iShR - iShL + 1)) * s.dx;
        y = (jShB - 0.35 - Math.random() * 0.65) * s.dy;
      } else if (g.isLaserDsa) {
        // Astra DSA: Right-side (3 o'clock, opposite Door) Main Process Gas Inlet only (no top Window Purge)
        x = s.W - (0.35 + Math.random() * 0.65) * s.dx;
        y = (g.jInletBot + Math.random() * Math.max(1, g.jInletTop - g.jInletBot + 1)) * s.dy;
      } else {
        const heSccm = s.heQuenchSccm || 0;
        const heActive = heSccm > 0.5 && g.hePorts && g.hePorts.length > 0;
        const heProb = heActive ? (0.06 + 0.10 * Math.min(1, heSccm / 500)) : 0;
        const purgeSlm = s.lowerPurgeSlm || 0;
        const purgeActive = s.params.chamberId !== 'radiance_300' && s.params.chamberId !== 'vulcan_300' && purgeSlm > 0.05 && g.lowerPurgePorts && g.lowerPurgePorts.length > 0;
        const purgeProb = purgeActive ? (0.05 + 0.08 * Math.min(1, purgeSlm / 10)) : 0;
        const rnd = Math.random();
        if (heActive && rnd < heProb) {
          // Spawn ice-cyan He micro-plume tracers:
          //   - With MWBC installed (v94): 50% at reflector (180) bottom inside standoff gap (j = 69),
          //     50% emerging downward through perforated MWBC quartz cover holes (j = 67..68) above wafer!
          //   - Without MWBC: directly below reflector (180) ports at jHeFace = 70.
          const jHe = typeof g.jHeFace === 'number' ? g.jHeFace : s.ny;
          if (g.isNestedBackside && g.hasMwbc && Array.isArray(g.mwbcHoles) && g.mwbcHoles.length > 0 && Math.random() < 0.50) {
            const portI = g.hePorts[Math.floor(Math.random() * g.hePorts.length)];
            // Pick one of the nearby MWBC through-holes around the active He port (lateral gap spread -> pores)
            const nearHoles = g.mwbcHoles.filter(([h0, h1]) => Math.abs(0.5 * (h0 + h1) - portI) <= 58);
            const pool = nearHoles.length > 0 ? nearHoles : g.mwbcHoles;
            const [h0, h1] = pool[Math.floor(Math.random() * pool.length)];
            x = (h0 + 0.15 + Math.random() * Math.max(0.7, (h1 - h0 + 0.7))) * s.dx;
            y = (g.jMwbcBot + 0.15 + Math.random() * 0.7) * s.dy;
          } else {
            const portI = g.hePorts[Math.floor(Math.random() * g.hePorts.length)];
            x = (portI + 0.15 + Math.random() * 0.7) * s.dx;
            y = (jHe - 0.25 - Math.random() * 0.50) * s.dy;
          }
          isHe = true;
        } else if (purgeActive && rnd < (heProb + purgeProb)) {
          // Spawn emerald-tinted lower-cavity inert purge tracer particles out of bottom purge ports
          const span = g.lowerPurgePorts[Math.floor(Math.random() * g.lowerPurgePorts.length)];
          x = (span[0] + Math.random() * (span[1] - span[0] + 1)) * s.dx;
          y = (0.45 + Math.random() * 0.6) * s.dy;
          isPurge = true;
        } else if (rnd < 0.80) {
          x = (g.iIns0 + Math.random() * (g.iIns1 - g.iIns0 + 1)) * s.dx;
          y = s.insertMountTop
            ? (g.jSvTop + 0.15 + Math.random() * 0.6) * s.dy
            : (g.jSvBot + 0.25 + Math.random() * 0.6) * s.dy;
        } else if (rnd < 0.88) {
          // Spawn inside active fluid portion of Slit Valve dead-zone pocket (respects 45° door & Door Plug)
          for (let tries = 0; tries < 12; tries++) {
            x = (0.4 + Math.random() * Math.max(1, g.iIns0 - 0.6)) * s.dx;
            y = (g.jSvBot + 0.2 + Math.random() * (g.jSvTop - g.jSvBot + 0.6)) * s.dy;
            const ci = Math.min(s.nx - 1, Math.max(0, Math.floor(x / s.dx)));
            const cj = Math.min(s.ny - 1, Math.max(0, Math.floor(y / s.dy)));
            if (s.cellType[s.idx(ci, cj)] === F.CELL_FLUID) break;
          }
        } else {
          x = g.xChamL + Math.random() * g.Wchamber;
          y = (g.jWaferTop + 1 + Math.random() * (s.ny - g.jWaferTop - 1)) * s.dy;
        }
      }
      return {
        x, y,
        px: x, py: y,
        isHe,
        isPurge,
        life: 0.4 + Math.random() * 0.6,
        age: 0,
        maxAge: 2.0 + Math.random() * 3.0
      };
    }

    updateParticles(visualDt, physDt) {
      const s = this.solver;
      const m = s.metrics;
      // Scale particle advection speed smoothly so particles are clearly legible across 0.05 m/s to 25 m/s
      const refSpeed = Math.max(0.12, m.maxSpeed || 0.2);
      // Target crossing time ~ 2.2 seconds of visual animation
      const advectDt = (s.W / (2.2 * refSpeed)) * visualDt;

      for (let k = 0; k < this.particles.length; k++) {
        const pt = this.particles[k];
        pt.px = pt.x;
        pt.py = pt.y;

        // RK2 particle advection
        const u0 = s.sampleU(pt.x, pt.y);
        const v0 = s.sampleV(pt.x, pt.y);
        const xm = pt.x + 0.5 * advectDt * u0;
        const ym = pt.y + 0.5 * advectDt * v0;
        const um = s.sampleU(xm, ym);
        const vm = s.sampleV(xm, ym);

        pt.x += advectDt * um;
        pt.y += advectDt * vm;
        // Age particles faster when trapped in near-zero-velocity stagnation pockets so they don't clump
        const localSp = Math.hypot(um, vm);
        const ageMult = localSp < 0.02 * refSpeed ? 3.2 : (localSp < 0.06 * refSpeed ? 1.6 : 1.0);
        pt.age += visualDt * ageMult;

        const outOfBounds = pt.x <= 0 || pt.x >= s.W || pt.y <= 0 || pt.y >= s.H;
        let inSolid = false;
        if (!outOfBounds) {
          const ci = Math.min(s.nx - 1, Math.max(0, Math.floor(pt.x / s.dx)));
          const cj = Math.min(s.ny - 1, Math.max(0, Math.floor(pt.y / s.dy)));
          inSolid = s.cellType[s.idx(ci, cj)] !== F.CELL_FLUID;
          const gPt = s.geom;
          if (!inSolid && gPt && gPt.hasRadianceRotorGroove && cj <= gPt.jGrooveTop &&
            ((ci >= gPt.iGrooveL0 && ci <= gPt.iGrooveL1) || (ci >= gPt.iGrooveR0 && ci <= gPt.iGrooveR1))) {
            inSolid = true;
          }
        }

        if (outOfBounds || inSolid || pt.age > pt.maxAge) {
          this.particles[k] = this.createParticle(false);
        }
      }

      // Advance wafer visual rotation synchronized with unified physical time (stopped when Lift Pins or Helios Ring-Tilt are raised)
      const chRot = typeof s.getChamber === 'function' ? s.getChamber() : null;
      const pinsRaised = !!(s.liftPinsRaised || s.ringTiltRaised || (chRot && (chRot.hasLiftPins || chRot.hasRingTilt) && s.params && s.params.liftPinsRaised));
      if (!pinsRaised) {
        const rotDt = physDt !== undefined ? physDt : visualDt;
        this.rotPhase = (this.rotPhase + (s.params.rpm / 60) * rotDt * 2 * Math.PI) % (2 * Math.PI);
      }
    }

    /**
     * Returns true ONLY when Lift Pins are raised on a supported chamber (Radiance / Vulcan / Pyra / Astra DSA).
     * Always false when Lift Pins are retracted (Process state) or unsupported.
     */
    isLiftPinsRaisedSide() {
      const s = this.solver;
      if (!s || !s.geom) return false;
      const ch = typeof s.getChamber === 'function' ? s.getChamber() : null;
      if (!ch || !ch.hasLiftPins) return false;
      return !!(s.params && s.params.liftPinsRaised);
    }

    /**
     * Defensive Lift Pins geometry & state resolver for Side Cross-Section rendering.
     * Returns null for Astra DSA or when required geometry / canvas dimensions are unavailable.
     */
    getLiftPinSpec() {
      const s = this.solver;
      if (!s || !s.geom || !s.nx || !s.ny || !s.dx || !s.dy) return null;
      const ch = typeof s.getChamber === 'function' ? s.getChamber() : null;
      const g = s.geom;
      const r = this.chamberRect;
      if (!ch || !ch.hasLiftPins || ch.chamberArch === 'laser_dsa' || g.isLaserDsa) return null;
      if (!r || !Number.isFinite(r.w) || !Number.isFinite(r.h) || r.w <= 10 || r.h <= 10) return null;
      if (!Number.isFinite(g.xCenter) || !Number.isFinite(g.jWaferTop) || !Number.isFinite(g.jWaferBot)) return null;

      const waferHalfMm = (Number.isFinite(ch.waferDiaMm) ? ch.waferDiaMm : 300) * 0.5;
      const rawPcrMm = Number.isFinite(ch.liftPinPcrMm) ? ch.liftPinPcrMm : 95.0;
      const pcrMm = Math.max(10, Math.min(waferHalfMm - 8, rawPcrMm));
      const rawAngles = Array.isArray(ch.liftPinAnglesDeg) && ch.liftPinAnglesDeg.length > 0
        ? ch.liftPinAnglesDeg
        : [90, 210, 330];
      const pinDiaMm = Number.isFinite(ch.liftPinDiaMm) ? ch.liftPinDiaMm : 3.2;
      const tubeDiaMm = Number.isFinite(ch.liftPinTubeDiaMm) ? ch.liftPinTubeDiaMm : 6.0;
      const raised = !!(s.params && s.params.liftPinsRaised);

      const cellW = r.w / s.nx;
      const cellH = r.h / s.ny;
      const wTopY0 = r.y + (s.ny - 1 - g.jWaferTop) * cellH;
      const wBotY0 = r.y + (s.ny - g.jWaferBot) * cellH;
      const wH = Math.max(g.isFourLayer ? 2.3 : 3, wBotY0 - wTopY0);

      const svTopY = Number.isFinite(g.jSvTop) ? this.physToCanvas(0, (g.jSvTop + 1) * s.dy).cy : (wTopY0 - 18);
      const svBotY = Number.isFinite(g.jSvBot) ? this.physToCanvas(0, g.jSvBot * s.dy).cy : (wTopY0 - 6);
      const svMidY = 0.5 * (svTopY + svBotY);

      const minLiftGapPx = Math.max(7, wH * 1.35);
      const maxBotY = wTopY0 - minLiftGapPx;
      const minTopY = Math.max(r.y + 4, svTopY + 1.5);
      let waferTopY = wTopY0;
      let waferBotY = wBotY0;
      const isVulcanFixed = ch.id === 'vulcan_300';
      if (raised) {
        if (isVulcanFixed) {
          // Vulcan (US8658947B2): 3 fixed quartz pins stand on Lower Quartz Window (114);
          // during Transfer the 4-layer rotating support lowers DOWNWARD, leaving the 780 µm wafer
          // resting stationary on the fixed pin tips (~0.7 mm below Process seat) inside the Slit Valve throat.
          const winTopY = Number.isFinite(g.jWindowTop) && g.jWindowTop >= 0
            ? (r.y + (s.ny - 1 - g.jWindowTop) * cellH)
            : (r.y + r.h - 16);
          const span = Math.max(4, winTopY - wBotY0);
          const fixedTipY = wBotY0 + Math.min(3.5, span * 0.15);
          waferBotY = fixedTipY;
          waferTopY = fixedTipY - wH;
        } else {
          const targetBotY = svMidY + wH * 0.5;
          waferBotY = Math.max(minTopY + wH, Math.min(maxBotY, targetBotY));
          waferTopY = waferBotY - wH;
        }
      }

      const pins = [];
      let pinGroups = null;
      if (g.isPyraAnneal && g.twinSites && g.twinSites.A && g.twinSites.B) {
        pinGroups = [];
        for (const site of [g.twinSites.A, g.twinSites.B]) {
          const grpPins = [];
          for (let k = 0; k < rawAngles.length; k++) {
            const deg = Number(rawAngles[k]);
            if (!Number.isFinite(deg)) continue;
            const rad = (deg * Math.PI) / 180;
            const xPhys = site.xCenter + (pcrMm * 1e-3) * Math.cos(rad);
            const cx = this.physToCanvas(xPhys, 0).cx;
            if (!Number.isFinite(cx)) continue;
            const pObj = { index: k, siteId: site.id, deg, xPhys, cx };
            grpPins.push(pObj);
            pins.push(pObj);
          }
          if (grpPins.length > 0) pinGroups.push({ siteId: site.id, pins: grpPins });
        }
      } else {
        for (let k = 0; k < rawAngles.length; k++) {
          const deg = Number(rawAngles[k]);
          if (!Number.isFinite(deg)) continue;
          const rad = (deg * Math.PI) / 180;
          const xPhys = g.xCenter + (pcrMm * 1e-3) * Math.cos(rad);
          const cx = this.physToCanvas(xPhys, 0).cx;
          if (!Number.isFinite(cx)) continue;
          pins.push({ index: k, deg, xPhys, cx });
        }
      }
      if (pins.length === 0) return null;

      return {
        supported: true,
        raised,
        isNested: !!g.isNestedBackside,
        isPyraAnneal: !!g.isPyraAnneal,
        pcrMm,
        pinDiaMm,
        tubeDiaMm,
        cellW,
        cellH,
        wTopY0,
        wBotY0,
        wH,
        waferTopY,
        waferBotY,
        svTopY,
        svBotY,
        svMidY,
        pins,
        pinGroups
      };
    }

    /**
     * Draw authentic 3-pin Lift Pin assembly (guide tubes/sleeves + quartz/ceramic lift pins)
     * for Radiance (through Bottom Reflector Plate & baseplate sleeves) and Vulcan (through nested
     * bottom lamphead & lower quartz window guide tubes inside Support Cylinder / Uni Ring).
     */
    drawLiftPinsSide(ctx, lpSpec) {
      if (!ctx || !lpSpec || !lpSpec.supported || !Array.isArray(lpSpec.pins) || lpSpec.pins.length === 0) return;
      const s = this.solver;
      const g = s && s.geom;
      const r = this.chamberRect;
      if (!s || !g || !r || !Number.isFinite(r.w) || !Number.isFinite(r.h) || r.w <= 10 || r.h <= 10) return;

      const cellW = lpSpec.cellW;
      const cellH = lpSpec.cellH;
      const isPyraTwinLp = !!(lpSpec.isPyraAnneal && Array.isArray(lpSpec.pinGroups) && lpSpec.pinGroups.length > 1);
      const tubeW = isPyraTwinLp
        ? Math.max(3.6, Math.min(5.2, lpSpec.tubeDiaMm * cellW))
        : Math.max(4.8, Math.min(7.4, lpSpec.tubeDiaMm * cellW));
      const pinW = isPyraTwinLp
        ? Math.max(2.0, Math.min(3.0, lpSpec.pinDiaMm * cellW))
        : Math.max(2.6, Math.min(4.2, lpSpec.pinDiaMm * cellW));

      let tubeTopY;
      let tubeBotY;
      let retractedTipY;

      if (lpSpec.isPyraAnneal) {
        // Producer Pyra: 3 Lift Pin guide sleeves pass vertically through the Dual-Zone Ceramic Heater Pedestal
        const pedTopY = lpSpec.wBotY0;
        const pedBotY = Number.isFinite(g.jPedBot) && g.jPedBot >= 0
          ? (r.y + (s.ny - g.jPedBot) * cellH)
          : (pedTopY + 18);
        tubeTopY = pedTopY;
        tubeBotY = Math.max(pedBotY + 8, r.y + r.h + 4);
        // Retracted inside pedestal guide bores when Vacuum Chuck is ON (Process)
        retractedTipY = pedTopY + 2.2;
      } else if (lpSpec.isNested) {
        // Vulcan: Lift Pin guide tubes pierce nested bottom honeycomb lamphead (106), lower quartz window (114) & baseplate (110)
        const winTopY = Number.isFinite(g.jWindowTop) && g.jWindowTop >= 0
          ? (r.y + (s.ny - 1 - g.jWindowTop) * cellH)
          : (r.y + r.h - 16);
        const lampBotY = r.y + r.h;
        tubeTopY = winTopY;
        tubeBotY = lampBotY + 12;
        // Retracted safe clearance position between wafer bottom and lower quartz window
        const clearSpan = Math.max(4, winTopY - lpSpec.wBotY0);
        retractedTipY = Math.max(lpSpec.wBotY0 + 3.5, winTopY - Math.max(3.5, clearSpan * 0.34));
      } else {
        // Radiance (US10845249B2 FIG. 1): Lift Pin guide tubes/sleeves pass through raised central
        // Reflector Pedestal (330/335) & water-cooled baseplate, flush-recessed at raised Reflector Plate surface
        const reflY = r.y + r.h;
        const hasRaisedPed = !!(g.hasRaisedReflectorPedestal && Number.isFinite(g.jReflPedTop) && g.jReflPedTop >= 0);
        const pedTopY = hasRaisedPed ? (r.y + (s.ny - 1 - g.jReflPedTop) * cellH) : reflY;
        const hasMwbcCov = !!(g.hasMwbc && Number.isFinite(g.jMwbcTop) && g.jMwbcTop >= 0);
        const rawCovTopY = hasMwbcCov ? (r.y + (s.ny - 1 - g.jMwbcTop) * cellH) : pedTopY;
        const covTopY = (hasMwbcCov && hasRaisedPed)
          ? Math.max(lpSpec.wBotY0 + 3.0, Math.min(pedTopY - 4.2, rawCovTopY))
          : rawCovTopY;
        tubeTopY = hasMwbcCov ? covTopY : (hasRaisedPed ? pedTopY : (reflY - 1.0));
        tubeBotY = reflY + (hasRaisedPed ? 22 : (9 + 22)) + 2; // Stops cleanly above P1–P7 bottom label tier
        // Retracted flush / slightly recessed at raised Reflector Plate (or MWBC) surface
        retractedTipY = tubeTopY + 1.2;
      }

      if (s.getChamber().id === 'vulcan_300') {
        // Vulcan: three fixed quartz pins standing on the continuous Lower Quartz Window (114).
        // Wafer transfer is performed by raising/lowering the rotating support assembly / magnetic rotor.
        const winTopY = Number.isFinite(g.jWindowTop) && g.jWindowTop >= 0
          ? (r.y + (s.ny - 1 - g.jWindowTop) * cellH)
          : (r.y + r.h - 16);
        const span = Math.max(4, winTopY - lpSpec.wBotY0);
        const fixedTipY = lpSpec.wBotY0 + Math.min(3.5, span * 0.15);
        const fixedW = Math.max(2.6, Math.min(4.2, lpSpec.pinDiaMm * cellW));
        ctx.save();
        ctx.setLineDash([]);
        for (const pin of lpSpec.pins) {
          const px = pin.cx;
          const grad = ctx.createLinearGradient(px - fixedW, 0, px + fixedW, 0);
          grad.addColorStop(0, '#bae6fd');
          grad.addColorStop(0.45, '#ffffff');
          grad.addColorStop(1, '#7dd3fc');
          ctx.fillStyle = grad;
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(px - fixedW * 0.85, winTopY);
          ctx.lineTo(px - fixedW * 0.45, fixedTipY + 1.5);
          ctx.quadraticCurveTo(px, fixedTipY - 1.0, px + fixedW * 0.45, fixedTipY + 1.5);
          ctx.lineTo(px + fixedW * 0.85, winTopY);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          // Small quartz foot resting entirely on the upper surface of the window
          ctx.fillStyle = '#e0f2fe';
          ctx.fillRect(px - fixedW * 1.15, winTopY - 2.0, fixedW * 2.3, 2.0);
          ctx.strokeRect(px - fixedW * 1.15, winTopY - 2.0, fixedW * 2.3, 2.0);
        }
        ctx.restore();
        return;
      }

      if (!Number.isFinite(tubeTopY) || !Number.isFinite(tubeBotY) || tubeBotY <= tubeTopY) return;
      const tipY = lpSpec.raised ? lpSpec.waferBotY : retractedTipY;
      if (!Number.isFinite(tipY)) return;

      ctx.save();

      // Synchronized lower lift-pin actuator crossbar beneath each site's 3 guide tubes (shifts slightly up when raised)
      const crossbarGroups = (isPyraTwinLp && Array.isArray(lpSpec.pinGroups))
        ? lpSpec.pinGroups.map((grp) => grp.pins)
        : [lpSpec.pins];
      for (const grpPins of crossbarGroups) {
        let minPx = Infinity;
        let maxPx = -Infinity;
        for (const pin of grpPins) {
          if (pin.cx < minPx) minPx = pin.cx;
          if (pin.cx > maxPx) maxPx = pin.cx;
        }
        if (Number.isFinite(minPx) && Number.isFinite(maxPx) && maxPx > minPx) {
          const barY = lpSpec.isNested
            ? (lpSpec.raised ? tubeBotY - 3.5 : tubeBotY - 1.2)
            : (lpSpec.raised ? tubeBotY - 4.0 : tubeBotY - 1.5);
          ctx.fillStyle = lpSpec.raised ? '#fef3c7' : '#cbd5e1';
          ctx.strokeStyle = lpSpec.raised ? '#b45309' : '#475569';
          ctx.lineWidth = 0.9;
          ctx.fillRect(minPx - tubeW * 0.65, barY, (maxPx - minPx) + tubeW * 1.3, 2.8);
          ctx.strokeRect(minPx - tubeW * 0.65, barY, (maxPx - minPx) + tubeW * 1.3, 2.8);
        }
      }

      for (const pin of lpSpec.pins) {
        const px = pin.cx;
        const tubeH = Math.max(4, tubeBotY - tubeTopY);

        // 1. Lift Pin Guide Tube / Sleeve (導管／套筒) through Bottom Reflector Plate (Radiance) or Lower Quartz Window/Lamphead (Vulcan)
        const sleeveGrad = ctx.createLinearGradient(px - tubeW * 0.5, tubeTopY, px + tubeW * 0.5, tubeTopY);
        sleeveGrad.addColorStop(0, '#94a3b8');
        sleeveGrad.addColorStop(0.32, '#f1f5f9');
        sleeveGrad.addColorStop(0.68, '#e2e8f0');
        sleeveGrad.addColorStop(1, '#64748b');
        ctx.fillStyle = sleeveGrad;
        ctx.fillRect(px - tubeW * 0.5, tubeTopY, tubeW, tubeH);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.95;
        ctx.strokeRect(px - tubeW * 0.5, tubeTopY, tubeW, tubeH);

        // Inner dark bore slot of guide sleeve
        ctx.fillStyle = 'rgba(15, 23, 42, 0.20)';
        ctx.fillRect(px - pinW * 0.56, tubeTopY + 0.5, pinW * 1.12, Math.max(2, tubeH - 1));

        // Top bushing collar at reflector / lower quartz window pass-through
        ctx.fillStyle = '#cbd5e1';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 0.85;
        ctx.fillRect(px - tubeW * 0.66, tubeTopY - 1.2, tubeW * 1.32, 2.6);
        ctx.strokeRect(px - tubeW * 0.66, tubeTopY - 1.2, tubeW * 1.32, 2.6);

        // 2. Quartz / Ceramic Lift Pin Shaft extending from bottom guide tube up to tipY
        const pinBotY = tubeBotY - 1.5;
        const pinH = Math.max(3, pinBotY - tipY);
        const pinGrad = ctx.createLinearGradient(px - pinW * 0.5, tipY, px + pinW * 0.5, tipY);
        if (lpSpec.raised) {
          pinGrad.addColorStop(0, '#bae6fd');
          pinGrad.addColorStop(0.45, '#ffffff');
          pinGrad.addColorStop(1, '#7dd3fc');
        } else {
          pinGrad.addColorStop(0, '#cbd5e1');
          pinGrad.addColorStop(0.5, '#f0f9ff');
          pinGrad.addColorStop(1, '#93c5fd');
        }
        ctx.fillStyle = pinGrad;
        ctx.fillRect(px - pinW * 0.5, tipY, pinW, pinH);
        ctx.strokeStyle = lpSpec.raised ? '#0369a1' : '#0284c7';
        ctx.lineWidth = lpSpec.raised ? 1.0 : 0.85;
        ctx.strokeRect(px - pinW * 0.5, tipY, pinW, pinH);

        // Rounded quartz/ceramic lift pin contact tip
        const tipRad = Math.max(1.4, pinW * 0.52);
        ctx.fillStyle = lpSpec.raised ? '#fef08a' : '#e0f2fe';
        ctx.strokeStyle = lpSpec.raised ? '#b45309' : '#0284c7';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(px, tipY + 0.6, tipRad, Math.PI, 0, false);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Subtle upward lift motion cue ticks beside pin when raised
        if (lpSpec.raised && (tubeTopY - tipY) > 12) {
          const midPinY = 0.5 * (tipY + Math.min(tubeTopY, lpSpec.wTopY0));
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.72)';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(px - pinW * 1.15, midPinY + 2.5);
          ctx.lineTo(px - pinW * 0.85, midPinY - 1.5);
          ctx.moveTo(px + pinW * 1.15, midPinY + 2.5);
          ctx.lineTo(px + pinW * 0.85, midPinY - 1.5);
          ctx.stroke();
        }
      }

      // Horizontal Slit Valve Transfer-Plane alignment guide when Lift Pins are raised
      // (Omitted on Producer Pyra because Dual Slit Valves sit on the front face, not on the left wall)
      if (lpSpec.raised && !lpSpec.isPyraAnneal && Number.isFinite(g.xChamL) && Number.isFinite(g.iWaferL)) {
        const xChamPx = this.physToCanvas(g.xChamL, 0).cx;
        const wL = r.x + g.iWaferL * cellW;
        const transferY = 0.5 * (lpSpec.waferTopY + lpSpec.waferBotY);
        if (Number.isFinite(xChamPx) && Number.isFinite(wL) && wL > xChamPx + 4) {
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.82)';
          ctx.lineWidth = 1.15;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(xChamPx, transferY);
          ctx.lineTo(wL - 2, transferY);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      ctx.restore();
    }

    /**
     * Compute field heatmap pixels & colormap range
     */
    renderFieldBuffer() {
      const s = this.solver;
      const m = s.metrics;
      const nx = s.nx;
      const ny = s.ny;
      const data = this.imgData.data;
      const mode = this.viewMode;
      const lut = (CM.MAPS[mode] || CM.MAPS.velocity).lut;

      let minVal = 0;
      let maxVal = 1;
      let isLog = false;

      if (mode === 'velocity') {
        minVal = 0;
        maxVal = Math.max(0.08, m.maxSpeed * 0.92);
      } else if (mode === 'temperature') {
        minVal = Math.max(20, s.params.windowTempC - 10);
        if (s.geom && s.geom.isVeecoLsa) {
          const lsa = (m && m.lsa) || (s.lsaThermalModel ? s.lsaThermalModel.getState() : null);
          minVal = 20;
          const peakC = lsa ? lsa.T_peak_surface : 1300;
          const chuckC = lsa ? lsa.T_chuck : 400;
          maxVal = Math.max(minVal + 100, chuckC + 0.72 * Math.max(120, peakC - chuckC));
        } else if (s.geom && s.geom.isScreenFla) {
          const fla = (m && m.fla) || (s.flaThermalModel ? s.flaThermalModel.getState() : null);
          const peakC = fla ? Math.max(fla.T_peak_surface, fla.currentSurfaceTempC) : 1150;
          const preC = fla ? fla.T_preheat : 450;
          maxVal = Math.max(minVal + 80, preC + 0.85 * Math.max(100, peakC - preC));
        } else if (s.geom && s.geom.isMattsonHelios) {
          const hel = (m && m.helios) || (s.heliosThermalModel ? s.heliosThermalModel.getState() : null);
          const helMax = hel && Number.isFinite(hel.waferMaxTempC) ? hel.waferMaxTempC : s.params.waferTempC;
          maxVal = Math.max(minVal + 50, s.params.waferTempC, helMax);
        } else if (s.geom && s.geom.isPyraAnneal) {
          const py = (m && m.pyra) || (s.pyraThermalModel ? s.pyraThermalModel.getState() : null);
          const pyMax = py && Number.isFinite(py.waferMaxTempC) ? Math.max(py.waferMaxTempC, py.pedestalOuterTempC || 0) : s.params.waferTempC;
          maxVal = Math.max(minVal + 50, s.params.waferTempC, pyMax);
        } else if (s.geom && s.geom.isLaserDsa) {
          const dsa = (m && m.dsa) || (s.dsaThermalModel ? s.dsaThermalModel.getState() : null);
          const peakC = dsa ? dsa.peakTempC : (s.params.waferTempC + 600);
          const preC = dsa ? dsa.preheatTempC : s.params.waferTempC;
          maxVal = Math.max(minVal + 80, preC + 0.85 * Math.max(100, peakC - preC));
        } else {
          const thMax = (m && m.thermal && typeof m.thermal.maxTempC === 'number') ? m.thermal.maxTempC : s.params.waferTempC;
          maxVal = Math.max(minVal + 50, s.params.waferTempC, thMax);
        }
      } else if (mode === 'pressure') {
        const span = Math.max(0.02, Math.max(Math.abs(m.minPPa), Math.abs(m.maxPPa)));
        minVal = -span;
        maxVal = span;
      } else if (mode === 'o2') {
        // Log10 ppm scale: 0.1 ppm (-1) to max(1000, o2Max, o2Set)
        minVal = -1.0; // 0.1 ppm
        const topPpm = Math.max(100, s.params.o2SetPpm, m.o2MaxPpm || 100);
        maxVal = Math.max(2.0, Math.log10(topPpm * 1.1));
        isLog = true;
      } else if (mode === 'vorticity') {
        const span = Math.max(5.0, m.maxVort * 0.65);
        minVal = -span;
        maxVal = span;
      } else if (mode === 'stagnation') {
        minVal = 0;
        maxVal = Math.max(0.5, Math.min(60, (m.tauUpper || 1) * 3.5));
      }

      const invSpan = 1 / Math.max(1e-9, maxVal - minVal);
      const rho = s.gasProps.rho;
      const hideWaferSeat = this.isLiftPinsRaisedSide();

      const readFluidVal = (ci, cj) => {
        const cid = s.idx(ci, cj);
        if (mode === 'velocity') return s.speed[cid];
        if (mode === 'temperature') return s.T[cid] - 273.15;
        if (mode === 'pressure') return s.p[cid] * rho;
        if (mode === 'o2') return Math.log10(Math.max(0.1, s.O2[cid]));
        if (mode === 'vorticity') return s.vort[cid];
        if (mode === 'stagnation') return s.age[cid];
        return 0;
      };

      for (let j = 0; j < ny; j++) {
        // Canvas Y is inverted (row 0 at top = j = ny - 1)
        const canvasRow = ny - 1 - j;
        for (let i = 0; i < nx; i++) {
          const id = s.idx(i, j);
          const pIdx = (canvasRow * nx + i) * 4;
          const ct = s.cellType[id];

          if (ct !== F.CELL_FLUID) {
            // When Lift Pins are raised (Radiance / Vulcan / Pyra / Astra DSA), blend original CELL_WAFER seat
            // (and Astra DSA CELL_DSA_SHADOW_RING) seamlessly with adjacent fluid cells so no gray ghost remains.
            // On Producer Pyra, also blend the top pedestal seam row (fully covered by opaque pedestal CAD)
            // so bilinear upscaling never bleeds a pale-gray ghost halo across the Process Seat edge.
            const isPyraPedTopSeam = !!(hideWaferSeat && s.geom && s.geom.isPyraAnneal && ct === F.CELL_PYRA_PEDESTAL && j === s.geom.jPedTop);
            const isDsaShadowSeat = !!(hideWaferSeat && s.geom && s.geom.isLaserDsa && ct === F.CELL_DSA_SHADOW_RING);
            const isLsaMovingMask = !!(s.geom && s.geom.isVeecoLsa && (ct === F.CELL_WAFER || ct === F.CELL_LSA_CHUCK));
            const isHeliosTilted = !!(s.geom && s.geom.isMattsonHelios && s.ringTiltRaised);
            const isFlaLiftArmUp = !!(s.geom && s.geom.isScreenFla && s.liftArmRaised);
            const isHeliosTranslucent = !!(s.geom && s.geom.isMattsonHelios && (ct === F.CELL_HELIOS_TGF_TUBE || ct === F.CELL_HELIOS_WAFER_TRAY || ct === F.CELL_HELIOS_CAGE_BALL || ct === F.CELL_HELIOS_LINER_PLATE || ct === F.CELL_HELIOS_COLLAR_RING || ct === F.CELL_HELIOS_CENTER_SHAFT || ct === F.CELL_HELIOS_RING_BASEMENT || (isHeliosTilted && ct === F.CELL_HELIOS_HOTSHIELD)));
            if (((hideWaferSeat || isFlaLiftArmUp) && ct === F.CELL_WAFER) || isDsaShadowSeat || isPyraPedTopSeam || isLsaMovingMask || isHeliosTranslucent) {
              let jUp = j + 1;
              while (jUp < ny && (s.cellType[s.idx(i, jUp)] === F.CELL_WAFER || (isDsaShadowSeat && s.cellType[s.idx(i, jUp)] === F.CELL_DSA_SHADOW_RING) || (isPyraPedTopSeam && s.cellType[s.idx(i, jUp)] === F.CELL_PYRA_PEDESTAL) || (isLsaMovingMask && s.cellType[s.idx(i, jUp)] === F.CELL_LSA_CHUCK) || (isHeliosTranslucent && s.cellType[s.idx(i, jUp)] === ct))) jUp++;
              const hasUp = jUp < ny && s.cellType[s.idx(i, jUp)] === F.CELL_FLUID;

              let jDn = j - 1;
              while (jDn >= 0 && (s.cellType[s.idx(i, jDn)] === F.CELL_WAFER || (isDsaShadowSeat && s.cellType[s.idx(i, jDn)] === F.CELL_DSA_SHADOW_RING) || (isHeliosTranslucent && s.cellType[s.idx(i, jDn)] === ct))) jDn--;
              const hasDn = !isPyraPedTopSeam && !isLsaMovingMask && !isDsaShadowSeat && jDn >= 0 && s.cellType[s.idx(i, jDn)] === F.CELL_FLUID;

              let valInterp = minVal;
              if (hasUp && hasDn) {
                const tFrac = (j - jDn) / Math.max(1, jUp - jDn);
                valInterp = readFluidVal(i, jDn) * (1 - tFrac) + readFluidVal(i, jUp) * tFrac;
              } else if (hasUp) {
                valInterp = readFluidVal(i, jUp);
              } else if (hasDn) {
                valInterp = readFluidVal(i, jDn);
              }

              const norm = Math.max(0, Math.min(1, (valInterp - minVal) * invSpan));
              const cIdx = Math.round(norm * 255) * 4;
              data[pIdx + 0] = lut[cIdx + 0];
              data[pIdx + 1] = lut[cIdx + 1];
              data[pIdx + 2] = lut[cIdx + 2];
              data[pIdx + 3] = 255;
              continue;
            }

            // Exterior left of chamber blends with pure-white publication backdrop; internal solids are slate
            if (ct === F.CELL_WALL && i < s.geom.iChamL) {
              data[pIdx + 0] = 255;
              data[pIdx + 1] = 255;
              data[pIdx + 2] = 255;
              data[pIdx + 3] = 255;
            } else {
              data[pIdx + 0] = 226;
              data[pIdx + 1] = 232;
              data[pIdx + 2] = 240;
              data[pIdx + 3] = 255;
            }
            continue;
          }

          const val = readFluidVal(i, j);

          const norm = Math.max(0, Math.min(1, (val - minVal) * invSpan));
          const cIdx = Math.round(norm * 255) * 4;
          data[pIdx + 0] = lut[cIdx + 0];
          data[pIdx + 1] = lut[cIdx + 1];
          data[pIdx + 2] = lut[cIdx + 2];
          data[pIdx + 3] = 255;
        }
      }

      this.fieldCtx.putImageData(this.imgData, 0, 0);

      const mapMeta = CM.MAPS[mode] || CM.MAPS.velocity;
      this.scaleRange = {
        min: isLog ? Math.pow(10, minVal) : minVal,
        max: isLog ? Math.pow(10, maxVal) : maxVal,
        isLog,
        label: mapMeta.label,
        unit: mapMeta.unit
      };
    }

    /**
     * Map physical chamber coordinates (x, y in meters; y=0 bottom reflector) -> canvas CSS px
     */
    physToCanvas(x, y) {
      const r = this.chamberRect;
      return {
        cx: r.x + (x / this.solver.W) * r.w,
        cy: r.y + (1 - y / this.solver.H) * r.h
      };
    }

    /**
     * Map canvas CSS px -> normalized chamber coords (fx, fy) or null if outside
     */
    canvasToNorm(cx, cy) {
      const r = this.chamberRect;
      const fx = (cx - r.x) / r.w;
      const fy = 1 - (cy - r.y) / r.h;
      if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return null;
      return { fx, fy };
    }

    /**
     * Main render call
     */
    render() {
      const canvas = this.canvas;
      const ctx = this.ctx;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const cw = Math.max(320, Math.round(rect.width));
      const ch = Math.max(240, Math.round(rect.height));

      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Clear background (pure-white academic publication figure canvas)
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);

      // Subtle engineering drafting grid
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.042)';
      ctx.lineWidth = 1;
      for (let x = 0; x < cw; x += 28) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ch); ctx.stroke();
      }
      for (let y = 0; y < ch; y += 28) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
      }

      // Compute compact, balanced chamber drawing rect (guarantees zero overlap even on short canvases)
      const activeCh = this.solver.getChamber();
      const isBottomHeat = activeCh.heatingSide === 'bottom';
      const isPyraSide = activeCh.chamberArch === 'pyra_anneal';
      const isRadianceSide = activeCh.chamberArch === 'radiance_top';
      const isLaserDsaSide = activeCh.chamberArch === 'laser_dsa';
      const isVeecoLsaSide = activeCh.chamberArch === 'veeco_lsa';
      const padL = isVeecoLsaSide
        ? Math.max(156, Math.min(168, cw * 0.26))
        : Math.max(88, Math.min(124, cw * 0.20));
      const padR = isVeecoLsaSide
        ? Math.max(138, Math.min(172, cw * 0.22))
        : (isPyraSide
          ? Math.max(92, Math.min(112, cw * 0.175))
          : Math.max(80, Math.min(104, cw * 0.17)));
      // Exact hardware heights: Vulcan top=45px / bot=38px; Radiance tall honeycomb top=77px / bot=48px; Pyra Twin top=47px / bot=96px (two drop-legs -> Y-manifold -> single shared PCV -> Pump + labels); Astra DSA external Gantry top=88px; Veeco LSA L2 top=84px (clean L2/Open-ATM separation) / bot=54px
      const padT = isVeecoLsaSide ? 84 : (isRadianceSide ? 112 : (isLaserDsaSide ? 88 : (isPyraSide ? 78 : 72)));
      const padB = isVeecoLsaSide ? 54 : (isPyraSide ? 96 : (isBottomHeat ? 64 : 74));

      const availW = Math.max(160, cw - padL - padR);
      const availH = Math.max(72, ch - padT - padB);

      // Fill available vertical height cleanly so cross-section has generous detail and minimal empty whitespace
      const targetAspect = availW / availH;
      const displayAspect = isVeecoLsaSide
        ? Math.min(2.70, Math.max(1.35, targetAspect))
        : Math.min(2.75, Math.max(1.80, targetAspect));
      let drawW = availW;
      let drawH = drawW / displayAspect;
      if (drawH > availH) {
        drawH = availH;
        drawW = drawH * displayAspect;
      }

      this.chamberRect = {
        x: Math.round(padL + (availW - drawW) * 0.5),
        y: Math.round(padT + (availH - drawH) * 0.45),
        w: Math.round(drawW),
        h: Math.round(drawH)
      };
      this.padR = padR;
      this.canvasW = cw;
      this.canvasH = ch;

      const vertMag = ((drawH / drawW) / (this.solver.H / this.solver.W)).toFixed(1);

      // 1. Draw External Hardware Shell (Lamphead, Quartz Window, Manifolds, Reflector Base)
      this.drawExternalHardware(ctx, vertMag);

      // 2. Render & Blit CFD Field Heatmap inside Chamber
      this.renderFieldBuffer();
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.fieldCanvas, this.chamberRect.x, this.chamberRect.y, this.chamberRect.w, this.chamberRect.h);
      ctx.restore();

      // 3. Draw Optional Isotherms
      if (this.showIsotherms) {
        this.drawIsotherms(ctx);
      }

      // 4. Draw Optional Unit-Normalized Vortex Streamlines (reveals closed recirculation loops in dead zones)
      if (this.showStreamlines) {
        this.drawStreamlines(ctx);
      }

      // 5. Draw Optional Adaptive Log-Scaled Velocity Vectors & Q-Criterion Vortex Cores
      if (this.showVectors) {
        this.drawVectors(ctx);
      }

      // 6. Draw Optional Advected Tracer Particles
      if (this.showParticles) {
        this.drawParticles(ctx);
      }

      // 7. Draw Internal Chamber Hardware CAD (Wafer, Edge Ring, Support Cylinder, Baffles, Pyrometers)
      this.drawInternalHardware(ctx);

      // 8. Draw Annotations & Dimension Callouts
      if (this.showAnnotations) {
        this.drawAnnotations(ctx, vertMag, cw, ch);
      }

      // 9. Draw Hover Probe Reticle & Live Values
      if (this.hover) {
        this.drawHoverProbe(ctx, cw, ch);
      }

      ctx.restore();
    }

    drawExternalHardware(ctx, vertMag) {
      const s = this.solver;
      const g = s.geom;
      const r = this.chamberRect;
      const ch = s.getChamber();
      const tempNorm = Math.max(0, Math.min(1, (s.params.waferTempC - 200) / 1150));

      // Main circular chamber left edge (r.x .. xChamPx is the recessed 9 o'clock Slit Valve housing!)
      const xChamPx = this.physToCanvas(g.xChamL, 0).cx;
      const chamW = r.x + r.w - xChamPx;
      const isBottomHeat = ch.heatingSide === 'bottom';
      const pReflL = this.physToCanvas(g.iReflL * s.dx, 0).cx;
      const pReflR = this.physToCanvas((g.iReflR + 1) * s.dx, 0).cx;
      const probes = (global.RTPConstants && global.RTPConstants.PYROMETER_PROBES) || [];
      const waferHalfM = (ch.waferDiaMm * 1e-3) * 0.5;
      const centerX = g.xCenter;

      // Lamp tube color shading helper (uses live 7-zone lamp power when thermal model is active)
      const nLamps = ch.waferDiaMm >= 300 ? 19 : 15;
      const lampSpan = chamW - 14;
      const lampStep = lampSpan / nLamps;
      const thState = (s.metrics && s.metrics.thermal) || null;
      const waferHalfMm = ch.waferDiaMm * 0.5;
      const centerPx = this.physToCanvas(centerX, 0).cx;
      const waferEdgePx = this.physToCanvas(centerX + waferHalfM, 0).cx;
      const pxPerMmWafer = Math.max(1e-4, (waferEdgePx - centerPx) / Math.max(1, waferHalfMm));

      const lampPowerAtPx = (px) => {
        if (!thState || !thState.zones || thState.zones.length !== 7) {
          return tempNorm;
        }
        const rAbsMm = Math.abs(px - centerPx) / pxPerMmWafer;
        const zs = thState.zones;
        const zonePwr = (zObj) => (zObj.lampEffectivePowerPct !== undefined ? zObj.lampEffectivePowerPct : zObj.lampPowerPct) / 100;
        if (rAbsMm <= zs[0].rPyroMm) return zonePwr(zs[0]);
        if (rAbsMm >= zs[6].rPyroMm) return zonePwr(zs[6]);
        for (let z = 0; z < 6; z++) {
          if (rAbsMm >= zs[z].rPyroMm && rAbsMm <= zs[z + 1].rPyroMm) {
            const f = (rAbsMm - zs[z].rPyroMm) / Math.max(1e-6, zs[z + 1].rPyroMm - zs[z].rPyroMm);
            return zonePwr(zs[z]) * (1 - f) + zonePwr(zs[z + 1]) * f;
          }
        }
        return zonePwr(zs[6]);
      };

      const lampRgbFromPower = (pwr) => {
        const p = Math.max(0, Math.min(1, pwr));
        if (p < 0.03) return [100, 110, 124];
        return [
          Math.round(145 + 110 * Math.pow(p, 0.55)),
          Math.round(58 + 162 * Math.pow(p, 1.15)),
          Math.round(24 + 82 * Math.pow(p, 2.0))
        ];
      };

      let dropEndY;

      if (g.isVeecoLsa) {
        // =========================================================================
        // VEECO LSA101® (v80) OPEN ATMOSPHERIC SINGLE-BEAM EXTERNAL LAYOUT:
        //   - NO overhead black optics box in the central open-ATM air domain!
        //   - NO sealed chamber walls, NO vacuum pump, NO throttle valve, NO granite base,
        //     NO air-bearing details, NO LSA201 micro-chamber.
        //   - Left Independent Optical Module Box + Right Brewster Emission Optics +
        //     Outer Loop L2 PID + Dashed Open ATM Boundary are drawn crisply in drawInternalHardware()
        //     above the blitted fieldCanvas so nothing is overwritten.
        // =========================================================================
        this.upperLidTopY = r.y - 16;
        dropEndY = r.y + r.h + 8;
        this.exhaustDropCenterX = r.x + r.w + 20;
        this.exhaustDropEndY = dropEndY;
        this.bottomHardwareY = r.y + r.h + 10;

      } else if (g.isScreenFla) {
        // =========================================================================
        // SCREEN LA-3000-U (FLA, v102) EXTERNAL HARDWARE (9 o'clock <-> 3 o'clock Side Section):
        //   TOP:    Water-cooled Upper Reflector Housing backing Xenon Flash Lamp Array
        //   BOTTOM: Lower Assist Heating Housing (200–600°C Halogen Assist Lamps)
        //   RIGHT (3 o'clock): Clean sealed right chamber wall (NO external pipe at 3 o'clock!
        //                      Gas entries are at 10 o'clock & 4 o'clock; Single-Side Lift Arm is at 12 o'clock!)
        //   LEFT  (9 o'clock): Gate Valve & Gate-Valve-Side ATM Exhaust Plenum (drawn in drawSlitValveAssembly)
        // =========================================================================
        const shellH = 10;
        const topShellY = r.y - shellH;
        const botShellY = r.y + r.h;
        this.upperLidTopY = topShellY;

        // Upper Water-Cooled Reflector Housing & Lower Assist Heating Housing
        this.drawHatchedRect(ctx, xChamPx - 6, topShellY, chamW + 12, shellH, '#e5e9f0', '#94a3b8', '#334155', 6);
        this.drawHatchedRect(ctx, xChamPx - 6, botShellY, chamW + 12, shellH, '#e5e9f0', '#94a3b8', '#334155', 6);

        // Cooling water channels in upper reflector shell & lower shell
        for (let k = 0; k < 6; k++) {
          const wx = xChamPx + 22 + k * ((chamW - 44) / 5);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.arc(wx, topShellY + shellH * 0.5, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(wx, botShellY + shellH * 0.5, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Main outer chamber frame (clean right 3 o'clock wall!)
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(xChamPx - 1.1, r.y - 1.1, chamW + 2.2, r.h + 2.2);

        dropEndY = botShellY + shellH + 10;
        this.flaDropEndY = dropEndY;
        this.bottomHardwareY = botShellY + shellH + 6;

      } else if (g.isMattsonHelios) {
        // =========================================================================
        // MATTSON HELIOS® XP DOUBLE-SIDED LINEAR HALOGEN LAMP EXTERNAL HARDWARE:
        //   TOP & BOTTOM: Water-Cooled Outer Reflector Shells backing Upper & Lower Linear Halogen Lamp Banks
        //   RIGHT (3 o'clock): ATM Main Process Gas Inlet Manifold (N₂/O₂, O₂ < 1 ppm)
        //   LEFT  (9 o'clock): Door-side Exhaust Manifold & ATM Throttle Damper (drawn in drawSlitValveAssembly)
        // =========================================================================
        const shellH = 10;
        const topShellY = r.y - shellH;
        const botShellY = r.y + r.h;
        this.upperLidTopY = topShellY;

        // Shared lower linear lamp horizontal grid so the RIPPLE™ optical viewpipe aligns
        // directly into the center of the gap between two adjacent lower circular lamp tubes.
        const nLowerTubes = 16;
        const lampPadX = 10;
        const lampSpanW = Math.max(40, chamW - lampPadX * 2);
        const lampStepX = lampSpanW / nLowerTubes;
        const targetPyroX = this.physToCanvas(g.xCenter + (ch.waferDiaMm * 0.5e-3) * 0.42, 0).cx;
        const rawGapIdx = Math.round((targetPyroX - (xChamPx + lampPadX)) / lampStepX) - 1;
        const gapIdx = Math.max(2, Math.min(nLowerTubes - 3, rawGapIdx));
        const pyroX = xChamPx + lampPadX + (gapIdx + 1) * lampStepX;

        // Upper & Lower Water-Cooled Reflector Housing Shells
        this.drawHatchedRect(ctx, xChamPx - 6, topShellY, chamW + 12, shellH, '#e5e9f0', '#94a3b8', '#334155', 6);
        this.drawHatchedRect(ctx, xChamPx - 6, botShellY, chamW + 12, shellH, '#e5e9f0', '#94a3b8', '#334155', 6);

        // Cooling water channels in upper & lower reflector housings (omit lower channel where viewpipe penetrates)
        for (let k = 0; k < 6; k++) {
          const wx = xChamPx + 22 + k * ((chamW - 44) / 5);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.arc(wx, topShellY + shellH * 0.5, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (Math.abs(wx - pyroX) > 6.5) {
            ctx.beginPath();
            ctx.arc(wx, botShellY + shellH * 0.5, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }

        // Main outer chamber frame enclosing Upper Lamps + Thin Quartz Chamber + Lower Lamps
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(xChamPx - 1.1, r.y - 1.1, chamW + 2.2, r.h + 2.2);

        // Ripple™ Pyrometer optical sensor housing (Wafer Pyro + Lamp Pyro) strictly BELOW lower reflector shell
        const pyroGap = 4;
        const pyroH = 13;
        const pyroY = botShellY + shellH + pyroGap;
        ctx.fillStyle = '#eff6ff';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.15;
        this.roundRect(ctx, pyroX - 18, pyroY, 36, pyroH, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1e40af';
        ctx.font = '700 7.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('RIPPLE™', pyroX, pyroY + pyroH * 0.5 + 0.3);

        this.heliosPyroX = pyroX;
        this.heliosPyroY = pyroY;
        this.heliosLowerLampGrid = {
          nTubes: nLowerTubes,
          padX: lampPadX,
          spanW: lampSpanW,
          stepX: lampStepX,
          gapIdx
        };

        // Right-side Multi-Zone Porous Quartz Main Gas Inlet Manifold (26/60/61, Zones 66/67/68)
        const availRH = this.padR || 88;
        const inTopY = this.physToCanvas(s.W, (g.jInletTop + 1) * s.dy).cy;
        const inBotY = this.physToCanvas(s.W, g.jInletBot * s.dy).cy;
        const inMidY = 0.5 * (inTopY + inBotY);
        const inH = Math.max(18, inBotY - inTopY);
        const plenumW = Math.max(24, Math.min(34, availRH * 0.36));

        const zList = Array.isArray(g.heliosInletZones) && g.heliosInletZones.length === 3
          ? g.heliosInletZones
          : [
            { id: 66, jBot: g.jWaferTop + 2, jTop: g.jInletTop },
            { id: 67, jBot: g.jWaferBot, jTop: g.jWaferTop },
            { id: 68, jBot: g.jInletBot, jTop: g.jWaferBot - 2 }
          ];
        for (const zDef of zList) {
          const zTopY = this.physToCanvas(s.W, (zDef.jTop + 1) * s.dy).cy;
          const zBotY = this.physToCanvas(s.W, zDef.jBot * s.dy).cy;
          const zH = Math.max(5.5, zBotY - zTopY);
          const zMidY = 0.5 * (zTopY + zBotY);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.15;
          ctx.fillRect(r.x + r.w, zTopY, plenumW, zH);
          ctx.strokeRect(r.x + r.w, zTopY, plenumW, zH);
          // External supply port stub + leftward inlet flow arrow + zone number (66/67/68)
          ctx.fillStyle = '#dbeafe';
          ctx.fillRect(r.x + r.w + plenumW, zMidY - 2.6, 7, 5.2);
          ctx.strokeRect(r.x + r.w + plenumW, zMidY - 2.6, 7, 5.2);
          this.drawFlowArrow(ctx, r.x + r.w + plenumW - 2, zMidY, r.x + r.w + 3, zMidY, '#1d4ed8', 1.25);
          ctx.fillStyle = '#1e3a8a';
          ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(zDef.id), r.x + r.w + plenumW + 9.5, zMidY + 0.3);
        }

        // External right-side TGF Tube (40) circular feed stub entering above Zone 66
        const tgfEntryY = Number.isFinite(g.jLinerBot)
          ? this.physToCanvas(s.W, (g.jLinerBot - 0.3) * s.dy).cy
          : (inTopY - 8);
        ctx.fillStyle = '#e0f2fe';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.15;
        ctx.fillRect(r.x + r.w, tgfEntryY - 2.8, 16, 5.6);
        ctx.strokeRect(r.x + r.w, tgfEntryY - 2.8, 16, 5.6);
        this.drawFlowArrow(ctx, r.x + r.w + 15, tgfEntryY, r.x + r.w + 2, tgfEntryY, '#0284c7', 1.2);
        this.heliosTgfEntryY = tgfEntryY;

        this.heliosInletTopY = inTopY;
        this.heliosInletBotY = inBotY;
        this.heliosInletMidY = inMidY;
        this.heliosInletPlenumW = plenumW;

        dropEndY = pyroY + pyroH;
        this.heliosDropEndY = dropEndY;
        this.bottomHardwareY = pyroY + pyroH + 3;
      } else if (g.isPyraAnneal) {
        // =========================================================================
        // AMAT PRODUCER® PYRA® ANNEAL (GERSHWIN) TWIN SITE EXTERNAL HARDWARE (chamberArch === 'pyra_anneal'):
        //   TOP:    Common Gas Delivery Manifold splitting 50%/50% into Left (Site A) & Right (Site B) Matte Showerhead Plenums
        //   BODY:   Producer® Twin Chamber® (GT3) Side-by-Side Site A + Common Chamber Wall (with local Inter-Site Passage) + Site B
        //   BOTTOM: Solid Twin Base Plate + Dual Site Inner-Bottom Exhaust Drop-Legs (below each heater's inner edge)
        //           converging via Y-Manifold to ONE shared Animated Throttle Valve (PCV) -> Dry Pump
        // =========================================================================
        const ts = g.twinSites;
        const sA = ts && ts.A ? ts.A : g;
        const sB = ts && ts.B ? ts.B : g;
        const cd = ts && ts.centerDivider ? ts.centerDivider : { xCenter: g.xCenter };

        const lidH = 11;
        const lidTopY = r.y - lidH;
        const shAL = this.physToCanvas(sA.iShowerL * s.dx, 0).cx;
        const shAR = this.physToCanvas((sA.iShowerR + 1) * s.dx, 0).cx;
        const shAMid = 0.5 * (shAL + shAR);
        const shBL = this.physToCanvas(sB.iShowerL * s.dx, 0).cx;
        const shBR = this.physToCanvas((sB.iShowerR + 1) * s.dx, 0).cx;
        const shBMid = 0.5 * (shBL + shBR);
        const twinMidX = this.physToCanvas(cd.xCenter, 0).cx;

        const plenH = 14;
        const plenY = lidTopY - plenH;
        const hdrH = 11;
        const hdrY = plenY - hdrH - 3;
        this.upperLidTopY = hdrY - 7;

        // Water-cooled Twin Chamber upper lid spanning Site A, Common Chamber Wall & Site B
        this.drawHatchedRect(ctx, xChamPx - 6, lidTopY, chamW + 12, lidH, '#e5e9f0', '#94a3b8', '#334155', 6);

        // Common Gas Delivery Manifold Header bar splitting 50%/50% into Site A & Site B Plenums
        ctx.fillStyle = '#dbeafe';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.25;
        ctx.fillRect(shAMid - 6, hdrY, (shBMid - shAMid) + 12, hdrH);
        ctx.strokeRect(shAMid - 6, hdrY, (shBMid - shAMid) + 12, hdrH);
        // Central vertical supply feed stub entering Common Gas Delivery header
        ctx.fillRect(twinMidX - 6, hdrY - 8, 12, 9);
        ctx.strokeRect(twinMidX - 6, hdrY - 8, 12, 9);
        // Left & right branch drop tubes into Site A & Site B plenums
        ctx.fillRect(shAMid - 5, hdrY + hdrH - 1, 10, 6);
        ctx.strokeRect(shAMid - 5, hdrY + hdrH - 1, 10, 6);
        ctx.fillRect(shBMid - 5, hdrY + hdrH - 1, 10, 6);
        ctx.strokeRect(shBMid - 5, hdrY + hdrH - 1, 10, 6);

        // Directional split arrows inside Common Gas Delivery header
        this.drawFlowArrow(ctx, twinMidX, hdrY - 7, twinMidX, hdrY + hdrH * 0.55, '#1d4ed8', 1.45);
        this.drawFlowArrow(ctx, twinMidX - 10, hdrY + hdrH * 0.5, shAMid + 12, hdrY + hdrH * 0.5, '#2563eb', 1.2);
        this.drawFlowArrow(ctx, twinMidX + 10, hdrY + hdrH * 0.5, shBMid - 12, hdrY + hdrH * 0.5, '#2563eb', 1.2);

        // Twin Showerhead Distribution Plenums (Site A left, Site B right)
        const drawSitePlenum = (sL, sR, sMid, siteLbl) => {
          const pw = Math.max(46, (sR - sL) * 0.68);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.2;
          this.roundRect(ctx, sMid - pw * 0.5, plenY, pw, plenH + lidH * 0.4, 2);
          ctx.fill();
          ctx.stroke();
          this.drawFlowArrow(ctx, sMid - pw * 0.30, plenY + 3, sMid - pw * 0.30, lidTopY + 5, '#2563eb', 1.1);
          this.drawFlowArrow(ctx, sMid + pw * 0.30, plenY + 3, sMid + pw * 0.30, lidTopY + 5, '#2563eb', 1.1);
          ctx.fillStyle = '#1e3a8a';
          ctx.font = '700 7.4px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(siteLbl, sMid, plenY + plenH * 0.52);
        };
        drawSitePlenum(shAL, shAR, shAMid, 'SITE A');
        drawSitePlenum(shBL, shBR, shBMid, 'SITE B');

        // Main Twin Chamber body walls
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(xChamPx - 1.2, r.y - 1.2, chamW + 2.4, r.h + 2.4);

        // Solid Twin Chamber Base Plate
        const baseH = 9;
        const baseY = r.y + r.h;
        this.drawHatchedRect(ctx, xChamPx - 6, baseY, chamW + 12, baseH, '#e5e9f0', '#94a3b8', '#334155', 7);

        // v91: Dual Site Inner-Bottom Exhaust Drop-Legs (NO per-site valves) converging below floor
        // via a clean Y-Manifold into ONE central main exhaust pipe with ONE shared PCV butterfly valve -> Dry Pump
        const iExhAL = Number.isFinite(sA.iExhL) ? sA.iExhL : g.pyraExhLeft0;
        const iExhAR = Number.isFinite(sA.iExhR) ? sA.iExhR : g.pyraExhLeft1;
        const iExhBL = Number.isFinite(sB.iExhL) ? sB.iExhL : g.pyraExhRight0;
        const iExhBR = Number.isFinite(sB.iExhR) ? sB.iExhR : g.pyraExhRight1;

        const exAL = this.physToCanvas(iExhAL * s.dx, 0).cx;
        const exAR = this.physToCanvas((iExhAR + 1) * s.dx, 0).cx;
        const exAMid = 0.5 * (exAL + exAR);
        const exBL = this.physToCanvas(iExhBL * s.dx, 0).cx;
        const exBR = this.physToCanvas((iExhBR + 1) * s.dx, 0).cx;
        const exBMid = 0.5 * (exBL + exBR);

        const halfSep = Math.max(8, 0.5 * (exBMid - exAMid));
        const legW = Math.max(9, Math.min(18, Math.min(exAR - exAL + 1.5, halfSep * 1.12)));
        const legAL = exAMid - legW * 0.5;
        const legAR = exAMid + legW * 0.5;
        const legBL = exBMid - legW * 0.5;
        const legBR = exBMid + legW * 0.5;

        const mainW = Math.max(15, Math.min(22, legW + 4));
        const mainL = twinMidX - mainW * 0.5;
        const mainR = twinMidX + mainW * 0.5;

        const manTopY = baseY + 18;
        const manBotY = baseY + 28;
        const trunkEndY = baseY + 55;
        const vyP = baseY + 41;
        const pcvPctP = s.metrics.pcvOpenPct || 35;
        const pcvOverP = !!(s.metrics.pumpOverloaded || s.metrics.pcvAlarm);
        const angP = (((pcvPctP / 100) * 90) * Math.PI) / 180;

        // Unified Y-Manifold + Two Vertical Drop-Legs + Single Central Main Pipe
        ctx.save();
        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = pcvOverP ? '#dc2626' : '#5b21b6';
        ctx.lineWidth = 1.3;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(legAL, baseY - 1);
        ctx.lineTo(legAL, manTopY);
        ctx.lineTo(mainL, manBotY);
        ctx.lineTo(mainL, trunkEndY);
        ctx.lineTo(mainR, trunkEndY);
        ctx.lineTo(mainR, manBotY);
        ctx.lineTo(legBR, manTopY);
        ctx.lineTo(legBR, baseY - 1);
        ctx.lineTo(legBL, baseY - 1);
        ctx.lineTo(legBL, manTopY - 2);
        ctx.lineTo(twinMidX, manBotY - 5.5);
        ctx.lineTo(legAR, manTopY - 2);
        ctx.lineTo(legAR, baseY - 1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // Downward purple flow arrows ONLY inside Site A & Site B drop-legs (no per-site valves)
        this.drawFlowArrow(ctx, exAMid, baseY + 2, exAMid, manTopY - 2, '#5b21b6', 1.25);
        this.drawFlowArrow(ctx, exBMid, baseY + 2, exBMid, manTopY - 2, '#5b21b6', 1.25);
        if (halfSep >= 14) {
          this.drawFlowArrow(ctx, exAMid + 2, manTopY + 1, twinMidX - 4, manBotY - 2, '#6d28d9', 1.05);
          this.drawFlowArrow(ctx, exBMid - 2, manTopY + 1, twinMidX + 4, manBotY - 2, '#6d28d9', 1.05);
        }

        // Single Shared Animated Butterfly Throttle Valve (PCV) in the converged central main pipe
        const bladeRP = mainW * 0.39;
        ctx.save();
        ctx.translate(twinMidX, vyP);
        ctx.rotate(angP);
        ctx.strokeStyle = pcvOverP ? '#dc2626' : '#c2410c';
        ctx.lineWidth = 2.3;
        ctx.beginPath();
        ctx.moveTo(-bladeRP, 0);
        ctx.lineTo(bladeRP, 0);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Compact inline PCV indicator tag next to the single shared valve
        ctx.save();
        ctx.font = '700 7.1px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = pcvOverP ? '#dc2626' : '#c2410c';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('PCV', mainR + 4, vyP);
        ctx.restore();

        // Downward exhaust arrow exiting single PCV toward Dry Pump
        this.drawFlowArrow(ctx, twinMidX, vyP + 6, twinMidX, trunkEndY + 4, '#5b21b6', 1.35);

        this.pyraSiteAExh = { cx: exAMid, l: legAL, r: legAR, w: legW, y: vyP, legMidY: baseY + 17, endY: trunkEndY };
        this.pyraSiteBExh = { cx: exBMid, l: legBL, r: legBR, w: legW, y: vyP, legMidY: baseY + 17, endY: trunkEndY };
        this.exhaustDropCenterX = twinMidX;
        this.exhaustDropEndY = trunkEndY;
        dropEndY = trunkEndY;
        this.bottomHardwareY = trunkEndY + 4;
      } else if (g.isLaserDsa) {
        // =========================================================================
        // AMAT VANTAGE® ASTRA™ DSA CROSS-SECTION EXTERNAL HARDWARE (chamberArch === 'laser_dsa'):
        //   TOP:    Airtight continuous wide Quartz Window (316 mm, covering full 300 mm wafer scan width)
        //           + External horizontal Gantry guide rail at fixed height (moving Optics Head drawn in drawInternalHardware)
        //           + NO top Window Purge
        //   BODY:   Atmospheric Chamber Body (no maglev stators, no bottom lamphead, no pyrometers)
        //   BOTTOM: Solid Water-Cooled Chamber Base supporting X-Y Scanning Stage
        // =========================================================================
        const lidH = 9;
        const lidTopY = r.y - lidH;
        const winL = this.physToCanvas(g.iLaserWinL * s.dx, 0).cx;
        const winR = this.physToCanvas((g.iLaserWinR + 1) * s.dx, 0).cx;

        // Horizontal Gantry guide rail geometry (strictly external, above continuous Quartz Window)
        const headBotY = r.y - 10;     // 6 px clear external air gap above continuous Quartz Window top (r.y - 4)
        const headH = 20;
        const headTopY = headBotY - headH; // r.y - 30
        const railH = 7.5;
        const railTopY = headTopY - railH - 1.5; // r.y - 39
        const railL = xChamPx - 4;
        const railR = xChamPx + chamW + 4;
        const pillarW = 7;

        this.upperLidTopY = railTopY;
        this.dsaGantryGeom = {
          lidH,
          lidTopY,
          headBotY,
          headH,
          headTopY,
          railTopY,
          railH,
          railL,
          railR
        };

        // Upper chamber lid flanges clamping the left & right ends of the continuous Quartz Window
        const leftLidW = Math.max(8, winL - (xChamPx - 8));
        const rightLidW = Math.max(8, (xChamPx + chamW + 8) - winR);
        this.drawHatchedRect(ctx, xChamPx - 8, lidTopY, leftLidW, lidH, '#e5e9f0', '#94a3b8', '#334155', 6);
        this.drawHatchedRect(ctx, winR, lidTopY, rightLidW, lidH, '#e5e9f0', '#94a3b8', '#334155', 6);

        // External Gantry end-support pillars seated on chamber lid shoulders (left & right, outside chamber)
        const pillarH = Math.max(12, lidTopY - railTopY);
        this.drawHatchedRect(ctx, railL, railTopY, pillarW, pillarH, '#cbd5e1', '#64748b', '#1e293b', 4);
        this.drawHatchedRect(ctx, railR - pillarW, railTopY, pillarW, pillarH, '#cbd5e1', '#64748b', '#1e293b', 4);

        // Horizontal Gantry precision linear guide rail spanning full chamber width above Quartz Window
        const railGrad = ctx.createLinearGradient(railL, railTopY, railL, railTopY + railH);
        railGrad.addColorStop(0, '#f1f5f9');
        railGrad.addColorStop(0.45, '#cbd5e1');
        railGrad.addColorStop(1, '#64748b');
        ctx.fillStyle = railGrad;
        ctx.fillRect(railL + pillarW - 1, railTopY, (railR - railL) - pillarW * 2 + 2, railH);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.15;
        ctx.strokeRect(railL + pillarW - 1, railTopY, (railR - railL) - pillarW * 2 + 2, railH);

        // Twin precision linear-bearing rail track grooves along Gantry beam
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(railL + pillarW + 1, railTopY + railH * 0.34);
        ctx.lineTo(railR - pillarW - 1, railTopY + railH * 0.34);
        ctx.moveTo(railL + pillarW + 1, railTopY + railH * 0.68);
        ctx.lineTo(railR - pillarW - 1, railTopY + railH * 0.68);
        ctx.stroke();

        // Main chamber body outline
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(xChamPx - 1.2, r.y - 1.2, chamW + 2.4, r.h + 2.4);

        // Solid bottom chamber base plate supporting X-Y Stage
        const baseH = 14;
        const baseY = r.y + r.h;
        this.drawHatchedRect(ctx, xChamPx - 8, baseY, chamW + 16, baseH, '#e5e9f0', '#94a3b8', '#334155', 7);
        dropEndY = baseY + baseH + 8;
        this.dsaDropEndY = dropEndY;
        this.bottomHardwareY = baseY + baseH + 10;
      } else if (isBottomHeat) {
        // =========================================================================
        // VULCAN ARCHITECTURE B — NESTED BACKSIDE-HEATED RTP (AMAT US7414224B2 / US6280183B1 / US8939760B2):
        //   TOP:    Water-Cooled Chamber Lid (112) + Upper Cooling/Reflector Plate (180) + P1–P7 + 2-Hole He
        //   INSIDE: Nested Bottom Honeycomb Lamphead (106) + Lower Quartz Window (114) & 3 Lift Pins (144)
        //           inside coaxial Rotating Quartz Support Cylinder / Magnetic Rotor (104), plus Outer Annular Baffle
        //   BOTTOM: Solid Water-Cooled Chamber Base Plate (110) + External Lead-Screw Stator Lift (118 / 122 / 132 / 138)
        // =========================================================================
        const isNested = !!g.isNestedBackside;
        const lidH = 18;
        const lidTopY = r.y - lidH;
        const coolBotY = isNested ? this.physToCanvas(0, g.jCoolBot * s.dy).cy : r.y;
        const coolL = isNested ? this.physToCanvas(g.iCoolL * s.dx, 0).cx : pReflL;
        const coolR = isNested ? this.physToCanvas((g.iCoolR + 1) * s.dx, 0).cx : pReflR;
        const heSccm = s.heQuenchSccm || 0;
        const heOn = heSccm > 0.5;
        this.upperLidTopY = lidTopY;

        // --- A (TOP). Solid Chamber Lid (112) ---
        this.drawHatchedRect(ctx, xChamPx - 8, lidTopY, chamW + 16, lidH, '#e5e9f0', '#94a3b8', '#334155', 7);

        // Water cooling channels (184) inside upper lid / cooling plate head
        for (let k = 0; k < 6; k++) {
          const wx = coolL + 16 + k * (((coolR - coolL) - 32) / 5);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.arc(wx, lidTopY + lidH * 0.52, 2.9, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // 7 Sapphire Light-Pipe Pyrometer Probes (P1–P7, 117) penetrating UPWARD through upper lid (112) & cooling plate (180)
        // Staggered 2-tier live readouts keep all 7 probes legible with zero horizontal overlap
        const compactPyro = (this.chamberRect.w < 340);
        ctx.font = compactPyro
          ? '600 7.4px "SF Mono", "JetBrains Mono", monospace'
          : '600 7.9px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (let k = 0; k < probes.length; k++) {
          const pr = probes[k];
          const px = this.physToCanvas(centerX + pr.rFrac * waferHalfM, 0).cx;
          ctx.fillStyle = '#1d4ed8';
          ctx.fillRect(px - 1.15, lidTopY - 4, 2.3, (coolBotY - lidTopY) + 4);
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.1;
          ctx.fillRect(px - 3.5, lidTopY - 7, 7, 5);
          ctx.strokeRect(px - 3.5, lidTopY - 7, 7, 5);

          const tierOffset = (k % 2 === 1) ? 10.5 : 0;
          const lblY = lidTopY - 8.5 - tierOffset;
          if (tierOffset > 0) {
            ctx.strokeStyle = 'rgba(29, 78, 216, 0.45)';
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(px, lidTopY - 7);
            ctx.lineTo(px, lblY + 1);
            ctx.stroke();
          }
          const tPyro = thState && thState.T_pyroC && thState.T_pyroC[k] !== undefined
            ? Math.round(thState.T_pyroC[k])
            : null;
          ctx.fillStyle = '#1e40af';
          const lblTxt = tPyro !== null
            ? (compactPyro ? `${pr.id}:${tPyro}` : `${pr.id} ${tPyro}°`)
            : pr.id;
          ctx.fillText(lblTxt, px, lblY);
        }

        // Authentic 2-Hole Upper Reflector Micro-He Quench Supply Header (US8980767B2 / US8939760B2: 50–500 sccm)
        if (g.hePorts && g.hePorts.length > 0) {
          const heL = this.physToCanvas((g.hePorts[0] + 0.5) * s.dx, 0).cx;
          const heR = this.physToCanvas((g.hePorts[g.hePorts.length - 1] + 0.5) * s.dx, 0).cx;
          const heHeaderX0 = xChamPx + 10;
          const heHeaderX1 = Math.max(heHeaderX0 + 36, this.physToCanvas(centerX, 0).cx - 12);

          ctx.fillStyle = heOn ? '#cffafe' : '#f0fdfa';
          ctx.strokeStyle = heOn ? '#0891b2' : '#0f766e';
          ctx.lineWidth = heOn ? 1.2 : 0.85;
          ctx.fillRect(heHeaderX0, lidTopY - 4.5, heHeaderX1 - heHeaderX0, 4.5);
          ctx.strokeRect(heHeaderX0, lidTopY - 4.5, heHeaderX1 - heHeaderX0, 4.5);

          // Thin internal micro-bore gallery linking the 2 symmetric He through-holes
          ctx.fillStyle = heOn ? 'rgba(6, 182, 212, 0.42)' : 'rgba(15, 118, 110, 0.16)';
          ctx.fillRect(heL - 1, lidTopY + 2.5, (heR - heL) + 2, 2.5);

          // Micro-supply fitting stub at top-left
          const stubX = heHeaderX0 + 6;
          ctx.fillStyle = heOn ? '#a5f3fc' : '#f0fdfa';
          ctx.fillRect(stubX, lidTopY - 10.5, 5, 6);
          ctx.strokeRect(stubX, lidTopY - 10.5, 5, 6);
          if (heOn) {
            this.drawFlowArrow(ctx, stubX + 2.5, lidTopY - 14, stubX + 2.5, lidTopY - 1, '#0891b2', 1.3);
          }

          // Vertical bore segments through top lid (112); continuation through recessed plate (180) is drawn in drawInternalHardware!
          for (const ic of g.hePorts) {
            const nxPx = this.physToCanvas((ic + 0.5) * s.dx, 0).cx;
            ctx.fillStyle = heOn ? '#06b6d4' : 'rgba(15, 118, 110, 0.62)';
            ctx.fillRect(nxPx - 1.15, lidTopY + 2.5, 2.3, r.y - lidTopY - 2.5);
          }
        }

        // --- B (MAIN BODY). Cylindrical Chamber Body Walls (102/108) ---
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(xChamPx - 1.2, r.y - 1.2, chamW + 2.4, r.h + 2.4);

        // --- C (BOTTOM). Solid Water-Cooled Chamber Bottom Plate (110) — Lamphead (106) sits INSIDE chamber! ---
        const baseH = 14;
        const baseY = r.y + r.h;
        this.drawHatchedRect(ctx, xChamPx - 8, baseY, chamW + 16, baseH, '#e5e9f0', '#94a3b8', '#334155', 7);
        // Lamp power / water-cooling manifold stub centered under nested lamphead (106)
        const pwrW = Math.max(40, (coolR - coolL) * 0.28);
        ctx.fillStyle = '#f1f5f9';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.0;
        ctx.fillRect(this.physToCanvas(centerX, 0).cx - pwrW * 0.5, baseY + baseH, pwrW, 8);
        ctx.strokeRect(this.physToCanvas(centerX, 0).cx - pwrW * 0.5, baseY + baseH, pwrW, 8);

        dropEndY = baseY + baseH + 8;
        this.bottomHardwareY = baseY + baseH + 10;

      } else {
        // =========================================================================
        // RADIANCE FRONTSIDE-HEATED RTP ARCHITECTURE (AMAT US10845249B2 FIG. 1 / US6897131B2):
        //   TOP:    Tall Water-Cooled Honeycomb Lamphead Array (310/311/313/314) + Upper Quartz Window (312)
        //   BOTTOM: Water-Cooled Baseplate + Raised Central Reflector Pedestal (330/335, drawn inside chamber) + 7 Pyrometers (334)
        // =========================================================================

        // --- A. Tall Water-Cooled Honeycomb Lamphead Assembly (310/311/313/314) above Upper Quartz Window (312) ---
        const qzH = 11;
        const qzY = r.y - qzH;
        const lampH = 64;
        const lampY = qzY - lampH - 2;
        const headerH = 12;
        this.radianceLampTopY = lampY;

        // Outer water-cooled lamphead manifold housing (310)
        const housingX = xChamPx - 8;
        const housingW = chamW + 16;
        const hGrad = ctx.createLinearGradient(housingX, lampY, housingX, lampY + lampH);
        hGrad.addColorStop(0, '#e2e8f0');
        hGrad.addColorStop(0.22, '#f1f5f9');
        hGrad.addColorStop(1, '#dbe3ec');
        ctx.fillStyle = hGrad;
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.35;
        this.roundRect(ctx, housingX, lampY, housingW, lampH, 2.5);
        ctx.fill();
        ctx.stroke();

        // Top water-cooling jacket header bar + side jacket channels
        const hdrGrad = ctx.createLinearGradient(housingX, lampY, housingX, lampY + headerH);
        hdrGrad.addColorStop(0, '#dbeafe');
        hdrGrad.addColorStop(1, '#e2e8f0');
        ctx.fillStyle = hdrGrad;
        ctx.fillRect(housingX + 1, lampY + 1, housingW - 2, headerH - 1);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(housingX + 1, lampY + headerH);
        ctx.lineTo(housingX + housingW - 1, lampY + headerH);
        ctx.stroke();

        // Subtle vertical side water-cooling jacket rails inside left/right manifold walls
        ctx.fillStyle = 'rgba(191, 219, 254, 0.72)';
        ctx.fillRect(housingX + 2.2, lampY + headerH + 2, 4.2, lampH - headerH - 4.5);
        ctx.fillRect(housingX + housingW - 6.4, lampY + headerH + 2, 4.2, lampH - headerH - 4.5);
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 0.65;
        ctx.strokeRect(housingX + 2.2, lampY + headerH + 2, 4.2, lampH - headerH - 4.5);
        ctx.strokeRect(housingX + housingW - 6.4, lampY + headerH + 2, 4.2, lampH - headerH - 4.5);

        // Cooling water port circles at left & right ends of top manifold header
        for (const wpx of [housingX + 8.5, housingX + 18.5, housingX + housingW - 18.5, housingX + housingW - 8.5]) {
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.arc(wpx, lampY + headerH * 0.52, 2.7, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Dense array of tall vertical silver/steel honeycomb reflective tubes (311/313) & slender tungsten-halogen lamps (314)
        const radLamps = ch.waferDiaMm >= 300 ? 21 : 15;
        const radSpan = chamW - 12;
        const radStep = radSpan / radLamps;
        const tubeTopY = lampY + headerH + 2.5;
        const tubeBotY = lampY + lampH - 3.0;
        const tubeH = Math.max(24, tubeBotY - tubeTopY);

        for (let k = 0; k < radLamps; k++) {
          const lx = xChamPx + 6 + (k + 0.5) * radStep;
          const tubeW = Math.max(5.5, radStep * 0.74);
          const pwr = lampPowerAtPx(lx);
          const [gR, gG, gB] = lampRgbFromPower(pwr);

          // Downward radiant glow cone through Upper Quartz Window (312) into 30 mm upper process zone
          if (pwr > 0.04) {
            const grad = ctx.createLinearGradient(lx, tubeBotY - 2, lx, r.y + 15);
            grad.addColorStop(0, `rgba(${gR},${gG},${gB},${0.12 + 0.30 * pwr})`);
            grad.addColorStop(1, `rgba(${gR},${gG},${gB},0)`);
            ctx.fillStyle = grad;
            ctx.fillRect(lx - tubeW * 0.58, tubeBotY - 2, tubeW * 1.16, qzH + 19);
          }

          // Tall vertical reflective honeycomb tube (311/313)
          const tGrad = ctx.createLinearGradient(lx - tubeW * 0.5, tubeTopY, lx + tubeW * 0.5, tubeTopY);
          tGrad.addColorStop(0, '#94a3b8');
          tGrad.addColorStop(0.28, '#f1f5f9');
          tGrad.addColorStop(0.55, '#e2e8f0');
          tGrad.addColorStop(1, '#64748b');
          ctx.fillStyle = tGrad;
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 0.75;
          ctx.fillRect(lx - tubeW * 0.5, tubeTopY, tubeW, tubeH);
          ctx.strokeRect(lx - tubeW * 0.5, tubeTopY, tubeW, tubeH);

          // Ceramic lamp socket cap at top of each tall reflective tube
          ctx.fillStyle = '#475569';
          ctx.fillRect(lx - tubeW * 0.28, tubeTopY + 1, tubeW * 0.56, 4.5);

          // Slender vertical tungsten-halogen lamp bulb & glowing filament (314)
          const bulbW = Math.max(2.2, tubeW * 0.36);
          const bulbTop = tubeTopY + 6.5;
          const bulbH = Math.max(12, tubeH - 10.5);
          ctx.fillStyle = `rgb(${gR},${gG},${gB})`;
          ctx.fillRect(lx - bulbW * 0.5, bulbTop, bulbW, bulbH);

          // Bright filament core highlight when powered
          if (pwr > 0.12) {
            ctx.fillStyle = `rgba(255, 251, 235, ${0.42 + 0.48 * pwr})`;
            ctx.fillRect(lx - bulbW * 0.18, bulbTop + 2, Math.max(0.8, bulbW * 0.36), Math.max(6, bulbH - 4));
          }
        }

        // Crisp water-cooled honeycomb lamphead label centered cleanly inside top cooling header (zero collision!)
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#1e293b';
        ctx.font = '700 8.1px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        const lampTitleTxt = chamW >= 290
          ? '水冷蜂巢燈頭陣列 · Honeycomb Lamphead (310/314)'
          : 'Honeycomb Lamphead (310/314)';
        ctx.fillText(lampTitleTxt, xChamPx + chamW * 0.5, lampY + headerH * 0.54);
        ctx.restore();

        // --- B. Water-Cooled Upper Quartz Window (312) ---
        const qGrad = ctx.createLinearGradient(xChamPx, qzY, xChamPx, qzY + qzH);
        qGrad.addColorStop(0, '#dbeafe');
        qGrad.addColorStop(0.5, '#eff6ff');
        qGrad.addColorStop(1, '#bfdbfe');
        ctx.fillStyle = qGrad;
        ctx.fillRect(xChamPx - 5, qzY, chamW + 10, qzH);
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(xChamPx - 5, qzY, chamW + 10, qzH);

        ctx.save();
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.24)';
        ctx.lineWidth = 0.8;
        for (let gx = xChamPx + 14; gx < xChamPx + chamW - 10; gx += 34) {
          ctx.beginPath();
          ctx.moveTo(gx, qzY + qzH - 2);
          ctx.lineTo(gx + 7, qzY + 2);
          ctx.stroke();
        }
        ctx.restore();

        // --- C. Outer Main Chamber Stainless Steel / Water-Cooled Body ---
        if (g.hasRadianceRotorGroove && Number.isFinite(g.iGrooveWallL0) && g.iGrooveWallL0 > g.iChamL) {
          const cellWCham = r.w / s.nx;
          const cellHCham = r.h / s.ny;
          const ledgeBotY = r.y + (s.ny - g.jGrooveLedgeBot) * cellHCham;
          const wallLOutX = r.x + g.iGrooveWallL0 * cellWCham;
          const wallROutX = r.x + (g.iGrooveWallR1 + 1) * cellWCham;
          const botFloorY = r.y + r.h;

          // Subtle atmospheric stator-housing outer enclosure frame (133) matching US9449858B2 / AMAT Radiance cross-section
          ctx.save();
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(xChamPx, ledgeBotY);
          ctx.lineTo(xChamPx, botFloorY);
          ctx.moveTo(r.x + r.w, ledgeBotY);
          ctx.lineTo(r.x + r.w, botFloorY);
          ctx.stroke();
          ctx.restore();

          // Stepped primary vacuum chamber wall contour (upper wall -> ledge 134 -> thin vacuum sleeve 108 -> groove floor)
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(xChamPx, r.y - 1.0);
          ctx.lineTo(r.x + r.w, r.y - 1.0);
          ctx.lineTo(r.x + r.w, ledgeBotY);
          ctx.lineTo(wallROutX, ledgeBotY);
          ctx.lineTo(wallROutX, botFloorY + 1.0);
          ctx.moveTo(xChamPx, r.y - 1.0);
          ctx.lineTo(xChamPx, ledgeBotY);
          ctx.lineTo(wallLOutX, ledgeBotY);
          ctx.lineTo(wallLOutX, botFloorY + 1.0);
          ctx.stroke();
        } else {
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 2.4;
          ctx.strokeRect(xChamPx - 1.2, r.y - 1.2, chamW + 2.4, r.h + 2.4);
        }

        // --- D. Water-Cooled Bottom Baseplate + 7 Optical Pyrometer Fiber Exits (P1–P7, 334) ---
        // Note: On Radiance (US10845249B2 FIG. 1), the polished nickel-plated Reflector Plate (335) sits
        // inside the chamber atop the raised central Reflector Pedestal (330), ~5 mm below the wafer backside!
        const hasRaisedPed = !!g.hasRaisedReflectorPedestal;
        const reflH = hasRaisedPed ? 0 : 9;
        const baseH = 22;
        const reflY = r.y + r.h;
        const baseY = reflY + reflH;

        this.drawHatchedRect(ctx, xChamPx - 8, baseY, chamW + 16, baseH, '#e5e9f0', '#94a3b8', '#334155', 7);

        for (let k = 0; k < 6; k++) {
          const wx = xChamPx + 22 + k * ((chamW - 44) / 5);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(wx, baseY + baseH * 0.52, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (!hasRaisedPed) {
          const rGrad = ctx.createLinearGradient(pReflL, reflY, pReflR, reflY);
          const contamOn = !!(thState && thState.reflectorContamEnabled);
          rGrad.addColorStop(0, contamOn ? '#92400e' : '#cbd5e1');
          rGrad.addColorStop(0.5, contamOn ? '#d97706' : '#f8fafc');
          rGrad.addColorStop(1, contamOn ? '#92400e' : '#cbd5e1');
          ctx.fillStyle = rGrad;
          ctx.fillRect(pReflL, reflY, pReflR - pReflL, reflH);
          ctx.strokeStyle = contamOn ? '#b45309' : '#334155';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(pReflL, reflY, pReflR - pReflL, reflH);
        }

        const compactPyroRad = (this.chamberRect.w < 340);
        ctx.font = compactPyroRad
          ? '600 7.4px "SF Mono", "JetBrains Mono", monospace'
          : '600 7.9px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let k = 0; k < probes.length; k++) {
          const pr = probes[k];
          const px = this.physToCanvas(centerX + pr.rFrac * waferHalfM, 0).cx;
          ctx.fillStyle = '#1d4ed8';
          ctx.fillRect(px - 1.2, reflY - 1, 2.4, reflH + baseH + 5);
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.1;
          ctx.fillRect(px - 3.5, baseY + baseH + 2, 7, 5);
          ctx.strokeRect(px - 3.5, baseY + baseH + 2, 7, 5);

          const tierOffset = (k % 2 === 1) ? 10 : 0;
          const lblY = baseY + baseH + 8 + tierOffset;
          if (tierOffset > 0) {
            ctx.strokeStyle = 'rgba(29, 78, 216, 0.45)';
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(px, baseY + baseH + 7);
            ctx.lineTo(px, lblY - 0.5);
            ctx.stroke();
          }
          const tPyro = thState && thState.T_pyroC && thState.T_pyroC[k] !== undefined
            ? Math.round(thState.T_pyroC[k])
            : null;
          ctx.fillStyle = '#1e40af';
          const lblTxt = tPyro !== null
            ? (compactPyroRad ? `${pr.id}:${tPyro}` : `${pr.id} ${tPyro}°`)
            : pr.id;
          ctx.fillText(lblTxt, px, lblY);
        }

        dropEndY = baseY + baseH + 4;
        this.bottomHardwareY = baseY + baseH + 26;
      }

      // --- E. Right Maglev Stator Coil (Skipped on Astra DSA, Producer Pyra, Mattson Helios® XP, SCREEN FLA & Veeco LSA!) ---
      const stTopY = (g.isLaserDsa || g.isPyraAnneal || g.isMattsonHelios || g.isScreenFla || g.isVeecoLsa) ? r.y : this.physToCanvas(0, (g.jRotorTop + 1) * s.dy).cy;
      const stBotY = (g.isLaserDsa || g.isPyraAnneal || g.isMattsonHelios || g.isScreenFla || g.isVeecoLsa) ? (r.y + r.h) : this.physToCanvas(0, g.jRotorBot * s.dy).cy;
      const stH = Math.max(14, stBotY - stTopY);
      if (g.isLaserDsa || g.isPyraAnneal || g.isMattsonHelios || g.isScreenFla || g.isVeecoLsa || g.hasRadianceRotorGroove) {
        // No exterior protruding Stator Coils here: Radiance (v97) renders its recessed External Stator inside Stator Pocket (133)
      } else if (g.isNestedBackside) {
        // Twin stacked Drive (168) + Suspension (170) Stator Coils on right outer wall (US8939760B2 Fig. 1A)
        const halfH = Math.max(6, (stH - 2) * 0.5);
        this.drawHatchedRect(ctx, r.x + r.w + 3, stTopY, 13, halfH, '#fef3c7', '#d97706', '#b45309', 4);
        this.drawHatchedRect(ctx, r.x + r.w + 3, stTopY + halfH + 2, 13, halfH, '#fde68a', '#b45309', '#92400e', 4);
      } else {
        this.drawHatchedRect(ctx, xChamPx - 16, stTopY, 13, stH, '#fef3c7', '#d97706', '#b45309', 4);
        this.drawHatchedRect(ctx, r.x + r.w + 3, stTopY, 13, stH, '#fef3c7', '#d97706', '#b45309', 4);
      }

      // --- F. Exhaust Manifold & Pressure Throttle Valve ---
      //   - Vulcan / Radiance: Right-side process exhaust (Port 32 / 166) curving 90° down to PCV 84
      //   - Astra DSA: Right-side (3 o'clock, opposite Door) Main Process Gas Inlet; Left-side (9 o'clock) Door-side Exhaust + Differential Throttle Valve (rendered in drawSlitValveAssembly)
      const pcvPct = s.metrics.pcvOpenPct || 25;
      const pcvOver = !!(s.metrics.pumpOverloaded || s.metrics.pcvAlarm);
      const availR = this.padR || 88;
      const dropOffset = Math.max(22, Math.min(34, availR * 0.34));
      const dropX = r.x + r.w + dropOffset;
      const dropW = Math.max(18, Math.min(23, availR * 0.24));
      if (!g.isPyraAnneal && !g.isMattsonHelios && !g.isScreenFla && !g.isVeecoLsa) {
        this.exhaustDropCenterX = dropX + dropW * 0.5;
        this.exhaustDropEndY = dropEndY;
      }

      if (g.isPyraAnneal || g.isMattsonHelios || g.isScreenFla || g.isVeecoLsa) {
        // Producer Pyra, Mattson Helios® XP, SCREEN FLA & Veeco LSA101® handled in dedicated branches above
      } else if (g.isLaserDsa) {
        // Astra DSA Right-side Main Process Gas Inlet Manifold (3 o'clock, opposite Door)
        // Note: Left Door-side Exhaust + Differential Pressure Throttle Valve is rendered in drawSlitValveAssembly()
        // so it sits cleanly above the masked left-exterior white cells!
        const inTopY = this.physToCanvas(s.W, (g.jInletTop + 1) * s.dy).cy;
        const inBotY = this.physToCanvas(s.W, g.jInletBot * s.dy).cy;
        const inMidY = 0.5 * (inTopY + inBotY);
        const inH = Math.max(12, inBotY - inTopY);
        const plenumW = Math.max(24, Math.min(34, availR * 0.36));

        ctx.fillStyle = '#eff6ff';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.4;
        ctx.fillRect(r.x + r.w, inTopY, plenumW, inH);
        ctx.strokeRect(r.x + r.w, inTopY, plenumW, inH);

        // Supply flange collar & leftward inlet flow arrows (Right -> Left)
        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(r.x + r.w + plenumW, inMidY - 5, 10, 10);
        ctx.strokeRect(r.x + r.w + plenumW, inMidY - 5, 10, 10);
        this.drawFlowArrow(ctx, r.x + r.w + plenumW + 8, inMidY, r.x + r.w + 4, inMidY, '#1d4ed8', 1.65);

        this.dsaInletTopY = inTopY;
        this.dsaInletBotY = inBotY;
        this.dsaInletMidY = inMidY;
        this.dsaInletPlenumW = plenumW;
      } else {
        const eTopY = this.physToCanvas(s.W, (g.jExhSideTop + 1) * s.dy).cy;
        const eBotY = this.physToCanvas(s.W, g.jExhSideBot * s.dy).cy;
        const eMidY = 0.5 * (eTopY + eBotY);

        // L-shaped exhaust plenum: horizontal exit above right Rotor Cover -> 90° downward drop-leg to PCV & dry pump
        ctx.fillStyle = '#f1f5f9';
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#334155';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(r.x + r.w, eTopY);
        ctx.lineTo(dropX + dropW, eTopY);
        ctx.lineTo(dropX + dropW, dropEndY);
        ctx.lineTo(dropX, dropEndY);
        ctx.lineTo(dropX, eBotY);
        ctx.lineTo(r.x + r.w, eBotY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Horizontal exit arrow + downward drop arrow
        this.drawFlowArrow(ctx, r.x + r.w + 5, eMidY, dropX + 2, eMidY, '#334155', 1.6);
        const vx = dropX + dropW * 0.5;
        const vy = Math.min(dropEndY - 22, Math.max(eBotY + 26, stMidOrCenter(eBotY, dropEndY)));
        this.drawFlowArrow(ctx, vx, eMidY + 8, vx, vy - 13, '#334155', 1.5);

        // Animated Butterfly Pressure Control Valve (PCV 84) inside vertical exhaust drop-leg
        const angle = (((pcvPct / 100) * 90) * Math.PI) / 180; // 0° horizontal = closed across vertical pipe, 90° vertical = full open
        const bladeR = dropW * 0.42;
        ctx.save();
        ctx.translate(vx, vy);
        ctx.rotate(angle);
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#c2410c';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(-bladeR, 0);
        ctx.lineTo(bladeR, 0);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      function stMidOrCenter(yA, yB) {
        return 0.5 * (yA + yB);
      }
    }

    drawInternalHardware(ctx) {
      const s = this.solver;
      const g = s.geom;
      const r = this.chamberRect;
      const tempNorm = Math.max(0, Math.min(1, (s.params.waferTempC - 200) / 1150));

      // Draw cell-based walls, Rotor Cover (opaque/black quartz), and Magnetic Rotor (136)
      const cellW = r.w / s.nx;
      const cellH = r.h / s.ny;

      for (let j = 0; j < s.ny; j++) {
        for (let i = 0; i < s.nx; i++) {
          const ct = s.cellType[s.idx(i, j)];
          if (ct === F.CELL_WALL) {
            // Left Slit Valve exterior cells (i < iChamL) and Radiance recessed atmospheric Stator Pockets (133) blend cleanly with white backdrop
            const isRadStatorExt = !!(g.hasRadianceRotorGroove && j < g.jGrooveLedgeBot &&
              ((i >= g.iStatorBayL0 && i <= g.iStatorBayL1) || (i >= g.iStatorBayR0 && i <= g.iStatorBayR1)));
            ctx.fillStyle = (i < g.iChamL || isRadStatorExt) ? '#ffffff' : '#cbd5e1';
            ctx.fillRect(r.x + i * cellW, r.y + (s.ny - 1 - j) * cellH, cellW + 0.6, cellH + 0.6);
          } else if (ct === F.CELL_ROTOR_COVER) {
            // Opaque / black-quartz Rotor Cover shielding rotor well & preheating process gas
            ctx.fillStyle = '#64748b';
            ctx.fillRect(r.x + i * cellW, r.y + (s.ny - 1 - j) * cellH, cellW + 0.6, cellH + 0.6);
          } else if (ct === F.CELL_ROTOR) {
            // Magnetic levitated rotor ring (136 / 104)
            ctx.fillStyle = '#b45309';
            ctx.fillRect(r.x + i * cellW, r.y + (s.ny - 1 - j) * cellH, cellW + 0.6, cellH + 0.6);
          }
        }
      }

      // Draw platform-authentic Slit Valve Assembly (Vulcan L-Motion SVB OR Centura 45° Diagonal + Bellows)
      // plus Gas Injection Cartridge (304 / Inlet 167) crisply over masked white exterior cells
      const xChamPx = this.physToCanvas(g.xChamL, 0).cx;
      this.drawSlitValveAssembly(ctx);

      const isNested = !!g.isNestedBackside;
      const isBottomHeat = s.getChamber().heatingSide === 'bottom';

      if (g.isVeecoLsa) {
        // =========================================================================
        // VEECO LSA101® (v86) PURE SINGLE-BEAM SIDE VIEW ARCHITECTURE:
        //   1. Dashed Open ATM Boundary enclosing unobstructed open-air flow domain (~760 Torr)
        //   2. Left External Independent Optical Module Box (US8014427B1 FIG. 1A/1C & US8691598B1 FIG. 1):
        //        Rofin CO2 (20) -> FM1 -> FM2 -> CL1 -> SF1 -> CL2 -> FM3 -> FM4 -> Knife-Edge (50) -> CRL -> CFL
        //        -> Turning Mirror (34) + weak diffraction Grating (36G) at Optical Module right-wall exit!
        //        - Turning Mirror (34) deflects CO2 beam to EXACT 74.5° Brewster angle (from vertical wafer normal)
        //          exiting obliquely toward the centered Spaceship.
        //        - Inner Loop L1: Grating (36G) -> straight down inside Optical Module -> Filter (61) -> HgCdTe (60)
        //          -> bottom L1 bus -> Rofin CO2 (20) PID (zero beam crossings, continuous inside Optical Module).
        //   3. Centered Space Shuttle Trapezoidal Spaceship Sensor Head (Open ATM Sensor · 開放式量測上座):
        //        - Symmetrically centered directly above wafer Line Image (shipCx = focalX), Space Shuttle frustum
        //          (narrow top, wide bottom, crisp angled side walls, translucent metallic shell).
        //        - Left sloped wall: CO2 74.5° laser enters through left intake window, visibly traverses internal
        //          optical pass-through channel, and exits bottom exit nozzle collinearly to Line Image (exact 74.5°).
        //        - Center: CMOS (US7767927B2) vertical optical barrel & downward sightline straight onto Line Image.
        //        - Right sloped wall: PMT mounted directly opposite CO2 laser at symmetric 65°–75° Brewster pickup
        //          angle, aligned with right-side thermal emission ray continuing out right sloped wall to
        //          P-polarizer -> Relay Lens -> Fiber Bundle -> Emission Detector (10 kHz · L2) -> E/T Logic (120)
        //          -> LPF (130) -> PID Outer Loop L2 (routed cleanly at r.y - 25).
        //   4. Lower 4-Layer Heated Chuck (US7731798B2 FIG. 2: Top Plate 300, Heater Module 150, Insulator 100/110,
        //        Cooling Plate 20) + symmetric left/right Lift Pins (700) in retracted/down annealing state
        //        + Dual-Layer Water-Cooled Skirt (500): Lower Skirt flush with wafer top surface (wide flat plate) +
        //          stepped outer Upper Skirt slightly higher than wafer, mounted on XY Scanning Stage (25–1000 mm/s).
        // =========================================================================
        const lsa = (s.metrics && s.metrics.lsa) || (s.lsaThermalModel ? s.lsaThermalModel.getState() : null);
        const chuckC = lsa ? lsa.T_chuck : (s.params.chuckTempC || 400);
        const stageOffsetXMm = lsa ? lsa.stageOffsetXMm : 0;
        const stageVelDir = lsa ? (lsa.stageVelDir || 1) : 1;
        const scanSpeedMmS = lsa ? lsa.scanSpeedMmS : 150;
        const cwNow = this.canvasW || (r.x + r.w + (this.padR || 150));

        const chamL = xChamPx;
        const chamR = r.x + r.w;
        const chamW = chamR - chamL;
        const chamMidX = 0.5 * (chamL + chamR);
        const pxPerMm = chamW / Math.max(100, s.Wchamber * 1000.0);

        const stTopY = r.y + (s.ny - 1 - g.jStageTop) * cellH;
        const stBotY = r.y + r.h;
        const stH = Math.max(14, stBotY - stTopY);

        const chTopY = r.y + (s.ny - 1 - g.jChuckTop) * cellH;
        // Leave a clean visual gap between Cooling Plate & XY Scanning Stage to house Lift Pins (700) cross-arm (FIG. 7C)
        const rawChuckSpan = Math.max(24, stTopY - chTopY);
        const liftArmGap = Math.max(6.5, Math.min(10, rawChuckSpan * 0.16));
        const chBotY = stTopY - liftArmGap;
        const chH = Math.max(22, chBotY - chTopY);

        const wTopY = r.y + (s.ny - 1 - g.jWaferTop) * cellH;
        const wBotY = chTopY;
        const wH = Math.max(3.8, wBotY - wTopY);

        // Radial hierarchy from center outward per US7731798B2 FIG. 2 & FIG. 7C (100% left-right symmetric):
        //   Wafer (310) -> tiny thermal-expansion micro-gap -> Dual-Layer Water-Cooled Skirt (500):
        //     * Lower Skirt: flush with wafer top (wTopY), thin (~wH), wide flat water-cooled ring
        //     * Upper Skirt: stepped outer upper layer atop Lower Skirt outer perimeter, slightly higher than wafer
        //   Underneath: 4-Layer Chuck Core -> symmetric Lift Pins (700) through Cooling Plate holes (720)
        //   -> outer Skirt cooling manifold & grounded stanchion strictly outside Cooling Plate & Lift Pins!
        const shiftPx = stageOffsetXMm * pxPerMm;
        const waferHalfPx = ((g.geomMm && g.geomMm.waferRadMm) || 150.0) * pxPerMm;
        const coreHalfPx = waferHalfPx + Math.max(2.5, 4.0 * pxPerMm);
        const pinOffsetPx = Math.max(5.5, 7.5 * pxPerMm);
        const pinRadPx = coreHalfPx + pinOffsetPx;
        const coolHalfPx = pinRadPx + Math.max(4.2, 5.5 * pxPerMm);

        const skirtMicroGapPx = Math.max(1.8, Math.min(3.0, 1.5 * pxPerMm));
        const lowerSkirtInPx = waferHalfPx + skirtMicroGapPx;
        const upperSkirtInPx = Math.max(coolHalfPx + Math.max(4.5, 6.0 * pxPerMm), waferHalfPx + Math.max(18.0, 34.0 * pxPerMm));
        const upperSkirtW = Math.max(14.0, 28.0 * pxPerMm);
        const skirtOutPx = upperSkirtInPx + upperSkirtW;
        const lowerSkirtW = skirtOutPx - lowerSkirtInPx;
        const movCx = Math.max(chamL + skirtOutPx + 4, Math.min(chamR - skirtOutPx - 4, chamMidX + shiftPx));
        const chL = movCx - coreHalfPx;
        const chR = movCx + coreHalfPx;
        const coolL = movCx - coolHalfPx;
        const coolR = movCx + coolHalfPx;
        const wL = movCx - waferHalfPx;
        const wR = movCx + waferHalfPx;

        // 0. Dashed Open ATM Boundary (left, full unobstructed top, right — distinguishes open ATM from sealed chambers)
        ctx.save();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(chamL, stTopY);
        ctx.lineTo(chamL, r.y);
        ctx.lineTo(chamR, r.y);
        ctx.lineTo(chamR, stTopY);
        ctx.stroke();
        ctx.setLineDash([]);
        // Subtle open-air rising thermal plume cues at open top boundary (placed in right open-air zone, clear of Spaceship & Open ATM pill)
        this.drawFlowArrow(ctx, chamL + chamW * 0.85, r.y + 9, chamL + chamW * 0.85, r.y - 3, '#94a3b8', 1.0);
        if (chamW >= 420) {
          this.drawFlowArrow(ctx, chamL + chamW * 0.74, r.y + 9, chamL + chamW * 0.74, r.y - 3, '#94a3b8', 1.0);
        }
        ctx.restore();

        // 1. XY Scanning Stage (25–1000 mm/s) — NO granite base, NO air-bearing details!
        const stGrad = ctx.createLinearGradient(chamL, stTopY, chamL, stBotY);
        stGrad.addColorStop(0, '#e2e8f0');
        stGrad.addColorStop(0.5, '#cbd5e1');
        stGrad.addColorStop(1, '#94a3b8');
        ctx.fillStyle = stGrad;
        ctx.fillRect(chamL, stTopY, chamW, stH);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(chamL, stTopY, chamW, stH);

        const railY1 = stTopY + stH * 0.32;
        const railY2 = stTopY + stH * 0.72;
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(chamL + 8, railY1); ctx.lineTo(chamR - 8, railY1);
        ctx.moveTo(chamL + 8, railY2); ctx.lineTo(chamR - 8, railY2);
        ctx.stroke();

        const carrW = Math.min(coreHalfPx * 1.45, chamW * 0.56);
        ctx.fillStyle = '#475569';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.0;
        ctx.fillRect(movCx - carrW * 0.5, stTopY + 1.5, carrW, stH - 3.0);
        ctx.strokeRect(movCx - carrW * 0.5, stTopY + 1.5, carrW, stH - 3.0);

        // Clean light backdrop inside Cooling Plate-to-Stage gap so symmetric Lift Pins (700) cross-arm reads clearly
        ctx.fillStyle = 'rgba(248, 250, 252, 0.90)';
        ctx.fillRect(coolL - 2, chBotY, (coolR - coolL) + 4, liftArmGap);

        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 7.6px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const arrowStr = stageVelDir > 0 ? '→' : '←';
        ctx.fillText(
          `XY Scanning Stage (25–1000 mm/s) ${arrowStr} vₓ=${Math.round(scanSpeedMmS)}`,
          movCx,
          stTopY + stH * 0.55,
          Math.max(80, carrW - 6)
        );

        // Scan direction velocity arrow flanking skirt
        const arrowStartX = stageVelDir > 0 ? (movCx + skirtOutPx + 5) : (movCx - skirtOutPx - 5);
        const arrowEndX = stageVelDir > 0
          ? Math.min(chamR - 5, movCx + skirtOutPx + 22)
          : Math.max(chamL + 5, movCx - skirtOutPx - 22);
        if (Math.abs(arrowEndX - arrowStartX) >= 7) {
          this.drawFlowArrow(ctx, arrowStartX, chTopY + chH * 0.45, arrowEndX, chTopY + chH * 0.45, '#0284c7', 1.7);
        }

        // 2. 4-Layer Heated Wafer Chuck Cross-Section per US7731798B2 FIG. 2 & FIG. 7C (top -> bottom):
        //    (1) Top Plate (300, with outer upper edge recesses for Lift Pin lips 717),
        //    (2) Heater Module (150, ~400–450°C), (3) Insulator (100/110),
        //    (4) Cooling Plate (20, extending slightly wider with vertical through-holes 720 for Lift Pins 700)
        const chuckNorm = Math.max(0, Math.min(1, (chuckC - 150) / 300));
        const hL1 = chH * 0.22; // Top Plate (300)
        const hL2 = chH * 0.30; // Heater Module (150)
        const hL3 = chH * 0.20; // Insulator (100/110)
        const hL4 = chH - hL1 - hL2 - hL3; // Cooling Plate (20)
        const yL1 = chTopY;
        const yL2 = yL1 + hL1;
        const yL3 = yL2 + hL2;
        const yL4 = yL3 + hL3;
        const chuckW = chR - chL;
        const coolW = coolR - coolL;
        const pinLX = movCx - pinRadPx;
        const pinRX = movCx + pinRadPx;

        // Layer 1: Top Plate (300) with subtle symmetric top-corner edge recesses for retracted Lift Pin lips (717)
        const notchW = Math.max(3.0, Math.min(5.5, (coreHalfPx - waferHalfPx) + 2.5));
        const notchH = Math.max(2.0, Math.min(3.2, hL1 * 0.48));
        const tpGrad = ctx.createLinearGradient(chL, yL1, chL, yL2);
        tpGrad.addColorStop(0, '#cbd5e1');
        tpGrad.addColorStop(1, '#94a3b8');
        ctx.fillStyle = tpGrad;
        ctx.beginPath();
        ctx.moveTo(chL + notchW, yL1);
        ctx.lineTo(chR - notchW, yL1);
        ctx.lineTo(chR - notchW, yL1 + notchH);
        ctx.lineTo(chR, yL1 + notchH);
        ctx.lineTo(chR, yL2);
        ctx.lineTo(chL, yL2);
        ctx.lineTo(chL, yL1 + notchH);
        ctx.lineTo(chL + notchW, yL1 + notchH);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 0.8;
        for (let gk = 1; gk <= 5; gk++) {
          const gx = chL + (gk / 6) * chuckW;
          ctx.beginPath(); ctx.moveTo(gx, yL1); ctx.lineTo(gx, yL1 + Math.min(2.5, hL1 * 0.5)); ctx.stroke();
        }

        // Layer 2: Heater Module (150, ~400–450°C) with heating elements
        const htGrad = ctx.createLinearGradient(chL, yL2, chL, yL3);
        htGrad.addColorStop(0, `rgb(${Math.round(215 + 35 * chuckNorm)}, ${Math.round(115 + 32 * chuckNorm)}, ${Math.round(52 - 14 * chuckNorm)})`);
        htGrad.addColorStop(1, `rgb(${Math.round(180 + 42 * chuckNorm)}, ${Math.round(80 + 25 * chuckNorm)}, ${Math.round(36 - 10 * chuckNorm)})`);
        ctx.fillStyle = htGrad;
        ctx.fillRect(chL, yL2, chuckW, hL2);
        const coilY = yL2 + hL2 * 0.52;
        const nCoils = 10;
        for (let ck = 0; ck < nCoils; ck++) {
          const cxCoil = chL + 10 + (ck / (nCoils - 1)) * Math.max(10, chuckW - 20);
          ctx.fillStyle = `rgba(254, 240, 138, ${0.65 + 0.35 * chuckNorm})`;
          ctx.strokeStyle = '#9a3412';
          ctx.lineWidth = 0.65;
          ctx.beginPath();
          ctx.arc(cxCoil, coilY, Math.min(2.1, hL2 * 0.28), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Layer 3: Insulator (100/110, thermal ceramic insulation band)
        ctx.fillStyle = '#fef9c3';
        ctx.fillRect(chL, yL3, chuckW, hL3);
        ctx.save();
        ctx.beginPath();
        ctx.rect(chL, yL3, chuckW, hL3);
        ctx.clip();
        ctx.strokeStyle = '#ca8a04';
        ctx.lineWidth = 0.7;
        for (let hx = chL - hL3; hx < chR + hL3; hx += 6) {
          ctx.beginPath(); ctx.moveTo(hx, yL3 + hL3); ctx.lineTo(hx + hL3, yL3); ctx.stroke();
        }
        ctx.restore();

        // Layer 4: Cooling Plate (20, extends symmetrically out to coolL..coolR with Lift Pin through-holes 720)
        const cpGrad = ctx.createLinearGradient(coolL, yL4, coolL, chBotY);
        cpGrad.addColorStop(0, '#93c5fd');
        cpGrad.addColorStop(1, '#60a5fa');
        ctx.fillStyle = cpGrad;
        ctx.fillRect(coolL, yL4, coolW, hL4);
        const wcY = yL4 + hL4 * 0.52;
        const nCh = 8;
        for (let wk = 0; wk < nCh; wk++) {
          const wx = chL + 12 + (wk / (nCh - 1)) * Math.max(12, chuckW - 24);
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(wx, wcY, Math.min(2.3, hL4 * 0.30), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Crisp borders & horizontal layer dividers across the 4-layer Chuck (core layers 1-3 + wider Cooling Plate 4)
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.05;
        ctx.strokeRect(coolL, yL4, coolW, hL4);
        ctx.beginPath();
        ctx.moveTo(chL, yL4);
        ctx.lineTo(chL, yL1 + notchH);
        ctx.lineTo(chL + notchW, yL1 + notchH);
        ctx.lineTo(chL + notchW, yL1);
        ctx.lineTo(chR - notchW, yL1);
        ctx.lineTo(chR - notchW, yL1 + notchH);
        ctx.lineTo(chR, yL1 + notchH);
        ctx.lineTo(chR, yL4);
        ctx.stroke();
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(chL, yL2); ctx.lineTo(chR, yL2);
        ctx.moveTo(chL, yL3); ctx.lineTo(chR, yL3);
        ctx.stroke();

        // Through-hole bores (720) in Cooling Plate (20) flange flanking Chuck core for Lift Pins (700)
        const boreHalfW = 2.6;
        for (const bx of [pinLX, pinRX]) {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(bx - boreHalfW, yL4 - 0.3, boreHalfW * 2, hL4 + 0.6);
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(bx - boreHalfW, yL4); ctx.lineTo(bx - boreHalfW, chBotY);
          ctx.moveTo(bx + boreHalfW, yL4); ctx.lineTo(bx + boreHalfW, chBotY);
          ctx.stroke();
        }

        // 3. DUAL-LAYER WATER-COOLED SKIRT (500) — Left & Right Symmetric Flat Stepped Ring (v84):
        //    - Lower Skirt: directly adjacent to wafer edge (tiny micro-gap), top surface 100% FLUSH with wafer top (wTopY),
        //      thickness close to wafer (~wH), radially wide flat water-cooled ring plate catching overscanned CO2 beam
        //    - Upper Skirt: stepped outer upper layer seated on Lower Skirt outer perimeter, slightly higher than wafer
        //      (low flat step — NO vertical pillars/stanchions down to XY Scanning Stage!)
        //    - Slim underside water-cooling channel strictly outside Cooling Plate & retracted Lift Pins (700)
        const lowerSkirtTopY = wTopY;
        const lowerSkirtH = wH;
        const upperStepH = Math.max(4.0, Math.min(6.2, wH * 0.72));
        const upperSkirtTopY = wTopY - upperStepH;
        const coolingManiH = Math.max(3.6, Math.min(5.2, hL1 * 0.58));

        const lowerSkLL = movCx - skirtOutPx;
        const lowerSkRL = movCx + lowerSkirtInPx;
        const upperSkLL = movCx - skirtOutPx;
        const upperSkRL = movCx + upperSkirtInPx;

        ctx.save();
        ctx.setLineDash([]);
        for (const side of [-1, 1]) {
          const isLeft = side < 0;
          const lX = isLeft ? lowerSkLL : lowerSkRL;
          const uX = isLeft ? upperSkLL : upperSkRL;

          // Slim underside water-cooling channel directly beneath outer Lower Skirt (strictly outside Cooling Plate & Lift Pins)
          const maniY = lowerSkirtTopY + lowerSkirtH;
          ctx.fillStyle = '#3b82f6';
          ctx.fillRect(uX, maniY, upperSkirtW, coolingManiH);
          ctx.strokeStyle = '#1e3a8a';
          ctx.lineWidth = 0.9;
          ctx.strokeRect(uX, maniY, upperSkirtW, coolingManiH);
          const maniDotR = Math.min(1.6, coolingManiH * 0.28, upperSkirtW * 0.14);
          ctx.fillStyle = '#eff6ff';
          ctx.strokeStyle = '#1e3a8a';
          ctx.lineWidth = 0.75;
          for (const frac of [0.30, 0.70]) {
            ctx.beginPath();
            ctx.arc(uX + upperSkirtW * frac, maniY + coolingManiH * 0.52, maniDotR, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }

          // Lower Skirt: wide thin flat water-cooled ring plate FLUSH with wafer top surface (wTopY)
          const lowGrad = ctx.createLinearGradient(lX, lowerSkirtTopY, lX, lowerSkirtTopY + lowerSkirtH);
          lowGrad.addColorStop(0, '#e0f2fe');
          lowGrad.addColorStop(0.55, '#93c5fd');
          lowGrad.addColorStop(1, '#60a5fa');
          ctx.fillStyle = lowGrad;
          ctx.fillRect(lX, lowerSkirtTopY, lowerSkirtW, lowerSkirtH);
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 1.0;
          ctx.strokeRect(lX, lowerSkirtTopY, lowerSkirtW, lowerSkirtH);

          // Subtle internal cooling micro-channel ticks inside exposed flat shelf of Lower Skirt
          const shelfL = isLeft ? (uX + upperSkirtW) : lX;
          const shelfW = lowerSkirtW - upperSkirtW;
          if (shelfW >= 14) {
            const dotRL = Math.min(1.35, lowerSkirtH * 0.26);
            ctx.fillStyle = '#eff6ff';
            ctx.strokeStyle = '#1d4ed8';
            ctx.lineWidth = 0.65;
            for (const f of [0.33, 0.67]) {
              ctx.beginPath();
              ctx.arc(shelfL + shelfW * f, lowerSkirtTopY + lowerSkirtH * 0.52, dotRL, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }

          // Upper Skirt: stepped outer upper ring seated atop outer Lower Skirt, slightly higher than wafer (with beveled inner lip)
          const upGrad = ctx.createLinearGradient(uX, upperSkirtTopY, uX, wTopY);
          upGrad.addColorStop(0, '#bfdbfe');
          upGrad.addColorStop(0.42, '#60a5fa');
          upGrad.addColorStop(1, '#2563eb');
          const bev = Math.min(3.5, upperStepH * 0.55, upperSkirtW * 0.16);
          ctx.fillStyle = upGrad;
          ctx.beginPath();
          if (isLeft) {
            ctx.moveTo(uX, upperSkirtTopY);
            ctx.lineTo(uX + upperSkirtW - bev, upperSkirtTopY);
            ctx.lineTo(uX + upperSkirtW, upperSkirtTopY + bev);
            ctx.lineTo(uX + upperSkirtW, wTopY);
            ctx.lineTo(uX, wTopY);
          } else {
            ctx.moveTo(uX + bev, upperSkirtTopY);
            ctx.lineTo(uX + upperSkirtW, upperSkirtTopY);
            ctx.lineTo(uX + upperSkirtW, wTopY);
            ctx.lineTo(uX, wTopY);
            ctx.lineTo(uX, upperSkirtTopY + bev);
          }
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#1e3a8a';
          ctx.lineWidth = 1.05;
          ctx.stroke();
        }
        ctx.restore();

        // 4. Moving 300 mm Silicon Wafer resting flush on Chuck Top Plate (top surface exactly flush with Lower Skirt!)
        const wGrad = ctx.createLinearGradient(wL, wTopY, wR, wTopY);
        const nStops = 24;
        const tempColLsa = (tC) => {
          const tn = Math.max(0, Math.min(1, (tC - 150) / 1200));
          if (tn < 0.35) {
            const k = tn / 0.35;
            return `rgb(${Math.round(92 + 120 * k)}, ${Math.round(96 + 38 * k)}, ${Math.round(115 - 65 * k)})`;
          }
          const k = (tn - 0.35) / 0.65;
          return `rgb(${Math.round(212 + 43 * k)}, ${Math.round(134 + 116 * k)}, ${Math.round(50 + 175 * k * k)})`;
        };
        for (let k = 0; k <= nStops; k++) {
          const frac = k / nStops;
          const pxStop = wL + frac * (wR - wL);
          const xWorldMm = (pxStop - chamMidX) / pxPerMm;
          const tLoc = (s.lsaThermalModel && typeof s.lsaThermalModel.sampleCrossSectionSurfaceTempC === 'function')
            ? s.lsaThermalModel.sampleCrossSectionSurfaceTempC(xWorldMm, 7.0)
            : chuckC;
          wGrad.addColorStop(frac, tempColLsa(tLoc));
        }
        ctx.fillStyle = wGrad;
        ctx.fillRect(wL, wTopY, wR - wL, wH);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(wL, wTopY, wR - wL, wH);

        // 5. Symmetric Left & Right Lift Pins (700) in DOWN/retracted annealing state per US7731798B2 FIG. 7C:
        //    Central bottom drive actuator (704/705) -> symmetric left/right horizontal cross-arms (706/710/712)
        //    -> symmetric vertical lift pins (708) rising cleanly through Cooling Plate holes (720) strictly below
        //    Lower Skirt -> inward lips (717) tucked flush inside Top Plate edge recesses (zero collision with Skirt!)
        const pinBarY = chBotY + liftArmGap * 0.52;
        const pinTopY = yL1 + notchH * 0.60;
        const actW = 20;
        const actH = Math.max(7.5, Math.min(11, stH * 0.56));
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
        ctx.lineWidth = 4.2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pinLX, pinTopY);
        ctx.lineTo(pinLX, pinBarY);
        ctx.lineTo(pinRX, pinBarY);
        ctx.lineTo(pinRX, pinTopY);
        ctx.moveTo(movCx, stTopY + 1.5);
        ctx.lineTo(movCx, pinBarY);
        ctx.stroke();

        ctx.fillStyle = '#0f766e';
        ctx.strokeStyle = '#042f2e';
        ctx.lineWidth = 1.1;
        this.roundRect(ctx, movCx - actW * 0.5, stTopY + 0.5, actW, actH, 1.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#5eead4';
        ctx.fillRect(movCx - 3.0, pinBarY - 0.5, 6.0, Math.max(3, (stTopY + 2.5) - pinBarY));
        ctx.strokeStyle = '#042f2e';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(movCx - 3.0, pinBarY - 0.5, 6.0, Math.max(3, (stTopY + 2.5) - pinBarY));

        ctx.strokeStyle = '#0f766e';
        ctx.lineWidth = 2.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pinLX, pinTopY);
        ctx.lineTo(pinLX, pinBarY);
        ctx.lineTo(pinRX, pinBarY);
        ctx.lineTo(pinRX, pinTopY);
        ctx.stroke();

        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(pinLX, pinTopY + 1);
        ctx.lineTo(pinLX, pinBarY);
        ctx.lineTo(pinRX, pinBarY);
        ctx.lineTo(pinRX, pinTopY + 1);
        ctx.stroke();

        const lipEndL = chL + notchW - 0.6;
        const lipEndR = chR - notchW + 0.6;
        ctx.strokeStyle = '#042f2e';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(pinLX, pinTopY);
        ctx.lineTo(lipEndL, pinTopY);
        ctx.moveTo(pinRX, pinTopY);
        ctx.lineTo(lipEndR, pinTopY);
        ctx.stroke();
        ctx.fillStyle = '#2dd4bf';
        ctx.beginPath();
        ctx.arc(lipEndL, pinTopY, 1.4, 0, Math.PI * 2);
        ctx.arc(lipEndR, pinTopY, 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // 6. GEOMETRY FOR LEFT OPTICAL MODULE (WITH TURNING MIRROR 34 + GRATING 36G AT EXIT)
        //    & CENTERED SPACE SHUTTLE TRAPEZOIDAL SPACESHIP SENSOR HEAD (v86):
        //    Exact 74.5° Brewster incidence angle from vertical wafer normal across all 3 collinear segments:
        //      (xTM, yTM) -> (xEnterShip, yEnterShip) -> (xExitShip, shipBotY) -> (focalX, focalY)
        //      atan2(focalX - xTM, focalY - yTM) === 74.5°
        const focalX = chamMidX;
        const focalY = wTopY;
        const brewsterElevRad = (15.5 * Math.PI) / 180; // 90° - 74.5° = 15.5° elevation from horizontal
        const tanBrewsterElev = Math.tan(brewsterElevRad);
        const isWideLsa = chamW >= 480;

        // Left External Independent Optical Module Box anchored neatly left of Open ATM domain
        const optGapToCham = isWideLsa ? 28 : 10;
        const maxBoxW = isWideLsa ? 236 : 196;
        const boxR = Math.max(10 + 168, chamL - optGapToCham);
        const boxL = Math.max(10, boxR - maxBoxW);
        const boxW = boxR - boxL;
        const boxB = stBotY - 1;
        const hdrH = 16;
        const optFont = boxW >= 228 ? 8.1 : 7.3;
        const optFontSm = boxW >= 228 ? 7.5 : 6.8;

        const xLeftM = boxL + Math.max(15, Math.min(22, boxW * 0.08));
        const xFoldR = boxL + Math.round(boxW * 0.62);
        const hgW = Math.min(58, Math.max(46, boxR - xFoldR - 14));
        const hgX = boxR - 5 - hgW;
        const xL1Col = hgX + hgW * 0.5;

        // Turning Mirror (34) + Grating (36G) sit inside the Optical Module exit column (xTM = xL1Col)
        // so the 74.5° Brewster beam exits obliquely through the right wall while Inner Loop L1 drops
        // straight down into Filter (61) -> HgCdTe (60) -> Rofin CO2 (20) PID with ZERO crossings!
        let xTM = xL1Col;
        let yTM = focalY - (focalX - xTM) * tanBrewsterElev;
        const minYTM = r.y + hdrH + 26;
        if (yTM < minYTM) {
          yTM = minYTM;
          xTM = Math.min(boxR - 10, focalX - (focalY - yTM) / tanBrewsterElev);
        }
        const yExitOpt = yTM + (boxR - xTM) * tanBrewsterElev;

        // Centered Space Shuttle Trapezoidal Spaceship Sensor Head (symmetrically centered at shipCx = focalX)
        const halfBotW = isWideLsa
          ? Math.min(chamW * 0.292, waferHalfPx * 1.01, (focalX - boxR) * 0.54)
          : Math.min(chamW * 0.305, waferHalfPx * 1.05, (focalX - boxR) * 0.58);
        const halfTopW = halfBotW * 0.49;
        const shipBotW = halfBotW * 2;
        const shipTopW = halfTopW * 2;

        // Bottom clearance chosen so 74.5° CO2 beam clearly enters left sloped wall AND exits bottom aperture
        const exitFrac = isWideLsa ? 0.645 : 0.60;
        const maxAvailAboveWafer = Math.max(48, (focalY - r.y) - 20);
        const hBot = Math.max(12, Math.min(maxAvailAboveWafer * 0.30, (exitFrac * halfBotW) * tanBrewsterElev));
        const shipBotY = focalY - hBot;
        const shipTopMinY = r.y + (isWideLsa ? 19 : 22);
        const shipHDesired = isWideLsa
          ? Math.max(shipBotW * 0.36, Math.min(shipBotW * 0.46, (shipBotY - shipTopMinY) * 0.96))
          : Math.min(shipBotW * 0.42, (shipBotY - shipTopMinY) * 0.88);
        const shipH = Math.max(46, Math.min(shipBotY - shipTopMinY, shipHDesired));
        const shipTopY = shipBotY - shipH;

        const shipCx = focalX;
        const shipBotL = shipCx - halfBotW;
        const shipBotR = shipCx + halfBotW;
        const shipTopL = shipCx - halfTopW;
        const shipTopR = shipCx + halfTopW;
        const dxShipWall = halfBotW - halfTopW;

        // Exact intersection of collinear 74.5° CO2 laser with Spaceship left sloped wall & bottom exit port
        const xExitShip = focalX - hBot / tanBrewsterElev;
        const tEnterFromBot = Math.max(
          0.04,
          Math.min(0.65, (halfBotW - (focalX - xExitShip)) / Math.max(1, dxShipWall + shipH / tanBrewsterElev))
        );
        const yEnterShip = shipBotY - tEnterFromBot * shipH;
        const xEnterShip = focalX - (focalY - yEnterShip) / tanBrewsterElev;

        // LEFT EXTERNAL INDEPENDENT OPTICAL MODULE BOX (US8014427B1 FIG. 1A/1C & US8691598B1 FIG. 1):
        //   Rofin CO2 (20) -> FM1 -> FM2 -> CL1 -> SF1 -> CL2 -> FM3 -> FM4 -> Knife-Edge (50) -> CRL -> CFL
        //   -> Turning Mirror (34) + Grating (36G) at exit -> oblique 74.5° Brewster beam out right wall!
        //   Inner Loop L1 drops straight down from Grating (36G) -> Filter (61) -> HgCdTe (60) -> Rofin CO2 (20) PID.
        const rawBoxH = Math.max(142, boxB - (r.y + 1));
        const yL1Bus = boxB - 8;
        const laserBoxH = Math.min(26, Math.max(20, rawBoxH * 0.13));
        const yBot = yL1Bus - laserBoxH * 0.5 - 8.5;
        const yTop = yTM; // Top rail feeds straight into Turning Mirror (34) at (xTM, yTM)
        const yMid = yTop + (yBot - yTop) * 0.50;

        const boxT = Math.max(r.y + 1, Math.min(boxB - 144, yTop - hdrH - 36));
        const boxH = Math.max(144, boxB - boxT);

        // Helper: tiny crisp beam propagation direction arrowhead
        const drawBeamDirArrow = (ax, ay, dirRad, col) => {
          const hl = 4.4;
          ctx.fillStyle = col || '#b91c1c';
          ctx.beginPath();
          ctx.moveTo(ax + hl * 0.55 * Math.cos(dirRad), ay + hl * 0.55 * Math.sin(dirRad));
          ctx.lineTo(ax - hl * 0.65 * Math.cos(dirRad - 0.55), ay - hl * 0.65 * Math.sin(dirRad - 0.55));
          ctx.lineTo(ax - hl * 0.65 * Math.cos(dirRad + 0.55), ay - hl * 0.65 * Math.sin(dirRad + 0.55));
          ctx.closePath();
          ctx.fill();
        };

        // Optical Module Enclosure
        ctx.save();
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.35;
        this.roundRect(ctx, boxL, boxT, boxW, boxH, 3);
        ctx.fill();
        ctx.stroke();

        // Top Header Strip inside Optical Module Box
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(boxL + 0.5, boxT + 0.5, boxW - 1, hdrH);
        ctx.fillStyle = '#f8fafc';
        ctx.font = `700 ${optFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('OPTICAL MODULE (US8014427B1)', boxL + boxW * 0.5, boxT + hdrH * 0.54, boxW - 8);

        const laserBoxX = boxL + 8;
        const laserBoxW = Math.min(94, Math.max(60, (xFoldR - laserBoxX) - 20));
        const laserBoxY = yBot - laserBoxH * 0.5;

        // Continuous red folded CO2 laser beam path inside Optical Module -> Turning Mirror (34) -> 74.5° oblique exit
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.26)';
        ctx.lineWidth = 4.6;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(laserBoxX + laserBoxW, yBot);
        ctx.lineTo(xFoldR, yBot);
        ctx.lineTo(xFoldR, yMid);
        ctx.lineTo(xLeftM, yMid);
        ctx.lineTo(xLeftM, yTop);
        ctx.lineTo(xTM, yTM);
        ctx.lineTo(boxR, yExitOpt);
        ctx.stroke();

        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(laserBoxX + laserBoxW, yBot);
        ctx.lineTo(xFoldR, yBot);
        ctx.lineTo(xFoldR, yMid);
        ctx.lineTo(xLeftM, yMid);
        ctx.lineTo(xLeftM, yTop);
        ctx.lineTo(xTM, yTM);
        ctx.lineTo(boxR, yExitOpt);
        ctx.stroke();

        // Helper: draw 45° fold mirror symbol
        const drawMirror = (mx, my, slopeSign, lbl, lblX, lblY, align) => {
          const halfM = 6.8;
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(mx - halfM, my - slopeSign * halfM);
          ctx.lineTo(mx + halfM, my + slopeSign * halfM);
          ctx.stroke();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(mx - halfM + 0.8, my - slopeSign * halfM);
          ctx.lineTo(mx + halfM + 0.8, my + slopeSign * halfM);
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.font = `700 ${optFont}px "SF Mono", "JetBrains Mono", monospace`;
          ctx.textAlign = align || 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, lblX, lblY);
        };

        // Helper: draw vertical cylindrical lens symbol (on horizontal beam)
        const drawLens = (lx, ly, lbl, lblYOff) => {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.38)';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(lx, ly, 2.7, 7.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0369a1';
          ctx.font = `700 ${optFont}px "SF Mono", "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, lx, ly + lblYOff);
        };

        // Fold Mirrors FM1, FM2, FM3, FM4 inside Optical Module
        drawMirror(xFoldR, yBot, -1, 'FM1', xFoldR - 6, yBot - 11.5, 'right');
        drawMirror(xFoldR, yMid, 1, 'FM2', xFoldR - 6, yMid - 11.5, 'right');
        drawMirror(xLeftM, yMid, 1, 'FM3', xLeftM + 7, yMid + 11.5, 'left');
        drawMirror(xLeftM, yTop, -1, 'FM4', boxL + 5, yTop - 11.5, 'left');

        // Mid Rail (right -> left: FM2 -> CL1 -> SF1 -> CL2 -> FM3)
        const midSpan = xFoldR - xLeftM;
        const xCL1 = xLeftM + midSpan * 0.76;
        const xSF1 = xLeftM + midSpan * 0.50;
        const xCL2 = xLeftM + midSpan * 0.24;
        drawLens(xCL1, yMid, 'CL1', -11.5);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(xSF1, yMid - 8.0); ctx.lineTo(xSF1, yMid - 2.1);
        ctx.moveTo(xSF1, yMid + 2.1); ctx.lineTo(xSF1, yMid + 8.0);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.font = `700 ${optFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('SF1', xSF1, yMid + 12.0);
        drawLens(xCL2, yMid, 'CL2', -11.5);

        // Top Rail (left -> right: FM4 -> Knife-Edge (50) -> CRL -> CFL -> Turning Mirror (34) at Optical Module exit!)
        const topRailSpan = Math.max(66, (xTM - 18) - xLeftM);
        const xKnife = xLeftM + topRailSpan * 0.26;
        const xCRL = xLeftM + topRailSpan * 0.59;
        const xCFL = xLeftM + topRailSpan * 0.90;
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(xKnife - 3.0, yTop - 8.5); ctx.lineTo(xKnife + 3.0, yTop - 8.5); ctx.lineTo(xKnife, yTop - 2.2); ctx.closePath();
        ctx.moveTo(xKnife - 3.0, yTop + 8.5); ctx.lineTo(xKnife + 3.0, yTop + 8.5); ctx.lineTo(xKnife, yTop + 2.2); ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#1e293b';
        ctx.font = `700 ${optFontSm}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(boxW >= 220 ? 'Knife-Edge (50)' : 'Knife (50)', xKnife, yTop + 13.0);
        drawLens(xCRL, yTop, 'CRL', -11.5);
        drawLens(xCFL, yTop, 'CFL', 13.0);

        // Propagation direction arrowheads along EVERY segment inside Optical Module
        drawBeamDirArrow(0.5 * (laserBoxX + laserBoxW + xFoldR), yBot, 0, '#b91c1c');
        drawBeamDirArrow(xFoldR, 0.5 * (yBot + yMid), -Math.PI * 0.5, '#b91c1c');
        drawBeamDirArrow(0.5 * (xFoldR + xCL1), yMid, Math.PI, '#b91c1c');
        drawBeamDirArrow(0.5 * (xCL1 + xSF1), yMid, Math.PI, '#b91c1c');
        drawBeamDirArrow(0.5 * (xSF1 + xCL2), yMid, Math.PI, '#b91c1c');
        drawBeamDirArrow(0.5 * (xCL2 + xLeftM), yMid, Math.PI, '#b91c1c');
        drawBeamDirArrow(xLeftM, 0.5 * (yMid + yTop), -Math.PI * 0.5, '#b91c1c');
        drawBeamDirArrow(0.5 * (xLeftM + xKnife), yTop, 0, '#b91c1c');
        drawBeamDirArrow(0.5 * (xKnife + xCRL), yTop, 0, '#b91c1c');
        drawBeamDirArrow(0.5 * (xCRL + xCFL), yTop, 0, '#b91c1c');
        drawBeamDirArrow(0.5 * (xCFL + xTM), yTop, 0, '#b91c1c');

        // TURNING MIRROR (34) + WEAK DIFFRACTION GRATING (36G) AT OPTICAL MODULE EXIT (US8691598B1 FIG. 1)
        const tmHalfX = isWideLsa ? 9.2 : 7.4;
        const tmHalfY = isWideLsa ? 4.2 : 3.4;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(xTM - tmHalfX, yTM - tmHalfY);
        ctx.lineTo(xTM + tmHalfX, yTM + tmHalfY);
        ctx.stroke();
        // Golden-amber weak diffraction grating surface + groove ticks (36G) on reflective underside
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.moveTo(xTM - tmHalfX + 0.6, yTM - tmHalfY + 1.3);
        ctx.lineTo(xTM + tmHalfX - 0.6, yTM + tmHalfY + 1.3);
        ctx.stroke();
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 0.9;
        for (const f of [-0.55, -0.18, 0.18, 0.55]) {
          const gx = xTM + f * tmHalfX;
          const gy = yTM + f * tmHalfY + 1.1;
          ctx.beginPath();
          ctx.moveTo(gx - 1.1, gy + 2.2);
          ctx.lineTo(gx + 0.7, gy - 0.4);
          ctx.stroke();
        }

        // Turning Mirror (34) label cleanly placed in upper-right inside Optical Module strictly below header strip
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 ${optFontSm}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const tmOptLbl = 'Turning Mirror (34)';
        const tmOptLblY = Math.max(boxT + hdrH + 7.5, yTM - 24.5);
        ctx.fillText(tmOptLbl, boxR - 4, tmOptLblY, Math.max(66, boxR - xCRL - 8));

        // Oblique 74.5° CO2 beam exit port aperture on right wall of Optical Module Box at (boxR, yExitOpt)
        ctx.fillStyle = '#fca5a5';
        ctx.strokeStyle = '#b91c1c';
        ctx.lineWidth = 1.1;
        ctx.fillRect(boxR - 2.4, yExitOpt - 4.6, 4.6, 9.2);
        ctx.strokeRect(boxR - 2.4, yExitOpt - 4.6, 4.6, 9.2);

        // Rofin CO2 (20) source block + PID terminal
        ctx.fillStyle = '#fee2e2';
        ctx.strokeStyle = '#b91c1c';
        ctx.lineWidth = 1.2;
        this.roundRect(ctx, laserBoxX, laserBoxY, laserBoxW, laserBoxH, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#991b1b';
        ctx.font = `700 ${optFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Rofin CO₂ (20)', laserBoxX + laserBoxW * 0.5, laserBoxY + laserBoxH * 0.34, laserBoxW - 6);
        ctx.font = `600 ${optFontSm}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.fillText('10.6 µm · PID', laserBoxX + laserBoxW * 0.5, laserBoxY + laserBoxH * 0.72, laserBoxW - 6);

        // INNER LOOP L1 RECEIVER COLUMN INSIDE OPTICAL MODULE (US8691598B1 FIG. 1):
        //   Diffracted tap from Grating (36G) on Turning Mirror (34) drops straight down along xL1Col
        //   -> Filter (61) -> HgCdTe (60) -> bottom L1 bus -> Rofin CO2 (20) PID (ZERO beam crossings!)
        const hgH = 15.5;
        const hgY = yBot - hgH * 0.5;
        const l1SpanY = Math.max(40, hgY - (yTM + 6));
        const yFilt = yTM + 6 + l1SpanY * 0.48;
        const filtW = 16;
        const filtH = 4.4;

        // Continuous orange dashed L1 path straight down from Grating (36G) -> Filter (61) -> HgCdTe (60)
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 1.35;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(xTM, yTM + 3.0);
        if (Math.abs(xL1Col - xTM) > 0.5) {
          ctx.lineTo(xTM, yTM + 12);
          ctx.lineTo(xL1Col, yTM + 12);
        }
        ctx.lineTo(xL1Col, hgY);
        ctx.stroke();
        ctx.setLineDash([]);
        drawBeamDirArrow(xL1Col, 0.5 * (yTM + 8 + yFilt - filtH * 0.5), Math.PI * 0.5, '#ea580c');
        drawBeamDirArrow(xL1Col, 0.5 * (yFilt + filtH * 0.5 + hgY), Math.PI * 0.5, '#ea580c');

        // Narrow-band spectral Filter (61) horizontal plate along vertical diffracted ray
        ctx.fillStyle = '#ccfbf1';
        ctx.strokeStyle = '#0f766e';
        ctx.lineWidth = 1.15;
        ctx.fillRect(xL1Col - filtW * 0.5, yFilt - filtH * 0.5, filtW, filtH);
        ctx.strokeRect(xL1Col - filtW * 0.5, yFilt - filtH * 0.5, filtW, filtH);
        const filtLblTxt = 'Filter (61)';
        ctx.font = `700 ${optFontSm}px "SF Mono", "JetBrains Mono", monospace`;
        const filtLblW = Math.min(boxR - xFoldR - 6, ctx.measureText(filtLblTxt).width + 6);
        const filtLblH = optFontSm + 3.4;
        const filtLblX = boxR - 4 - filtLblW;
        const filtLblY = Math.min(hgY - 8.5, yFilt + filtH * 0.5 + 8.5);
        ctx.fillStyle = 'rgba(240, 253, 250, 0.95)';
        ctx.fillRect(filtLblX, filtLblY - filtLblH * 0.5, filtLblW, filtLblH);
        ctx.fillStyle = '#0f766e';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(filtLblTxt, filtLblX + filtLblW * 0.5, filtLblY + 0.2, filtLblW - 2);

        // HgCdTe (60) Power Detector Box
        ctx.fillStyle = '#fffbeb';
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.15;
        this.roundRect(ctx, hgX, hgY, hgW, hgH, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#b45309';
        ctx.font = `700 ${optFontSm}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('HgCdTe (60)', hgX + hgW * 0.5, hgY + hgH * 0.53, hgW - 4);

        // Inner Loop L1 dashed feedback line routed cleanly along bottom corridor (yL1Bus) -> straight UP into Rofin CO2 (20) PID
        const l1TargetX = laserBoxX + laserBoxW * 0.55;
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([3.2, 2.2]);
        ctx.beginPath();
        ctx.moveTo(xL1Col, hgY + hgH);
        ctx.lineTo(xL1Col, yL1Bus);
        ctx.lineTo(l1TargetX, yL1Bus);
        ctx.lineTo(l1TargetX, laserBoxY + laserBoxH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.moveTo(l1TargetX, laserBoxY + laserBoxH);
        ctx.lineTo(l1TargetX - 3.0, laserBoxY + laserBoxH + 5.2);
        ctx.lineTo(l1TargetX + 3.0, laserBoxY + laserBoxH + 5.2);
        ctx.closePath();
        ctx.fill();

        const l1Txt = 'Inner Loop L1';
        ctx.font = `700 ${optFontSm}px "SF Mono", "JetBrains Mono", monospace`;
        const l1PillW = ctx.measureText(l1Txt).width + 7;
        const l1PillH = optFontSm + 3.6;
        const l1PillCx = Math.max(l1TargetX + l1PillW * 0.5 + 4, Math.min(xL1Col - l1PillW * 0.5 - 4, 0.5 * (l1TargetX + xL1Col)));
        ctx.fillStyle = 'rgba(255, 251, 235, 0.97)';
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 0.85;
        this.roundRect(ctx, l1PillCx - l1PillW * 0.5, yL1Bus - l1PillH * 0.5, l1PillW, l1PillH, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#b45309';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(l1Txt, l1PillCx, yL1Bus + 0.3);
        ctx.restore();

        // 7. RIGHT BREWSTER THERMAL EMISSION COLLECTION (65°–75°, US7744274B1 FIG. 1) & OUTER LOOP L2 PID
        //    Continuous collection cone & ray from wafer Line Image -> Spaceship right sloped-wall PMT pickup (65°–75°)
        //    -> P-polarizer -> Relay Lens -> Fiber Bundle -> Emission Detector (10 kHz · L2) -> E/T Logic (120) -> LPF (130) -> PID
        const detMarginL = chamR + 12;
        const detMarginR = Math.max(detMarginL + 116, cwNow - 8);
        const detMarginW = detMarginR - detMarginL;

        const xPol = detMarginL + Math.max(24, detMarginW * 0.22);
        const xRelay = detMarginL + Math.max(66, detMarginW * 0.56);
        const rawEmSlope = (focalY - (r.y + 72)) / Math.max(60, xPol - focalX);
        const emSlope = isWideLsa
          ? Math.min(0.36, Math.max(0.29, rawEmSlope))
          : Math.min(0.43, Math.max(0.29, rawEmSlope));
        const yPol = Math.max(r.y + 52, Math.min(focalY - 18, focalY - (xPol - focalX) * emSlope));
        const effEmSlope = Math.max(0.27, (focalY - yPol) / Math.max(1, xPol - focalX));
        const yRelay = Math.max(r.y + 44, yPol - (xRelay - xPol) * effEmSlope * 0.85);
        const fbStartX = Math.min(detMarginR - 14, xRelay + Math.max(18, detMarginW * 0.14));
        const fbStartY = Math.max(r.y + 40, yRelay - (fbStartX - xRelay) * effEmSlope * 0.65);

        // Exact intersection of right-side 65°–75° emission axis with Spaceship bottom & right sloped wall (PMT side!)
        const xEmBotShip = focalX + hBot / effEmSlope;
        const tPmtFromBot = Math.max(
          0.08,
          Math.min(0.72, (halfBotW - (xEmBotShip - focalX)) / Math.max(1, dxShipWall + shipH / effEmSlope))
        );
        const yPmtWall = shipBotY - tPmtFromBot * shipH;
        const xPmtWall = focalX + (focalY - yPmtWall) / effEmSlope;

        const detBoxW = Math.min(126, Math.max(96, detMarginW - 4));
        const detBoxH = 30;
        const detBoxX = Math.max(chamR + 8, Math.min(cwNow - detBoxW - 6, detMarginR - detBoxW));
        const detBoxY = r.y + 3;
        const detBoxCx = detBoxX + detBoxW * 0.5;

        ctx.save();
        ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
        ctx.beginPath();
        ctx.moveTo(focalX + 1, focalY - 1);
        ctx.lineTo(xPol, yPol - 6.5);
        ctx.lineTo(xRelay, yRelay - 8.5);
        ctx.lineTo(fbStartX, fbStartY - 1.5);
        ctx.lineTo(fbStartX, fbStartY + 1.5);
        ctx.lineTo(xRelay, yRelay + 8.5);
        ctx.lineTo(xPol, yPol + 6.5);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(2, 132, 199, 0.55)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(focalX + 1, focalY - 1);
        ctx.lineTo(xPol, yPol);
        ctx.lineTo(xRelay, yRelay);
        ctx.lineTo(fbStartX, fbStartY);
        ctx.stroke();

        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.45;
        ctx.setLineDash([4.5, 2.5]);
        ctx.beginPath();
        ctx.moveTo(focalX + 1, focalY - 1);
        ctx.lineTo(xPol, yPol);
        ctx.lineTo(xRelay, yRelay);
        ctx.lineTo(fbStartX, fbStartY);
        ctx.stroke();
        ctx.setLineDash([]);

        const emAngRad = Math.atan2(yPol - focalY, xPol - focalX);
        // Arrowheads on pre-Spaceship segment (Line Image -> Spaceship right pickup) & post-Spaceship segment (-> P-polarizer)
        drawBeamDirArrow(0.5 * (focalX + xEmBotShip), 0.5 * (focalY + shipBotY), emAngRad, '#0284c7');
        drawBeamDirArrow(xPmtWall + (xPol - xPmtWall) * 0.45, yPmtWall + (yPol - yPmtWall) * 0.45, emAngRad, '#0284c7');

        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(focalX, focalY, 17, -Math.PI * 0.5, emAngRad, false);
        ctx.stroke();

        // P-polarizer tilted plate
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(xPol - 3.5, yPol - 10);
        ctx.lineTo(xPol + 3.5, yPol + 10);
        ctx.stroke();
        ctx.strokeStyle = '#bae6fd';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(xPol - 2.6, yPol - 9);
        ctx.lineTo(xPol + 2.6, yPol + 9);
        ctx.stroke();

        // Relay Lens
        ctx.fillStyle = 'rgba(56, 189, 248, 0.38)';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.ellipse(xRelay, yRelay, 3.2, 9.5, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Fiber Bundle (3-strand curved bundle -> Emission Detector 10 kHz)
        const fbEndX = detBoxCx;
        const fbEndY = detBoxY + detBoxH;
        const fbCtrlX = Math.min(detMarginR - 4, fbStartX + 18);
        const fbCtrlY = 0.5 * (fbStartY + fbEndY);
        for (const off of [-1.8, 0, 1.8]) {
          ctx.strokeStyle = off === 0 ? '#0284c7' : '#38bdf8';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(fbStartX, fbStartY + off);
          ctx.quadraticCurveTo(fbCtrlX + off, fbCtrlY, fbEndX + off, fbEndY);
          ctx.stroke();
        }
        ctx.fillStyle = '#0369a1';
        ctx.fillRect(fbStartX - 3, fbStartY - 3.2, 5.0, 6.4);

        // Emission Detector (10 kHz · L2) instrument housing
        ctx.fillStyle = '#f0f9ff';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.3;
        this.roundRect(ctx, detBoxX, detBoxY, detBoxW, detBoxH, 2.5);
        ctx.fill();
        ctx.stroke();
        const detFont = detMarginW >= 165 ? 8.2 : 7.4;
        ctx.fillStyle = '#0369a1';
        ctx.font = `700 ${detFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Emission Detector', detBoxCx, detBoxY + 10.5, detBoxW - 6);
        ctx.font = `700 ${Math.max(7.2, detFont - 0.3)}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.fillStyle = '#0c4a6e';
        ctx.fillText('(10 kHz · L2)', detBoxCx, detBoxY + 21.5, detBoxW - 6);

        // OUTER LOOP L2 PID FEEDBACK: Clean dashed path strictly separated 25 px above Open ATM Boundary dashed line
        const yLoop2 = r.y - 25;
        const xL2Left = Math.max(4.5, boxL - 7);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4.5, 3]);
        ctx.beginPath();
        ctx.moveTo(detBoxCx, detBoxY);
        ctx.lineTo(detBoxCx, yLoop2);
        ctx.lineTo(xL2Left, yLoop2);
        ctx.lineTo(xL2Left, laserBoxY + laserBoxH * 0.5);
        ctx.lineTo(laserBoxX, laserBoxY + laserBoxH * 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#0284c7';
        ctx.beginPath();
        ctx.moveTo(laserBoxX, laserBoxY + laserBoxH * 0.5);
        ctx.lineTo(laserBoxX - 5.5, laserBoxY + laserBoxH * 0.5 - 3.2);
        ctx.lineTo(laserBoxX - 5.5, laserBoxY + laserBoxH * 0.5 + 3.2);
        ctx.closePath();
        ctx.fill();
        const l2ArrX = chamMidX - 42;
        ctx.beginPath();
        ctx.moveTo(l2ArrX, yLoop2);
        ctx.lineTo(l2ArrX + 5.8, yLoop2 - 3.0);
        ctx.lineTo(l2ArrX + 5.8, yLoop2 + 3.0);
        ctx.closePath();
        ctx.fill();

        // 8. 4-LAYER HEATED CHUCK COLOR-KEYED CALLOUT LEGEND (cleanly in lower-right margin)
        const legX = detMarginL;
        const legFont = detMarginW >= 165 ? 8.0 : 7.2;
        const legRowH = detMarginW >= 165 ? 11.5 : 10.2;
        const legTotH = legRowH * 5;
        const legY0 = Math.min(stBotY - legTotH + 4, Math.max(yRelay + 28, chTopY - 4));
        const layers = [
          { col: '#94a3b8', bdr: '#475569', txt: '1. Top Plate' },
          { col: '#f97316', bdr: '#9a3412', txt: '2. Heater (~400–450°C)' },
          { col: '#fef08a', bdr: '#ca8a04', txt: '3. Insulator' },
          { col: '#60a5fa', bdr: '#1d4ed8', txt: '4. Cooling Plate' }
        ];
        ctx.font = `700 ${legFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.fillStyle = '#1e293b';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('4-Layer Chuck:', legX, legY0);
        for (let li = 0; li < layers.length; li++) {
          const ly = legY0 + legRowH * (li + 1);
          ctx.fillStyle = layers[li].col;
          ctx.strokeStyle = layers[li].bdr;
          ctx.lineWidth = 0.85;
          ctx.fillRect(legX, ly - 3.6, 8.5, 6.8);
          ctx.strokeRect(legX, ly - 3.6, 8.5, 6.8);
          ctx.fillStyle = '#334155';
          ctx.font = `600 ${Math.max(7.0, legFont - 0.3)}px "SF Mono", "JetBrains Mono", monospace`;
          ctx.fillText(layers[li].txt, legX + 11.5, ly, Math.max(60, detMarginR - (legX + 11.5)));
        }
        ctx.restore();

        // 9. CENTERED SPACE SHUTTLE TRAPEZOIDAL SPACESHIP SENSOR HEAD (v86):
        //    Symmetrically centered over wafer Line Image (shipCx = focalX), narrow-top / wide-bottom aerospace frustum:
        //      - Left sloped wall: 74.5° CO2 laser enters intake window, visibly passes through body, exits bottom aperture
        //      - Center: CMOS (US7767927B2) vertical optical barrel & straight-down sightline to Line Image
        //      - Right sloped wall: PMT mounted directly opposite CO2 laser at symmetric 65°–75° Brewster collection angle,
        //        seamlessly continuing the cyan emission ray to P-polarizer -> Relay Lens -> Fiber Bundle -> 10 kHz L2
        const xCmos = focalX;
        const leftWallAng = Math.atan2(shipBotY - shipTopY, shipBotL - shipTopL);
        const rightWallAng = Math.atan2(shipBotY - shipTopY, shipBotR - shipTopR);
        const outBeamAng = Math.atan2(focalY - yTM, focalX - xTM); // Exact +15.5° from horizontal (74.5° from normal)

        ctx.save();
        // Vertical downward CMOS sightline from center of Spaceship straight down to wafer Line Image
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([3.4, 2.8]);
        ctx.beginPath();
        ctx.moveTo(xCmos, shipBotY + 3.0);
        ctx.lineTo(focalX, focalY - 3.0);
        ctx.stroke();

        ctx.strokeStyle = '#7c3aed';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([3.4, 2.8]);
        ctx.beginPath();
        ctx.moveTo(xCmos, shipBotY + 3.0);
        ctx.lineTo(focalX, focalY - 3.0);
        ctx.stroke();
        ctx.setLineDash([]);
        if (focalY - shipBotY >= 24) {
          drawBeamDirArrow(xCmos, shipBotY + (focalY - shipBotY) * 0.56, Math.PI * 0.5, '#7c3aed');
        }

        // Slim open-frame overhead suspension struts from top Open ATM dashed line to Spaceship roof
        const strutSpan = Math.min(halfTopW * 0.62, Math.max(18, halfTopW - 14));
        for (const stX of [shipCx - strutSpan, shipCx + strutSpan]) {
          ctx.fillStyle = '#cbd5e1';
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 0.85;
          ctx.fillRect(stX - 1.5, r.y, 3.0, Math.max(4, shipTopY - r.y));
          ctx.strokeRect(stX - 1.5, r.y, 3.0, Math.max(4, shipTopY - r.y));
        }

        // Space Shuttle Trapezoidal Housing (translucent aerospace metallic gradient + 3D side bevels + panel seams)
        const shipGrad = ctx.createLinearGradient(shipCx, shipTopY, shipCx, shipBotY);
        shipGrad.addColorStop(0.0, 'rgba(248, 250, 252, 0.84)');
        shipGrad.addColorStop(0.32, 'rgba(226, 232, 240, 0.82)');
        shipGrad.addColorStop(0.68, 'rgba(203, 213, 225, 0.80)');
        shipGrad.addColorStop(1.0, 'rgba(148, 163, 184, 0.82)');

        const traceShuttlePath = () => {
          ctx.beginPath();
          ctx.moveTo(shipTopL, shipTopY);
          ctx.lineTo(shipTopR, shipTopY);
          ctx.lineTo(shipBotR, shipBotY);
          ctx.lineTo(shipBotL, shipBotY);
          ctx.closePath();
        };
        traceShuttlePath();
        ctx.fillStyle = shipGrad;
        ctx.fill();

        // Subtle 3D metallic highlights, side chamfer shading & aerospace panel lines clipped cleanly inside trapezoid
        ctx.save();
        traceShuttlePath();
        ctx.clip();

        // Left sloped bevel bright specular highlight
        const leftBevW = Math.max(6, halfBotW * 0.055);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.beginPath();
        ctx.moveTo(shipTopL, shipTopY);
        ctx.lineTo(shipTopL + leftBevW, shipTopY);
        ctx.lineTo(shipBotL + leftBevW * 1.25, shipBotY);
        ctx.lineTo(shipBotL, shipBotY);
        ctx.closePath();
        ctx.fill();

        // Right sloped bevel subtle shadow facet
        const rightBevW = Math.max(6, halfBotW * 0.055);
        ctx.fillStyle = 'rgba(51, 65, 85, 0.14)';
        ctx.beginPath();
        ctx.moveTo(shipTopR - rightBevW, shipTopY);
        ctx.lineTo(shipTopR, shipTopY);
        ctx.lineTo(shipBotR, shipBotY);
        ctx.lineTo(shipBotR - rightBevW * 1.25, shipBotY);
        ctx.closePath();
        ctx.fill();

        // Top crown metallic lip
        ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
        ctx.fillRect(shipTopL, shipTopY, shipTopW, Math.max(3, shipH * 0.04));

        // Horizontal upper-deck seam dividing header bay from 3-way Left(CO2)/Center(CMOS)/Right(PMT) optics bay
        const deckSeamY = shipTopY + shipH * (isWideLsa ? 0.38 : 0.44);
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.36)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(shipBotL, deckSeamY);
        ctx.lineTo(shipBotR, deckSeamY);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(shipBotL, deckSeamY + 1.0);
        ctx.lineTo(shipBotR, deckSeamY + 1.0);
        ctx.stroke();

        // Subtle left-wing recessed optical channel enclosing the 74.5° CO2 laser pass-through inside Spaceship
        const chanHalf = isWideLsa ? 6.5 : 4.2;
        const nLaserX = -Math.sin(outBeamAng);
        const nLaserY = Math.cos(outBeamAng);
        ctx.fillStyle = 'rgba(254, 242, 242, 0.56)';
        ctx.beginPath();
        ctx.moveTo(xEnterShip + nLaserX * chanHalf, yEnterShip + nLaserY * chanHalf);
        ctx.lineTo(xExitShip + nLaserX * chanHalf, shipBotY + nLaserY * chanHalf);
        ctx.lineTo(xExitShip - nLaserX * chanHalf, shipBotY - nLaserY * chanHalf);
        ctx.lineTo(xEnterShip - nLaserX * chanHalf, yEnterShip - nLaserY * chanHalf);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(185, 28, 28, 0.42)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(xEnterShip + nLaserX * chanHalf, yEnterShip + nLaserY * chanHalf);
        ctx.lineTo(xExitShip + nLaserX * chanHalf, shipBotY + nLaserY * chanHalf);
        ctx.moveTo(xEnterShip - nLaserX * chanHalf, yEnterShip - nLaserY * chanHalf);
        ctx.lineTo(xExitShip - nLaserX * chanHalf, shipBotY - nLaserY * chanHalf);
        ctx.stroke();
        ctx.setLineDash([]);

        // Subtle right-wing recessed optical collection channel for 65°–75° PMT emission pickup (symmetric opposite!)
        const nEmX = -Math.sin(emAngRad);
        const nEmY = Math.cos(emAngRad);
        ctx.fillStyle = 'rgba(236, 253, 245, 0.52)';
        ctx.beginPath();
        ctx.moveTo(xEmBotShip + nEmX * chanHalf, shipBotY + nEmY * chanHalf);
        ctx.lineTo(xPmtWall + nEmX * chanHalf, yPmtWall + nEmY * chanHalf);
        ctx.lineTo(xPmtWall - nEmX * chanHalf, yPmtWall - nEmY * chanHalf);
        ctx.lineTo(xEmBotShip - nEmX * chanHalf, shipBotY - nEmY * chanHalf);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(4, 120, 87, 0.40)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(xEmBotShip + nEmX * chanHalf, shipBotY + nEmY * chanHalf);
        ctx.lineTo(xPmtWall + nEmX * chanHalf, yPmtWall + nEmY * chanHalf);
        ctx.moveTo(xEmBotShip - nEmX * chanHalf, shipBotY - nEmY * chanHalf);
        ctx.lineTo(xPmtWall - nEmX * chanHalf, yPmtWall - nEmY * chanHalf);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.restore();

        // Crisp dark metallic border around Space Shuttle Trapezoidal Housing
        traceShuttlePath();
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.55;
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Left Sloped Wall CO2 Laser Intake Window (進光窗) aligned flush on left sloped wall at (xEnterShip, yEnterShip)
        ctx.save();
        ctx.translate(xEnterShip, yEnterShip);
        ctx.rotate(leftWallAng);
        const inWinLen = isWideLsa ? 15 : 10;
        const inWinThk = isWideLsa ? 5.2 : 4.0;
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.95;
        ctx.fillRect(-inWinLen * 0.5, -inWinThk * 0.5, inWinLen, inWinThk);
        ctx.strokeRect(-inWinLen * 0.5, -inWinThk * 0.5, inWinLen, inWinThk);
        ctx.fillStyle = '#fecaca';
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 0.85;
        ctx.fillRect(-inWinLen * 0.36, -inWinThk * 0.30, inWinLen * 0.72, inWinThk * 0.60);
        ctx.strokeRect(-inWinLen * 0.36, -inWinThk * 0.30, inWinLen * 0.72, inWinThk * 0.60);
        ctx.restore();

        // Bottom CO2 Laser Exit Aperture Nozzle (出光口) on Spaceship underside at (xExitShip, shipBotY)
        const exPortW = isWideLsa ? 18 : 12;
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.0;
        ctx.fillRect(xExitShip - exPortW * 0.5, shipBotY - 1.6, exPortW, 4.8);
        ctx.strokeRect(xExitShip - exPortW * 0.5, shipBotY - 1.6, exPortW, 4.8);
        ctx.fillStyle = '#fecaca';
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 0.9;
        ctx.fillRect(xExitShip - exPortW * 0.34, shipBotY - 0.5, exPortW * 0.68, 3.0);
        ctx.strokeRect(xExitShip - exPortW * 0.34, shipBotY - 0.5, exPortW * 0.68, 3.0);

        // Right Underside 65°–75° Emission Collection Window at (xEmBotShip, shipBotY)
        const emPortW = isWideLsa ? 16 : 11;
        ctx.fillStyle = '#0f766e';
        ctx.strokeStyle = '#064e3b';
        ctx.lineWidth = 0.95;
        ctx.fillRect(xEmBotShip - emPortW * 0.5, shipBotY - 1.5, emPortW, 4.4);
        ctx.strokeRect(xEmBotShip - emPortW * 0.5, shipBotY - 1.5, emPortW, 4.4);
        ctx.fillStyle = '#a7f3d0';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 0.85;
        ctx.fillRect(xEmBotShip - emPortW * 0.34, shipBotY - 0.4, emPortW * 0.68, 2.6);
        ctx.strokeRect(xEmBotShip - emPortW * 0.34, shipBotY - 0.4, emPortW * 0.68, 2.6);

        // Right Sloped Wall PMT Optical Window aligned flush on right sloped wall at (xPmtWall, yPmtWall)
        ctx.save();
        ctx.translate(xPmtWall, yPmtWall);
        ctx.rotate(rightWallAng);
        const pmtWinLen = isWideLsa ? 15 : 10;
        const pmtWinThk = isWideLsa ? 5.2 : 4.0;
        ctx.fillStyle = '#0f766e';
        ctx.strokeStyle = '#064e3b';
        ctx.lineWidth = 0.95;
        ctx.fillRect(-pmtWinLen * 0.5, -pmtWinThk * 0.5, pmtWinLen, pmtWinThk);
        ctx.strokeRect(-pmtWinLen * 0.5, -pmtWinThk * 0.5, pmtWinLen, pmtWinThk);
        ctx.fillStyle = '#bae6fd';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 0.85;
        ctx.fillRect(-pmtWinLen * 0.36, -pmtWinThk * 0.30, pmtWinLen * 0.72, pmtWinThk * 0.60);
        ctx.strokeRect(-pmtWinLen * 0.36, -pmtWinThk * 0.30, pmtWinLen * 0.72, pmtWinThk * 0.60);
        ctx.restore();

        // RE-DRAW CONTINUOUS COLLINEAR 74.5° CO2 LASER BEAM OVER SPACESHIP:
        //   (1) External pre-Spaceship segment: Optical Module exit (boxR, yExitOpt) -> Left Intake Window (xEnterShip, yEnterShip)
        //   (2) Visible internal pass-through segment INSIDE Spaceship body: (xEnterShip, yEnterShip) -> (xExitShip, shipBotY)
        //   (3) External post-Spaceship segment: Bottom Exit Aperture (xExitShip, shipBotY) -> Wafer Line Image (focalX, focalY)
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.28)';
        ctx.lineWidth = 6.6;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(boxR + 1.5, yExitOpt);
        ctx.lineTo(xEnterShip, yEnterShip);
        ctx.moveTo(xExitShip, shipBotY);
        ctx.lineTo(focalX, focalY);
        ctx.stroke();

        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.3;
        ctx.beginPath();
        ctx.moveTo(boxR + 1.5, yExitOpt);
        ctx.lineTo(xEnterShip, yEnterShip);
        ctx.moveTo(xExitShip, shipBotY);
        ctx.lineTo(focalX, focalY);
        ctx.stroke();

        ctx.strokeStyle = '#fef2f2';
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.moveTo(boxR + 1.5, yExitOpt);
        ctx.lineTo(xEnterShip, yEnterShip);
        ctx.moveTo(xExitShip, shipBotY);
        ctx.lineTo(focalX, focalY);
        ctx.stroke();

        // Internal CO2 laser segment passing visibly THROUGH Spaceship body (semi-transparent halo + crisp red core)
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.36)';
        ctx.lineWidth = 5.4;
        ctx.beginPath();
        ctx.moveTo(xEnterShip, yEnterShip);
        ctx.lineTo(xExitShip, shipBotY);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.90)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(xEnterShip, yEnterShip);
        ctx.lineTo(xExitShip, shipBotY);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 241, 242, 0.85)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(xEnterShip, yEnterShip);
        ctx.lineTo(xExitShip, shipBotY);
        ctx.stroke();

        // Direction arrowheads on all 3 collinear 74.5° segments (pre-Spaceship, inside Spaceship, post-Spaceship)
        drawBeamDirArrow(0.5 * (boxR + xEnterShip), 0.5 * (yExitOpt + yEnterShip), outBeamAng, '#b91c1c');
        if (Math.hypot(xExitShip - xEnterShip, shipBotY - yEnterShip) >= 24) {
          drawBeamDirArrow(0.5 * (xEnterShip + xExitShip), 0.5 * (yEnterShip + shipBotY), outBeamAng, '#b91c1c');
        }
        drawBeamDirArrow(xExitShip + (focalX - xExitShip) * 0.46, shipBotY + (focalY - shipBotY) * 0.46, outBeamAng, '#b91c1c');

        // RE-DRAW VISIBLE INTERNAL 65°–75° EMISSION / PMT COLLECTION PATH INSIDE RIGHT WING OF SPACESHIP
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.32)';
        ctx.lineWidth = 4.6;
        ctx.beginPath();
        ctx.moveTo(xEmBotShip, shipBotY);
        ctx.lineTo(xPmtWall, yPmtWall);
        ctx.stroke();
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4.0, 2.2]);
        ctx.beginPath();
        ctx.moveTo(xEmBotShip, shipBotY);
        ctx.lineTo(xPmtWall, yPmtWall);
        ctx.stroke();
        ctx.setLineDash([]);
        if (Math.hypot(xPmtWall - xEmBotShip, shipBotY - yPmtWall) >= 24) {
          drawBeamDirArrow(0.5 * (xEmBotShip + xPmtWall), 0.5 * (shipBotY + yPmtWall), emAngRad, '#047857');
        }

        // Spaceship Sensor Head title + Open ATM Sensor subtitle cleanly centered in upper deck (zero overlap with CMOS/PMT/laser!)
        const shipTitleFont = isWideLsa ? 8.8 : 7.0;
        const shipSubFont = isWideLsa ? 7.2 : 5.9;
        const titleMaxW = Math.max(72, shipTopW - 12);
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 ${shipTitleFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Spaceship Sensor Head', shipCx, shipTopY + shipH * (isWideLsa ? 0.16 : 0.17), titleMaxW);

        ctx.fillStyle = '#334155';
        ctx.font = `600 ${shipSubFont}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
        const shipSubTxt = isWideLsa ? 'Open ATM Sensor · 開放式量測上座' : 'Open ATM Sensor';
        ctx.fillText(shipSubTxt, shipCx, shipTopY + shipH * (isWideLsa ? 0.29 : 0.33), titleMaxW + 18);

        // CENTER SENSOR: Vertical CMOS Camera Barrel + Objective Lens Dome (US7767927B2) at x = focalX
        const winFont = isWideLsa ? 8.0 : 6.7;
        const cmosW = isWideLsa ? 46 : 28;
        const cmosH = isWideLsa ? 15.5 : 11.5;
        const cmosY = isWideLsa
          ? Math.max(deckSeamY + 10, shipBotY - cmosH - 14)
          : Math.max(deckSeamY + 3, shipBotY - cmosH - 4);
        const barrelW = Math.min(cmosW * 0.52, isWideLsa ? 18 : 11);
        // Optical barrel descending from CMOS housing down to bottom objective dome
        ctx.fillStyle = '#ddd6fe';
        ctx.strokeStyle = '#6d28d9';
        ctx.lineWidth = 0.95;
        ctx.fillRect(xCmos - barrelW * 0.5, cmosY + cmosH - 1, barrelW, Math.max(2, shipBotY - (cmosY + cmosH) + 1));
        ctx.strokeRect(xCmos - barrelW * 0.5, cmosY + cmosH - 1, barrelW, Math.max(2, shipBotY - (cmosY + cmosH) + 1));
        // Convex objective lens dome protruding at underside (focalX, shipBotY)
        ctx.fillStyle = '#c4b5fd';
        ctx.strokeStyle = '#6d28d9';
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.ellipse(xCmos, shipBotY, barrelW * 0.48, 2.8, 0, 0, Math.PI);
        ctx.fill();
        ctx.stroke();
        // CMOS housing badge
        ctx.fillStyle = '#ede9fe';
        ctx.strokeStyle = '#6d28d9';
        ctx.lineWidth = 1.15;
        this.roundRect(ctx, xCmos - cmosW * 0.5, cmosY, cmosW, cmosH, 2.2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#4c1d95';
        ctx.font = `700 ${winFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('CMOS', xCmos, cmosY + cmosH * 0.53);

        // RIGHT SLOPED-WALL SENSOR: PMT (Photomultiplier Tube) mounted opposite CO2 laser at 65°–75° Brewster pickup angle
        const pmtW = isWideLsa ? 42 : 26;
        const pmtH = isWideLsa ? 15.5 : 11.5;
        const pmtMidX = 0.5 * (xEmBotShip + xPmtWall);
        const pmtMidY = 0.5 * (shipBotY + yPmtWall);
        const pmtBoxY = Math.max(deckSeamY + (isWideLsa ? 8 : 3), Math.min(pmtMidY - pmtH - (isWideLsa ? 6 : 3), shipBotY - pmtH - 14));
        const rightWallAtPmtTop = shipTopR + ((pmtBoxY - shipTopY) / Math.max(1, shipH)) * dxShipWall;
        const pmtBoxCx = Math.max(
          xCmos + cmosW * 0.5 + pmtW * 0.5 + (isWideLsa ? 14 : 6),
          Math.min(rightWallAtPmtTop - pmtW * 0.5 - (isWideLsa ? 10 : 4), pmtMidX - (isWideLsa ? 8 : 4))
        );
        // Emerald optical coupling tap prism linking the 65°–75° emission ray directly into the PMT module
        const tapRayY = focalY - (pmtBoxCx - focalX) * effEmSlope;
        if (tapRayY > pmtBoxY + pmtH + 1 && tapRayY < shipBotY) {
          ctx.strokeStyle = '#047857';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(pmtBoxCx, pmtBoxY + pmtH);
          ctx.lineTo(pmtBoxCx, tapRayY);
          ctx.stroke();
          ctx.fillStyle = '#6ee7b7';
          ctx.strokeStyle = '#047857';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(pmtBoxCx, tapRayY, isWideLsa ? 3.0 : 2.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        // PMT housing badge cleanly inside right sloped-wall bay
        ctx.fillStyle = '#d1fae5';
        ctx.strokeStyle = '#047857';
        ctx.lineWidth = 1.15;
        this.roundRect(ctx, pmtBoxCx - pmtW * 0.5, pmtBoxY, pmtW, pmtH, 2.2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#065f46';
        ctx.font = `700 ${winFont}px "SF Mono", "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('PMT', pmtBoxCx, pmtBoxY + pmtH * 0.53);

        // Wafer surface normal reference + exact 74.5° Brewster angle arc + intense Line Image focal glow
        const beamAngRad = Math.atan2(shipBotY - focalY, xExitShip - focalX);
        ctx.strokeStyle = '#b91c1c';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(focalX, focalY, 17, beamAngRad, -Math.PI * 0.5, false);
        ctx.stroke();

        const hotGlow = ctx.createRadialGradient(focalX, focalY, 1, focalX, focalY, 16);
        hotGlow.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
        hotGlow.addColorStop(0.32, 'rgba(254, 240, 138, 0.88)');
        hotGlow.addColorStop(0.68, 'rgba(239, 68, 68, 0.45)');
        hotGlow.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = hotGlow;
        ctx.beginPath();
        ctx.arc(focalX, focalY, 16, Math.PI, 0, false);
        ctx.fill();
        ctx.restore();

        // Store layout coordinates for clean non-overlapping labels in drawAnnotations()
        this.lsaFocalX = focalX;
        this.lsaFocalY = focalY;
        this.lsaEmitX = xExitShip;
        this.lsaEmitY = shipBotY;
        this.lsaEnterX = xEnterShip;
        this.lsaEnterY = yEnterShip;
        this.lsaBoxR = boxR;
        this.lsaBoxT = boxT;
        this.lsaTmX = xTM;
        this.lsaTmY = yTM;
        this.lsaExitOptY = yExitOpt;
        this.lsaPolX = xPol;
        this.lsaPolY = yPol;
        this.lsaRelayX = xRelay;
        this.lsaRelayY = yRelay;
        this.lsaFbStartX = fbStartX;
        this.lsaFbStartY = fbStartY;
        this.lsaFbCtrlX = fbCtrlX;
        this.lsaFbCtrlY = fbCtrlY;
        this.lsaFbEndX = fbEndX;
        this.lsaFbEndY = fbEndY;
        this.lsaDetBoxY = detBoxY;
        this.lsaDetBoxH = detBoxH;
        this.lsaL2Y = yLoop2;
        this.lsaShipL = shipBotL;
        this.lsaShipR = shipBotR;
        this.lsaShipTopL = shipTopL;
        this.lsaShipTopR = shipTopR;
        this.lsaShipTopY = shipTopY;
        this.lsaShipBotY = shipBotY;
        this.lsaCmosX = xCmos;
        this.lsaPmtX = pmtBoxCx;
        this.lsaPmtWallX = xPmtWall;
        this.lsaPmtWallY = yPmtWall;
        this.lsaEmBotX = xEmBotShip;
        this.lsaWaferTopY = wTopY;
        this.lsaChuckTopY = chTopY;
        this.lsaChuckBotY = chBotY;
        this.lsaStageTopY = stTopY;
        this.lsaLowerSkirtLX = lowerSkLL;
        this.lsaLowerSkirtRX = lowerSkRL;
        this.lsaLowerSkirtW = lowerSkirtW;
        this.lsaUpperSkirtLX = upperSkLL;
        this.lsaUpperSkirtRX = upperSkRL;
        this.lsaUpperSkirtW = upperSkirtW;
        this.lsaUpperSkirtTopY = upperSkirtTopY;
        this.lsaLowerSkirtTopY = lowerSkirtTopY;
        this.lsaSkirtBotY = lowerSkirtTopY + lowerSkirtH + coolingManiH;
        this.lsaPinLX = pinLX;
        this.lsaPinRX = pinRX;
        this.lsaPinBarY = pinBarY;
        return;
      }

      if (g.isScreenFla) {
        // =========================================================================
        // SCREEN LA-3000-U (FLA, v102) INTERNAL HARDWARE CAD:
        //   1. Upper Xenon Flash Lamp Chamber + Mirror Reflector + Upper Transparent Quartz Window
        //   2. Upper Annular Gas Ring (US12751237) fed symmetrically 180° from Left & Right Gas Entries
        //   3. Transparent Quartz Bump Plate (表面帶微凸點 / Bumps 托住 780 µm 晶圓背面, 0 RPM 靜止)
        //   4. Right Single-Side Lift Arm (3 o'clock, opposite Gate Valve): parks beneath Bump Plate in Process;
        //      lifts 780 µm wafer cleanly up to align with Left Gate Valve in Transfer!
        //   5. Lower Quartz Separator Window + Lower Halogen Assist Heating Lamps (200–600°C preheat)
        // =========================================================================
        const isArmUp = !!(s.liftArmRaised || (s.params && s.params.liftPinsRaised));
        const fla = (s.metrics && s.metrics.fla) || (s.flaThermalModel ? s.flaThermalModel.getState() : null);
        const flashI = isArmUp ? 0 : (fla ? Math.max(0, Math.min(1, fla.flashIntensity || 0)) : 0);
        const tPreC = fla ? fla.T_preheat : 450;
        const tSurfNow = isArmUp ? tPreC : (fla ? fla.currentSurfaceTempC : tPreC);
        const tBackNow = isArmUp ? tPreC : (fla ? fla.currentBacksideTempC : tPreC);
        const assistGlow = Math.max(0.08, Math.min(0.85, (tPreC - 160) / 520));

        const chamL = xChamPx;
        const chamR = r.x + r.w;
        const chamW = chamR - chamL;

        // 1. Upper Xenon Flash Lamp Chamber (jUpperFlashBot .. ny-1)
        const uFlashTopY = r.y;
        const uFlashBotY = r.y + (s.ny - g.jUpperFlashBot) * cellH;
        const uFlashH = Math.max(14, uFlashBotY - uFlashTopY);

        const refGrad = ctx.createLinearGradient(chamL, uFlashTopY, chamL, uFlashBotY);
        refGrad.addColorStop(0, flashI > 0.05 ? '#e0f2fe' : '#cbd5e1');
        refGrad.addColorStop(0.32, flashI > 0.05 ? '#ffffff' : '#f1f5f9');
        refGrad.addColorStop(1, flashI > 0.05 ? '#bae6fd' : '#dbeafe');
        ctx.fillStyle = refGrad;
        ctx.fillRect(chamL, uFlashTopY, chamW, uFlashH);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.0;
        ctx.strokeRect(chamL, uFlashTopY, chamW, uFlashH);

        const reflStripH = Math.max(2.6, Math.min(4.2, uFlashH * 0.16));
        const mirGrad = ctx.createLinearGradient(chamL, uFlashTopY, chamR, uFlashTopY);
        mirGrad.addColorStop(0, '#94a3b8');
        mirGrad.addColorStop(0.5, '#f8fafc');
        mirGrad.addColorStop(1, '#94a3b8');
        ctx.fillStyle = mirGrad;
        ctx.fillRect(chamL + 1, uFlashTopY + 1, chamW - 2, reflStripH);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(chamL + 1, uFlashTopY + 1 + reflStripH);
        ctx.lineTo(chamR - 1, uFlashTopY + 1 + reflStripH);
        ctx.stroke();

        const nXeTubes = 15;
        const xePadX = 12;
        const xeSpanW = Math.max(40, chamW - xePadX * 2);
        const xeStepX = xeSpanW / nXeTubes;
        const xeCy = uFlashTopY + reflStripH + (uFlashH - reflStripH) * 0.52;
        const xeRad = Math.max(2.8, Math.min(5.2, Math.min(xeStepX * 0.30, (uFlashH - reflStripH) * 0.34)));

        // Exact physical 780 µm (0.78 mm) 300 mm wafer thickness proportion
        const wBotYSeat = r.y + (s.ny - g.jWaferBot) * cellH;
        const physWaferHF = (((s.getChamber().waferThickMm || 0.78) * 1e-3) / Math.max(1e-6, s.H)) * r.h;
        const wH = Math.max(2.3, physWaferHF);
        const wTopYSeat = wBotYSeat - wH;
        const wL = r.x + g.iWaferL * cellW;
        const wR = r.x + (g.iWaferR + 1) * cellW;

        if (flashI > 0.03) {
          ctx.save();
          const burstGrad = ctx.createLinearGradient(chamL, xeCy, chamL, wTopYSeat + 2);
          burstGrad.addColorStop(0, `rgba(224, 242, 254, ${(0.55 * flashI).toFixed(3)})`);
          burstGrad.addColorStop(0.35, `rgba(56, 189, 248, ${(0.34 * flashI).toFixed(3)})`);
          burstGrad.addColorStop(0.85, `rgba(96, 165, 250, ${(0.18 * flashI).toFixed(3)})`);
          burstGrad.addColorStop(1, `rgba(224, 242, 254, ${(0.28 * flashI).toFixed(3)})`);
          ctx.fillStyle = burstGrad;
          ctx.fillRect(chamL + 6, xeCy, chamW - 12, Math.max(10, wTopYSeat - xeCy));
          ctx.restore();
        }

        for (let k = 0; k < nXeTubes; k++) {
          const tx = chamL + xePadX + (k + 0.5) * xeStepX;
          ctx.strokeStyle = flashI > 0.08 ? 'rgba(56, 189, 248, 0.72)' : 'rgba(71, 85, 105, 0.55)';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(tx, xeCy, xeRad + 2.0, Math.PI * 1.12, Math.PI * 1.88, false);
          ctx.stroke();

          if (flashI > 0.04) {
            const haloR = xeRad * (1.8 + 1.4 * flashI);
            const hGrad = ctx.createRadialGradient(tx, xeCy, xeRad * 0.25, tx, xeCy, haloR);
            hGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * flashI).toFixed(3)})`);
            hGrad.addColorStop(0.45, `rgba(56, 189, 248, ${(0.62 * flashI).toFixed(3)})`);
            hGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
            ctx.fillStyle = hGrad;
            ctx.beginPath();
            ctx.arc(tx, xeCy, haloR, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.fillStyle = flashI > 0.04
            ? `rgba(${Math.round(186 + 69 * flashI)}, ${Math.round(230 + 25 * flashI)}, 255, 0.98)`
            : '#e0f2fe';
          ctx.strokeStyle = flashI > 0.04 ? '#0284c7' : '#475569';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(tx, xeCy, xeRad, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = flashI > 0.04
            ? `rgba(255, 255, 255, ${(0.65 + 0.35 * flashI).toFixed(3)})`
            : 'rgba(14, 116, 144, 0.45)';
          ctx.beginPath();
          ctx.arc(tx, xeCy, xeRad * (0.34 + 0.30 * flashI), 0, Math.PI * 2);
          ctx.fill();
        }

        // 2. Upper Transparent Quartz Window (jUpperQzBot .. jUpperQzTop) + Upper Window Frame (壓框／固定框)
        const uQzTopY = r.y + (s.ny - 1 - g.jUpperQzTop) * cellH;
        const uQzBotY = r.y + (s.ny - g.jUpperQzBot) * cellH;
        const uQzH = Math.max(4, uQzBotY - uQzTopY);
        const uQzGrad = ctx.createLinearGradient(chamL, uQzTopY, chamL, uQzBotY);
        uQzGrad.addColorStop(0, flashI > 0.05 ? '#e0f2fe' : '#dbeafe');
        uQzGrad.addColorStop(0.5, '#f0f9ff');
        uQzGrad.addColorStop(1, flashI > 0.05 ? '#7dd3fc' : '#bae6fd');
        ctx.fillStyle = uQzGrad;
        ctx.fillRect(chamL, uQzTopY, chamW, uQzH);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.05;
        ctx.strokeRect(chamL, uQzTopY, chamW, uQzH);
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.28)';
        ctx.lineWidth = 0.75;
        for (let gx = chamL + 14; gx < chamR - 10; gx += 30) {
          ctx.beginPath();
          ctx.moveTo(gx, uQzBotY - 1);
          ctx.lineTo(gx + 5, uQzTopY + 1);
          ctx.stroke();
        }
        // Metallic Upper Window Frame clamping the top perimeter of Upper Quartz Window (left & right retaining shoulders + O-ring seals + rear frame bar)
        const wfH = Math.max(4.4, Math.min(6.4, uFlashH * 0.20));
        const wfW = Math.max(18, Math.min(34, chamW * 0.075));
        const wfTopY = uQzTopY - wfH;
        ctx.save();
        // Thin rear frame rail spanning across the back edge of Upper Quartz Window
        ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.fillRect(chamL + wfW, uQzTopY - 2.0, chamW - wfW * 2, 2.0);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(chamL + wfW, uQzTopY - 2.0);
        ctx.lineTo(chamR - wfW, uQzTopY - 2.0);
        ctx.stroke();
        // Left & Right hatched metallic Window Frame clamping blocks + red O-ring seal dots against Upper Quartz Window
        this.drawHatchedRect(ctx, chamL, wfTopY, wfW, wfH, '#cbd5e1', '#64748b', '#1e293b', 4.2);
        this.drawHatchedRect(ctx, chamR - wfW, wfTopY, wfW, wfH, '#cbd5e1', '#64748b', '#1e293b', 4.2);
        ctx.fillStyle = '#dc2626';
        for (const ox of [chamL + wfW * 0.55, chamR - wfW * 0.55]) {
          ctx.beginPath();
          ctx.arc(ox, uQzTopY, 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        this.flaUpperQzY = 0.5 * (uQzTopY + uQzBotY);
        this.flaWindowFrameTopY = wfTopY;
        this.flaWindowFrameRx = chamR - wfW * 0.5;

        // 2b. Upper Quartz Window underside is completely clean open N2 space (Gas Ring is located OUTSIDE Bump Plate below!)
        const chamMidLocalX = 0.5 * (chamL + chamR);
        const grBotY = uQzBotY + 3.0; // Clearance ceiling reference for wafer lift stroke & robot arrow

        // 3. Lower Assist Heating Chamber (0 .. jLowerAssistTop):
        //    Top:    Opaque-Quartz Louver (JP6438330 / US12219670) directly beneath Lower Quartz Window
        //    Middle: 2-Tier Orthogonal Halogen Lamp Array (US12751237, denser at edges)
        //    Bottom: Gold/Mirror Reflector Plate + Lower Backside Radiation Pyrometer (US20180337076A1)
        const lAsstTopY = r.y + (s.ny - 1 - g.jLowerAssistTop) * cellH;
        const lAsstBotY = r.y + r.h;
        const lAsstH = Math.max(18, lAsstBotY - lAsstTopY);
        const aR = Math.round(165 + 88 * Math.pow(assistGlow, 0.6));
        const aG = Math.round(74 + 130 * Math.pow(assistGlow, 1.05));
        const aB = Math.round(28 + 52 * Math.pow(assistGlow, 1.7));

        const lRefGrad = ctx.createLinearGradient(chamL, lAsstTopY, chamL, lAsstBotY);
        lRefGrad.addColorStop(0, '#e2e8f0');
        lRefGrad.addColorStop(0.50, '#fef3c7');
        lRefGrad.addColorStop(1, '#cbd5e1');
        ctx.fillStyle = lRefGrad;
        ctx.fillRect(chamL, lAsstTopY, chamW, lAsstH);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.0;
        ctx.strokeRect(chamL, lAsstTopY, chamW, lAsstH);

        const preWash = ctx.createLinearGradient(chamL, lAsstTopY + lAsstH * 0.4, chamL, wBotYSeat);
        preWash.addColorStop(0, `rgba(${aR},${aG},${aB},${(0.14 + 0.24 * assistGlow).toFixed(3)})`);
        preWash.addColorStop(1, `rgba(${aR},${aG},${aB},0)`);
        ctx.fillStyle = preWash;
        ctx.fillRect(chamL + 10, wBotYSeat, chamW - 20, Math.max(8, lAsstTopY + lAsstH * 0.4 - wBotYSeat));

        // 3a. Opaque-Quartz Louver directly underneath Lower Quartz Window (JP6438330 / US12219670)
        const louverH = Math.max(4.6, Math.min(7.5, lAsstH * 0.23));
        const louverTopY = lAsstTopY + 0.8;
        const louverBotY = louverTopY + louverH;
        ctx.save();
        ctx.fillStyle = 'rgba(241, 245, 249, 0.78)';
        ctx.fillRect(chamL + 2, louverTopY, chamW - 4, louverH);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 0.85;
        ctx.strokeRect(chamL + 2, louverTopY, chamW - 4, louverH);
        // Full continuous vertical opaque-quartz louver vanes across chamber width
        const nVanes = 22;
        const vaneSpan = chamW - 12;
        for (let vk = 0; vk <= nVanes; vk++) {
          const vx = chamL + 6 + (vk / nVanes) * vaneSpan;
          ctx.fillStyle = '#cbd5e1';
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 0.75;
          ctx.fillRect(vx - 1.0, louverTopY + 0.4, 2.0, louverH - 0.8);
          ctx.strokeRect(vx - 1.0, louverTopY + 0.4, 2.0, louverH - 0.8);
        }
        ctx.restore();
        this.flaLouverMidY = 0.5 * (louverTopY + louverBotY);

        // 3b. 2-Tier Orthogonal Halogen Lamp Array (US12751237: Upper Tier circular tubes denser at edges + Lower Tier orthogonal bar)
        const reflBotH = Math.max(2.4, Math.min(3.4, lAsstH * 0.12));
        const reflTopY = lAsstBotY - reflBotH;
        const lampZoneTopY = louverBotY + 1.2;
        const lampZoneH = Math.max(8, reflTopY - lampZoneTopY);
        const tier1Cy = lampZoneTopY + lampZoneH * 0.36;
        const tier2Y = lampZoneTopY + lampZoneH * 0.74;
        const asstRad = Math.max(2.0, Math.min(3.4, lampZoneH * 0.22));

        // Lower orthogonal halogen lamp tube (Tier 2, running horizontally behind Tier 1)
        ctx.save();
        const t2H = Math.max(2.4, asstRad * 1.15);
        const t2Grad = ctx.createLinearGradient(0, tier2Y - t2H * 0.5, 0, tier2Y + t2H * 0.5);
        t2Grad.addColorStop(0.0, `rgba(${aR},${aG},${aB},0.55)`);
        t2Grad.addColorStop(0.5, `rgba(255, 251, 235, ${(0.55 + 0.35 * assistGlow).toFixed(3)})`);
        t2Grad.addColorStop(1.0, `rgba(${aR},${aG},${aB},0.55)`);
        ctx.fillStyle = t2Grad;
        ctx.strokeStyle = 'rgba(120, 53, 15, 0.55)';
        ctx.lineWidth = 0.65;
        ctx.fillRect(chamL + 8, tier2Y - t2H * 0.5, chamW - 16, t2H);
        ctx.strokeRect(chamL + 8, tier2Y - t2H * 0.5, chamW - 16, t2H);
        ctx.restore();

        // Upper Tier halogen lamp cross-sections (14 lamps, denser near peripheral edges per US12751237)
        const lampFracs = [-0.46, -0.41, -0.35, -0.28, -0.21, -0.13, -0.05, 0.05, 0.13, 0.21, 0.28, 0.35, 0.41, 0.46];
        for (const lf of lampFracs) {
          const ax = chamMidLocalX + lf * (chamW - 16);
          ctx.fillStyle = `rgba(${aR},${aG},${aB},0.94)`;
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.arc(ax, tier1Cy, asstRad, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = `rgba(255, 251, 235, ${(0.48 + 0.44 * assistGlow).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(ax, tier1Cy, asstRad * 0.44, 0, Math.PI * 2);
          ctx.fill();
        }

        // 3c. Bottom Gold/Mirror Reflector Plate inside Lower Halogen Chamber
        const gReflGrad = ctx.createLinearGradient(chamL, reflTopY, chamR, reflTopY);
        gReflGrad.addColorStop(0.0, '#b45309');
        gReflGrad.addColorStop(0.5, '#fde68a');
        gReflGrad.addColorStop(1.0, '#b45309');
        ctx.fillStyle = gReflGrad;
        ctx.fillRect(chamL + 1, reflTopY, chamW - 2, reflBotH);
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(chamL + 1, reflTopY);
        ctx.lineTo(chamR - 1, reflTopY);
        ctx.stroke();

        // 3d. Dual Lower-Oblique Upward-Sighting Radiation Pyrometers: Pyro 1 (220 -> slot 78, ~11 o'clock) &
        //     Pyro 2 (230 -> slot 73, ~5 o'clock) per US9390947B2 FIG. 4 — BOTH aiming obliquely UPWARD (斜上) at wafer backside!
        const pWallY = Math.min(lAsstTopY - 3.5, Math.max(wBotYSeat + 7.5, lAsstTopY - 6.0));
        const p1TargetX = chamMidLocalX - (wR - wL) * 0.20;
        const p2TargetX = chamMidLocalX + (wR - wL) * 0.20;
        const pTargetY = wBotYSeat + 0.5;

        // Pyro 2 (230 · ~5 o'clock, lower-right wall): external tilted optical housing outside chamR aiming obliquely UP-LEFT (↖ 斜上)
        const dxP2 = p2TargetX - chamR;
        const dyP2 = pTargetY - pWallY;
        const outAng2 = Math.atan2(dyP2, dxP2) + Math.PI;
        const housingLen = 14.0;
        const housingW = 7.0;
        ctx.save();
        ctx.setLineDash([2.8, 2.2]);
        ctx.strokeStyle = 'rgba(29, 78, 216, 0.82)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(chamR - 1.0, pWallY);
        ctx.lineTo(p2TargetX, pTargetY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#2563eb';
        ctx.beginPath();
        ctx.arc(p2TargetX, pTargetY, 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.translate(chamR, pWallY);
        ctx.rotate(outAng2);
        ctx.fillStyle = '#dbeafe';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.1;
        this.roundRect(ctx, 1.0, -housingW * 0.5, housingLen, housingW, 1.4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#7dd3fc';
        ctx.fillRect(-1.2, -2.2, 2.6, 4.4);
        ctx.strokeRect(-1.2, -2.2, 2.6, 4.4);
        ctx.fillStyle = '#1d4ed8';
        ctx.beginPath();
        ctx.arc(housingLen * 0.65, 0, 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Pyro 1 (220 · ~11 o'clock, projected rear-left lower wall): aiming obliquely UP-RIGHT (↗ 斜上) through Bump Plate slot 78!
        const p1PortX = chamL + 3.5;
        ctx.save();
        ctx.setLineDash([2.8, 2.2]);
        ctx.strokeStyle = 'rgba(29, 78, 216, 0.82)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(p1PortX, pWallY);
        ctx.lineTo(p1TargetX, pTargetY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#2563eb';
        ctx.beginPath();
        ctx.arc(p1TargetX, pTargetY, 1.7, 0, Math.PI * 2);
        ctx.fill();
        // Rear-projected oblique viewport port marker (◎) at lower-left (~11 o'clock, clear of 9 o'clock exhaust duct!)
        ctx.fillStyle = '#dbeafe';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(p1PortX, pWallY, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1d4ed8';
        ctx.beginPath();
        ctx.arc(p1PortX, pWallY, 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        this.flaPyro1Pos = { x: p1PortX, y: pWallY };
        this.flaPyro2Tip = {
          tipX: chamR + Math.cos(outAng2) * (housingLen + 4.0),
          tipY: pWallY + Math.sin(outAng2) * (housingLen + 4.0)
        };

        // 4. Lower Transparent Quartz Separator Window (jLowerQzBot .. jLowerQzTop)
        const lQzTopY = r.y + (s.ny - 1 - g.jLowerQzTop) * cellH;
        const lQzBotY = r.y + (s.ny - g.jLowerQzBot) * cellH;
        const lQzH = Math.max(3.5, lQzBotY - lQzTopY);
        ctx.fillStyle = '#e0f2fe';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 0.95;
        ctx.fillRect(chamL, lQzTopY, chamW, lQzH);
        ctx.strokeRect(chamL, lQzTopY, chamW, lQzH);
        this.flaLowerQzY = 0.5 * (lQzTopY + lQzBotY);

        // 5. FIXED Transparent Quartz Bump Plate (74/75) + Base Ring (71) + Coupling Portions (72) + Guide Pins (76) +
        //    8× Concentric Bumps (77, center smooth!) + 4× Through-Holes (79) per US9390947B2 FIG. 4!
        const sL = r.x + g.iSuscOutL * cellW;
        const sR = r.x + (g.iSuscOutR + 1) * cellW;
        const bumpTopY = Number.isFinite(g.jBumpTop) ? (r.y + (s.ny - 1 - g.jBumpTop) * cellH) : (wBotYSeat + 2.5);
        const sBotY = r.y + (s.ny - g.jSuscBot) * cellH;
        const bumpPlateH = Math.max(3.6, sBotY - bumpTopY);
        const prongSpanHalf = (wR - wL) * 0.30;
        const prongLx = chamMidLocalX - prongSpanHalf;
        const prongRx = chamMidLocalX + prongSpanHalf;
        const holeHalfW = 1.9; // Clearance through-holes (79) in fixed Bump Plate (74) for Lift Arm pins (12)

        ctx.save();
        // Two-tier Holder (7) per US9390947B2 FIG. 4:
        //   - Upper Tier: Flat transparent Quartz Bump Plate / Holding Plate (74/75)
        //   - Lower Tier: Wider horizontal annular Quartz Base Ring (71) below Bump Plate (74) with 360° rear arc
        //   - Vertical Coupling Portions (72) connecting Upper Bump Plate (74) down to Lower Annular Base Ring (71)
        const baseOutExt = 5.5;  // Base Ring (71) extends wider outside Bump Plate (74) per FIG. 4
        const baseInSpan = 9.0;  // Radial width of each side of the lower annular Base Ring (71) cross-section
        const baseRingTopY = Math.min(lQzTopY - 4.2, sBotY + 2.8);
        const baseRingH = 3.4;
        const baseRingBotY = Math.min(lQzTopY - 0.6, baseRingTopY + baseRingH);
        const brL0 = sL - baseOutExt;
        const brL1 = brL0 + baseInSpan;
        const brR1 = sR + baseOutExt;
        const brR0 = brR1 - baseInSpan;

        // Subtle dashed rear arc of the 360° Lower Annular Base Ring (71) connecting Left & Right ring sections!
        ctx.save();
        ctx.setLineDash([3.2, 2.4]);
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.55)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(brL1, baseRingTopY + 0.6);
        ctx.lineTo(brR0, baseRingTopY + 0.6);
        ctx.moveTo(brL1, baseRingBotY - 0.6);
        ctx.lineTo(brR0, baseRingBotY - 0.6);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // Lower Annular Base Ring (71) left & right horizontal quartz ring cross-sections + outer seat feet on Lower Quartz
        const brGrad = ctx.createLinearGradient(0, baseRingTopY, 0, baseRingBotY);
        brGrad.addColorStop(0.0, 'rgba(224, 242, 254, 0.90)');
        brGrad.addColorStop(0.5, 'rgba(248, 250, 252, 0.96)');
        brGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.85)');
        ctx.fillStyle = brGrad;
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 0.95;
        this.roundRect(ctx, brL0, baseRingTopY, baseInSpan, baseRingBotY - baseRingTopY, 0.9);
        ctx.fill();
        ctx.stroke();
        this.roundRect(ctx, brR0, baseRingTopY, baseInSpan, baseRingBotY - baseRingTopY, 0.9);
        ctx.fill();
        ctx.stroke();
        // Short outer seat pads under Base Ring (71) resting on Lower Quartz Window
        const footW = 2.6;
        if (lQzTopY - baseRingBotY > 0.8) {
          ctx.fillStyle = 'rgba(186, 230, 253, 0.88)';
          ctx.fillRect(brL0 + 0.6, baseRingBotY, footW, lQzTopY - baseRingBotY);
          ctx.strokeRect(brL0 + 0.6, baseRingBotY, footW, lQzTopY - baseRingBotY);
          ctx.fillRect(brR1 - footW - 0.6, baseRingBotY, footW, lQzTopY - baseRingBotY);
          ctx.strokeRect(brR1 - footW - 0.6, baseRingBotY, footW, lQzTopY - baseRingBotY);
        }

        // Coupling Portions (72) connecting Upper Bump Plate (74) outer edge down to Lower Annular Base Ring (71)
        const cplW = 3.0;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.92)';
        ctx.fillRect(sL - 1.2, sBotY - 0.4, cplW, Math.max(2.0, baseRingTopY - sBotY + 0.8));
        ctx.strokeRect(sL - 1.2, sBotY - 0.4, cplW, Math.max(2.0, baseRingTopY - sBotY + 0.8));
        ctx.fillRect(sR - cplW + 1.2, sBotY - 0.4, cplW, Math.max(2.0, baseRingTopY - sBotY + 0.8));
        ctx.strokeRect(sR - cplW + 1.2, sBotY - 0.4, cplW, Math.max(2.0, baseRingTopY - sBotY + 0.8));

        // Stationary high-purity Quartz Bump Plate (74/75) drawn in 3 clean segments leaving two vertical Through-Holes (79)
        const bpGrad = ctx.createLinearGradient(0, bumpTopY, 0, sBotY);
        bpGrad.addColorStop(0.0, 'rgba(224, 242, 254, 0.88)');
        bpGrad.addColorStop(0.5, 'rgba(248, 250, 252, 0.95)');
        bpGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.80)');
        for (const [segL, segR] of [
          [sL, prongLx - holeHalfW],
          [prongLx + holeHalfW, prongRx - holeHalfW],
          [prongRx + holeHalfW, sR]
        ]) {
          if (segR - segL <= 1.5) continue;
          ctx.fillStyle = bpGrad;
          this.roundRect(ctx, segL, bumpTopY, segR - segL, bumpPlateH, 1.0);
          ctx.fill();
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.0;
          ctx.stroke();
        }
        // Subtle dashed back-wall rim across each through-hole (79)
        ctx.save();
        ctx.setLineDash([1.6, 1.4]);
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.45)';
        ctx.lineWidth = 0.75;
        for (const hx of [prongLx, prongRx]) {
          ctx.beginPath();
          ctx.moveTo(hx - holeHalfW, bumpTopY + 0.4);
          ctx.lineTo(hx + holeHalfW, bumpTopY + 0.4);
          ctx.moveTo(hx - holeHalfW, sBotY - 0.4);
          ctx.lineTo(hx + holeHalfW, sBotY - 0.4);
          ctx.stroke();
        }
        ctx.restore();

        // Concentric-ring Support Bumps (77) ONLY near r ≈ 0.72 R_wafer (center of Bump Plate is completely flat & smooth per FIG. 4!)
        const bumpOffsets = [-0.41, -0.35, 0.35, 0.41];
        const bumpGapH = Math.max(1.8, bumpTopY - wBotYSeat);
        const bumpRadX = Math.max(1.6, Math.min(2.3, (wR - wL) / 72));
        for (const bFrac of bumpOffsets) {
          const bx = chamMidLocalX + bFrac * (wR - wL);
          ctx.beginPath();
          ctx.moveTo(bx - bumpRadX, bumpTopY + 0.3);
          ctx.quadraticCurveTo(bx, wBotYSeat - 0.4, bx + bumpRadX, bumpTopY + 0.3);
          ctx.closePath();
          ctx.fillStyle = '#f0f9ff';
          ctx.fill();
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.85;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(bx, bumpTopY - Math.min(bumpGapH * 0.75, 1.5), 0.7, 0, Math.PI * 2);
          ctx.fill();
        }

        // Outer Wafer-Edge Guide Pins (76) standing on Bump Plate (74) outer rim just outside wafer edges (wL, wR) per FIG. 4!
        const gpH = Math.max(4.0, (bumpTopY - wTopYSeat) + 1.8);
        const gpW = 2.0;
        for (const gx of [Math.max(sL + 2.0, wL - 2.6), Math.min(sR - 2.0, wR + 2.6)]) {
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.85;
          ctx.fillRect(gx - gpW * 0.5, bumpTopY - gpH, gpW, gpH + 0.4);
          ctx.strokeRect(gx - gpW * 0.5, bumpTopY - gpH, gpW, gpH + 0.4);
        }
        ctx.restore();
        this.flaBumpPlateBotY = sBotY;
        this.flaBumpPlateTopY = bumpTopY;
        this.flaBumpPlateR = sR;

        // 5a. 360° CLOSED METALLIC POROUS GAS RING seated directly ON TOP of Lower Quartz Window (lQzTopY),
        //     OUTSIDE the fixed Quartz Bump Plate, with top edge strictly FLUSH (齊平) with 780 µm wafer top surface!
        //     - Material: Metallic (brushed stainless/steel silver-gray, NOT floating!)
        //     - Base: Seated firmly on Lower Quartz Window top surface (grRingBotY = lQzTopY)
        //     - Top: Strictly FLUSH (齊平) with 780 µm wafer top surface (grRingTopY = wTopYSeat)
        //     - Structure (Type B): 360° closed metallic ring with horizontal porous orifice holes near wafer/Bump Plate elevation;
        //       TWO flush chamber-wall inlet ports (10 o'clock rear-left & 4 o'clock front-right, NO protruding pipes!)
        //       blow N2 directly onto the outer face of the metallic Gas Ring -> circumferential buffer -> horizontally through
        //       the ring's uniform holes across the wafer surface -> 9 o'clock Gate-Valve-side ATM exhaust!
        const grRingTopY = wTopYSeat; // Strictly flush (齊平) with wafer top surface!
        const grRingBotY = lQzTopY;   // Seated directly ON TOP of Lower Quartz Window (zero floating gap!)
        const grRingH = Math.max(10.0, grRingBotY - grRingTopY);
        const holeY1 = grRingTopY + Math.min(4.0, grRingH * 0.16);
        const holeY2 = Math.min(grRingBotY - 4.0, bumpTopY + (sBotY - bumpTopY) * 0.5);
        const grJetMidY = 0.5 * (holeY1 + holeY2);
        const sideGapL = Math.max(12, sL - chamL);
        const sideGapR = Math.max(12, chamR - sR);
        const grRingW = Math.max(5.0, Math.min(7.8, Math.min(sideGapL, sideGapR) * 0.28)); // Crisp metallic ring wall seated on Lower Quartz
        const grGapFromBump = Math.max(2.8, Math.min(5.2, Math.min(sideGapL, sideGapR) * 0.18));
        const grLeftX0 = Math.max(chamL + 6.5, sL - grGapFromBump - grRingW);
        const grRightX0 = Math.min(chamR - 6.5 - grRingW, sR + grGapFromBump);
        const cos30 = 0.8660254;
        const proj10X = chamMidLocalX - cos30 * (chamW * 0.5 - 3.0);
        const proj4X = chamMidLocalX + cos30 * (chamW * 0.5 - 3.0);

        ctx.save();
        // Subtle metallic rear arc of the 360° closed Gas Ring passing behind the Bump Plate at wafer-flush height
        ctx.setLineDash([3.5, 2.5]);
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.58)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(grLeftX0 + grRingW, grRingTopY + 0.8);
        ctx.lineTo(grRightX0, grRingTopY + 0.8);
        ctx.stroke();
        ctx.setLineDash([]);

        // Left & Right solid metallic cross-sections of the 360° closed porous Gas Ring (seated on Lower Quartz, flush with wafer top!)
        const drawMetallicPorousGasRing = (x0, isLeft) => {
          // Brushed metallic stainless-steel gradient body standing directly on Lower Quartz Window
          const mGrad = ctx.createLinearGradient(x0, grRingTopY, x0 + grRingW, grRingTopY);
          mGrad.addColorStop(0.0, '#94a3b8');
          mGrad.addColorStop(0.45, '#e2e8f0');
          mGrad.addColorStop(1.0, '#64748b');
          ctx.fillStyle = mGrad;
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 1.15;
          ctx.fillRect(x0, grRingTopY, grRingW, grRingH);
          ctx.strokeRect(x0, grRingTopY, grRingW, grRingH);

          // Uniform horizontal porous orifice passages drilled through the upper metallic ring wall (wafer/Bump Plate level)
          for (const hy of [holeY1, holeY2]) {
            ctx.fillStyle = '#e0f2fe';
            ctx.fillRect(x0 + 0.4, hy - 0.85, grRingW - 0.8, 1.7);
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 0.55;
            ctx.beginPath();
            ctx.moveTo(x0, hy - 0.85); ctx.lineTo(x0 + grRingW, hy - 0.85);
            ctx.moveTo(x0, hy + 0.85); ctx.lineTo(x0 + grRingW, hy + 0.85);
            ctx.stroke();
          }

          const dir = isLeft ? 1 : -1;
          const outerFaceX = isLeft ? x0 : (x0 + grRingW);
          const innerFaceX = isLeft ? (x0 + grRingW) : x0;
          // Flush chamber-wall jet arrow blowing straight onto the outer face of the metallic Gas Ring
          const wallStartX = isLeft ? (chamL + 1.5) : (chamR - 1.5);
          if (Math.abs(outerFaceX - wallStartX) >= 5.0) {
            this.drawFlowArrow(ctx, wallStartX, grJetMidY, outerFaceX - dir * 0.8, grJetMidY, '#0284c7', 1.2);
          }
          // Horizontal rectified gas jet emerging through the metallic Gas Ring holes sweeping across wafer surface
          this.drawFlowArrow(ctx, innerFaceX + dir * 0.8, holeY1, innerFaceX + dir * 13.0, holeY1 - 2.0, '#0284c7', 1.25);
        };
        drawMetallicPorousGasRing(grLeftX0, true);
        drawMetallicPorousGasRing(grRightX0, false);

        // Projected flush chamber-wall inlet ports (10 o'clock rear-left dashed ◎ & 4 o'clock front-right solid ◎, NO protruding pipes!)
        for (const pt of [
          { x: proj10X, isFront: false },
          { x: proj4X, isFront: true }
        ]) {
          ctx.save();
          if (!pt.isFront) ctx.setLineDash([2.0, 1.6]);
          ctx.fillStyle = pt.isFront ? '#ffffff' : 'rgba(224, 242, 254, 0.90)';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(pt.x, grJetMidY, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#0284c7';
          ctx.beginPath();
          ctx.arc(pt.x, grJetMidY, 1.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
        this.flaGasRingTopY = grRingTopY;
        this.flaGasRingBotY = grRingBotY;
        this.flaGasRingMidY = grJetMidY;
        this.flaGasRingLx = grLeftX0 + grRingW * 0.5;
        this.flaGasRingRx = grRightX0 + grRingW * 0.5;
        this.flaProj10X = proj10X;
        this.flaProj4X = proj4X;

        // 5b. 12 o'clock Twin Pivoting Lift Arms (11) + 4× Support Pins (12) + Drive Base (13) per US20230047855A1 FIG. 5!
        //     - Bump Plate stays 100% FIXED!
        //     - Process (縮回退避): Twin curved arms (11) swing OUTWARD clear of wafer center beneath fixed Bump Plate;
        //       4× Support Pins (12) stay retracted below Bump Plate so wafer rests purely on micro-bumps.
        //     - Transfer (旋入頂起晶圓): Twin curved arms (11) pivot INWARD to prongLx/prongRx beneath fixed Bump Plate and rise (▲),
        //       driving Support Pins (12) UP through Bump Plate clearance holes to lift the 780 µm wafer into the 9 o'clock Gate Valve!
        const gateTopPxF = r.y + (s.ny - 1 - g.jExhSideTop) * cellH;
        const gateBotPxF = r.y + (s.ny - g.jExhSideBot) * cellH;
        const targetWaferMidY = gateTopPxF + (gateBotPxF - gateTopPxF) * 0.45;
        const liftStrokePx = isArmUp ? Math.max(11.0, Math.min(wTopYSeat - uQzBotY - 12.0, (wBotYSeat - wH * 0.5) - targetWaferMidY)) : 0;
        const wBotY = wBotYSeat - liftStrokePx;
        const wTopY = wBotY - wH;
        const prongW = 8.4;
        const prongH = 3.1;
        const armParkY = Math.max(sBotY + 3.8, Math.min(lQzTopY - prongH - 1.4, sBotY + 6.0));
        const armUpY = Math.max(sBotY + 1.2, Math.min(armParkY - 2.2, sBotY + 1.6));
        const prongY = isArmUp ? armUpY : armParkY;
        const armLx = isArmUp ? prongLx : Math.max(sL + 6.0, prongLx - (wR - wL) * 0.12); // Pivots outward in Process!
        const armRx = isArmUp ? prongRx : Math.min(sR - 6.0, prongRx + (wR - wL) * 0.12);
        const pinTipY = isArmUp ? (wBotY + 0.2) : Math.max(sBotY + 2.2, prongY - 2.6); // Parked cleanly below Bump Plate with clearance gap!
        const pinW = 2.1;
        const rearStemBotY = Math.min(lQzTopY - 1.2, armParkY + prongH + 2.2);

        ctx.save();
        // Projected rear-wall (12 o'clock) Drive Base (13) & twin pivoting arm linkages behind cross-section plane (dashed)
        ctx.save();
        ctx.setLineDash([2.4, 1.9]);
        ctx.strokeStyle = isArmUp ? 'rgba(217, 119, 6, 0.85)' : 'rgba(71, 85, 105, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(chamMidLocalX - 4.0, rearStemBotY);
        ctx.lineTo(armLx, prongY + prongH * 0.5);
        ctx.moveTo(chamMidLocalX + 4.0, rearStemBotY);
        ctx.lineTo(armRx, prongY + prongH * 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = isArmUp ? 'rgba(254, 243, 199, 0.90)' : 'rgba(226, 232, 240, 0.85)';
        ctx.strokeStyle = isArmUp ? '#b45309' : '#475569';
        ctx.lineWidth = 0.85;
        ctx.fillRect(chamMidLocalX - 7.0, rearStemBotY - 2.4, 14.0, 3.0);
        ctx.strokeRect(chamMidLocalX - 7.0, rearStemBotY - 2.4, 14.0, 3.0);
        ctx.restore();

        // Cross-sectioned twin pivoting Lift Arms (11) ALWAYS below fixed Bump Plate + Support Pins (12) lifting wafer!
        for (const px of [armLx, armRx]) {
          // Vertical Support Pin (12) mounted on curved Lift Arm (11)
          const pH = Math.max(1.8, prongY - pinTipY);
          ctx.fillStyle = isArmUp ? '#fde68a' : '#bae6fd';
          ctx.strokeStyle = isArmUp ? '#b45309' : '#0369a1';
          ctx.lineWidth = 0.85;
          ctx.fillRect(px - pinW * 0.5, pinTipY, pinW, pH);
          ctx.strokeRect(px - pinW * 0.5, pinTipY, pinW, pH);
          ctx.beginPath();
          ctx.arc(px, pinTipY + 0.4, pinW * 0.52, Math.PI, 0, false);
          ctx.fill();
          ctx.stroke();

          // Horizontal Lift Arm (11) cross-section underneath stationary Bump Plate
          ctx.fillStyle = isArmUp ? '#f59e0b' : '#94a3b8';
          ctx.strokeStyle = isArmUp ? '#78350f' : '#1e293b';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, px - prongW * 0.5, prongY, prongW, prongH, 1.1);
          ctx.fill();
          ctx.stroke();
        }

        // Upward vertical lift arrows ▲ on the pins above fixed Bump Plate + Emerald Robot Transfer arrow from 9 o'clock Gate Valve
        if (isArmUp) {
          for (const ax of [prongLx + 5.2, prongRx + 5.2]) {
            const ayBot = bumpTopY - 1.5;
            const ayTop = wBotY + 2.2;
            if (ayBot - ayTop >= 5.0) {
              ctx.strokeStyle = '#d97706';
              ctx.lineWidth = 1.3;
              ctx.beginPath();
              ctx.moveTo(ax, ayBot);
              ctx.lineTo(ax, ayTop + 2.8);
              ctx.stroke();
              ctx.fillStyle = '#d97706';
              ctx.beginPath();
              ctx.moveTo(ax, ayTop);
              ctx.lineTo(ax - 2.2, ayTop + 3.8);
              ctx.lineTo(ax + 2.2, ayTop + 3.8);
              ctx.closePath();
              ctx.fill();
            }
          }

          // Robot blade slides horizontally through the Left 9 o'clock Gate Valve throat right UNDERNEATH the lifted wafer!
          const robY = Math.min(gateBotPxF - 3.0, Math.max(wBotY + 3.5, 0.5 * (wBotY + gateBotPxF)));
          const robX0 = chamL - 12.0;
          const robX1 = Math.min(chamL + chamW * 0.42, wL + 64);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(robX0 + 3, robY);
          ctx.lineTo(robX1 - 3, robY);
          ctx.stroke();
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 1.65;
          ctx.beginPath();
          ctx.moveTo(robX0 + 3, robY);
          ctx.lineTo(robX1 - 3, robY);
          ctx.stroke();
          ctx.fillStyle = '#059669';
          ctx.beginPath();
          ctx.moveTo(robX0, robY); ctx.lineTo(robX0 + 5.2, robY - 2.8); ctx.lineTo(robX0 + 5.2, robY + 2.8); ctx.closePath(); ctx.fill();
          ctx.beginPath();
          ctx.moveTo(robX1, robY); ctx.lineTo(robX1 - 5.2, robY - 2.8); ctx.lineTo(robX1 - 5.2, robY + 2.8); ctx.closePath(); ctx.fill();

          const robTxt = chamW >= 420 ? '⇄ Robot Blade 經 9點 Gate Valve 伸入晶圓下方取放' : '⇄ Robot 伸入取放';
          ctx.font = '700 6.5px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const rtw = ctx.measureText(robTxt).width + 6;
          const rth = 11.0;
          const rbx = Math.max(wL + 8, chamMidLocalX - rtw * 0.5);
          const rby = Math.max(uQzBotY + 3.0, wTopY - rth - 3.5);
          ctx.fillStyle = 'rgba(236, 253, 245, 0.96)';
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 0.85;
          this.roundRect(ctx, rbx, rby, rtw, rth, 2.0);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#047857';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(robTxt, rbx + rtw * 0.5, rby + rth * 0.5 + 0.3);
        }
        ctx.restore();
        this.flaLiftProngRx = armRx;
        this.flaLiftProngY = prongY;

        // 6. Stationary 780 µm 300 mm Silicon Wafer (resting on Quartz Bumps in Process, or lifted on Single-Side Lift Arm in Transfer!)
        const tempToRgb = (tC) => {
          const tn = Math.max(0, Math.min(1, (tC - 180) / 1080));
          if (tn < 0.45) {
            const k = tn / 0.45;
            return `rgb(${Math.round(118 + 115 * k)}, ${Math.round(88 + 52 * k)}, ${Math.round(98 - 54 * k)})`;
          }
          const k = (tn - 0.45) / 0.55;
          return `rgb(${Math.round(233 + 22 * k)}, ${Math.round(140 + 108 * k)}, ${Math.round(44 + 172 * k * k)})`;
        };
        const wGradV = ctx.createLinearGradient(wL, wTopY, wL, wBotY);
        wGradV.addColorStop(0.0, tempToRgb(tSurfNow));
        wGradV.addColorStop(0.38, tempToRgb(0.55 * tSurfNow + 0.45 * tBackNow));
        wGradV.addColorStop(1.0, tempToRgb(tBackNow));
        ctx.fillStyle = wGradV;
        ctx.fillRect(wL, wTopY, wR - wL, wH);
        ctx.strokeStyle = isArmUp ? '#b45309' : (flashI > 0.08 ? '#0284c7' : '#0f172a');
        ctx.lineWidth = flashI > 0.08 ? 1.35 : 1.05;
        ctx.strokeRect(wL, wTopY, wR - wL, wH);

        if (flashI > 0.05) {
          ctx.strokeStyle = `rgba(224, 242, 254, ${(0.88 * flashI).toFixed(3)})`;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(wL + 1, wTopY + 0.6);
          ctx.lineTo(wR - 1, wTopY + 0.6);
          ctx.stroke();
        }
        this.flaLiftArmRaised = isArmUp;

        // Crisp blue port lip at Left multi-hole Supply Inlet & violet port lip at Right ATM Exhaust
        const inTopPx = r.y + (s.ny - 1 - g.jInletTop) * cellH;
        const inBotPx = r.y + (s.ny - g.jInletBot) * cellH;
        const exhTopPx = r.y + (s.ny - 1 - g.jExhSideTop) * cellH;
        const exhBotPx = r.y + (s.ny - g.jExhSideBot) * cellH;
        ctx.fillStyle = '#0284c7';
        ctx.fillRect(xChamPx - 0.6, inTopPx, 2.8, Math.max(8, inBotPx - inTopPx));
        ctx.fillStyle = '#7c3aed';
        ctx.fillRect(r.x + r.w - 2.2, exhTopPx, 2.8, Math.max(8, exhBotPx - exhTopPx));

        // Subtle multi-hole supply orifice dots along left inner wall (US8229290B2)
        const nHoles = Math.max(4, Math.min(8, Math.round((inBotPx - inTopPx) / 5.5)));
        ctx.fillStyle = '#e0f2fe';
        for (let hk = 0; hk < nHoles; hk++) {
          const hy = inTopPx + ((hk + 0.5) / nHoles) * (inBotPx - inTopPx);
          ctx.beginPath();
          ctx.arc(xChamPx + 0.8, hy, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
        return;
      }

      if (g.isMattsonHelios) {
        // =========================================================================
        // MATTSON HELIOS® XP INTERNAL HARDWARE CAD:
        //   1. Upper & Lower Linear Halogen Lamp Banks + Cooled Reflectors (brightness driven by DTEC & T)
        //   2. Upper & Lower Thin Transparent Quartz Chamber Walls enclosing thin horizontal fluid channel
        //   3. Non-Contact HotShield™ Edge Guard Ring (left & right of wafer with visible micro-gap)
        //   4. Sharp Quartz Pins (delicate tapered quartz needles supporting rotating wafer — NOT AMAT 3 lift pins!)
        //   5. 300 mm Rotating Silicon Wafer (thermally shaded from HeliosThermalModel + animated rotation shimmer)
        //   6. Ripple™ Pyrometer dual optical sightlines (Wafer Pyro + Lamp Pyro — no fabricated wavelength/count!)
        // =========================================================================
        const hel = (s.metrics && s.metrics.helios) || (s.heliosThermalModel ? s.heliosThermalModel.getState() : null);
        const dtecTop = hel ? hel.dtecTopRatio : (s.params.dtecTopRatio !== undefined ? s.params.dtecTopRatio : 0.50);
        const dtecBot = 1.0 - dtecTop;
        const pwrNorm = hel ? Math.max(0.05, Math.min(1.0, hel.totalPowerPct / 85.0)) : Math.max(0.08, tempNorm);
        const topGlow = Math.max(0.06, Math.min(1.0, pwrNorm * (0.45 + 1.10 * dtecTop)));
        const botGlow = Math.max(0.06, Math.min(1.0, pwrNorm * (0.45 + 1.10 * dtecBot)));

        const lampRgb = (glow) => [
          Math.round(150 + 105 * Math.pow(glow, 0.55)),
          Math.round(62 + 165 * Math.pow(glow, 1.10)),
          Math.round(24 + 86 * Math.pow(glow, 1.85))
        ];

        const chamL = xChamPx;
        const chamR = r.x + r.w;
        const chamW = chamR - chamL;

        // 1. Upper (18) & Lower (19) Linear Halogen Lamp Banks + Cooled Reflector Cavities
        // 依實機與 WO2009109896A1 FIG. 1 確認（與 topRenderer.js 100% 幾何一致）：
        //   - 上燈 (18) 與下燈 (19) 皆為單層、同方向平行排列的線性鹵素燈管
        //   - 上視圖沿上下（深度 z 軸）方向平行延伸 → 剖面圖上下皆呈現單排等距圓形燈管端面
        const uLampTopY = r.y;
        const uLampBotY = r.y + (s.ny - g.jUpperLampBot) * cellH;
        const uLampH = Math.max(10, uLampBotY - uLampTopY);

        const lLampTopY = r.y + (s.ny - 1 - g.jLowerLampTop) * cellH;
        const lLampBotY = r.y + r.h;
        const lLampH = Math.max(10, lLampBotY - lLampTopY);

        const lowerGrid = this.heliosLowerLampGrid || {
          nTubes: 16,
          padX: 10,
          spanW: Math.max(40, chamW - 20),
          stepX: Math.max(40, chamW - 20) / 16,
          gapIdx: 10
        };
        const sharedLampH = Math.min(uLampH, lLampH);
        const sharedTubeRad = Math.max(2.6, Math.min(4.8, Math.min(lowerGrid.stepX * 0.28, sharedLampH * 0.28)));
        let lowerTubeCy = lLampTopY + lLampH * 0.54;
        let lowerTubeRad = sharedTubeRad;

        const drawLinearLampBank = (yTop, bankH, glow, isUpper) => {
          const [gR, gG, gB] = lampRgb(glow);
          // Gold-plated cooled reflector backing
          const refGrad = ctx.createLinearGradient(chamL, yTop, chamL, yTop + bankH);
          if (isUpper) {
            refGrad.addColorStop(0, '#cbd5e1');
            refGrad.addColorStop(0.55, '#fef3c7');
            refGrad.addColorStop(1, '#e2e8f0');
          } else {
            refGrad.addColorStop(0, '#e2e8f0');
            refGrad.addColorStop(0.45, '#fef3c7');
            refGrad.addColorStop(1, '#cbd5e1');
          }
          ctx.fillStyle = refGrad;
          ctx.fillRect(chamL, yTop, chamW, bankH);
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1.0;
          ctx.strokeRect(chamL, yTop, chamW, bankH);

          // Radiative glow wash directed toward thin quartz chamber
          const gY0 = isUpper ? (yTop + bankH * 0.45) : (yTop + bankH * 0.55);
          const gY1 = isUpper ? (yTop + bankH + 14) : (yTop - 14);
          const wash = ctx.createLinearGradient(chamL, gY0, chamL, gY1);
          wash.addColorStop(0, `rgba(${gR},${gG},${gB},${0.18 + 0.34 * glow})`);
          wash.addColorStop(1, `rgba(${gR},${gG},${gB},0)`);
          ctx.fillStyle = wash;
          ctx.fillRect(chamL + 6, Math.min(gY0, gY1), chamW - 12, Math.abs(gY1 - gY0));

          // 上排 (18) 與下排 (19) 皆為單層同方向平行線性鹵素燈管端面（等大、等距圓形截面＋發光鎢絲＋反射弧）
          const nTubes = lowerGrid.nTubes;
          const padX = lowerGrid.padX;
          const stepX = lowerGrid.stepX;
          const tubeCy = isUpper ? (yTop + bankH * 0.46) : (yTop + bankH * 0.54);
          const tubeRad = sharedTubeRad;
          if (!isUpper) {
            lowerTubeCy = tubeCy;
            lowerTubeRad = tubeRad;
          }

          for (let k = 0; k < nTubes; k++) {
            const tx = chamL + padX + (k + 0.5) * stepX;
            // Subtle parabolic cooled reflector facet behind each linear halogen tube (above upper lamps / below lower lamps)
            ctx.strokeStyle = 'rgba(180, 83, 9, 0.45)';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            if (isUpper) {
              ctx.arc(tx, tubeCy, tubeRad + 2.2, Math.PI * 1.12, Math.PI * 1.88, false);
            } else {
              ctx.arc(tx, tubeCy, tubeRad + 2.2, Math.PI * 0.12, Math.PI * 0.88, false);
            }
            ctx.stroke();

            // Quartz halogen tube envelope + glowing tungsten filament core
            ctx.fillStyle = `rgba(${gR},${gG},${gB},0.92)`;
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.arc(tx, tubeCy, tubeRad, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = `rgba(255, 251, 235, ${0.55 + 0.45 * glow})`;
            ctx.beginPath();
            ctx.arc(tx, tubeCy, tubeRad * 0.46, 0, Math.PI * 2);
            ctx.fill();
          }
        };

        drawLinearLampBank(uLampTopY, uLampH, topGlow, true);
        drawLinearLampBank(lLampTopY, lLampH, botGlow, false);

        // 2. Upper (6) & Lower (7) Thin Transparent Quartz Chamber Walls
        //    Lower Quartz Wall (7) is continuous and sealed; a non-penetrating blind pocket holds the central bearing
        const bearL = Number.isFinite(g.iBearL) ? (r.x + g.iBearL * cellW) : this.physToCanvas(g.xCenter - 0.014, 0).cx;
        const bearR = Number.isFinite(g.iBearR) ? (r.x + (g.iBearR + 1) * cellW) : this.physToCanvas(g.xCenter + 0.014, 0).cx;

        const drawQuartzWallSeg = (x0, x1, qyTop, qH) => {
          const segW = x1 - x0;
          if (segW < 2) return;
          const qGrad = ctx.createLinearGradient(x0, qyTop, x0, qyTop + qH);
          qGrad.addColorStop(0, '#bae6fd');
          qGrad.addColorStop(0.5, '#f0f9ff');
          qGrad.addColorStop(1, '#93c5fd');
          ctx.fillStyle = qGrad;
          ctx.fillRect(x0, qyTop, segW, qH);
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.05;
          ctx.strokeRect(x0, qyTop, segW, qH);

          ctx.save();
          ctx.strokeStyle = 'rgba(2, 132, 199, 0.34)';
          ctx.lineWidth = 0.75;
          for (let gx = x0 + 10; gx < x1 - 8; gx += 26) {
            ctx.beginPath();
            ctx.moveTo(gx, qyTop + qH - 1);
            ctx.lineTo(gx + 5, qyTop + 1);
            ctx.stroke();
          }
          ctx.restore();
        };

        const drawQuartzWall = (jBot, jTop, hasCenterOpening) => {
          const qyTop = r.y + (s.ny - 1 - jTop) * cellH;
          const qyBot = r.y + (s.ny - jBot) * cellH;
          const qH = Math.max(4, qyBot - qyTop);
          if (hasCenterOpening) {
            drawQuartzWallSeg(chamL, bearL, qyTop, qH);
            drawQuartzWallSeg(bearR, chamR, qyTop, qH);
          } else {
            drawQuartzWallSeg(chamL, chamR, qyTop, qH);
          }
          return { qyTop, qyBot, qH };
        };

        const uQzRect = drawQuartzWall(g.jUpperQzBot, g.jUpperQzTop, false);
        const lQzRect = drawQuartzWall(g.jLowerQzBot, g.jLowerQzTop, false);

        // 2a. Upper TGF Assembly (WO2009109896A1 Fig. 1, 2, 3, 6 — Parts 24 / 36 / 38 / 40):
        //     Stack top -> bottom:
        //       Upper Quartz Wall (6)
        //       -> Upper Plenum (enclosed by Collar Ring 38 left & right quartz sidewalls)
        //       -> Porous Quartz Distribution Plate / Liner Plate (36): central porous array (42/44) + solid outer rim (46)
        //       -> Bent & flattened TGF Tube (40): circular tube (50) -> two ~150° upward bends (52) ->
        //          trapezoidal transition to wide-flat rectangular outlet (54) entering Collar Ring notch into upper plenum!
        const linerL = Number.isFinite(g.iLinerL) ? (r.x + g.iLinerL * cellW) : this.physToCanvas(g.xCenter - 0.178, 0).cx;
        const linerR = Number.isFinite(g.iLinerR) ? (r.x + (g.iLinerR + 1) * cellW) : this.physToCanvas(g.xCenter + 0.178, 0).cx;
        const porousL = Number.isFinite(g.iPorousL) ? (r.x + g.iPorousL * cellW) : this.physToCanvas(g.xCenter - 0.146, 0).cx;
        const porousR = Number.isFinite(g.iPorousR) ? (r.x + (g.iPorousR + 1) * cellW) : this.physToCanvas(g.xCenter + 0.146, 0).cx;
        const collarL0 = Number.isFinite(g.iCollarL0) ? (r.x + g.iCollarL0 * cellW) : this.physToCanvas(g.xCenter - 0.174, 0).cx;
        const collarL1 = Number.isFinite(g.iCollarL1) ? (r.x + (g.iCollarL1 + 1) * cellW) : this.physToCanvas(g.xCenter - 0.166, 0).cx;
        const collarR0 = Number.isFinite(g.iCollarR0) ? (r.x + g.iCollarR0 * cellW) : this.physToCanvas(g.xCenter + 0.166, 0).cx;
        const collarR1 = Number.isFinite(g.iCollarR1) ? (r.x + (g.iCollarR1 + 1) * cellW) : this.physToCanvas(g.xCenter + 0.174, 0).cx;

        const linerTopY = Number.isFinite(g.jLinerTop) ? (r.y + (s.ny - 1 - g.jLinerTop) * cellH) : (uQzRect.qyBot + 11);
        const linerBotY = Number.isFinite(g.jLinerBot) ? (r.y + (s.ny - g.jLinerBot) * cellH) : (linerTopY + 5);
        const linerH = Math.max(4.0, linerBotY - linerTopY);
        const plenTopY = uQzRect.qyBot;
        const plenH = Math.max(5.0, linerTopY - plenTopY);

        ctx.save();
        // Subtle plenum gas tint inside Upper Plenum (between Upper Quartz Wall 6 & Liner Plate 36, inside Collar Ring 38)
        ctx.fillStyle = 'rgba(186, 230, 253, 0.18)';
        ctx.fillRect(collarL1, plenTopY, Math.max(4, collarR0 - collarL1), plenH);

        // Open-Ring Collar Ring (38) left & right short vertical quartz sidewalls connecting Liner Plate (36) to Upper Quartz Wall (6)
        const drawCollarWall = (cx0, cx1) => {
          const cwWall = Math.max(4.0, cx1 - cx0);
          const cg = ctx.createLinearGradient(cx0, plenTopY, cx0 + cwWall, plenTopY);
          cg.addColorStop(0.0, 'rgba(147, 197, 253, 0.85)');
          cg.addColorStop(0.5, 'rgba(240, 249, 255, 0.94)');
          cg.addColorStop(1.0, 'rgba(96, 165, 250, 0.85)');
          ctx.fillStyle = cg;
          ctx.fillRect(cx0, plenTopY, cwWall, plenH);
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 1.05;
          ctx.strokeRect(cx0, plenTopY, cwWall, plenH);
        };
        drawCollarWall(collarL0, collarL1);
        drawCollarWall(collarR0, collarR1);

        // Porous Quartz Distribution Plate / Liner Plate (36):
        //   - Solid outer rim (46): left (linerL..porousL) & right (porousR..linerR) — solid translucent quartz, ZERO holes
        const drawSolidRim = (rx0, rx1) => {
          const rw = Math.max(3, rx1 - rx0);
          const rg = ctx.createLinearGradient(0, linerTopY, 0, linerTopY + linerH);
          rg.addColorStop(0.0, 'rgba(196, 181, 253, 0.84)');
          rg.addColorStop(0.5, 'rgba(237, 233, 254, 0.94)');
          rg.addColorStop(1.0, 'rgba(167, 139, 250, 0.84)');
          ctx.fillStyle = rg;
          ctx.fillRect(rx0, linerTopY, rw, linerH);
          ctx.strokeStyle = '#5b21b6';
          ctx.lineWidth = 1.0;
          ctx.strokeRect(rx0, linerTopY, rw, linerH);
        };
        drawSolidRim(linerL, porousL);
        drawSolidRim(porousR, linerR);

        //   - Central porous array (42/44): porousL..porousR with crisp regular vertical pores + downward blue arrows
        const pGrad = ctx.createLinearGradient(0, linerTopY, 0, linerTopY + linerH);
        pGrad.addColorStop(0.0, 'rgba(221, 214, 254, 0.72)');
        pGrad.addColorStop(0.5, 'rgba(245, 243, 255, 0.86)');
        pGrad.addColorStop(1.0, 'rgba(196, 181, 253, 0.72)');
        ctx.fillStyle = pGrad;
        ctx.fillRect(porousL, linerTopY, Math.max(6, porousR - porousL), linerH);
        ctx.strokeStyle = '#6d28d9';
        ctx.lineWidth = 0.95;
        ctx.strokeRect(porousL, linerTopY, Math.max(6, porousR - porousL), linerH);

        // Render exact porous hole slots (42/44) + fine blue downward flow arrows (14 evenly distributed across porous zone)
        const linerHoleXs = Array.isArray(g.linerHoleXMm) && g.linerHoleXMm.length > 0
          ? g.linerHoleXMm.map((mm) => this.physToCanvas(g.xCenter + mm * 1e-3, 0).cx)
          : (g.tgfPorousHoles || []).map(([i0, i1]) => this.physToCanvas(0.5 * (i0 + i1 + 1) * s.dx, 0).cx);
        for (const hx of linerHoleXs) {
          if (hx < porousL + 2 || hx > porousR - 2) continue;
          // Open vertical pore slot through Porous Quartz Distribution Plate (36)
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(hx - 1.1, linerTopY - 0.3, 2.2, linerH + 0.6);
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(hx - 1.1, linerTopY);
          ctx.lineTo(hx - 1.1, linerTopY + linerH);
          ctx.moveTo(hx + 1.1, linerTopY);
          ctx.lineTo(hx + 1.1, linerTopY + linerH);
          ctx.stroke();
          // Fine blue downward arrow beneath each pore blowing uniformly onto wafer
          this.drawFlowArrow(ctx, hx, linerTopY + linerH + 0.8, hx, linerTopY + linerH + 9.2, '#0284c7', 1.0);
        }

        // 2b. Bent & Flattened TGF Inlet Tube (40, WO2009109896A1 Fig. 6a side view):
        //     Right wall round tube (50) -> two ~150° upward bends (52) -> trapezoidal flattened outlet (54) into upper plenum.
        const tgfEntryCy = linerBotY + Math.max(11.0, (this.heliosWaferTopY ? (this.heliosWaferTopY - linerBotY) * 0.42 : 14));
        const plenMidY = plenTopY + plenH * 0.50;
        const rRound = 5.4;
        const rFlat = Math.max(1.6, Math.min(2.4, plenH * 0.28));
        const xWallIn = chamR - 1.0;
        const span = Math.max(28, xWallIn - collarR1);
        const xBend1 = xWallIn - span * 0.42;
        const xBend2 = collarR1 + Math.max(6, span * 0.16);
        const xTransEnd = collarR0 - 8.0;

        const tubeTop = [
          [xWallIn, tgfEntryCy - rRound],
          [xBend1, tgfEntryCy - rRound],
          [xBend2, plenMidY - rRound * 0.72],
          [collarR1 + 1.5, plenMidY - rFlat - 0.6],
          [xTransEnd, plenMidY - rFlat]
        ];
        const tubeBot = [
          [xTransEnd, plenMidY + rFlat],
          [collarR1 + 1.5, plenMidY + rFlat + 0.6],
          [xBend2 + 1.0, plenMidY + rRound * 0.72],
          [xBend1 + 1.2, tgfEntryCy + rRound],
          [xWallIn, tgfEntryCy + rRound]
        ];
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(tubeTop[0][0], tubeTop[0][1]);
        for (let k = 1; k < tubeTop.length; k++) ctx.lineTo(tubeTop[k][0], tubeTop[k][1]);
        for (let k = 0; k < tubeBot.length; k++) ctx.lineTo(tubeBot[k][0], tubeBot[k][1]);
        ctx.closePath();
        const tgfTubeGrad = ctx.createLinearGradient(0, plenTopY - 2, 0, tgfEntryCy + rRound + 2);
        tgfTubeGrad.addColorStop(0.0, 'rgba(240, 249, 255, 0.96)');
        tgfTubeGrad.addColorStop(0.45, 'rgba(186, 230, 253, 0.94)');
        tgfTubeGrad.addColorStop(1.0, 'rgba(56, 189, 248, 0.90)');
        ctx.fillStyle = tgfTubeGrad;
        ctx.fill();
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.7;
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Inner quartz wall lines so the tube reads as a hollow quartz pipe
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(xWallIn - 1.0, tgfEntryCy - rRound * 0.38);
        ctx.lineTo(xBend1 - 0.4, tgfEntryCy - rRound * 0.38);
        ctx.lineTo(xBend2, plenMidY - rRound * 0.22);
        ctx.lineTo(xTransEnd + 1.2, plenMidY - rFlat * 0.15);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(3, 105, 161, 0.55)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(xWallIn - 1.0, tgfEntryCy + rRound * 0.42);
        ctx.lineTo(xBend1 + 0.6, tgfEntryCy + rRound * 0.42);
        ctx.lineTo(xBend2 + 0.6, plenMidY + rRound * 0.28);
        ctx.lineTo(xTransEnd + 1.2, plenMidY + rFlat * 0.25);
        ctx.stroke();

        // Round-tube end ellipse at the right wall (50)
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.3;
        ctx.fillStyle = 'rgba(224, 242, 254, 0.95)';
        ctx.beginPath();
        ctx.ellipse(xWallIn, tgfEntryCy, 2.1, rRound, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Bend knuckles (52) marking the two ~150° bends
        ctx.fillStyle = '#e0f2fe';
        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 1.15;
        for (const [kx, ky] of [[xBend1, tgfEntryCy], [xBend2, plenMidY]]) {
          ctx.beginPath();
          ctx.arc(kx, ky, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Flattened rectangular outlet face (54) inside the upper plenum
        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(xTransEnd, plenMidY - rFlat - 0.4);
        ctx.lineTo(xTransEnd, plenMidY + rFlat + 0.4);
        ctx.stroke();
        this.drawFlowArrow(ctx, xTransEnd - 2.0, plenMidY, Math.max(collarL1 + 16, xTransEnd - 26), plenMidY, '#0369a1', 1.25);
        ctx.restore();

        // 2c. Right-Side Multi-Zone Porous Quartz Main Gas Inlet Plate (26 / 60 / 61) inside right chamber wall
        const sideInTopY = this.heliosInletTopY || (linerTopY + linerH + 4);
        const sideInBotY = this.heliosInletBotY || (lQzRect.qyTop - 4);
        const sidePlateW = 5.5;
        const sidePlateX = chamR - sidePlateW;
        ctx.save();
        const spGrad = ctx.createLinearGradient(sidePlateX, sideInTopY, chamR, sideInTopY);
        spGrad.addColorStop(0.0, 'rgba(186, 230, 253, 0.78)');
        spGrad.addColorStop(0.5, 'rgba(240, 249, 255, 0.88)');
        spGrad.addColorStop(1.0, 'rgba(147, 197, 253, 0.80)');
        ctx.fillStyle = spGrad;
        ctx.fillRect(sidePlateX, sideInTopY, sidePlateW, Math.max(12, sideInBotY - sideInTopY));
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 0.95;
        ctx.strokeRect(sidePlateX, sideInTopY, sidePlateW, Math.max(12, sideInBotY - sideInTopY));

        // Zone dividers & porous dots along the 3 vertical zones (66 / 67 / 68)
        const inZonesDraw = Array.isArray(g.heliosInletZones) ? g.heliosInletZones : [];
        for (let zk = 0; zk < inZonesDraw.length; zk++) {
          const zDef = inZonesDraw[zk];
          const zt = this.physToCanvas(s.W, (zDef.jTop + 1) * s.dy).cy;
          const zb = this.physToCanvas(s.W, zDef.jBot * s.dy).cy;
          if (zk > 0) {
            ctx.strokeStyle = '#1e3a8a';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(sidePlateX, zt - 1.0);
            ctx.lineTo(chamR, zt - 1.0);
            ctx.stroke();
          }
          const nDots = Math.max(2, Math.min(6, Math.round((zb - zt) / 4.2)));
          ctx.fillStyle = '#0369a1';
          for (let dk = 0; dk < nDots; dk++) {
            const dyDot = zt + ((dk + 0.5) / nDots) * (zb - zt);
            ctx.beginPath();
            ctx.arc(sidePlateX + sidePlateW * 0.5, dyDot, 0.95, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
        ctx.restore(); // close Upper Plenum / Collar Ring (38) / Liner Plate (36) / TGF Tube (40) save

        this.heliosLinerL = linerL;
        this.heliosLinerR = linerR;
        this.heliosLinerTopY = linerTopY;
        this.heliosLinerBotY = linerTopY + linerH;
        this.heliosCollarL0 = collarL0;
        this.heliosCollarR0 = collarR0;
        this.heliosCollarR1 = collarR1;
        this.heliosPlenMidY = plenMidY;
        this.heliosTgfBendX = xBend1;
        this.heliosTgfEntryCy = tgfEntryCy;
        this.heliosSidePlateX = sidePlateX;

        // 3. Lower Central Bearing Rotating Support Assembly (Parts 7 / 32 / 22 / 29 / 30):
        //    Lower Quartz Wall (7) upper-surface blind pocket -> Central Cage / Ball Bearing -> Ø~10 mm short shaft (32)
        //    -> Transparent Rotating Quartz Wafer Tray (22) -> 3× Sharp 10° Quartz Wafer Pins (PN 58500053 / 29/30) -> 780 µm Wafer (2)
        //    The underside of Lower Quartz Wall (7) remains continuous, flat and airtight.
        const wBotY = r.y + (s.ny - g.jWaferBot) * cellH;
        // Exact physical 780 µm (0.78 mm) 300 mm silicon wafer thickness proportion on Mattson Helios® XP (v100)
        const physWaferHH = (((s.getChamber().waferThickMm || 0.78) * 1e-3) / Math.max(1e-6, s.H)) * r.h;
        const wH = Math.max(2.3, physWaferHH);
        const wTopY = wBotY - wH;
        const wL = r.x + g.iWaferL * cellW;
        const wR = r.x + (g.iWaferR + 1) * cellW;

        const trayRadM = ((g.geomMm && g.geomMm.heliosTrayRadiusMm) || 162.0) * 1e-3;
        const trayL = Number.isFinite(g.iTrayL) ? (r.x + g.iTrayL * cellW) : this.physToCanvas(g.xCenter - trayRadM, 0).cx;
        const trayR = Number.isFinite(g.iTrayR) ? (r.x + (g.iTrayR + 1) * cellW) : this.physToCanvas(g.xCenter + trayRadM, 0).cx;
        const trayTopY = Number.isFinite(g.jTrayTop) ? (r.y + (s.ny - 1 - g.jTrayTop) * cellH) : (wBotY + Math.max(10, (lQzRect.qyTop - wBotY) * 0.44));
        const trayBotY = Number.isFinite(g.jTrayBot) ? (r.y + (s.ny - g.jTrayBot) * cellH) : (trayTopY + 6.0);
        const trayH = Math.max(4.5, trayBotY - trayTopY);

        // 3a. Non-penetrating blind bearing pocket on the upper surface of Lower Quartz Wall (7)
        const shaftCx = this.physToCanvas(g.xCenter, 0).cx;
        const rawShaftW = (Number.isFinite(g.iShaftL) && Number.isFinite(g.iShaftR))
          ? ((g.iShaftR - g.iShaftL + 1) * cellW)
          : Math.max(5.5, (10.0e-3 / s.W) * r.w);
        const shaftW = Math.max(5.4, Math.min(10.5, rawShaftW));
        const shaftL = shaftCx - shaftW * 0.5;
        const shaftR = shaftCx + shaftW * 0.5;
        const shaftTopY = trayTopY + trayH - 0.5;

        const qTop = lQzRect.qyTop;
        const qBottom = qTop + lQzRect.qH;
        const pocketBotY = qTop + lQzRect.qH * 0.58; // leave the lower portion of the quartz solid
        const trayClearance = Math.max(0, qTop - shaftTopY);
        const seatTopY = qTop - Math.min(5.0, trayClearance * 0.38);
        const seatHalfW = shaftW * 0.5 + 8.2;
        const pocketHalfW = shaftW * 0.5 + 5.6;
        const seatL = shaftCx - seatHalfW;
        const seatR = shaftCx + seatHalfW;
        const pocketL = shaftCx - pocketHalfW;
        const pocketR = shaftCx + pocketHalfW;
        const shaftBotY = pocketBotY - 1.0;
        const bearCy = 0.5 * (seatTopY + pocketBotY);

        ctx.save();
        ctx.setLineDash([]);
        // Integrated quartz bearing seat: raised side lips above the wall, recess only into its upper thickness
        ctx.beginPath();
        ctx.moveTo(seatL, qTop);
        ctx.lineTo(seatL, seatTopY);
        ctx.lineTo(pocketL, seatTopY);
        ctx.lineTo(pocketL, pocketBotY);
        ctx.lineTo(pocketR, pocketBotY);
        ctx.lineTo(pocketR, seatTopY);
        ctx.lineTo(seatR, seatTopY);
        ctx.lineTo(seatR, qTop);
        ctx.closePath();
        ctx.fillStyle = '#bae6fd';
        ctx.fill();
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        // Dark blind cavity makes the closed bottom of the recess clearly visible
        ctx.fillStyle = '#334155';
        ctx.fillRect(pocketL, seatTopY, pocketR - pocketL, pocketBotY - seatTopY);

        // 3b. Cage / Ball bearing inside the blind pocket, on both sides of the short shaft
        const cageTopY = seatTopY + 0.8;
        const cageBotY = pocketBotY - 0.6;
        const cageH = Math.max(2, cageBotY - cageTopY);
        const cageCy = 0.5 * (cageTopY + cageBotY);
        for (const side of [-1, 1]) {
          const bx0 = side < 0 ? pocketL + 0.4 : shaftR;
          const bx1 = side < 0 ? shaftL : pocketR - 0.4;
          const bw = bx1 - bx0;
          const bcx = 0.5 * (bx0 + bx1);
          const cageGrad = ctx.createLinearGradient(0, cageTopY, 0, cageBotY);
          cageGrad.addColorStop(0.0, '#e2e8f0');
          cageGrad.addColorStop(0.5, '#94a3b8');
          cageGrad.addColorStop(1.0, '#64748b');
          ctx.fillStyle = cageGrad;
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 0.65;
          this.roundRect(ctx, bx0, cageTopY, bw, cageH, 1.0);
          ctx.fill();
          ctx.stroke();

          const cBallR = Math.max(1.0, Math.min(2.3, bw * 0.43, cageH * 0.43));
          const ballGrad = ctx.createRadialGradient(bcx - cBallR * 0.32, cageCy - cBallR * 0.32, cBallR * 0.1, bcx, cageCy, cBallR);
          ballGrad.addColorStop(0.0, '#ffffff');
          ballGrad.addColorStop(0.4, '#e0f2fe');
          ballGrad.addColorStop(0.8, '#7dd3fc');
          ballGrad.addColorStop(1.0, '#0369a1');
          ctx.fillStyle = ballGrad;
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.arc(bcx, cageCy, cBallR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Short central shaft (32, Ø~10 mm), ending inside the blind pocket
        const shaftGrad = ctx.createLinearGradient(shaftL, shaftTopY, shaftR, shaftTopY);
        shaftGrad.addColorStop(0.0, '#93c5fd');
        shaftGrad.addColorStop(0.35, '#f0f9ff');
        shaftGrad.addColorStop(0.75, '#bae6fd');
        shaftGrad.addColorStop(1.0, '#0284c7');
        ctx.fillStyle = shaftGrad;
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 0.95;
        ctx.fillRect(shaftL, shaftTopY, shaftW, Math.max(1, shaftBotY - shaftTopY));
        ctx.strokeRect(shaftL, shaftTopY, shaftW, Math.max(1, shaftBotY - shaftTopY));

        // Central hub fillet joining the short shaft to the underside of Wafer Tray (22)
        const filletH = Math.min(4.2, trayClearance * 0.4);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.90)';
        ctx.beginPath();
        ctx.moveTo(shaftL - 3.5, shaftTopY);
        ctx.lineTo(shaftR + 3.5, shaftTopY);
        ctx.lineTo(shaftR, shaftTopY + filletH);
        ctx.lineTo(shaftL, shaftTopY + filletH);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        const isHeliosRingTilted = !!(s.ringTiltRaised || (s.params && s.params.liftPinsRaised));

        if (!isHeliosRingTilted && s.params.rpm > 0.5) {
          const sOff = Math.sin(this.rotPhase) * (shaftW * 0.30);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(shaftCx + sOff, shaftTopY + Math.min(3, filletH));
          ctx.lineTo(shaftCx + sOff, shaftBotY - 1.0);
          ctx.stroke();
        }

        // Closed U-shaped pocket boundary and continuous sealed underside of Lower Quartz Wall (7)
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(pocketL, seatTopY);
        ctx.lineTo(pocketL, pocketBotY);
        ctx.lineTo(pocketR, pocketBotY);
        ctx.lineTo(pocketR, seatTopY);
        ctx.stroke();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(chamL, qBottom);
        ctx.lineTo(chamR, qBottom);
        ctx.stroke();
        ctx.restore();

        // 3c. Semi-Transparent Rotating Quartz Wafer Tray (22, synchronous 90 RPM; transparent to RIPPLE™ pyrometry)
        ctx.save();
        const trayGrad = ctx.createLinearGradient(0, trayTopY, 0, trayTopY + trayH);
        trayGrad.addColorStop(0.0, 'rgba(186, 230, 253, 0.62)');
        trayGrad.addColorStop(0.45, 'rgba(240, 249, 255, 0.72)');
        trayGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.58)');
        ctx.fillStyle = trayGrad;
        this.roundRect(ctx, trayL, trayTopY, trayR - trayL, trayH, 1.6);
        ctx.fill();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.05;
        ctx.stroke();

        // Subtle glass top highlight & synchronous rotation shimmer cues on Wafer Tray (22)
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.76)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(trayL + 2, trayTopY + 1.1);
        ctx.lineTo(trayR - 2, trayTopY + 1.1);
        ctx.stroke();
        if (!isHeliosRingTilted && s.params.rpm > 0.5) {
          const trayW = trayR - trayL;
          const trayMidX = 0.5 * (trayL + trayR);
          ctx.fillStyle = 'rgba(2, 132, 199, 0.32)';
          for (let m = 0; m < 6; m++) {
            const ang = this.rotPhase + (m * Math.PI) / 3;
            if (Math.sin(ang) >= 0) {
              const mx = trayMidX + Math.cos(ang) * (trayW * 0.44);
              ctx.fillRect(mx - 1.2, trayTopY + 0.9, 2.4, Math.max(1.8, trayH - 1.8));
            }
          }
        }
        ctx.restore();

        // 3d. Short Support Pins / Pads (29/30) mounted on rotating Wafer Tray (22), supporting 300 mm Wafer (2) backside
        const pinPcrM = ((g.geomMm && g.geomMm.sharpPinPcrMm) || 105.0) * 1e-3;
        const pinXs = [
          this.physToCanvas(g.xCenter - pinPcrM, 0).cx,
          this.physToCanvas(g.xCenter + pinPcrM, 0).cx
        ];
        ctx.save();
        for (const px of pinXs) {
          // Small quartz mounting seat (30) firmly on Wafer Tray top surface
          ctx.fillStyle = 'rgba(186, 230, 253, 0.92)';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.85;
          ctx.fillRect(px - 2.8, trayTopY - 1.6, 5.6, 2.0);
          ctx.strokeRect(px - 2.8, trayTopY - 1.6, 5.6, 2.0);

          // Short tapered transparent quartz pin (29) rising from Wafer Tray up to wafer underside
          ctx.beginPath();
          ctx.moveTo(px, wBotY + 0.2);
          ctx.lineTo(px + 2.1, trayTopY - 1.2);
          ctx.lineTo(px - 2.1, trayTopY - 1.2);
          ctx.closePath();
          ctx.fillStyle = 'rgba(224, 242, 254, 0.92)';
          ctx.fill();
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.9;
          ctx.stroke();

          // Tiny bright pinpoint contact highlight at wafer underside
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, wBotY + 0.9, 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        this.heliosTrayL = trayL;
        this.heliosTrayR = trayR;
        this.heliosTrayTopY = trayTopY;
        this.heliosTrayBotY = trayTopY + trayH;
        this.heliosShaftCx = shaftCx;
        this.heliosBearL = seatL;
        this.heliosBearR = seatR;
        this.heliosBearCy = bearCy;

        // 4. 300 mm Rotating Silicon Wafer shaded by live HeliosThermalModel profile
        //    (Drawn BEFORE stepped Guide Ring / HotShield™ so the overhanging upper lip and micro-gap stay crisp!)
        const waferTempColH = (tC, meanC, spanC) => {
          const tn = Math.max(0, Math.min(1, (tC - 200) / 1100));
          if (tn <= 0.06) return '#64748b';
          let cr = 148 + 105 * Math.pow(tn, 0.55);
          let cg = 102 + 80 * Math.pow(tn, 1.15) - 28 * (1 - tn);
          let cb = 128 - 102 * tn;
          if (spanC > 0.5) {
            const rel = Math.max(-1, Math.min(1, (tC - meanC) / Math.max(6, spanC * 0.55)));
            cr += rel * 20;
            cg += rel * 38;
            cb -= rel * 24;
          }
          return `rgb(${Math.round(Math.max(40, Math.min(255, cr)))}, ${Math.round(Math.max(35, Math.min(245, cg)))}, ${Math.round(Math.max(20, Math.min(210, cb)))})`;
        };

        if (hel && s.heliosThermalModel && typeof s.heliosThermalModel.sampleWaferTempC === 'function') {
          const wGrad = ctx.createLinearGradient(wL, wTopY, wR, wTopY);
          const nStops = 20;
          const waferHalfMmH = s.getChamber().waferDiaMm * 0.5;
          for (let k = 0; k <= nStops; k++) {
            const frac = k / nStops;
            const rAbsMm = Math.abs(frac * 2 - 1) * waferHalfMmH;
            const tLoc = s.heliosThermalModel.sampleWaferTempC(rAbsMm);
            wGrad.addColorStop(frac, waferTempColH(tLoc, hel.waferMeanTempC, hel.radialDeltaTC));
          }
          ctx.fillStyle = wGrad;
        } else {
          ctx.fillStyle = waferTempColH(s.params.waferTempC, s.params.waferTempC, 0);
        }
        ctx.fillRect(wL, wTopY, wR - wL, wH);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.05;
        ctx.strokeRect(wL, wTopY, wR - wL, wH);

        // Animated wafer rotation shimmer markers (Mattson Helios® XP wafer rotates during Process; halted during Ring-Tilt Transfer!)
        if (!isHeliosRingTilted && s.params.rpm > 0.5) {
          const waferW = wR - wL;
          const midX = 0.5 * (wL + wR);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
          for (let m = 0; m < 6; m++) {
            const ang = this.rotPhase + (m * Math.PI) / 3;
            if (Math.sin(ang) >= 0) {
              const mx = midX + Math.cos(ang) * (waferW * 0.43);
              ctx.fillRect(mx - 1.5, wTopY + 0.8, 3, Math.max(2, wH - 1.6));
            }
          }
        }

        // 5a & 5b. Real Mattson Helios® XP Upper-Left Tilt Cylinder → Seesaw (Fulcrum 58500059) → Quartz Support (58600071)
        //          → 6×60° Thin SiC Guide Ring (15/16) Mechanism (v101 fab-verified kinematics):
        //            * UPPER-LEFT EXTERNAL (outside Left Door 14): Pneumatic Tilt Cylinder pushes DOWN (▼) on the outer end
        //              of the Seesaw lever (Lever Deflection 58600080)
        //            * MIDDLE FULCRUM (Door aperture, PN 58500059): First-class lever pivot so downward cylinder stroke
        //              swings the inner Seesaw arm UP (▲), lifting the Left side of the Quartz Support (58600071) + Nails
        //              (58500023) + 6×60° Thin SiC Guide Ring (15/16) around the Right rear Bearing (58500029)!
        //            * TRANSFER CLEARANCE: Left Quartz Support & Guide Ring rise cleanly above the wafer/pin plane so the
        //              Robot carrying the 780 µm wafer enters UNDERNEATH the Quartz Support and places it onto the 3× sharp pins!
        const hsL0 = r.x + g.iHsOutL * cellW;
        const hsLipInL = r.x + ((Number.isFinite(g.iHsLipInL) ? g.iHsLipInL : (g.iWaferL + 6)) + 1) * cellW;
        const hsLipInR = r.x + (Number.isFinite(g.iHsLipInR) ? g.iHsLipInR : (g.iWaferR - 6)) * cellW;
        const hsR1 = r.x + (g.iHsOutR + 1) * cellW;
        const hsThinBotY = Number.isFinite(g.jHsThinBot)
          ? (r.y + (s.ny - g.jHsThinBot) * cellH)
          : (wTopY - Math.max(2.5, cellH));
        const rawHsTopY = Number.isFinite(g.jHsThinTop)
          ? (r.y + (s.ny - 1 - g.jHsThinTop) * cellH)
          : (hsThinBotY - Math.max(2.6, cellH));
        const hsThinH = Math.max(2.5, Math.min(3.6, hsThinBotY - rawHsTopY));
        const hsThinTopY = hsThinBotY - hsThinH;

        const rbOutL = Number.isFinite(g.iRingBaseOutL) ? (r.x + g.iRingBaseOutL * cellW) : this.physToCanvas(g.xCenter - 0.179, 0).cx;
        const rbInL = Number.isFinite(g.iRingBaseInL) ? (r.x + (g.iRingBaseInL + 1) * cellW) : this.physToCanvas(g.xCenter - 0.166, 0).cx;
        const rbInR = Number.isFinite(g.iRingBaseInR) ? (r.x + g.iRingBaseInR * cellW) : this.physToCanvas(g.xCenter + 0.166, 0).cx;
        const rbOutR = Number.isFinite(g.iRingBaseOutR) ? (r.x + (g.iRingBaseOutR + 1) * cellW) : this.physToCanvas(g.xCenter + 0.179, 0).cx;
        const rbTopY = Number.isFinite(g.jRingBaseTop) ? (r.y + (s.ny - 1 - g.jRingBaseTop) * cellH) : (wBotY + 2.0);
        const rbBotY = Number.isFinite(g.jRingBaseBot) ? (r.y + (s.ny - g.jRingBaseBot) * cellH) : (rbTopY + 5.0);
        const rbH = Math.max(4.0, rbBotY - rbTopY);
        const rbBottomEdgeY = rbTopY + rbH;
        const segNailPcrM = ((g.geomMm && g.geomMm.segmentRestNailPcrMm) || 172.5) * 1e-3;
        const nailLx = this.physToCanvas(g.xCenter - segNailPcrM, 0).cx;
        const nailRx = this.physToCanvas(g.xCenter + segNailPcrM, 0).cx;

        // Rear Right Bearing pivot coordinate & single-side clockwise tilt angle (+tiltRad lifts Left Quartz Support ABOVE wTopY!)
        const pivX = nailRx;
        const pivY = rbBottomEdgeY;
        const linerClearBotY = linerTopY + linerH;
        const availUpPx = Math.max(13.0, (hsThinTopY - linerClearBotY) - 4.5);
        // Ensure Left Quartz Support underside lifts strictly above wafer top surface (wTopY) for clear under-support robot entry!
        const minLiftAboveWafer = Math.max(13.5, (rbBottomEdgeY - wTopY) + 7.5);
        const leftLiftPx = isHeliosRingTilted ? Math.min(availUpPx * 0.80, Math.max(minLiftAboveWafer, 16.0)) : 0;
        const tiltRad = isHeliosRingTilted ? Math.atan2(leftLiftPx, Math.max(40, pivX - nailLx)) : 0;
        const cosT = Math.cos(tiltRad);
        const sinT = Math.sin(tiltRad);
        const rotPt = (px, py) => ({
          x: pivX + (px - pivX) * cosT - (py - pivY) * sinT,
          y: pivY + (px - pivX) * sinT + (py - pivY) * cosT
        });
        const leftTrayContactPt = rotPt(nailLx, rbBottomEdgeY);
        const liftedLeftHsTopPt = rotPt(0.5 * (hsL0 + hsLipInL), hsThinTopY);
        const liftedLeftTrayBotPt = rotPt(rbInL, rbBottomEdgeY);
        const liftedRightHsTopPt = rotPt(0.5 * (hsLipInR + hsR1), hsThinTopY);

        // 5a-1. RIGHT SIDE (3 o'clock, opposite Door): Rear Quartz Support Column + Bearing Si Pivot (PN 58500029)
        ctx.save();
        {
          const bWR = Math.max(6.0, rbOutR - rbInR);
          const fulcW = Math.min(bWR * 0.62, 6.2);
          const fulcTopW = fulcW * 0.52;
          ctx.beginPath();
          ctx.moveTo(pivX - fulcW * 0.58, qTop);
          ctx.lineTo(pivX - fulcW * 0.58, qTop - 2.0);
          ctx.lineTo(pivX - fulcTopW * 0.5, pivY);
          ctx.lineTo(pivX + fulcTopW * 0.5, pivY);
          ctx.lineTo(pivX + fulcW * 0.58, qTop - 2.0);
          ctx.lineTo(pivX + fulcW * 0.58, qTop);
          ctx.closePath();
          const fGrad = ctx.createLinearGradient(pivX - fulcW * 0.6, 0, pivX + fulcW * 0.6, 0);
          fGrad.addColorStop(0.0, 'rgba(147, 197, 253, 0.80)');
          fGrad.addColorStop(0.48, 'rgba(240, 249, 255, 0.94)');
          fGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.78)');
          ctx.fillStyle = fGrad;
          ctx.fill();
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.9;
          ctx.stroke();

          // Rear Bearing Si Pivot Pin ◎ (PN 58500029)
          ctx.fillStyle = '#0c4a6e';
          ctx.beginPath();
          ctx.arc(pivX, pivY + 0.4, 2.55, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = isHeliosRingTilted ? '#fef08a' : '#e0f2fe';
          ctx.beginPath();
          ctx.arc(pivX, pivY + 0.4, 1.35, 0, Math.PI * 2);
          ctx.fill();
        }

        // 5a-2. UPPER-LEFT EXTERNAL TILT CYLINDER + SEESAW LEVER (58600080) + MIDDLE FULCRUM (58500059)
        //       Exact first-class lever: External upper Tilt Cylinder pushes DOWN (▼) on left outer end of Seesaw
        //       -> Seesaw pivots CCW around Middle Fulcrum (58500059) at Door aperture
        //       -> Inner right end of Seesaw swings UP (▲) to lift Left Quartz Support (58600071) & SiC Guide Ring!
        {
          // Middle Fulcrum (58500059) sits right at the Left Door aperture boundary (between outer cylinder & inner quartz support)
          const fulcX = chamL + 2.5;
          const fulcY = rbBottomEdgeY + 2.2;
          const innerTipX = leftTrayContactPt.x;
          const innerTipY = leftTrayContactPt.y + 1.0;
          const dxIn = Math.max(8.0, innerTipX - fulcX);
          const dyIn = innerTipY - fulcY; // negative when lifted UP!
          const seesawAng = Math.atan2(dyIn, dxIn);

          // Outer arm extends left outside the chamber wall directly under the Upper-Left External Tilt Cylinder
          const outerArmLen = Math.max(13.0, Math.min(20.0, (chamL - (this.svLeftMostX || (chamL - 42))) * 0.42));
          const outerTipX = fulcX - Math.cos(seesawAng) * outerArmLen;
          const outerTipY = fulcY - Math.sin(seesawAng) * outerArmLen; // moves DOWN (+y) when inner tip lifts UP (-y)!

          // Middle Fulcrum Base (PN 58500059 — Quartz Fulcrum Base / Door Aperture Bearing)
          const fBaseH = Math.max(5.5, Math.min(11.0, qTop - fulcY));
          ctx.beginPath();
          ctx.moveTo(fulcX - 4.4, fulcY + fBaseH);
          ctx.lineTo(fulcX, fulcY);
          ctx.lineTo(fulcX + 4.4, fulcY + fBaseH);
          ctx.closePath();
          ctx.fillStyle = isHeliosRingTilted ? '#fef3c7' : '#bae6fd';
          ctx.fill();
          ctx.strokeStyle = isHeliosRingTilted ? '#b45309' : '#0369a1';
          ctx.lineWidth = 0.95;
          ctx.stroke();

          // Seesaw Lever Beam (PN 58600080 — Lever Deflection / SeeSaw) spanning continuously from outerTip -> fulc -> innerTip
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.lineWidth = 4.6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(outerTipX, outerTipY);
          ctx.lineTo(innerTipX, innerTipY);
          ctx.stroke();

          ctx.strokeStyle = isHeliosRingTilted ? '#d97706' : '#0284c7';
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.moveTo(outerTipX, outerTipY);
          ctx.lineTo(innerTipX, innerTipY);
          ctx.stroke();

          ctx.strokeStyle = isHeliosRingTilted ? '#fef08a' : '#e0f2fe';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(outerTipX, outerTipY);
          ctx.lineTo(innerTipX, innerTipY);
          ctx.stroke();
          ctx.restore();

          // Middle Fulcrum Pivot Pin ◎ (PN 58500059)
          ctx.fillStyle = isHeliosRingTilted ? '#92400e' : '#0c4a6e';
          ctx.beginPath();
          ctx.arc(fulcX, fulcY, 2.75, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = isHeliosRingTilted ? '#fef08a' : '#e0f2fe';
          ctx.beginPath();
          ctx.arc(fulcX, fulcY, 1.35, 0, Math.PI * 2);
          ctx.fill();

          // Inner Seesaw lift roller / pad contacting Left Quartz Support (58600071) underside
          ctx.fillStyle = isHeliosRingTilted ? '#f59e0b' : '#cbd5e1';
          ctx.strokeStyle = isHeliosRingTilted ? '#78350f' : '#0369a1';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(innerTipX, innerTipY, 2.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Outer Seesaw push-pad directly beneath Upper-Left Tilt Cylinder piston rod
          ctx.fillStyle = isHeliosRingTilted ? '#f59e0b' : '#94a3b8';
          ctx.strokeStyle = isHeliosRingTilted ? '#78350f' : '#1e293b';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(outerTipX, outerTipY, 2.0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // UPPER-LEFT EXTERNAL TILT CYLINDER (裝在左側門端上方，向下壓驅動 Seesaw 外側端!)
          const cylCx = outerTipX;
          const cylW = 9.2;
          const cylH = 16.0;
          const cylBotY = Math.min(uQzRect.qyBot + 4.0, Math.max(uQzRect.qyTop - 4.0, linerClearBotY - 12.0));
          const cylTopY = cylBotY - cylH;

          // Pneumatic Cylinder Barrel (metallic steel housing with mounting flange & top air-inlet port)
          const cGrad = ctx.createLinearGradient(cylCx - cylW * 0.5, 0, cylCx + cylW * 0.5, 0);
          if (isHeliosRingTilted) {
            cGrad.addColorStop(0.0, '#b45309');
            cGrad.addColorStop(0.45, '#fde68a');
            cGrad.addColorStop(1.0, '#92400e');
          } else {
            cGrad.addColorStop(0.0, '#475569');
            cGrad.addColorStop(0.45, '#e2e8f0');
            cGrad.addColorStop(1.0, '#334155');
          }
          ctx.fillStyle = cGrad;
          ctx.strokeStyle = isHeliosRingTilted ? '#78350f' : '#0f172a';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, cylCx - cylW * 0.5, cylTopY, cylW, cylH, 1.5);
          ctx.fill();
          ctx.stroke();

          // Cylinder top air fitting & lower mounting flange
          ctx.fillStyle = isHeliosRingTilted ? '#f59e0b' : '#64748b';
          ctx.fillRect(cylCx - 2.2, cylTopY - 3.0, 4.4, 3.0);
          ctx.strokeRect(cylCx - 2.2, cylTopY - 3.0, 4.4, 3.0);
          ctx.fillRect(cylCx - cylW * 0.65, cylBotY - 2.2, cylW * 1.30, 2.6);
          ctx.strokeRect(cylCx - cylW * 0.65, cylBotY - 2.2, cylW * 1.30, 2.6);

          // Downward Piston Push-Rod from Tilt Cylinder bottom straight down to Seesaw outer end (outerTipX, outerTipY)
          const rodW = 2.6;
          const rodTop = cylBotY + 0.4;
          const rodBot = Math.max(rodTop + 2.0, outerTipY - 1.5);
          const rodGrad = ctx.createLinearGradient(cylCx - rodW * 0.5, 0, cylCx + rodW * 0.5, 0);
          if (isHeliosRingTilted) {
            rodGrad.addColorStop(0.0, '#d97706');
            rodGrad.addColorStop(0.5, '#fef08a');
            rodGrad.addColorStop(1.0, '#b45309');
          } else {
            rodGrad.addColorStop(0.0, '#64748b');
            rodGrad.addColorStop(0.5, '#f8fafc');
            rodGrad.addColorStop(1.0, '#475569');
          }
          ctx.fillStyle = rodGrad;
          ctx.strokeStyle = isHeliosRingTilted ? '#92400e' : '#1e293b';
          ctx.lineWidth = 0.8;
          ctx.fillRect(cylCx - rodW * 0.5, rodTop, rodW, rodBot - rodTop);
          ctx.strokeRect(cylCx - rodW * 0.5, rodTop, rodW, rodBot - rodTop);

          // Clear directional motion arrows:
          //   - Downward push arrow ▼ beside Tilt Cylinder rod when Tilted (Cylinder pushes DOWN!)
          //   - Upward lift arrow ▲ beside Seesaw inner end when Tilted (Inner end lifts UP!)
          if (isHeliosRingTilted) {
            const dnX = cylCx - cylW * 0.65 - 2.6;
            const dnY0 = rodTop + 2.0;
            const dnY1 = Math.min(rodBot - 1.0, rodTop + 14.0);
            ctx.strokeStyle = '#d97706';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(dnX, dnY0);
            ctx.lineTo(dnX, dnY1 - 2.5);
            ctx.stroke();
            ctx.fillStyle = '#d97706';
            ctx.beginPath();
            ctx.moveTo(dnX, dnY1);
            ctx.lineTo(dnX - 2.6, dnY1 - 4.4);
            ctx.lineTo(dnX + 2.6, dnY1 - 4.4);
            ctx.closePath();
            ctx.fill();

            const upX = innerTipX + 5.0;
            const upY0 = rbBottomEdgeY + 2.0;
            const upY1 = innerTipY + 2.0;
            if (upY0 > upY1 + 5.0) {
              ctx.strokeStyle = '#d97706';
              ctx.lineWidth = 1.35;
              ctx.beginPath();
              ctx.moveTo(upX, upY0);
              ctx.lineTo(upX, upY1 + 2.5);
              ctx.stroke();
              ctx.fillStyle = '#d97706';
              ctx.beginPath();
              ctx.moveTo(upX, upY1);
              ctx.lineTo(upX - 2.4, upY1 + 4.2);
              ctx.lineTo(upX + 2.4, upY1 + 4.2);
              ctx.closePath();
              ctx.fill();
            }
          }

          this.heliosCylCx = cylCx;
          this.heliosCylTopY = cylTopY;
          this.heliosFulcX = fulcX;
          this.heliosFulcY = fulcY;
          this.heliosSeesawOuterX = outerTipX;
          this.heliosSeesawOuterY = outerTipY;
        }
        ctx.restore();

        // 5b. Rigidly Tilted Assembly: Quartz Support / Ring-Tilt Tray (58600071 / 30) + Segment Rest Nails (58500023 / 32)
        //     + 6×60° Thin SiC Guide Ring (15/16) pivoting around Rear Right Bearing (pivX, pivY) when lifted by Seesaw!
        ctx.save();
        if (isHeliosRingTilted) {
          ctx.translate(pivX, pivY);
          ctx.rotate(tiltRad);
          ctx.translate(-pivX, -pivY);

          // Subtle dashed chord linking Left & Right tilted sections so the rigid tilting Ring-Tilt plane reads immediately
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.42)';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(hsLipInL, hsThinTopY + hsThinH * 0.5);
          ctx.lineTo(hsLipInR, hsThinTopY + hsThinH * 0.5);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(3, 105, 161, 0.30)';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(rbInL, rbTopY + rbH * 0.5);
          ctx.lineTo(rbInR, rbTopY + rbH * 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        const drawTiltingRingTrayAndNail = (bL, bR, nailCx) => {
          const bW = Math.max(6.0, bR - bL);
          // (30 / PN 58600071) Quartz Support / Ring-Tilt Tray carrying the Guide Ring
          const rbGrad = ctx.createLinearGradient(0, rbTopY, 0, rbTopY + rbH);
          rbGrad.addColorStop(0.0, isHeliosRingTilted ? 'rgba(254, 243, 199, 0.90)' : 'rgba(186, 230, 253, 0.80)');
          rbGrad.addColorStop(0.48, 'rgba(240, 249, 255, 0.94)');
          rbGrad.addColorStop(1.0, isHeliosRingTilted ? 'rgba(252, 211, 77, 0.82)' : 'rgba(125, 211, 252, 0.78)');
          ctx.fillStyle = rbGrad;
          this.roundRect(ctx, bL, rbTopY, bW, rbH, 1.3);
          ctx.fill();
          ctx.strokeStyle = isHeliosRingTilted ? '#b45309' : '#0369a1';
          ctx.lineWidth = 1.0;
          ctx.stroke();

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.86)';
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(bL + 1.4, rbTopY + 0.9);
          ctx.lineTo(bR - 1.4, rbTopY + 0.9);
          ctx.stroke();

          // (32 / PN 58500023) Quartz Segment Rest Nail rising from Quartz Support (58600071) to SiC Guide Ring underside
          const nailH = Math.max(2.0, rbTopY - hsThinBotY);
          const nailBaseHalf = 1.65;
          const nailTipHalf = 0.80;
          ctx.beginPath();
          ctx.moveTo(nailCx - nailTipHalf, hsThinBotY + 0.1);
          ctx.lineTo(nailCx + nailTipHalf, hsThinBotY + 0.1);
          ctx.lineTo(nailCx + nailBaseHalf, rbTopY + 0.1);
          ctx.lineTo(nailCx - nailBaseHalf, rbTopY + 0.1);
          ctx.closePath();
          const nGrad = ctx.createLinearGradient(nailCx - nailBaseHalf, 0, nailCx + nailBaseHalf, 0);
          nGrad.addColorStop(0.0, 'rgba(147, 197, 253, 0.88)');
          nGrad.addColorStop(0.45, 'rgba(248, 250, 252, 0.98)');
          nGrad.addColorStop(1.0, 'rgba(56, 189, 248, 0.84)');
          ctx.fillStyle = nGrad;
          ctx.fill();
          ctx.strokeStyle = isHeliosRingTilted ? '#b45309' : '#0369a1';
          ctx.lineWidth = 0.8;
          ctx.stroke();
          if (nailH >= 2.5) {
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(nailCx, hsThinBotY + 0.7, 0.95, 0, Math.PI * 2);
            ctx.fill();
          }
        };
        drawTiltingRingTrayAndNail(rbOutL, rbInL, nailLx);
        drawTiltingRingTrayAndNail(rbInR, rbOutR, nailRx);

        // 6-Segment Thin SiC Guide Ring / HotShield™ (US6752625B1 — Parts 15/16) riding rigidly on the Quartz Support
        const hsGrad = ctx.createLinearGradient(0, hsThinTopY, 0, hsThinTopY + hsThinH);
        hsGrad.addColorStop(0.0, isHeliosRingTilted ? '#fde68a' : '#fdba74');
        hsGrad.addColorStop(0.42, '#fb923c');
        hsGrad.addColorStop(0.76, '#ea580c');
        hsGrad.addColorStop(1.0, '#9a3412');
        ctx.fillStyle = hsGrad;
        ctx.strokeStyle = isHeliosRingTilted ? '#7c2d12' : '#431407';
        ctx.lineWidth = isHeliosRingTilted ? 1.05 : 0.9;
        ctx.lineJoin = 'miter';

        ctx.fillRect(hsL0, hsThinTopY, Math.max(4, hsLipInL - hsL0), hsThinH);
        ctx.strokeRect(hsL0, hsThinTopY, Math.max(4, hsLipInL - hsL0), hsThinH);
        ctx.fillRect(hsLipInR, hsThinTopY, Math.max(4, hsR1 - hsLipInR), hsThinH);
        ctx.strokeRect(hsLipInR, hsThinTopY, Math.max(4, hsR1 - hsLipInR), hsThinH);

        ctx.strokeStyle = 'rgba(255, 247, 237, 0.85)';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(hsL0 + 0.8, hsThinTopY + 0.7);
        ctx.lineTo(hsLipInL - 0.8, hsThinTopY + 0.7);
        ctx.moveTo(hsLipInR + 0.8, hsThinTopY + 0.7);
        ctx.lineTo(hsR1 - 0.8, hsThinTopY + 0.7);
        ctx.stroke();
        ctx.restore();

        // 5c. When Single-Side Tilted (Transfer): Emerald Robot Transfer Path passing UNDERNEATH the lifted Left Quartz Support
        //     (58600071) & SiC Guide Ring, entering from Left Door (14) straight onto the 3× sharp quartz pins!
        if (isHeliosRingTilted) {
          ctx.save();
          const underSupY = Math.min(wTopY - 1.5, liftedLeftTrayBotPt.y + 4.5);
          const corrY = 0.5 * (underSupY + wTopY);
          const corrX0 = chamL - 6.0;
          const pinLx = pinXs[0] || (wL + 46);
          const corrX1 = Math.max(wL + 24, pinLx);

          // Soft emerald transfer clearance band strictly UNDERNEATH the lifted Left Quartz Support down to wafer/pin plane
          const bandTop = Math.min(wTopY - 3.0, liftedLeftTrayBotPt.y + 1.2);
          const bandBot = wTopY - 0.5;
          if (bandBot > bandTop + 1.5) {
            ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
            ctx.fillRect(chamL + 1, bandTop, Math.max(24, (hsLipInL + 18) - chamL), bandBot - bandTop);
          }

          // Double-headed emerald Robot Transfer arrow (⇄) passing underneath lifted Quartz Support to Pin
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(corrX0 + 3, corrY);
          ctx.lineTo(corrX1 - 3, corrY);
          ctx.stroke();
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 1.65;
          ctx.beginPath();
          ctx.moveTo(corrX0 + 3, corrY);
          ctx.lineTo(corrX1 - 3, corrY);
          ctx.stroke();
          ctx.fillStyle = '#059669';
          ctx.beginPath();
          ctx.moveTo(corrX0, corrY);
          ctx.lineTo(corrX0 + 5.2, corrY - 2.8);
          ctx.lineTo(corrX0 + 5.2, corrY + 2.8);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(corrX1, corrY);
          ctx.lineTo(corrX1 - 5.2, corrY - 2.8);
          ctx.lineTo(corrX1 - 5.2, corrY + 2.8);
          ctx.closePath();
          ctx.fill();

          // Compact emerald clearance badge cleanly beside the arrow, strictly clear of lifted SiC Ring & Liner Plate
          const corrTxt = (chamR - chamL) >= 420 ? '⇄ Robot 從支撐件下方進片放於 Pin' : '⇄ 支撐件下方進片放 Pin';
          ctx.font = '700 6.5px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const ctw = ctx.measureText(corrTxt).width + 6;
          const cth = 11.0;
          const cbx = Math.min(0.5 * (chamL + chamR) - ctw * 0.30, hsLipInL + 8);
          const cby = Math.max(linerClearBotY + 3.0, Math.min(wTopY - cth - 2.5, corrY - cth * 0.5));
          ctx.fillStyle = 'rgba(236, 253, 245, 0.96)';
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 0.85;
          this.roundRect(ctx, cbx, cby, ctw, cth, 2.0);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#047857';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(corrTxt, cbx + ctw * 0.5, cby + cth * 0.5 + 0.3);
          ctx.restore();
        }

        this.heliosTiltRaised = isHeliosRingTilted;
        this.heliosPivX = pivX;
        this.heliosPivY = pivY;
        this.heliosLeftLiftX = leftTrayContactPt.x;
        this.heliosLeftLiftY = leftTrayContactPt.y;
        this.heliosRbOutL = rbOutL;
        this.heliosRbInL = rbInL;
        this.heliosRbInR = rbInR;
        this.heliosRbOutR = rbOutR;
        this.heliosRbTopY = rbTopY;
        this.heliosRbBotY = rbBottomEdgeY;
        this.heliosNailLx = nailLx;
        this.heliosNailRx = nailRx;
        this.heliosLiftedLeftHsTopY = liftedLeftHsTopPt.y;
        this.heliosLiftedRightHsTopY = liftedRightHsTopPt.y;

        // 6. Ripple™ Pyrometer Optical Viewpipe (rising cleanly through lower reflector shell into the gap
        //    between two adjacent lower circular lamps) + Dual Sightlines originating from the viewpipe tip
        const pyroX = this.heliosPyroX || (chamL + lowerGrid.padX + (lowerGrid.gapIdx + 1) * lowerGrid.stepX);
        const pyroY = this.heliosPyroY || (r.y + r.h + 14);
        const clearGapW = Math.max(2.8, lowerGrid.stepX - 2 * lowerTubeRad);
        const pipeW = Math.max(2.2, Math.min(4.6, clearGapW - 1.8));
        // Stop viewpipe tip slightly below lower lamp centerline so it never intersects or covers any lamp circle
        const pipeTopY = Math.min(lLampBotY - 2.5, lowerTubeCy + Math.max(2.2, lowerTubeRad * 0.72));
        const pipeH = Math.max(4, pyroY - pipeTopY);

        ctx.save();
        // Narrow optical viewpipe penetrating upward through lower reflector shell into lower lamp gap
        const vpGrad = ctx.createLinearGradient(pyroX - pipeW * 0.5, pipeTopY, pyroX + pipeW * 0.5, pipeTopY);
        vpGrad.addColorStop(0, '#475569');
        vpGrad.addColorStop(0.5, '#e2e8f0');
        vpGrad.addColorStop(1, '#334155');
        ctx.fillStyle = vpGrad;
        ctx.fillRect(pyroX - pipeW * 0.5, pipeTopY, pipeW, pipeH);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 0.85;
        ctx.strokeRect(pyroX - pipeW * 0.5, pipeTopY, pipeW, pipeH);

        // Dark central optical bore inside viewpipe + optical aperture rim at tip
        const boreW = Math.max(1.0, pipeW * 0.42);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(pyroX - boreW * 0.5, pipeTopY + 0.6, boreW, Math.max(2, pipeH - 1.2));
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(pyroX - pipeW * 0.5, pipeTopY - 0.8, pipeW, 1.6);

        // Wafer Pyro sightline: rises straight through the inter-lamp gap & lower quartz wall to wafer backside
        ctx.setLineDash([3, 2.5]);
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.80)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(pyroX, pipeTopY - 0.8);
        ctx.lineTo(pyroX, wBotY + 0.6);
        ctx.stroke();

        // Lamp Pyro sightline: angles from viewpipe tip to outer edge of adjacent lower lamp (stops at lamp edge!)
        const adjLampX = pyroX + 0.5 * lowerGrid.stepX;
        const lampStartX = pyroX + pipeW * 0.28;
        const lampStartY = pipeTopY - 0.5;
        const ldx = adjLampX - lampStartX;
        const ldy = lowerTubeCy - lampStartY;
        const lDist = Math.hypot(ldx, ldy);
        if (lDist > lowerTubeRad + 1.0) {
          const stopDist = lDist - lowerTubeRad - 0.5;
          const lampEndX = lampStartX + (ldx / lDist) * stopDist;
          const lampEndY = lampStartY + (ldy / lDist) * stopDist;
          ctx.setLineDash([2.2, 1.6]);
          ctx.strokeStyle = 'rgba(234, 88, 12, 0.85)';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(lampStartX, lampStartY);
          ctx.lineTo(lampEndX, lampEndY);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();

        this.heliosWaferTopY = wTopY;
        this.heliosWaferBotY = wBotY;
        this.heliosUpperQzY = uQzRect.qyTop;
        this.heliosLowerQzY = lQzRect.qyBot;
        this.heliosLowerQzTopY = lQzRect.qyTop;
        this.heliosHsL0 = hsL0;
        this.heliosHsLipInL = hsLipInL;
        this.heliosHsR0 = hsLipInR;
        this.heliosHsR1 = hsR1;
        this.heliosHsLipInR = hsLipInR;
        this.heliosHsLipTopY = hsThinTopY;
        this.heliosHsBodyBotY = hsThinBotY;
        return;
      }

      if (g.isPyraAnneal) {
        // =========================================================================
        // AMAT PRODUCER® PYRA® ANNEAL (GERSHWIN) TWIN SITE INTERNAL HARDWARE (v93):
        //   - Site A (Left) + Common Chamber Wall with Local Inter-Site Passage (Middle) + Site B (Right)
        //   - Each site renders: Top Matte Showerhead (Ø316 mm), Inner-Bottom Exhaust floor port
        //     (below heater inner edge; both drop-legs converge below floor to ONE shared PCV),
        //     Central Ceramic Support Stem, Dual-Zone Resistive Ceramic Heater Pedestal
        //     (Inner/Outer Coils + Vacuum Chuck), 3×120° Synchronized Lift Pins, and
        //     300 mm Silicon Wafer (no Ghost Wafer when lifted!)
        //   - v93: Common Chamber Wall above & below local Inter-Site Passage shifted to process gap above Heater/Wafer (j = 46..59)
        // =========================================================================
        const py = (s.metrics && s.metrics.pyra) || (s.pyraThermalModel ? s.pyraThermalModel.getState() : null);
        const innerPwr = py && Number.isFinite(py.innerPowerPct) ? Math.max(0, Math.min(1, py.innerPowerPct / 100)) : 0.32;
        const outerPwr = py && Number.isFinite(py.outerPowerPct) ? Math.max(0, Math.min(1, py.outerPowerPct / 100)) : 0.45;
        const lpSpecPyra = this.getLiftPinSpec();
        const pinsRaisedPyra = !!(lpSpecPyra && lpSpecPyra.raised);
        const vacClampedPyra = !pinsRaisedPyra;

        const sites = (g.twinSites && g.twinSites.A && g.twinSites.B)
          ? [g.twinSites.A, g.twinSites.B]
          : [{
            id: 'A', label: 'SITE A', xCenter: g.xCenter,
            iWaferL: g.iWaferL, iWaferR: g.iWaferR,
            iShowerL: g.iShowerL, iShowerR: g.iShowerR,
            iPedL: g.iPedL, iPedR: g.iPedR,
            iInnerZoneL: g.iInnerZoneL, iInnerZoneR: g.iInnerZoneR,
            iStemL: g.iStemL, iStemR: g.iStemR,
            iExhL: g.pyraExhLeft0, iExhR: g.pyraExhLeft1
          }];

        const wTopY = r.y + (s.ny - 1 - g.jWaferTop) * cellH;
        const wBotY = r.y + (s.ny - g.jWaferBot) * cellH;
        const wH = Math.max(3, wBotY - wTopY);
        const shTopY = r.y;
        const shBotY = r.y + (s.ny - (g.jShowerBot || (s.ny - 6))) * cellH;
        const shH = Math.max(6, shBotY - shTopY);
        const pedTopY = wBotY;
        const pedBotY = r.y + (s.ny - (g.jPedBot || 8)) * cellH;
        const pedH = Math.max(12, pedBotY - pedTopY);
        const stemBotY = r.y + r.h;
        const stemH = Math.max(8, stemBotY - pedBotY);

        // v93: Common Chamber Wall (upper j=60..73 + lower j=0..45 solid hatched segments) with Heater-above local Inter-Site Passage (j=46..59) left open for fluid
        const cdWall = g.twinSites && g.twinSites.centerDivider;
        if (cdWall && Number.isFinite(cdWall.iL) && Number.isFinite(cdWall.iR)) {
          const divL = r.x + cdWall.iL * cellW;
          const divR = r.x + (cdWall.iR + 1) * cellW;
          const divW = Math.max(4, divR - divL);
          const hasPass = Number.isFinite(cdWall.jPassBot) && Number.isFinite(cdWall.jPassTop) && cdWall.jPassTop >= cdWall.jPassBot;
          if (hasPass) {
            const passTopY = r.y + (s.ny - 1 - cdWall.jPassTop) * cellH;
            const passBotY = r.y + (s.ny - cdWall.jPassBot) * cellH;
            const upperWallH = Math.max(0, passTopY - r.y);
            const lowerWallH = Math.max(0, (r.y + r.h) - passBotY);
            if (upperWallH > 1) {
              this.drawHatchedRect(ctx, divL, r.y, divW, upperWallH, '#cbd5e1', 'rgba(30, 41, 59, 0.36)', '#334155', 5);
            }
            if (lowerWallH > 1) {
              this.drawHatchedRect(ctx, divL, passBotY, divW, lowerWallH, '#cbd5e1', 'rgba(30, 41, 59, 0.36)', '#334155', 5);
            }
            // Crisp portal edges framing the open Inter-Site Passage (heatmap, vectors & streamlines remain completely visible)
            ctx.save();
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(divL - 0.5, passTopY);
            ctx.lineTo(divR + 0.5, passTopY);
            ctx.moveTo(divL - 0.5, passBotY);
            ctx.lineTo(divR + 0.5, passBotY);
            ctx.stroke();
            ctx.restore();
            this.pyraPassageBox = {
              xL: divL,
              xR: divR,
              cx: 0.5 * (divL + divR),
              topY: passTopY,
              botY: passBotY,
              midY: 0.5 * (passTopY + passBotY),
              shBotY
            };
          } else {
            this.drawHatchedRect(ctx, divL, r.y, divW, r.h, '#cbd5e1', 'rgba(30, 41, 59, 0.36)', '#334155', 5);
            this.pyraPassageBox = null;
          }
        } else {
          this.pyraPassageBox = null;
        }

        const drawCoilDots = (x0, x1, coilYP, count, pwr, fillHot, strokeCol) => {
          if (x1 <= x0 + 6) return;
          ctx.strokeStyle = `rgba(254, 215, 170, ${0.35 + 0.50 * pwr})`;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(x0 + 4, coilYP);
          ctx.lineTo(x1 - 4, coilYP);
          ctx.stroke();
          for (let ck = 0; ck < count; ck++) {
            const cxC = x0 + 5 + (count > 1 ? (ck / (count - 1)) : 0.5) * Math.max(2, (x1 - x0) - 10);
            ctx.fillStyle = fillHot;
            ctx.strokeStyle = strokeCol;
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.arc(cxC, coilYP, 1.85, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        };

        const waferTopYDrawP = lpSpecPyra ? lpSpecPyra.waferTopY : wTopY;
        const waferBotYDrawP = lpSpecPyra ? lpSpecPyra.waferBotY : wBotY;
        const waferHDrawP = Math.max(3, waferBotYDrawP - waferTopYDrawP);

        // Render Showerhead, Inner-Bottom Exhaust port cues, Stem, Dual-Zone Pedestal & Process Seat for BOTH Site A & Site B
        for (let sk = 0; sk < sites.length; sk++) {
          const site = sites[sk];
          const wL = r.x + site.iWaferL * cellW;
          const wR = r.x + (site.iWaferR + 1) * cellW;

          // 1. Top Matte Showerhead
          const shL = r.x + site.iShowerL * cellW;
          const shR = r.x + (site.iShowerR + 1) * cellW;
          const shGrad = ctx.createLinearGradient(shL, shTopY, shL, shBotY);
          shGrad.addColorStop(0, '#475569');
          shGrad.addColorStop(0.55, '#334155');
          shGrad.addColorStop(1, '#1e293b');
          ctx.fillStyle = shGrad;
          ctx.fillRect(shL, shTopY, shR - shL, shH);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.15;
          ctx.strokeRect(shL, shTopY, shR - shL, shH);

          const nShHoles = 11;
          const shSpanPx = Math.max(16, (shR - shL) - 10);
          ctx.fillStyle = '#bae6fd';
          for (let hk = 0; hk < nShHoles; hk++) {
            const hx = shL + 5 + (hk / (nShHoles - 1)) * shSpanPx;
            ctx.fillRect(hx - 0.9, shBotY - 2.2, 1.8, 2.4);
            if (hk % 3 === 1) {
              this.drawFlowArrow(ctx, hx, shBotY + 1, hx, shBotY + 10, 'rgba(56, 189, 248, 0.85)', 1.05);
            }
          }
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const shTxt = (shR - shL) >= 120 ? `${site.label} · SHOWERHEAD` : 'SHOWERHEAD';
          ctx.fillText(shTxt, 0.5 * (shL + shR), shTopY + shH * 0.48);

          // 2. Site Inner-Bottom Exhaust Port cue at chamber floor (below heater inner edge, between pedestal & center divider)
          if (Number.isFinite(site.iExhL) && Number.isFinite(site.iExhR) && site.iExhR >= site.iExhL) {
            const exL = r.x + site.iExhL * cellW;
            const exR = r.x + (site.iExhR + 1) * cellW;
            const exMidX = 0.5 * (exL + exR);
            const exZoneTopY = Math.max(pedBotY, r.y + r.h - 24);
            ctx.fillStyle = 'rgba(139, 92, 246, 0.16)';
            ctx.fillRect(exL, exZoneTopY, Math.max(4, exR - exL), (r.y + r.h) - exZoneTopY);
            ctx.fillStyle = 'rgba(167, 139, 250, 0.88)';
            ctx.fillRect(exL, r.y + r.h - 2.2, Math.max(4, exR - exL), 2.4);
            this.drawFlowArrow(ctx, exMidX, exZoneTopY + 3, exMidX, r.y + r.h - 2, '#c4b5fd', 1.3);
          }

          // 3. Central Ceramic Pedestal Support Stem
          const stemL = r.x + site.iStemL * cellW;
          const stemR = r.x + (site.iStemR + 1) * cellW;
          const stemGrad = ctx.createLinearGradient(stemL, pedBotY, stemR, pedBotY);
          stemGrad.addColorStop(0, '#94a3b8');
          stemGrad.addColorStop(0.5, '#e2e8f0');
          stemGrad.addColorStop(1, '#64748b');
          ctx.fillStyle = stemGrad;
          ctx.fillRect(stemL, pedBotY, stemR - stemL, stemH);
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 1.05;
          ctx.strokeRect(stemL, pedBotY, stemR - stemL, stemH);
          const stemMidX = 0.5 * (stemL + stemR);
          ctx.strokeStyle = '#c2410c';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(stemMidX - 4, pedBotY + 1); ctx.lineTo(stemMidX - 4, stemBotY - 1);
          ctx.moveTo(stemMidX + 4, pedBotY + 1); ctx.lineTo(stemMidX + 4, stemBotY - 1);
          ctx.stroke();
          ctx.strokeStyle = vacClampedPyra ? '#0284c7' : '#64748b';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(stemMidX, pedBotY + 1); ctx.lineTo(stemMidX, stemBotY - 1);
          ctx.stroke();

          // 4. Dual-Zone Resistive Ceramic Heater Pedestal
          const pedL = r.x + site.iPedL * cellW;
          const pedR = r.x + (site.iPedR + 1) * cellW;
          const inZL = r.x + site.iInnerZoneL * cellW;
          const inZR = r.x + (site.iInnerZoneR + 1) * cellW;

          const pedGrad = ctx.createLinearGradient(pedL, pedTopY, pedL, pedBotY);
          pedGrad.addColorStop(0, '#78716c');
          pedGrad.addColorStop(0.45, '#57534e');
          pedGrad.addColorStop(1, '#44403c');
          ctx.fillStyle = pedGrad;
          ctx.fillRect(pedL, pedTopY, pedR - pedL, pedH);
          ctx.strokeStyle = '#1c1917';
          ctx.lineWidth = 1.15;
          ctx.strokeRect(pedL, pedTopY, pedR - pedL, pedH);

          ctx.fillStyle = `rgba(251, 146, 60, ${0.10 + 0.16 * innerPwr})`;
          ctx.fillRect(inZL, pedTopY + 1, inZR - inZL, pedH - 2);
          ctx.fillStyle = `rgba(245, 158, 11, ${0.12 + 0.18 * outerPwr})`;
          ctx.fillRect(pedL + 1, pedTopY + 1, Math.max(2, inZL - pedL - 1), pedH - 2);
          ctx.fillRect(inZR, pedTopY + 1, Math.max(2, pedR - inZR - 1), pedH - 2);

          ctx.save();
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2.5, 2]);
          ctx.beginPath();
          ctx.moveTo(inZL, pedTopY); ctx.lineTo(inZL, pedBotY);
          ctx.moveTo(inZR, pedTopY); ctx.lineTo(inZR, pedBotY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();

          // Vacuum Chuck micro-grooves
          const vacGrooveY = pedTopY + Math.min(pedH * 0.30, 5.5);
          const vacGrooveDepthP = Math.max(2.0, Math.min(3.2, pedH * 0.18));
          ctx.strokeStyle = vacClampedPyra ? '#38bdf8' : '#94a3b8';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(wL + 8, vacGrooveY);
          ctx.lineTo(wR - 8, vacGrooveY);
          ctx.stroke();
          for (let gk = 0; gk < 5; gk++) {
            const gx = (wL + 8) + (gk / 4) * Math.max(8, (wR - wL) - 16);
            ctx.fillStyle = vacClampedPyra ? '#0284c7' : '#64748b';
            ctx.fillRect(gx - 2.0, pedTopY, 4.0, vacGrooveDepthP);
          }

          // Embedded Resistive Heater Coils
          const coilYP = pedTopY + pedH * 0.68;
          drawCoilDots(inZL + 2, inZR - 2, coilYP, 5, innerPwr, `rgba(251, 146, 60, ${0.48 + 0.50 * innerPwr})`, '#7c2d12');
          drawCoilDots(pedL + 1, inZL - 1, coilYP, 2, outerPwr, `rgba(250, 204, 21, ${0.50 + 0.48 * outerPwr})`, '#854d0e');
          drawCoilDots(inZR + 1, pedR - 1, coilYP, 2, outerPwr, `rgba(250, 204, 21, ${0.50 + 0.48 * outerPwr})`, '#854d0e');

          // 5. Process Seat faint dashed outline ONLY (zero fill, no ghost wafer when lifted!)
          if (pinsRaisedPyra && Number.isFinite(wL) && Number.isFinite(wR) && wR > wL + 4) {
            ctx.save();
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.40)';
            ctx.lineWidth = 0.85;
            ctx.setLineDash([3.5, 3.5]);
            ctx.strokeRect(wL + 0.5, wTopY + 0.5, (wR - wL) - 1, Math.max(2, wH - 1));
            ctx.setLineDash([]);
            ctx.restore();
          }
        }

        // Draw synchronized 3× Lift Pins on BOTH Site A & Site B before wafers so raised pins cleanly touch wafer backsides
        if (lpSpecPyra) {
          this.drawLiftPinsSide(ctx, lpSpecPyra);
        }

        // 5b. Draw Dual-Zone Pedestal INNER / ZONE & OUTER labels + raised Process Seat caption AFTER Lift Pins,
        //     strictly placed in clear unobstructed bays between the 3 Lift Pin guide tubes so NO letter is ever cut!
        const vacGrooveYLabel = pedTopY + Math.min(pedH * 0.30, 5.5);
        const coilYLabel = pedTopY + pedH * 0.68;
        const pedLblY = 0.5 * (vacGrooveYLabel + (coilYLabel - 2.2));
        const isPyraTwinLpLabel = !!(lpSpecPyra && Array.isArray(lpSpecPyra.pinGroups) && lpSpecPyra.pinGroups.length > 1);
        const halfTubePx = 0.5 * (isPyraTwinLpLabel
          ? Math.max(3.6, Math.min(5.2, (lpSpecPyra ? lpSpecPyra.tubeDiaMm : 6.0) * cellW))
          : Math.max(4.8, Math.min(7.4, (lpSpecPyra ? lpSpecPyra.tubeDiaMm : 6.0) * cellW)));

        for (let sk = 0; sk < sites.length; sk++) {
          const site = sites[sk];
          const wL = r.x + site.iWaferL * cellW;
          const wR = r.x + (site.iWaferR + 1) * cellW;
          const pedL = r.x + site.iPedL * cellW;
          const pedR = r.x + (site.iPedR + 1) * cellW;
          const inZL = r.x + site.iInnerZoneL * cellW;
          const inZR = r.x + (site.iInnerZoneR + 1) * cellW;

          // Resolve sorted Lift Pin X positions for this site (Pin 2 left, Pin 1 center, Pin 3 right)
          let sitePinXs = [];
          if (lpSpecPyra && Array.isArray(lpSpecPyra.pinGroups)) {
            const grp = lpSpecPyra.pinGroups.find((pg) => pg.siteId === site.id);
            if (grp && Array.isArray(grp.pins)) {
              sitePinXs = grp.pins.map((p) => p.cx).sort((a, b) => a - b);
            }
          } else if (lpSpecPyra && Array.isArray(lpSpecPyra.pins)) {
            sitePinXs = lpSpecPyra.pins.map((p) => p.cx).sort((a, b) => a - b);
          }

          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(28, 25, 23, 0.88)';
          ctx.lineWidth = 2.0;

          // Inner Zone labels placed strictly inside the two clear bays flanking center Lift Pin 1
          if (sitePinXs.length >= 3) {
            const leftBayL = sitePinXs[0] + halfTubePx + 1.0;
            const leftBayR = sitePinXs[1] - halfTubePx - 1.0;
            const rightBayL = sitePinXs[1] + halfTubePx + 1.0;
            const rightBayR = sitePinXs[2] - halfTubePx - 1.0;
            const leftBayW = leftBayR - leftBayL;
            const rightBayW = rightBayR - rightBayL;
            const minBayW = Math.min(leftBayW, rightBayW);

            if (minBayW >= 15) {
              let fontPx = 6.6;
              ctx.font = `700 ${fontPx}px "Helvetica Neue", "Inter", sans-serif`;
              const wInnerRef = ctx.measureText('INNER').width;
              if (wInnerRef > minBayW - 1.5) {
                fontPx = Math.max(5.2, fontPx * ((minBayW - 1.5) / Math.max(1, wInnerRef)));
                ctx.font = `700 ${fontPx.toFixed(2)}px "Helvetica Neue", "Inter", sans-serif`;
              }
              const leftCx = 0.5 * (leftBayL + leftBayR);
              const rightCx = 0.5 * (rightBayL + rightBayR);
              ctx.strokeText('INNER', leftCx, pedLblY);
              ctx.fillStyle = '#fefce8';
              ctx.fillText('INNER', leftCx, pedLblY);
              ctx.strokeText('ZONE', rightCx, pedLblY);
              ctx.fillText('ZONE', rightCx, pedLblY);
            } else if ((inZR - inZL) >= 34) {
              // Ultra-narrow fallback: crisp dark pill over center so label stays 100% legible
              ctx.font = '700 6.0px "Helvetica Neue", "Inter", sans-serif';
              const midX = 0.5 * (inZL + inZR);
              const tw = ctx.measureText('INNER').width + 5;
              ctx.fillStyle = 'rgba(28, 25, 23, 0.90)';
              this.roundRect(ctx, midX - tw * 0.5, pedLblY - 4.5, tw, 9, 1.5);
              ctx.fill();
              ctx.fillStyle = '#fefce8';
              ctx.fillText('INNER', midX, pedLblY + 0.3);
            }

            // Process Seat micro-label cleanly placed in unobstructed left/right bay (never bisected by Lift Pin 1)
            if (pinsRaisedPyra && (wTopY - waferBotYDrawP) >= 13) {
              const seatY = wTopY - 5.2;
              const seatBayCx = 0.5 * (leftBayL + leftBayR);
              ctx.font = '600 6.4px "SF Mono", "JetBrains Mono", monospace';
              const fullSeatW = ctx.measureText('Process Seat').width;
              const seatTxt = leftBayW >= fullSeatW + 2 ? 'Process Seat' : (leftBayW >= 18 ? 'Seat' : '');
              if (seatTxt) {
                ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
                ctx.lineWidth = 1.8;
                ctx.strokeText(seatTxt, seatBayCx, seatY);
                ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
                ctx.fillText(seatTxt, seatBayCx, seatY);
              }
            }
          } else if ((inZR - inZL) >= 40) {
            ctx.font = '700 6.5px "Helvetica Neue", "Inter", sans-serif';
            ctx.strokeText('INNER ZONE', 0.5 * (inZL + inZR), pedLblY);
            ctx.fillStyle = '#fefce8';
            ctx.fillText('INNER ZONE', 0.5 * (inZL + inZR), pedLblY);
          }

          // Outer Zone labels (left & right outer zones contain ZERO Lift Pins!)
          const outW = Math.min(inZL - pedL, pedR - inZR) - 2;
          if (outW >= 12) {
            let outFontPx = 6.4;
            ctx.font = `700 ${outFontPx}px "Helvetica Neue", "Inter", sans-serif`;
            const wOuter = ctx.measureText('OUTER').width;
            let outTxt = 'OUTER';
            if (wOuter <= outW - 1) {
              outTxt = 'OUTER';
            } else if (wOuter * (5.3 / outFontPx) <= outW - 1) {
              outFontPx = Math.max(5.3, outFontPx * ((outW - 1) / wOuter));
              ctx.font = `700 ${outFontPx.toFixed(2)}px "Helvetica Neue", "Inter", sans-serif`;
              outTxt = 'OUTER';
            } else {
              outTxt = 'OUT';
              const wOut = ctx.measureText('OUT').width;
              if (wOut > outW - 1) {
                outFontPx = Math.max(5.2, outFontPx * ((outW - 1) / Math.max(1, wOut)));
                ctx.font = `700 ${outFontPx.toFixed(2)}px "Helvetica Neue", "Inter", sans-serif`;
              }
            }
            ctx.strokeStyle = 'rgba(28, 25, 23, 0.88)';
            ctx.lineWidth = 2.0;
            ctx.fillStyle = '#fefce8';
            const outLCx = 0.5 * (pedL + inZL);
            const outRCx = 0.5 * (inZR + pedR);
            ctx.strokeText(outTxt, outLCx, pedLblY);
            ctx.fillText(outTxt, outLCx, pedLblY);
            ctx.strokeText(outTxt, outRCx, pedLblY);
            ctx.fillText(outTxt, outRCx, pedLblY);
          }
          ctx.restore();
        }

        // 6. 300 mm Silicon Wafers on BOTH Site A & Site B (shaded symmetrically from PyraThermalModel, 0 RPM)
        const waferHalfMmP = (s.getChamber().waferDiaMm || 300) * 0.5;
        const pyraWaferColor = (tC) => {
          const tn = Math.max(0, Math.min(1, (tC - 100) / 450));
          const cr = Math.round(120 + 125 * Math.pow(tn, 0.65));
          const cg = Math.round(92 + 68 * Math.pow(tn, 1.1) - 18 * tn);
          const cb = Math.round(125 - 88 * tn);
          return `rgb(${cr}, ${cg}, ${cb})`;
        };
        for (let sk = 0; sk < sites.length; sk++) {
          const site = sites[sk];
          const wL = r.x + site.iWaferL * cellW;
          const wR = r.x + (site.iWaferR + 1) * cellW;
          if (s.pyraThermalModel && typeof s.pyraThermalModel.sampleWaferTempC === 'function') {
            const wGradP = ctx.createLinearGradient(wL, waferTopYDrawP, wR, waferTopYDrawP);
            for (let k = 0; k <= 12; k++) {
              const frac = k / 12;
              const rAbsMm = Math.abs(frac * 2 - 1) * waferHalfMmP;
              wGradP.addColorStop(frac, pyraWaferColor(s.pyraThermalModel.sampleWaferTempC(rAbsMm)));
            }
            ctx.fillStyle = wGradP;
          } else {
            ctx.fillStyle = pyraWaferColor(s.params.waferTempC || 350);
          }
          ctx.fillRect(wL, waferTopYDrawP, wR - wL, waferHDrawP);
          ctx.strokeStyle = pinsRaisedPyra ? '#b45309' : '#0f172a';
          ctx.lineWidth = pinsRaisedPyra ? 1.4 : 1.1;
          ctx.strokeRect(wL, waferTopYDrawP, wR - wL, waferHDrawP);
        }

        this.pyraPedMidY = pedTopY + pedH * 0.5;
        return;
      }

      if (g.isLaserDsa) {
        // =========================================================================
        // AMAT VANTAGE® ASTRA™ DSA INTERNAL HARDWARE (Right Inlet -> Left Door-side Exhaust):
        //   1. Complete Continuous Airtight Top Quartz Window (316 mm, covering entire 300 mm wafer scan width; NO Window Purge)
        //   2. External Moving Gantry Carriage + Diode Laser Optics Head at fixed height tracking scanXMm
        //   3. 90° Strictly Vertical Laser Beam penetrating continuous Quartz Window straight down to wafer surface
        //   4. Right-side Main Process Gas Inlet (3 o'clock, opposite Door) -> Left-side Open-Top Quartz Riverbed -> Door-side Exhaust
        //   5. Heated Vacuum Chuck (100–500°C heater coils + top vacuum grooves + suction channels + Chuck Vac status)
        //   6. Precision X-Y Scanning Stage base with linear guide rails
        //   7. v99: SiC Shadow Ring (226) + 3× Shadow Pins (232) + 3× Wafer Lift Pins (230) with Process / Two-Stage Transfer states
        // =========================================================================
        const chCfgDsa = s.getChamber();
        const dsa = (s.metrics && s.metrics.dsa) || (s.dsaThermalModel ? s.dsaThermalModel.getState() : null);
        const dsaPinsRaised = this.isLiftPinsRaisedSide();
        const preheatC = dsa ? dsa.preheatTempC : (s.params.waferTempC || 350);
        const peakC = dsa ? dsa.peakTempC : 1100;
        const scanXMm = dsa ? dsa.scanXMm : 0;
        const scanDir = dsa ? dsa.scanDirection : 1;
        const vacClamped = dsaPinsRaised ? false : (dsa ? (dsa.vacuumChuckClamped !== false) : true);

        const wL = r.x + g.iWaferL * cellW;
        const wR = r.x + (g.iWaferR + 1) * cellW;
        const wBotY0 = r.y + (s.ny - g.jWaferBot) * cellH;
        // Exact physical 780 µm (0.78 mm) silicon wafer thickness proportion on Astra DSA (v98)
        const physWaferH = (((chCfgDsa.waferThickMm || 0.78) * 1e-3) / Math.max(1e-6, s.H)) * r.h;
        const wH = Math.max(2.3, physWaferH);
        const wTopY0 = wBotY0 - wH;

        const winL = r.x + g.iLaserWinL * cellW;
        const winR = r.x + (g.iLaserWinR + 1) * cellW;
        const winTopY = r.y;
        const winBotY = r.y + (s.ny - g.jLaserWinBot) * cellH;
        const winMidX = 0.5 * (winL + winR);

        // Crisp blue port lip at Right Main Gas Inlet (i = nx) & violet port lip at Left Door-side Exhaust (i = iChamL)
        const inTopPx = r.y + (s.ny - 1 - g.jInletTop) * cellH;
        const inBotPx = r.y + (s.ny - g.jInletBot) * cellH;
        const exhTopPx = r.y + (s.ny - 1 - g.jExhSideTop) * cellH;
        const exhBotPx = r.y + (s.ny - g.jExhSideBot) * cellH;
        const exhMidPx = 0.5 * (exhTopPx + exhBotPx);
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(r.x + r.w - 2.2, inTopPx, 2.8, Math.max(8, inBotPx - inTopPx));
        ctx.fillStyle = '#7c3aed';
        ctx.fillRect(xChamPx - 0.6, exhTopPx, 2.8, Math.max(8, exhBotPx - exhTopPx));

        // Compute SiC Shadow Ring (226) and 780 µm Wafer elevations for Process vs Two-Stage Transfer (US7923280B2):
        //   - Process (!dsaPinsRaised): Wafer seated on Chuck (wBotY0); SiC Shadow Ring seated on outer Chuck perimeter
        //     with cutaway overhang lip hovering < 2 mm above wafer top.
        //   - Transfer (dsaPinsRaised): Stage 1 longer Shadow Pins (232) lift SiC Shadow Ring HIGH (near upper exhaust slit);
        //     Stage 2 shorter Wafer Lift Pins (230) lift 780 µm Wafer to MIDDLE Slit Valve plane, creating a wide robot-blade corridor!
        const hasShadowRingDraw = !!(g.hasShadowRing && Number.isFinite(g.iShadowOutL) && g.iShadowOutL >= 0);
        const shBotY0 = wBotY0;
        const shTopY0 = hasShadowRingDraw ? (r.y + (s.ny - 1 - g.jShadowTop) * cellH) : (wBotY0 - 11);
        const shLipBotY0 = hasShadowRingDraw ? (r.y + (s.ny - g.jShadowLipBot) * cellH) : (wTopY0 - 3.5);
        const shBodyH = Math.max(6.5, shBotY0 - shTopY0);
        const shLipH = Math.max(2.6, Math.min(shBodyH - 3.0, shLipBotY0 - shTopY0));

        let shTopY = shTopY0;
        let shBotY = shBotY0;
        let shLipBotY = shLipBotY0;
        let wBotY = wBotY0;
        let wTopY = wTopY0;
        if (dsaPinsRaised) {
          // Stage 1: SiC Shadow Ring lifted high by longer outer Shadow Pins (232), cleanly below Transfer banner & Quartz Window
          shTopY = Math.max(winBotY + 21.0, Math.min(exhTopPx + 1.5, wBotY0 - shBodyH - 28));
          shBotY = shTopY + shBodyH;
          shLipBotY = shTopY + shLipH;
          // Stage 2: 780 µm Wafer lifted to middle Slit Valve transfer plane by 3× Wafer Lift Pins (230)
          const minWaferTop = shBotY + 10.5; // Clear robot-blade corridor between Shadow Ring & Wafer
          const maxWaferBot = wBotY0 - 10.0; // Clear lower lift gap above Heated Vacuum Chuck
          const targetBot = Math.max(minWaferTop + wH, Math.min(maxWaferBot, exhMidPx + 5.5));
          wBotY = targetBot;
          wTopY = wBotY - wH;
        }

        // 1b. Astra DSA Open-Top Quartz Riverbed Flow-Guide Insert (v98, 開放式塊狀石英河道導流槽):
        //     - Exhaust mouth itself stays 100% OPEN (NO vertical perforated plate covering the opening!).
        //     - Seated on left flush deck between Heated Vacuum Chuck & Slit Valve / Door-side Exhaust:
        //       (a) Translucent far-side curved Quartz Riverbank elevation behind the open centerline channel
        //       (b) Solid foreground machined Quartz Trough Bed + chamfered upstream entry ramp flush with exhaust sill
        if (g.hasQuartzFlowGuide && Number.isFinite(g.iQuartzL) && Number.isFinite(g.iQuartzR)) {
          const qL = r.x + g.iQuartzL * cellW;
          const qR = r.x + (g.iQuartzR + 1) * cellW;
          const qW = Math.max(14, qR - qL);
          const qBotY = wBotY0;
          const qBedTopY = r.y + (s.ny - 1 - g.jQuartzBedTop) * cellH;
          const qBankTopY = Math.max(exhTopPx + 3.0, r.y + (s.ny - 1 - g.jQuartzBankTop) * cellH);
          const rampPx = Math.min(qW * 0.24, Math.max(6.0, 6.0 * cellW));

          ctx.save();
          // (a) Background translucent curved Quartz Riverbank elevation (perspective view of far riverbank wall)
          const bankGrad = ctx.createLinearGradient(qL, qBankTopY, qR, qBedTopY);
          bankGrad.addColorStop(0.0, 'rgba(186, 230, 253, 0.30)');
          bankGrad.addColorStop(0.55, 'rgba(224, 242, 254, 0.22)');
          bankGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.14)');
          ctx.beginPath();
          ctx.moveTo(qL, qBedTopY);
          ctx.lineTo(qL, qBankTopY);
          ctx.bezierCurveTo(
            qL + qW * 0.38, qBankTopY,
            qL + qW * 0.68, qBankTopY + (qBedTopY - qBankTopY) * 0.35,
            qR - rampPx * 0.55, qBedTopY
          );
          ctx.closePath();
          ctx.fillStyle = bankGrad;
          ctx.fill();

          // Subtle diagonal glass highlight streaks clipped inside the far-side quartz riverbank
          ctx.save();
          ctx.clip();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
          ctx.lineWidth = 0.85;
          for (let gx = qL - 10; gx < qR + 12; gx += 9) {
            ctx.beginPath();
            ctx.moveTo(gx, qBedTopY);
            ctx.lineTo(gx + 7, qBankTopY);
            ctx.stroke();
          }
          ctx.restore();

          // Dashed translucent upper contour of the far-side quartz riverbank rim
          ctx.strokeStyle = 'rgba(2, 132, 199, 0.72)';
          ctx.lineWidth = 1.05;
          ctx.setLineDash([3.5, 2.2]);
          ctx.beginPath();
          ctx.moveTo(qL + 0.5, qBankTopY);
          ctx.bezierCurveTo(
            qL + qW * 0.38, qBankTopY,
            qL + qW * 0.68, qBankTopY + (qBedTopY - qBankTopY) * 0.35,
            qR - rampPx * 0.55, qBedTopY
          );
          ctx.stroke();
          ctx.setLineDash([]);

          // (b) Foreground solid Quartz Trough Bed + chamfered upstream entry ramp (flush with exhaust sill)
          const bedGrad = ctx.createLinearGradient(qL, qBedTopY, qL, qBotY);
          bedGrad.addColorStop(0.0, 'rgba(224, 242, 254, 0.94)');
          bedGrad.addColorStop(0.45, 'rgba(186, 230, 253, 0.90)');
          bedGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.95)');
          ctx.beginPath();
          ctx.moveTo(qL, qBotY);
          ctx.lineTo(qL, qBedTopY);
          ctx.lineTo(qR - rampPx, qBedTopY);
          ctx.lineTo(qR, qBotY);
          ctx.closePath();
          ctx.fillStyle = bedGrad;
          ctx.fill();
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.15;
          ctx.stroke();

          // Crisp quartz glass bevel ticks along trough bed cross-section
          ctx.strokeStyle = 'rgba(3, 105, 161, 0.35)';
          ctx.lineWidth = 0.75;
          for (let tx = qL + 5; tx < qR - rampPx - 2; tx += 7) {
            ctx.beginPath();
            ctx.moveTo(tx, qBotY - 0.6);
            ctx.lineTo(tx + 2.5, qBedTopY + 0.6);
            ctx.stroke();
          }
          ctx.restore();

          this.dsaQuartzL = qL;
          this.dsaQuartzR = qR;
          this.dsaQuartzTopY = qBankTopY;
          this.dsaQuartzBedTopY = qBedTopY;
          this.dsaExhInsL = null;
        } else {
          this.dsaQuartzL = null;
          this.dsaExhInsL = null;
        }

        // 2. 90° Strictly Vertical Laser Beam from External Moving Gantry Optics Head -> Wafer Surface
        //    (x-coordinate strictly equals moving head center = focalPx; NEVER oblique! Paused in standby during Transfer!)
        const gantry = this.dsaGantryGeom || {
          headBotY: r.y - 10,
          headH: 20,
          headTopY: r.y - 30,
          railTopY: r.y - 39,
          railH: 7.5,
          railL: xChamPx - 4,
          railR: r.x + r.w + 4
        };
        const focalPhysX = g.xCenter + (dsaPinsRaised ? 0 : scanXMm) * 1e-3;
        const focalPx = Math.max(wL + 2, Math.min(wR - 2, this.physToCanvas(focalPhysX, 0).cx));
        const headCx = focalPx;

        ctx.save();
        if (!dsaPinsRaised) {
          const beamOuterHalfW = 4.6;
          const beamGrad = ctx.createLinearGradient(headCx - beamOuterHalfW, 0, headCx + beamOuterHalfW, 0);
          beamGrad.addColorStop(0.0, 'rgba(244, 63, 94, 0)');
          beamGrad.addColorStop(0.24, 'rgba(249, 115, 22, 0.36)');
          beamGrad.addColorStop(0.50, 'rgba(254, 240, 138, 0.88)');
          beamGrad.addColorStop(0.76, 'rgba(249, 115, 22, 0.36)');
          beamGrad.addColorStop(1.0, 'rgba(244, 63, 94, 0)');
          ctx.fillStyle = beamGrad;
          ctx.fillRect(headCx - beamOuterHalfW, gantry.headBotY, beamOuterHalfW * 2, Math.max(4, wTopY - gantry.headBotY));

          // Vertical 90° laser centerline (exact x = headCx = focalPx)
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(headCx, gantry.headBotY);
          ctx.lineTo(headCx, wTopY);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(headCx, gantry.headBotY);
          ctx.lineTo(headCx, wTopY);
          ctx.stroke();

          // Subtle 90° right-angle incidence indicator at wafer surface
          const sqSz = 5.5;
          const sqDir = headCx < winMidX ? 1 : -1;
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.78)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(headCx + sqDir * sqSz, wTopY - 0.5);
          ctx.lineTo(headCx + sqDir * sqSz, wTopY - sqSz);
          ctx.lineTo(headCx, wTopY - sqSz);
          ctx.stroke();

          const hotRad = Math.max(10, Math.min(22, (wR - wL) * 0.06));
          const hotGrad = ctx.createRadialGradient(focalPx, wTopY, 1.5, focalPx, wTopY, hotRad);
          hotGrad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
          hotGrad.addColorStop(0.32, 'rgba(254, 215, 170, 0.80)');
          hotGrad.addColorStop(0.65, 'rgba(239, 68, 68, 0.42)');
          hotGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
          ctx.fillStyle = hotGrad;
          ctx.beginPath();
          ctx.arc(focalPx, wTopY, hotRad, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Safe laser standby optical axis during Two-Stage Transfer
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
          ctx.lineWidth = 1.0;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(headCx, gantry.headBotY);
          ctx.lineTo(headCx, wTopY);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();

        // 3. Complete Continuous Airtight Top Quartz Window (CELL_LASER_WINDOW, 316 mm wide — unbroken & sealed!)
        const winOuterTopY = winTopY - 4.0;
        const winDrawH = Math.max(7, winBotY - winOuterTopY);
        const qWinGrad = ctx.createLinearGradient(winL, winOuterTopY, winL, winBotY);
        qWinGrad.addColorStop(0, 'rgba(186, 230, 253, 0.76)');
        qWinGrad.addColorStop(0.45, 'rgba(240, 249, 255, 0.62)');
        qWinGrad.addColorStop(1, 'rgba(125, 211, 252, 0.78)');
        ctx.fillStyle = qWinGrad;
        ctx.fillRect(winL, winOuterTopY, winR - winL, winDrawH);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.3;
        ctx.strokeRect(winL, winOuterTopY, winR - winL, winDrawH);
        ctx.save();
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.30)';
        ctx.lineWidth = 0.8;
        for (let gx = winL + 10; gx < winR - 6; gx += 20) {
          ctx.beginPath();
          ctx.moveTo(gx, winBotY - 1);
          ctx.lineTo(gx + 5, winOuterTopY + 1);
          ctx.stroke();
        }
        if (!dsaPinsRaised) {
          // Subtle transmitted beam core inside continuous quartz glass thickness
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(headCx, winOuterTopY + 0.5);
          ctx.lineTo(headCx, winBotY - 0.5);
          ctx.stroke();
        }
        // Airtight crimson O-ring seals clamping left & right edges of continuous Quartz Window to chamber lid
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(winL - 0.6, winTopY - 2.0, 1.8, 0, Math.PI * 2);
        ctx.arc(winR + 0.6, winTopY - 2.0, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // 3a. External Moving Gantry Carriage + Diode Laser Optics Head (fixed height, strictly OUTSIDE chamber!)
        ctx.save();
        const headW = Math.max(46, Math.min(64, (wR - wL) * 0.21));
        const headX = headCx - headW * 0.5;
        const carrW = Math.max(24, headW * 0.58);
        const carrX = headCx - carrW * 0.5;
        const carrY = gantry.railTopY - 1.5;
        const carrH = gantry.railH + 3.5;

        // Gantry linear-bearing carriage riding on horizontal guide rail
        ctx.fillStyle = '#475569';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.1;
        this.roundRect(ctx, carrX, carrY, carrW, carrH, 1.5);
        ctx.fill();
        ctx.stroke();

        // Horizontal motion cue arrow beside carriage showing live scan direction (active only in Process)
        if (!dsaPinsRaised) {
          const dirArrX0 = scanDir > 0 ? (carrX + carrW + 3) : (carrX - 3);
          const dirArrX1 = scanDir > 0 ? Math.min(gantry.railR - 9, carrX + carrW + 15) : Math.max(gantry.railL + 9, carrX - 15);
          if (Math.abs(dirArrX1 - dirArrX0) >= 6) {
            this.drawFlowArrow(ctx, dirArrX0, gantry.railTopY + gantry.railH * 0.5, dirArrX1, gantry.railTopY + gantry.railH * 0.5, '#0284c7', 1.35);
          }
        }

        // Diode Laser Optics Head housing suspended below carriage at fixed height (strictly OUTSIDE chamber!)
        const headGrad = ctx.createLinearGradient(headX, gantry.headTopY, headX, gantry.headBotY);
        headGrad.addColorStop(0, '#1e293b');
        headGrad.addColorStop(0.55, '#334155');
        headGrad.addColorStop(1, '#475569');
        ctx.fillStyle = headGrad;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.25;
        this.roundRect(ctx, headX, gantry.headTopY, headW, gantry.headH, 2);
        ctx.fill();
        ctx.stroke();

        // Internal diode laser bar + cylindrical focusing lens icon + bottom exit nozzle centered at headCx
        ctx.fillStyle = dsaPinsRaised ? '#64748b' : '#f43f5e';
        ctx.fillRect(headCx - headW * 0.30, gantry.headTopY + 3.0, headW * 0.60, 3.2);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.88)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.ellipse(headCx, gantry.headBotY - 5.2, headW * 0.24, 2.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = dsaPinsRaised ? '#94a3b8' : '#fef08a';
        ctx.strokeStyle = dsaPinsRaised ? '#334155' : '#b45309';
        ctx.lineWidth = 0.8;
        ctx.fillRect(headCx - 4.5, gantry.headBotY - 1.6, 9.0, 2.4);
        ctx.strokeRect(headCx - 4.5, gantry.headBotY - 1.6, 9.0, 2.4);

        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 6.6px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(dsaPinsRaised ? 'LASER OFF' : 'LASER HEAD', headCx, gantry.headTopY + 10.6);
        ctx.restore();

        this.dsaWinL = winL;
        this.dsaWinR = winR;
        this.dsaWinOuterTopY = winOuterTopY;

        // 3b. Flush Chamber Floor / Stage Deck (solid metal base flush with Vacuum Chuck top / wBotY0; NO side recesses!)
        const stL = r.x + g.iStageL * cellW;
        const stR = r.x + (g.iStageR + 1) * cellW;
        const stTopY = r.y + (s.ny - g.jChuckBot) * cellH;
        const stBotY = r.y + r.h;
        const stHDraw = Math.max(8, stBotY - stTopY);
        const deckTopY = wBotY0;
        const deckW = (r.x + r.w) - xChamPx;
        const deckH = Math.max(12, stBotY - deckTopY);

        const deckGrad = ctx.createLinearGradient(xChamPx, deckTopY, xChamPx, stBotY);
        deckGrad.addColorStop(0, '#cbd5e1');
        deckGrad.addColorStop(0.42, '#94a3b8');
        deckGrad.addColorStop(1, '#64748b');
        ctx.fillStyle = deckGrad;
        ctx.fillRect(xChamPx, deckTopY, deckW, deckH);

        // Subtle metallic cross-section hatch lines across flush chamber floor wings
        ctx.save();
        ctx.beginPath();
        ctx.rect(xChamPx, deckTopY, deckW, deckH);
        ctx.clip();
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.14)';
        ctx.lineWidth = 0.8;
        const deckHatchStep = 7;
        for (let d = -deckH; d < deckW + deckH; d += deckHatchStep) {
          ctx.beginPath();
          ctx.moveTo(xChamPx + d, stBotY);
          ctx.lineTo(xChamPx + d + deckH, deckTopY);
          ctx.stroke();
        }
        ctx.restore();

        // Crisp machined top-surface highlight & outer frame for flush chamber deck
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.78)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(xChamPx + 0.5, deckTopY + 0.8);
        ctx.lineTo(r.x + r.w - 0.5, deckTopY + 0.8);
        ctx.stroke();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.15;
        ctx.strokeRect(xChamPx, deckTopY, deckW, deckH);

        // 4. Precision X-Y Scanning Stage Base (CELL_XY_STAGE)
        const stGrad = ctx.createLinearGradient(stL, stTopY, stL, stBotY);
        stGrad.addColorStop(0, '#dbe3ee');
        stGrad.addColorStop(0.5, '#aebcc9');
        stGrad.addColorStop(1, '#7b8a9e');
        ctx.fillStyle = stGrad;
        ctx.fillRect(stL, stTopY, stR - stL, stHDraw);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.25;
        ctx.strokeRect(stL, stTopY, stR - stL, stHDraw);

        const railY = stTopY + stHDraw * 0.62;
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(stL + 12, railY);
        ctx.lineTo(stR - 12, railY);
        ctx.stroke();
        const stMidX = 0.5 * (stL + stR);
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 7.8px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(dsaPinsRaised ? 'X-Y STAGE · TRANSFER HOME' : (scanDir > 0 ? '↔ X-Y SCAN STAGE  (→)' : '↔ X-Y SCAN STAGE  (←)'), stMidX, stTopY + stHDraw * 0.45);

        // 5. Heated Vacuum Chuck (CELL_HEATED_CHUCK):
        //    - Embedded resistive heater coils / elements
        //    - Top-surface vacuum clamping grooves beneath 300 mm wafer backside
        //    - Internal vacuum exhaust manifold channels + vacuum suction stub
        const chL = r.x + g.iChuckL * cellW;
        const chR = r.x + (g.iChuckR + 1) * cellW;
        const chTopY = wBotY0;
        const chBotY = stTopY;
        const chHDraw = Math.max(12, chBotY - chTopY);
        const preNorm = Math.max(0, Math.min(1, (preheatC - 100) / 400));
        const chGrad = ctx.createLinearGradient(chL, chTopY, chL, chBotY);
        chGrad.addColorStop(0, `rgb(${Math.round(145 + 72 * preNorm)}, ${Math.round(92 + 36 * preNorm)}, ${Math.round(64 - 22 * preNorm)})`);
        chGrad.addColorStop(1, '#475569');
        ctx.fillStyle = chGrad;
        ctx.fillRect(chL, chTopY, chR - chL, chHDraw);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.25;
        ctx.strokeRect(chL, chTopY, chR - chL, chHDraw);

        // Top-surface vacuum clamping grooves + vertical micro-suction channels + internal horizontal vacuum manifold
        const vacHeaderY = chTopY + Math.min(chHDraw * 0.44, 9.5);
        const vacGrooveDepth = Math.max(2.6, Math.min(4.2, chHDraw * 0.20));
        const nGrooves = 6;
        const grooveSpanL = wL + 14;
        const grooveSpanR = wR - 14;
        const vacLineCol = vacClamped ? '#38bdf8' : '#94a3b8';

        // Horizontal internal vacuum manifold gallery inside Heated Vacuum Chuck
        ctx.fillStyle = vacClamped ? '#0c4a6e' : '#334155';
        ctx.fillRect(grooveSpanL, vacHeaderY - 1.3, Math.max(10, grooveSpanR - grooveSpanL), 2.6);
        ctx.strokeStyle = vacLineCol;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(grooveSpanL, vacHeaderY);
        ctx.lineTo(grooveSpanR, vacHeaderY);
        ctx.stroke();

        // Top vacuum grooves recessed directly under wafer backside + vertical suction risers
        for (let gk = 0; gk < nGrooves; gk++) {
          const gx = grooveSpanL + (gk / (nGrooves - 1)) * Math.max(10, grooveSpanR - grooveSpanL);
          // Recessed vacuum groove slot on chuck top surface
          ctx.fillStyle = vacClamped ? '#0284c7' : '#475569';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.7;
          ctx.fillRect(gx - 3.0, chTopY, 6.0, vacGrooveDepth);
          ctx.strokeRect(gx - 3.0, chTopY, 6.0, vacGrooveDepth);
          // Vertical suction passage to internal vacuum header
          ctx.strokeStyle = vacLineCol;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(gx, chTopY + vacGrooveDepth);
          ctx.lineTo(gx, vacHeaderY);
          ctx.stroke();
        }

        // Vacuum exhaust port exiting chuck underside/right edge toward vacuum line
        const vacStubX = grooveSpanR - 4;
        ctx.fillStyle = vacClamped ? '#0369a1' : '#475569';
        ctx.fillRect(vacStubX - 1.6, vacHeaderY, 3.2, chBotY - vacHeaderY + 4);
        if (vacClamped) {
          this.drawFlowArrow(ctx, vacStubX, vacHeaderY + 1, vacStubX, chBotY + 5, '#38bdf8', 1.15);
        }

        // Embedded resistive heater coils / elements in lower-middle chuck body (below vacuum manifold)
        const coilY = chTopY + chHDraw * 0.76;
        const nCoils = 11;
        ctx.strokeStyle = `rgba(254, 215, 170, ${0.42 + 0.45 * preNorm})`;
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(chL + 12, coilY);
        ctx.lineTo(chR - 12, coilY);
        ctx.stroke();
        for (let ck = 0; ck < nCoils; ck++) {
          const cxCoil = chL + 14 + (ck / (nCoils - 1)) * Math.max(10, (chR - chL) - 28);
          ctx.fillStyle = `rgba(251, 146, 60, ${0.55 + 0.42 * preNorm})`;
          ctx.strokeStyle = '#7c2d12';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(cxCoil, coilY, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // 5b. v99: 3× Wafer Lift Pins (230, r = 95 mm -> projected x = -82.3, 0, +82.3 mm)
        //     & 2× Revolved Outer Shadow Pins (232, r = 158 mm -> x = ±158 mm) with Guide Tubes (236),
        //     Mechanical Upper Stops (242), & Return Guide Springs (244) per US7923280B2 Fig. 2 & Fig. 6
        if (hasShadowRingDraw) {
          ctx.save();
          const liftPcrMm = chCfgDsa.liftPinPcrMm || 95.0;
          const liftAngles = Array.isArray(chCfgDsa.liftPinAnglesDeg) ? chCfgDsa.liftPinAnglesDeg : [90, 210, 330];
          const liftPinXs = liftAngles.map((deg) => {
            const xm = liftPcrMm * Math.cos((deg * Math.PI) / 180) * 1e-3;
            return this.physToCanvas(g.xCenter + xm, 0).cx;
          });
          const shadowPcrMm = chCfgDsa.shadowPinPcrMm || 158.0;
          const spLx = this.physToCanvas(g.xCenter - shadowPcrMm * 1e-3, 0).cx;
          const spRx = this.physToCanvas(g.xCenter + shadowPcrMm * 1e-3, 0).cx;
          const pinStrokeY = dsaPinsRaised ? (chBotY + 3.0) : (stBotY - 4.5);

          // Shared lower lift actuator bar beneath Chuck inside X-Y Stage cavity
          const barL = Math.min(spLx, ...liftPinXs) - 4;
          const barR = Math.max(spRx, ...liftPinXs) + 4;
          ctx.fillStyle = dsaPinsRaised ? '#d97706' : '#475569';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.85;
          ctx.fillRect(barL, pinStrokeY, barR - barL, 3.0);
          ctx.strokeRect(barL, pinStrokeY, barR - barL, 3.0);

          // (a) 3× Wafer Lift Pins (230) passing vertically through Heated Vacuum Chuck bores
          const lpW = Math.max(2.2, Math.min(3.2, 3.0 * cellW));
          const lpBoreW = lpW + 2.2;
          for (const px of liftPinXs) {
            // Vertical Chuck guide bore sleeve
            ctx.fillStyle = 'rgba(15, 23, 42, 0.52)';
            ctx.fillRect(px - lpBoreW * 0.5, chTopY, lpBoreW, chHDraw);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
            ctx.lineWidth = 0.6;
            ctx.strokeRect(px - lpBoreW * 0.5, chTopY, lpBoreW, chHDraw);

            // Lift pin rod (retracted flush inside bore when Process; extended up to wBotY when Transfer)
            const lpTopY = dsaPinsRaised ? wBotY : (chTopY + 1.5);
            const lpGrad = ctx.createLinearGradient(px - lpW * 0.5, 0, px + lpW * 0.5, 0);
            if (dsaPinsRaised) {
              lpGrad.addColorStop(0.0, '#b45309');
              lpGrad.addColorStop(0.45, '#fde68a');
              lpGrad.addColorStop(1.0, '#92400e');
            } else {
              lpGrad.addColorStop(0.0, '#64748b');
              lpGrad.addColorStop(0.45, '#e2e8f0');
              lpGrad.addColorStop(1.0, '#334155');
            }
            ctx.fillStyle = lpGrad;
            ctx.fillRect(px - lpW * 0.5, lpTopY, lpW, Math.max(2, pinStrokeY - lpTopY));
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 0.7;
            ctx.strokeRect(px - lpW * 0.5, lpTopY, lpW, Math.max(2, pinStrokeY - lpTopY));

            // Small chamfered contact tip pad touching wafer underside when raised
            if (dsaPinsRaised) {
              ctx.fillStyle = '#fef3c7';
              ctx.strokeStyle = '#92400e';
              ctx.lineWidth = 0.75;
              ctx.fillRect(px - lpW * 0.75, lpTopY, lpW * 1.5, 1.8);
              ctx.strokeRect(px - lpW * 0.75, lpTopY, lpW * 1.5, 1.8);
            }
          }

          // (b) Left & Right Longer Shadow Pins (232) at outer Chuck perimeter (x = ±158 mm)
          //     with Guide Tubes (236), Mechanical Upper Stops (242), & Coil Guide Springs (244)
          const spW = Math.max(2.4, Math.min(3.4, 3.0 * cellW));
          const spTubeW = spW + 2.6;
          for (const spx of [spLx, spRx]) {
            // Guide Tube (236) passing through outer Chuck edge down into deck
            ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
            ctx.fillRect(spx - spTubeW * 0.5, chTopY, spTubeW, chHDraw + 3);
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 0.65;
            ctx.strokeRect(spx - spTubeW * 0.5, chTopY, spTubeW, chHDraw + 3);

            // Mechanical Upper Stop Collar (242) near bottom of Chuck guide tube
            const stopY = chBotY - 1.5;
            ctx.fillStyle = dsaPinsRaised ? '#f59e0b' : '#94a3b8';
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 0.7;
            ctx.fillRect(spx - spTubeW * 0.85, stopY, spTubeW * 1.7, 2.4);
            ctx.strokeRect(spx - spTubeW * 0.85, stopY, spTubeW * 1.7, 2.4);

            // Return Guide Spring (244) coiled between stop collar and lower actuator bar
            const sprTop = stopY + 2.6;
            const sprBot = Math.max(sprTop + 3.0, pinStrokeY - 0.5);
            const nZig = 4;
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            for (let zk = 0; zk <= nZig; zk++) {
              const zy = sprTop + (zk / nZig) * (sprBot - sprTop);
              const zx = spx + (zk % 2 === 0 ? -spTubeW * 0.6 : spTubeW * 0.6);
              if (zk === 0) ctx.moveTo(spx, sprTop);
              else ctx.lineTo(zx, zy);
            }
            ctx.lineTo(spx, sprBot);
            ctx.stroke();

            // Longer Shadow Pin rod (retracted inside guide tube when Process; extended HIGH to shBotY when Transfer)
            const spTopY = dsaPinsRaised ? shBotY : (chTopY + 1.0);
            const spGrad = ctx.createLinearGradient(spx - spW * 0.5, 0, spx + spW * 0.5, 0);
            if (dsaPinsRaised) {
              spGrad.addColorStop(0.0, '#c2410c');
              spGrad.addColorStop(0.45, '#fed7aa');
              spGrad.addColorStop(1.0, '#7c2d12');
            } else {
              spGrad.addColorStop(0.0, '#475569');
              spGrad.addColorStop(0.45, '#f1f5f9');
              spGrad.addColorStop(1.0, '#1e293b');
            }
            ctx.fillStyle = spGrad;
            ctx.fillRect(spx - spW * 0.5, spTopY, spW, Math.max(2, pinStrokeY - spTopY));
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 0.75;
            ctx.strokeRect(spx - spW * 0.5, spTopY, spW, Math.max(2, pinStrokeY - spTopY));

            // Chamfered tip engaging Shadow Ring underside recess (310) when raised
            if (dsaPinsRaised) {
              ctx.fillStyle = '#ffedd5';
              ctx.strokeStyle = '#9a3412';
              ctx.lineWidth = 0.75;
              ctx.fillRect(spx - spW * 0.75, spTopY, spW * 1.5, 2.0);
              ctx.strokeRect(spx - spW * 0.75, spTopY, spW * 1.5, 2.0);
            }
          }
          ctx.restore();
        }

        // Crisp VACUUM CHUCK label centered cleanly inside chuck body
        ctx.fillStyle = '#fefce8';
        ctx.font = '700 7.6px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('VACUUM CHUCK', 0.5 * (chL + chR), chTopY + chHDraw * 0.58);

        // 6. 300 mm Silicon Wafer (780 µm) with live moving Gaussian hot-spot (Process) or uniform preheat tone (Transfer)
        const wGrad = ctx.createLinearGradient(wL, wTopY, wR, wTopY);
        const nStops = 32;
        const waferHalfMm = chCfgDsa.waferDiaMm * 0.5;
        for (let k = 0; k <= nStops; k++) {
          const frac = k / nStops;
          const xMm = (frac * 2 - 1) * waferHalfMm;
          const tLoc = (!dsaPinsRaised && s.dsaThermalModel && typeof s.dsaThermalModel.sampleCrossSectionSurfaceTempC === 'function')
            ? s.dsaThermalModel.sampleCrossSectionSurfaceTempC(xMm, 7.5)
            : preheatC;
          const hotFrac = dsaPinsRaised ? 0 : Math.max(0, Math.min(1, (tLoc - preheatC) / Math.max(150, peakC - preheatC)));
          if (hotFrac < 0.08) {
            const baseR = Math.round(92 + 55 * preNorm);
            const baseG = Math.round(96 + 22 * preNorm);
            const baseB = Math.round(115 - 35 * preNorm);
            wGrad.addColorStop(frac, `rgb(${baseR},${baseG},${baseB})`);
          } else {
            const cr = Math.round(180 + 75 * Math.pow(hotFrac, 0.45));
            const cg = Math.round(45 + 195 * Math.pow(hotFrac, 1.35));
            const cb = Math.round(25 + 165 * Math.pow(hotFrac, 2.4));
            wGrad.addColorStop(frac, `rgb(${cr},${cg},${cb})`);
          }
        }
        ctx.fillStyle = wGrad;
        ctx.fillRect(wL, wTopY, wR - wL, wH);
        ctx.strokeStyle = dsaPinsRaised ? '#92400e' : '#0f172a';
        ctx.lineWidth = wH < 4.5 ? 0.85 : 1.15;
        ctx.strokeRect(wL, wTopY, wR - wL, wH);

        // 7. v99: Stepped Cutaway SiC Shadow Ring / Energy Blocker (226/300, US7923280B2):
        //    - Left & right cross-sections in authentic dark metallic SiC charcoal-graphite (#334155 / #475569 / #1e293b)
        //    - Outer body (r = 152..164 mm) seats on Heated Vacuum Chuck (or lifted HIGH by Shadow Pins 232 in Transfer)
        //    - Cutaway inner overhang lip (r = 147..152 mm, 3 mm overlap) hovers < 2 mm above wafer top without contact!
        if (hasShadowRingDraw) {
          const shOutL = r.x + g.iShadowOutL * cellW;
          const shBaseInL = r.x + (g.iShadowBaseInL + 1) * cellW;
          const shLipInL = r.x + (g.iShadowLipInL + 1) * cellW;
          const shLipInR = r.x + g.iShadowLipInR * cellW;
          const shBaseInR = r.x + g.iShadowBaseInR * cellW;
          const shOutR = r.x + (g.iShadowOutR + 1) * cellW;

          const drawSicSection = (isLeft) => {
            ctx.save();
            const sicGrad = ctx.createLinearGradient(0, shTopY, 0, shBotY);
            sicGrad.addColorStop(0.0, '#64748b'); // Polished SiC top metallic specular sheen
            sicGrad.addColorStop(0.28, '#334155'); // Sintered SiC dark charcoal body
            sicGrad.addColorStop(0.78, '#1e293b');
            sicGrad.addColorStop(1.0, '#0f172a');

            ctx.beginPath();
            if (isLeft) {
              ctx.moveTo(shOutL, shBotY);
              ctx.lineTo(shOutL, shTopY);
              ctx.lineTo(shLipInL, shTopY);
              ctx.lineTo(shLipInL, shLipBotY);
              ctx.lineTo(shBaseInL, shLipBotY);
              ctx.lineTo(shBaseInL, shBotY);
            } else {
              ctx.moveTo(shOutR, shBotY);
              ctx.lineTo(shOutR, shTopY);
              ctx.lineTo(shLipInR, shTopY);
              ctx.lineTo(shLipInR, shLipBotY);
              ctx.lineTo(shBaseInR, shLipBotY);
              ctx.lineTo(shBaseInR, shBotY);
            }
            ctx.closePath();
            ctx.fillStyle = sicGrad;
            ctx.fill();
            ctx.strokeStyle = dsaPinsRaised ? '#f59e0b' : '#0f172a';
            ctx.lineWidth = dsaPinsRaised ? 1.15 : 1.05;
            ctx.stroke();

            // Crisp SiC top-surface metallic bevel highlight
            ctx.strokeStyle = 'rgba(203, 213, 225, 0.72)';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            if (isLeft) {
              ctx.moveTo(shOutL + 0.8, shTopY + 0.7);
              ctx.lineTo(shLipInL - 0.8, shTopY + 0.7);
            } else {
              ctx.moveTo(shLipInR + 0.8, shTopY + 0.7);
              ctx.lineTo(shOutR - 0.8, shTopY + 0.7);
            }
            ctx.stroke();

            // Small pin-mating recess notch (310) on underside centered over Shadow Pin (232)
            const notchCx = isLeft ? (0.5 * (shOutL + shBaseInL)) : (0.5 * (shBaseInR + shOutR));
            ctx.fillStyle = '#020617';
            ctx.fillRect(notchCx - 2.0, shBotY - 1.6, 4.0, 1.6);
            ctx.restore();
          };

          drawSicSection(true);
          drawSicSection(false);

          this.dsaShadowOutL = shOutL;
          this.dsaShadowOutR = shOutR;
          this.dsaShadowBaseInR = shBaseInR;
          this.dsaShadowTopY = shTopY;
          this.dsaShadowBotY = shBotY;
        } else {
          this.dsaShadowOutR = null;
        }

        this.dsaPinsRaised = dsaPinsRaised;
        this.dsaFocalPx = focalPx;
        this.dsaWaferTopY = wTopY;
        this.dsaChuckL = chL;
        this.dsaChuckR = chR;
        this.dsaChuckTopY = chTopY;
        this.dsaChuckMidY = chTopY + chHDraw * 0.5;
        this.dsaStageMidY = stTopY + stHDraw * 0.5;
        this.dsaWinMidX = winMidX;
        this.dsaWinBotY = winBotY;
        return;
      }

      if (isNested) {
        // =========================================================================
        // VULCAN ARCHITECTURE B INTERNAL + EXTERNAL ACTUATOR CAD (US7414224B2 / US6280183B1 / US8939760B2):
        //   1. Left External Twin Stator Coils (118) + Precision Vertical Lead-Screw Lift Actuator (122/132/136/138)
        //   2. Upper Water-Cooled Cooling/Reflector Plate (180) + 2 Micro-He Through-Holes
        //   3. Nested Bottom Honeycomb Lamphead (106) + Lower Quartz Window (114) + 3 Quartz Lift Pins (144)
        //   4. Enlarged Wide-Ring Maglev Rotor (104) + Coaxial Rotating Quartz Support Cylinder (sleeved inside Support Ring downward shoulder)
        //   5. Extended Stepped Support Ring covering entire outer annulus to 3 mm wall gap (NO stationary outer baffle!)
        // =========================================================================

        // 1. Left External Twin Stator Coils (118: Drive 168 + Suspension 170) & Precision Lead-Screw Lift (122)
        const svBotPx = this.physToCanvas(0, g.jSvBot * s.dy).cy;
        const wTopYVulc = r.y + (s.ny - 1 - g.jWaferTop) * cellH;
        const isVulcanTransfer = !!(s.getChamber().id === 'vulcan_300' && s.params && s.params.liftPinsRaised);
        const vulcanDropPx = isVulcanTransfer ? Math.max(10, (svBotPx - wTopYVulc) + 3.5) : 0;
        const stShiftPx = isVulcanTransfer ? Math.min(vulcanDropPx * 0.45, Math.max(0, (r.y + r.h + 4) - this.physToCanvas(0, g.jRotorBot * s.dy).cy)) : 0;
        const stTopY = Math.max(svBotPx + 24, this.physToCanvas(0, (g.jRotorTop + 1) * s.dy).cy) + stShiftPx;
        const stBotY = this.physToCanvas(0, g.jRotorBot * s.dy).cy + stShiftPx;
        const stH = Math.max(16, stBotY - stTopY);
        const halfH = Math.max(7, (stH - 2) * 0.5);
        this.drawHatchedRect(ctx, xChamPx - 16, stTopY, 13, halfH, '#fef3c7', '#d97706', '#b45309', 4);
        this.drawHatchedRect(ctx, xChamPx - 16, stTopY + halfH + 2, 13, halfH, '#fde68a', '#b45309', '#92400e', 4);

        // Precision Lead-Screw Vertical Actuator (122 / 132 / 134 / 136 / 138) on lower-left chamber wall
        const screwX = xChamPx - 28;
        const brkTopY = Math.max(svBotPx + 20, stTopY - 8);
        const brkBotY = r.y + r.h + 10;
        // Top & bottom horizontal support flange brackets (134) bolted to chamber wall (108)
        ctx.fillStyle = '#e2e8f0';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.0;
        ctx.fillRect(screwX - 4, brkTopY, (xChamPx - screwX) + 4, 4.5);
        ctx.strokeRect(screwX - 4, brkTopY, (xChamPx - screwX) + 4, 4.5);
        ctx.fillRect(screwX - 4, brkBotY - 4.5, (xChamPx - screwX) + 4, 4.5);
        ctx.strokeRect(screwX - 4, brkBotY - 4.5, (xChamPx - screwX) + 4, 4.5);
        // Threaded vertical lead screw shaft (132)
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(screwX - 2.3, brkTopY + 4.5, 4.6, brkBotY - brkTopY - 9);
        ctx.strokeRect(screwX - 2.3, brkTopY + 4.5, 4.6, brkBotY - brkTopY - 9);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 0.75;
        for (let ty = brkTopY + 7; ty < brkBotY - 6; ty += 3.5) {
          ctx.beginPath();
          ctx.moveTo(screwX - 2.2, ty);
          ctx.lineTo(screwX + 2.2, ty + 1.5);
          ctx.stroke();
        }
        // Lead-screw actuator nut (136) coupled horizontally to Stator Coil (118)
        const nutY = stTopY + stH * 0.5;
        ctx.fillStyle = '#cbd5e1';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.0;
        ctx.fillRect(screwX - 4.5, nutY - 4.5, (xChamPx - 16) - (screwX - 4.5), 9);
        ctx.strokeRect(screwX - 4.5, nutY - 4.5, (xChamPx - 16) - (screwX - 4.5), 9);
        // Compact stepper drive motor (138) beneath lower flange bracket
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(screwX - 6.5, brkBotY, 13, 8);
        ctx.strokeRect(screwX - 6.5, brkBotY, 13, 8);
        // Crisp vertical double-headed elevation arrow (↕ D1/D2 cooling lift!)
        const arrX = screwX - 9.5;
        ctx.strokeStyle = '#1d4ed8';
        ctx.fillStyle = '#1d4ed8';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(arrX, nutY - 12);
        ctx.lineTo(arrX, nutY + 12);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(arrX, nutY - 14); ctx.lineTo(arrX - 2.3, nutY - 10); ctx.lineTo(arrX + 2.3, nutY - 10); ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(arrX, nutY + 14); ctx.lineTo(arrX - 2.3, nutY + 10); ctx.lineTo(arrX + 2.3, nutY + 10); ctx.closePath(); ctx.fill();
        this.leadScrewLeftX = arrX - 3;
        this.leadScrewMidY = nutY;
        this.leadScrewMotorBotY = brkBotY + 8;
        this.leadScrewCenterX = screwX;

        // 2. Recessed Upper Water-Cooled Cooling/Reflector Plate (180) hanging from lid (112)
        const cL = r.x + g.iCoolL * cellW;
        const cR = r.x + (g.iCoolR + 1) * cellW;
        const cTopY = r.y;
        const cBotY = r.y + (s.ny - g.jCoolBot) * cellH;
        const cH = Math.max(6, cBotY - cTopY);
        const contamVulcan = !!(s.metrics && s.metrics.thermal && s.metrics.thermal.reflectorContamEnabled);
        const rGrad = ctx.createLinearGradient(cL, cTopY, cR, cTopY);
        rGrad.addColorStop(0, contamVulcan ? '#92400e' : '#cbd5e1');
        rGrad.addColorStop(0.5, contamVulcan ? '#d97706' : '#f8fafc');
        rGrad.addColorStop(1, contamVulcan ? '#92400e' : '#cbd5e1');
        ctx.fillStyle = rGrad;
        ctx.fillRect(cL, cTopY, cR - cL, cH);
        ctx.strokeStyle = contamVulcan ? '#b45309' : '#334155';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(cL, cTopY, cR - cL, cH);

        const probesIn = (global.RTPConstants && global.RTPConstants.PYROMETER_PROBES) || [];
        const waferHalfMIn = (s.getChamber().waferDiaMm * 1e-3) * 0.5;
        const covBotY = g.hasMwbc ? (r.y + (s.ny - g.jMwbcBot) * cellH) : cBotY;

        if (g.hasMwbc) {
          // =========================================================================
          // AMAT MWBC KIT (US9449858B2 FIG. 4, ASSEMBLY 25 · v94 PERFORATED QUARTZ COVER):
          //   - Exact solver-aligned fluid standoff gap (44): j = jMwbcGapBot (69), cBotY .. qzY
          //   - Perforated optically-clear quartz cover plate (28): j = jMwbcBot..jMwbcTop (67..68), qzY .. covBotY
          //     with 22 evenly spaced schematic through-holes matching solver g.mwbcHoles 1-to-1
          //     (hole count / diameter undisclosed by OEM, schematic only)
          //   - Backside multilayer dielectric reflective coating (35) & borders drawn ONLY on solid quartz webs,
          //     NEVER crossing or sealing through-hole openings!
          // =========================================================================
          const qzY = (Number.isFinite(g.jMwbcTop) && g.jMwbcTop >= 0)
            ? (r.y + (s.ny - 1 - g.jMwbcTop) * cellH)
            : (cBotY + Math.max(2.2, (covBotY - cBotY) * 0.34));
          const gapH = Math.max(2.0, qzY - cBotY);
          const qzH = Math.max(3.6, covBotY - qzY);
          const mwbcHoles = Array.isArray(g.mwbcHoles) ? g.mwbcHoles : [];

          // Fluid thermal-isolation standoff gap (44, j = 69): subtle translucent tint so CFD field & lateral He flow show through
          ctx.fillStyle = (s.heQuenchSccm || 0) > 0.5 ? 'rgba(207, 250, 254, 0.24)' : 'rgba(248, 250, 252, 0.26)';
          ctx.fillRect(cL, cBotY, cR - cL, gapH);

          // 4 Ceramic Standoff Pins (33) seated strictly on solid quartz webs (±190 mm & ±114 mm, clear of holes, P1–P7 & He ports)
          ctx.fillStyle = '#475569';
          for (const offMm of [-190, -114, 114, 190]) {
            const sx = this.physToCanvas(g.xCenter + offMm * 1e-3, 0).cx;
            if (sx > cL + 3 && sx < cR - 3) {
              ctx.fillRect(sx - 1.8, cBotY, 3.6, gapH + 0.6);
            }
          }

          // Build exact solid quartz web segments [s0, s1] between consecutive through-holes (1-to-1 with solver mask)
          const solidSegs = [];
          let curI = g.iMwbcL;
          for (let hk = 0; hk < mwbcHoles.length; hk++) {
            const [h0, h1] = mwbcHoles[hk];
            if (h0 > curI) solidSegs.push([curI, h0 - 1]);
            curI = h1 + 1;
          }
          if (curI <= g.iMwbcR) solidSegs.push([curI, g.iMwbcR]);

          // Translucent Optically-Clear Perforated Quartz Cover Body (28) — drawn segment-by-segment so through-holes stay 100% open
          const qCovGrad = ctx.createLinearGradient(cL, qzY, cL, covBotY);
          qCovGrad.addColorStop(0, '#dbeafe');
          qCovGrad.addColorStop(0.5, '#f0f9ff');
          qCovGrad.addColorStop(1, '#7dd3fc');

          // Crisp open through-hole channel backing (keeps holes unmistakably visible on both dark and light CFD colormaps)
          const heOnMwbc = (s.heQuenchSccm || 0) > 0.5;
          for (let hk = 0; hk < mwbcHoles.length; hk++) {
            const [h0, h1] = mwbcHoles[hk];
            const hx0 = r.x + h0 * cellW;
            const hx1 = r.x + (h1 + 1) * cellW;
            const hw = Math.max(1.5, hx1 - hx0);
            ctx.fillStyle = heOnMwbc ? 'rgba(34, 211, 238, 0.24)' : 'rgba(15, 23, 42, 0.14)';
            ctx.fillRect(hx0, qzY, hw, qzH);
          }

          for (let sk = 0; sk < solidSegs.length; sk++) {
            const [s0, s1] = solidSegs[sk];
            const sx0 = r.x + s0 * cellW;
            const sx1 = r.x + (s1 + 1) * cellW;
            const sw = sx1 - sx0;
            if (sw <= 0.4) continue;

            // Quartz web fill
            ctx.fillStyle = qCovGrad;
            ctx.fillRect(sx0, qzY, sw, qzH);

            // Subtle diagonal glass refraction hatch inside wider quartz webs
            if (sw >= 8.5) {
              ctx.save();
              ctx.strokeStyle = 'rgba(2, 132, 199, 0.34)';
              ctx.lineWidth = 0.7;
              ctx.beginPath();
              ctx.moveTo(sx0 + sw * 0.36, covBotY - 1);
              ctx.lineTo(sx0 + sw * 0.36 + Math.min(3.5, sw * 0.25), qzY + 1.2);
              ctx.stroke();
              ctx.restore();
            }

            // Solid quartz segment border (bottom & vertical hole sidewalls — NEVER spans across hole openings!)
            ctx.strokeStyle = '#0369a1';
            ctx.lineWidth = 1.05;
            ctx.beginPath();
            // Bottom edge
            ctx.moveTo(sx0, covBotY - 0.35);
            ctx.lineTo(sx1, covBotY - 0.35);
            // Left vertical wall (chamber edge or hole right sidewall)
            ctx.moveTo(sx0 + 0.45, qzY);
            ctx.lineTo(sx0 + 0.45, covBotY);
            // Right vertical wall (chamber edge or hole left sidewall)
            ctx.moveTo(sx1 - 0.45, qzY);
            ctx.lineTo(sx1 - 0.45, covBotY);
            ctx.stroke();

            // Extra high-contrast inner bore lip on hole sidewalls so every through-hole reads sharply at 1600x1000 & split view
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            if (s0 > g.iMwbcL) {
              ctx.moveTo(sx0 + 0.35, qzY);
              ctx.lineTo(sx0 + 0.35, covBotY);
            }
            if (s1 < g.iMwbcR) {
              ctx.moveTo(sx1 - 0.35, qzY);
              ctx.lineTo(sx1 - 0.35, covBotY);
            }
            ctx.stroke();

            // Backside Multilayer Dielectric Mirror Coating (35) facing baseplate (180) — strictly segmented, never sealing holes!
            ctx.strokeStyle = '#d97706';
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            ctx.moveTo(sx0 + 0.4, qzY + 0.4);
            ctx.lineTo(sx1 - 0.4, qzY + 0.4);
            ctx.stroke();
          }

          // 7 Pyrometer light pipes (42) stop cleanly at BLIND apertures in backside coating (35) on solid quartz webs — shielded by quartz!
          for (const pr of probesIn) {
            const px = this.physToCanvas(g.xCenter + pr.rFrac * waferHalfMIn, 0).cx;
            if (px > cL + 2 && px < cR - 2) {
              ctx.fillStyle = '#1d4ed8';
              ctx.fillRect(px - 1.1, cTopY, 2.2, (qzY - cTopY) + 0.5);
              // Clear blind aperture break in backside reflective coating (35)
              ctx.fillStyle = '#e0f2fe';
              ctx.fillRect(px - 1.5, qzY - 0.8, 3.0, 2.0);
            }
          }
        } else {
          // Standard Exposed Metal Reflector Surface (no MWBC quartz cover)
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(cL + 1, cBotY);
          ctx.lineTo(cR - 1, cBotY);
          ctx.stroke();

          ctx.fillStyle = '#1d4ed8';
          for (const pr of probesIn) {
            const px = this.physToCanvas(g.xCenter + pr.rFrac * waferHalfMIn, 0).cx;
            if (px > cL + 2 && px < cR - 2) {
              ctx.fillRect(px - 1.1, cTopY, 2.2, cH);
            }
          }
        }

        // 2 Micro-He Quench through-holes ONLY penetrate reflector/baseplate (180) and terminate cleanly at cBotY (j = 70)!
        // They do NOT penetrate the standoff gap (44) or perforated MWBC quartz cover (28).
        const heOnIn = (s.heQuenchSccm || 0) > 0.5;
        if (g.hePorts && g.hePorts.length > 0) {
          for (const ic of g.hePorts) {
            const nxPx = this.physToCanvas((ic + 0.5) * s.dx, 0).cx;
            ctx.fillStyle = heOnIn ? '#06b6d4' : 'rgba(15, 118, 110, 0.78)';
            ctx.fillRect(nxPx - 1.15, cTopY, 2.3, cBotY - cTopY);
            ctx.fillStyle = heOnIn ? '#0891b2' : '#0f766e';
            ctx.fillRect(nxPx - 2.3, cBotY - 1.8, 4.6, 2.0);
          }
        }

        // 3. Nested Bottom Honeycomb Lamphead (106) + Lower Quartz Window (114) + 3 Quartz Lift Pins (144)
        const lL = r.x + g.iLampL * cellW;
        const lR = r.x + (g.iLampR + 1) * cellW;
        const winTopY = r.y + (s.ny - 1 - g.jWindowTop) * cellH;
        const winBotY = r.y + (s.ny - g.jWindowBot) * cellH;
        const lampBotY = r.y + r.h;
        const lampBoxH = Math.max(12, lampBotY - winBotY);
        const winH = Math.max(5, winBotY - winTopY);

        // Nested lamp housing body (106 / wall 312) sitting directly on chamber floor inside rotor cylinder (104)
        ctx.fillStyle = '#eef2f6';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.3;
        ctx.fillRect(lL, winBotY, lR - lL, lampBoxH);
        ctx.strokeRect(lL, winBotY, lR - lL, lampBoxH);

        // 13 Honeycomb Tungsten-Halogen Lamp Tubes radiating UPWARD onto wafer backside
        // Modulated in real time by 7-zone PID lamp power when thermal model is active!
        const nNestedLamps = 13;
        const nestedStep = ((lR - lL) - 10) / nNestedLamps;
        const thNested = (s.metrics && s.metrics.thermal) || null;
        const waferHalfMmN = s.getChamber().waferDiaMm * 0.5;
        const centerPxN = this.physToCanvas(g.xCenter, 0).cx;
        const edgePxN = this.physToCanvas(g.xCenter + waferHalfMmN * 1e-3, 0).cx;
        const pxPerMmN = Math.max(1e-4, (edgePxN - centerPxN) / Math.max(1, waferHalfMmN));

        const nestedLampPower = (lxPx) => {
          if (!thNested || !thNested.zones || thNested.zones.length !== 7) return tempNorm;
          const rAbsMm = Math.abs(lxPx - centerPxN) / pxPerMmN;
          const zs = thNested.zones;
          const zonePwr = (zObj) => (zObj.lampEffectivePowerPct !== undefined ? zObj.lampEffectivePowerPct : zObj.lampPowerPct) / 100;
          if (rAbsMm <= zs[0].rPyroMm) return zonePwr(zs[0]);
          if (rAbsMm >= zs[6].rPyroMm) return zonePwr(zs[6]);
          for (let z = 0; z < 6; z++) {
            if (rAbsMm >= zs[z].rPyroMm && rAbsMm <= zs[z + 1].rPyroMm) {
              const f = (rAbsMm - zs[z].rPyroMm) / Math.max(1e-6, zs[z + 1].rPyroMm - zs[z].rPyroMm);
              return zonePwr(zs[z]) * (1 - f) + zonePwr(zs[z + 1]) * f;
            }
          }
          return zonePwr(zs[6]);
        };

        for (let k = 0; k < nNestedLamps; k++) {
          const lx = lL + 5 + (k + 0.5) * nestedStep;
          const tw = Math.max(4.5, nestedStep * 0.62);
          const pwr = Math.max(0, Math.min(1, nestedLampPower(lx)));
          const gR = pwr < 0.03 ? 100 : Math.round(145 + 110 * Math.pow(pwr, 0.55));
          const gG = pwr < 0.03 ? 110 : Math.round(58 + 162 * Math.pow(pwr, 1.15));
          const gB = pwr < 0.03 ? 124 : Math.round(24 + 82 * Math.pow(pwr, 2.0));
          if (pwr > 0.04) {
            const grad = ctx.createLinearGradient(lx, winBotY, lx, winTopY - 16);
            grad.addColorStop(0, `rgba(${gR},${gG},${gB},${0.14 + 0.30 * pwr})`);
            grad.addColorStop(1, `rgba(${gR},${gG},${gB},0)`);
            ctx.fillStyle = grad;
            ctx.fillRect(lx - tw * 0.6, winTopY - 16, tw * 1.2, winH + 16);
          }
          ctx.fillStyle = '#cbd5e1';
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 0.75;
          ctx.fillRect(lx - tw * 0.5, winBotY + 3, tw, lampBoxH - 6);
          ctx.strokeRect(lx - tw * 0.5, winBotY + 3, tw, lampBoxH - 6);
          ctx.fillStyle = `rgb(${gR},${gG},${gB})`;
          ctx.fillRect(lx - tw * 0.22, winBotY + 4.5, tw * 0.44, Math.max(4, lampBoxH - 10));
        }

        // Transparent Lower Quartz Window (114) capping nested lamphead (106)
        const qGrad = ctx.createLinearGradient(lL, winTopY, lL, winBotY);
        qGrad.addColorStop(0, '#bfdbfe');
        qGrad.addColorStop(0.5, '#eff6ff');
        qGrad.addColorStop(1, '#dbeafe');
        ctx.fillStyle = qGrad;
        ctx.fillRect(lL, winTopY, lR - lL, winH);
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(lL, winTopY, lR - lL, winH);
        ctx.save();
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.28)';
        ctx.lineWidth = 0.8;
        for (let gx = lL + 14; gx < lR - 10; gx += 28) {
          ctx.beginPath();
          ctx.moveTo(gx, winBotY - 1);
          ctx.lineTo(gx + 5, winTopY + 1);
          ctx.stroke();
        }
        ctx.restore();

        // 3 Quartz Lift Pins (144) & Guide Tubes are drawn by drawLiftPinsSide() right before the wafer
        // so both retracted (Process) and raised (Load/Unload) states stay strictly unified with Radiance.

        // 4. Vulcan 4-Layer Rotating Support Stack (Layers 1 & 2 here; Layers 3 Support Ring & 4 Uni Ring drawn below):
        //    Layer 1 (Bottom): Magnetically Levitated Rotor (CELL_ROTOR, amber-bronze)
        //    Layer 2: Rotating Quartz Support Cylinder (CELL_SUPPORT, translucent ice-blue quartz atop Rotor, sleeved inside Support Ring shoulder)
        const suppTopY = r.y + (s.ny - 1 - g.jSuppTop) * cellH + vulcanDropPx;
        const rotTopYRaw = r.y + (s.ny - 1 - g.jRotorTop) * cellH + vulcanDropPx;
        const rotBotYRaw = r.y + (s.ny - g.jRotorBot) * cellH + vulcanDropPx;
        const rotBotY = Math.min(r.y + r.h - 1.5, rotBotYRaw);
        const rotTopY = Math.min(rotBotY - 8, rotTopYRaw);
        const suppBotY = Math.max(suppTopY + 6, rotTopY);
        const suppH = Math.max(6, suppBotY - suppTopY);
        const cylL0 = r.x + g.iCylOutL * cellW;
        const cylL1 = r.x + (g.iCylInL + 1) * cellW;
        const cylR0 = r.x + g.iCylInR * cellW;
        const cylR1 = r.x + (g.iCylOutR + 1) * cellW;

        const qCylGradL = ctx.createLinearGradient(cylL0, suppTopY, cylL1, suppTopY);
        qCylGradL.addColorStop(0, '#bae6fd');
        qCylGradL.addColorStop(0.5, '#f0f9ff');
        qCylGradL.addColorStop(1, '#7dd3fc');
        ctx.fillStyle = qCylGradL;
        ctx.fillRect(cylL0, suppTopY, cylL1 - cylL0, suppH);
        const qCylGradR = ctx.createLinearGradient(cylR0, suppTopY, cylR1, suppTopY);
        qCylGradR.addColorStop(0, '#7dd3fc');
        qCylGradR.addColorStop(0.5, '#f0f9ff');
        qCylGradR.addColorStop(1, '#bae6fd');
        ctx.fillStyle = qCylGradR;
        ctx.fillRect(cylR0, suppTopY, cylR1 - cylR0, suppH);
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 1.05;
        ctx.strokeRect(cylL0, suppTopY, cylL1 - cylL0, suppH);
        ctx.strokeRect(cylR0, suppTopY, cylR1 - cylR0, suppH);

        // Layer 1: Enlarged Wide-Ring Magnetic Rotor (104) directly beneath Quartz Support Cylinder
        const rotH = Math.max(8, rotBotY - rotTopY);
        const rotL0 = r.x + g.iRotorL0 * cellW;
        const rotL1 = r.x + (g.iRotorL1 + 1) * cellW;
        const rotR0 = r.x + g.iRotorR0 * cellW;
        const rotR1 = r.x + (g.iRotorR1 + 1) * cellW;
        const rotGradL = ctx.createLinearGradient(rotL0, rotTopY, rotL1, rotTopY);
        rotGradL.addColorStop(0, '#92400e');
        rotGradL.addColorStop(0.45, '#d97706');
        rotGradL.addColorStop(1, '#b45309');
        ctx.fillStyle = rotGradL;
        ctx.fillRect(rotL0, rotTopY, rotL1 - rotL0, rotH);
        const rotGradR = ctx.createLinearGradient(rotR0, rotTopY, rotR1, rotTopY);
        rotGradR.addColorStop(0, '#b45309');
        rotGradR.addColorStop(0.55, '#d97706');
        rotGradR.addColorStop(1, '#92400e');
        ctx.fillStyle = rotGradR;
        ctx.fillRect(rotR0, rotTopY, rotR1 - rotR0, rotH);
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.25;
        ctx.strokeRect(rotL0, rotTopY, rotL1 - rotL0, rotH);
        ctx.strokeRect(rotR0, rotTopY, rotR1 - rotR0, rotH);
        // Subtle horizontal lamination lines emphasizing the solid permanent-magnet rotor body
        ctx.save();
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.35)';
        ctx.lineWidth = 0.8;
        for (const f of [0.33, 0.67]) {
          const ly = rotTopY + rotH * f;
          ctx.beginPath();
          ctx.moveTo(rotL0 + 1.5, ly); ctx.lineTo(rotL1 - 1.5, ly);
          ctx.moveTo(rotR0 + 1.5, ly); ctx.lineTo(rotR1 - 1.5, ly);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // RADIANCE TOP-HEATED INTERNAL CAD (v97):
        //   - Machined Stainless-Steel Chamber Housing forming U-shaped Annular Rotor Groove (凹槽 / 444)
        //     with Chamber Upper Ledge (134) + Thin Cylindrical Vacuum Wall (108) + Water-Cooled Baseplate (53) + Raised Reflector Pedestal (330/335)
        //   - External Magnetic Stator Assembly (130/448) tucked inside recessed atmospheric Stator Pockets (133)
        //   - Concentric Stationary Rotor Cover (132) + Magnetic Rotor (438) seated INSIDE Chamber Groove directly supporting Rotating Quartz Support Cylinder (432/30)
        const hasGroove = !!(g.hasRadianceRotorGroove && Number.isFinite(g.iGrooveWallL0) && g.iGrooveWallL0 > g.iChamL);

        if (hasGroove) {
          const grooveTopY = r.y + (s.ny - 1 - g.jGrooveTop) * cellH;
          const ledgeBotY = r.y + (s.ny - g.jGrooveLedgeBot) * cellH;
          const grooveBotY = r.y + r.h;
          const ledgeH = Math.max(4, ledgeBotY - grooveTopY);
          const wallH = Math.max(8, grooveBotY - grooveTopY);

          const bayL0 = r.x + g.iStatorBayL0 * cellW;
          const bayL1 = r.x + (g.iStatorBayL1 + 1) * cellW;
          const wallL0 = r.x + g.iGrooveWallL0 * cellW;
          const wallL1 = r.x + (g.iGrooveWallL1 + 1) * cellW;
          const wallR0 = r.x + g.iGrooveWallR0 * cellW;
          const wallR1 = r.x + (g.iGrooveWallR1 + 1) * cellW;
          const bayR0 = r.x + g.iStatorBayR0 * cellW;
          const bayR1 = r.x + (g.iStatorBayR1 + 1) * cellW;

          // 1. Clean atmospheric white backdrop inside Left & Right External Stator Pockets (133)
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(bayL0, ledgeBotY, Math.max(2, wallL0 - bayL0), Math.max(4, grooveBotY - ledgeBotY));
          ctx.fillRect(wallR1, ledgeBotY, Math.max(2, bayR1 - wallR1), Math.max(4, grooveBotY - ledgeBotY));

          // 2. Machined Stainless-Steel Chamber Upper Ledges (134) + Thin Cylindrical Vacuum Walls (108) forming outer U-groove walls
          this.drawHatchedRect(ctx, bayL0, grooveTopY, Math.max(4, wallL1 - bayL0), ledgeH, '#e5e9f0', '#94a3b8', '#334155', 7);
          this.drawHatchedRect(ctx, wallL0, grooveTopY, Math.max(3, wallL1 - wallL0), wallH, '#e5e9f0', '#94a3b8', '#334155', 7);
          this.drawHatchedRect(ctx, wallR0, grooveTopY, Math.max(4, bayR1 - wallR0), ledgeH, '#e5e9f0', '#94a3b8', '#334155', 7);
          this.drawHatchedRect(ctx, wallR0, grooveTopY, Math.max(3, wallR1 - wallR0), wallH, '#e5e9f0', '#94a3b8', '#334155', 7);

          // Blend internal stainless seams so Ledge (134), Thin Wall (108), and Chamber Baseplate (53) read as ONE monolithic machined housing
          ctx.fillStyle = '#e5e9f0';
          ctx.fillRect(wallL0 + 0.8, ledgeBotY - 1.2, Math.max(1.4, wallL1 - wallL0 - 1.6), 2.4);
          ctx.fillRect(wallL0 + 0.8, grooveBotY - 1.4, Math.max(1.4, wallL1 - wallL0 - 1.6), 2.8);
          ctx.fillRect(wallR0 + 0.8, ledgeBotY - 1.2, Math.max(1.4, wallR1 - wallR0 - 1.6), 2.4);
          ctx.fillRect(wallR0 + 0.8, grooveBotY - 1.4, Math.max(1.4, wallR1 - wallR0 - 1.6), 2.8);

          // Crisp dark outline around Left & Right machined Ledge (134) + Thin Vacuum Wall (108)
          ctx.save();
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          // Left L-shaped outer groove wall
          ctx.moveTo(bayL0, grooveTopY);
          ctx.lineTo(wallL1, grooveTopY);
          ctx.lineTo(wallL1, grooveBotY);
          ctx.moveTo(wallL0, grooveBotY);
          ctx.lineTo(wallL0, ledgeBotY);
          ctx.lineTo(bayL0, ledgeBotY);
          // Right mirrored L-shaped outer groove wall
          ctx.moveTo(bayR1, grooveTopY);
          ctx.lineTo(wallR0, grooveTopY);
          ctx.lineTo(wallR0, grooveBotY);
          ctx.moveTo(wallR1, grooveBotY);
          ctx.lineTo(wallR1, ledgeBotY);
          ctx.lineTo(bayR1, ledgeBotY);
          ctx.stroke();
          ctx.restore();

          // 3. External Magnetic Stator Assemblies (130 / 448) tucked cleanly inside Left & Right Atmospheric Stator Pockets (133)
          const stTopY = Math.max(ledgeBotY + 2.5, this.physToCanvas(0, (g.jRotorTop + 1) * s.dy).cy);
          const stBotY = Math.min(grooveBotY - 2.0, this.physToCanvas(0, g.jRotorBot * s.dy).cy);
          const stH = Math.max(12, stBotY - stTopY);
          const coilH = Math.max(5, (stH - 2) * 0.5);
          const stWLeft = Math.max(8, (wallL0 - bayL0) - 4.5);
          const stXLeft = wallL0 - 1.5 - stWLeft;
          const stWRight = Math.max(8, (bayR1 - wallR1) - 4.5);
          const stXRight = wallR1 + 1.5;

          // Back-iron stator yoke bars + twin stacked copper Drive / Levitation windings
          ctx.fillStyle = '#475569';
          ctx.fillRect(stXLeft - 2.2, stTopY, 2.2, stH);
          ctx.fillRect(stXRight + stWRight, stTopY, 2.2, stH);
          this.drawHatchedRect(ctx, stXLeft, stTopY, stWLeft, coilH, '#fef3c7', '#d97706', '#b45309', 4);
          this.drawHatchedRect(ctx, stXLeft, stTopY + coilH + 2, stWLeft, coilH, '#fde68a', '#b45309', '#92400e', 4);
          this.drawHatchedRect(ctx, stXRight, stTopY, stWRight, coilH, '#fef3c7', '#d97706', '#b45309', 4);
          this.drawHatchedRect(ctx, stXRight, stTopY + coilH + 2, stWRight, coilH, '#fde68a', '#b45309', '#92400e', 4);

          // Subtle magnetic coupling flux dashes across the thin non-magnetic vacuum sleeve (108) between Stator & Rotor
          const rotL0Flux = r.x + g.iRotorL0 * cellW;
          const rotR1Flux = r.x + (g.iRotorR1 + 1) * cellW;
          ctx.save();
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.78)';
          ctx.lineWidth = 1.0;
          ctx.setLineDash([2.2, 2.0]);
          for (const f of [0.28, 0.72]) {
            const fy = stTopY + stH * f;
            ctx.beginPath();
            ctx.moveTo(stXLeft + stWLeft + 0.5, fy);
            ctx.lineTo(rotL0Flux - 0.5, fy);
            ctx.moveTo(stXRight - 0.5, fy);
            ctx.lineTo(rotR1Flux + 0.5, fy);
            ctx.stroke();
          }
          ctx.restore();
        } else {
          const stTopY = this.physToCanvas(0, (g.jRotorTop + 1) * s.dy).cy;
          const stBotY = this.physToCanvas(0, g.jRotorBot * s.dy).cy;
          const stH = Math.max(12, stBotY - stTopY);
          this.drawHatchedRect(ctx, xChamPx - 16, stTopY, 13, stH, '#fef3c7', '#d97706', '#b45309', 4);
        }

        // 4. Concentric Stationary Rotor Cover (132) resting on Chamber Upper Ledge (134) & covering Annular Groove (凹槽)
        const rcTopY = r.y + (s.ny - 1 - g.jRcTop) * cellH;
        const rcBotY = r.y + (s.ny - g.jRcBot) * cellH;
        const rcH = Math.max(4, rcBotY - rcTopY);
        const rcL0 = r.x + g.iRcOutL * cellW;
        const rcL1 = r.x + (g.iRcInL + 1) * cellW;
        const rcR0 = r.x + g.iRcInR * cellW;
        const rcR1 = r.x + (g.iRcOutR + 1) * cellW;

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(rcL0, rcTopY, rcL1 - rcL0, rcH);
        ctx.strokeRect(rcR0, rcTopY, rcR1 - rcR0, rcH);

        const rcGlow = `rgba(${Math.round(180 + 70 * tempNorm)}, ${Math.round(105 + 45 * tempNorm)}, ${Math.round(50 - 25 * tempNorm)}, 0.92)`;
        ctx.strokeStyle = rcGlow;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rcL0 + 1, rcTopY); ctx.lineTo(rcL1 - 1, rcTopY);
        ctx.moveTo(rcR0 + 1, rcTopY); ctx.lineTo(rcR1 - 1, rcTopY);
        ctx.stroke();

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        const finSpan = Math.max(8, (rcL1 - rcL0) * 0.72);
        for (let fk = 0; fk < 5; fk++) {
          const fx = rcL0 + 5 + (fk / 4) * (finSpan - 6);
          ctx.beginPath();
          ctx.moveTo(fx, rcTopY);
          ctx.lineTo(fx, rcTopY - 3);
          ctx.stroke();
        }

        // 5. Magnetic Rotor (438) seated INSIDE the machined U-shaped Chamber Annular Groove (凹槽),
        //    mechanically coupled directly underneath the Rotating Quartz Support Cylinder (432/30)!
        const rotTopY = r.y + (s.ny - 1 - g.jRotorTop) * cellH;
        const rotBotY = r.y + (s.ny - g.jRotorBot) * cellH;
        const rotH = Math.max(7, rotBotY - rotTopY);
        const rotL0 = r.x + g.iRotorL0 * cellW;
        const rotL1 = r.x + (g.iRotorL1 + 1) * cellW;
        const rotR0 = r.x + g.iRotorR0 * cellW;
        const rotR1 = r.x + (g.iRotorR1 + 1) * cellW;
        if (rotL1 > rotL0) {
          const rotGradL = ctx.createLinearGradient(rotL0, rotTopY, rotL1, rotTopY);
          rotGradL.addColorStop(0, '#92400e');
          rotGradL.addColorStop(0.45, '#d97706');
          rotGradL.addColorStop(1, '#b45309');
          ctx.fillStyle = rotGradL;
          ctx.fillRect(rotL0, rotTopY, rotL1 - rotL0, rotH);
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 1.25;
          ctx.strokeRect(rotL0, rotTopY, rotL1 - rotL0, rotH);
        }
        if (rotR1 > rotR0) {
          const rotGradR = ctx.createLinearGradient(rotR0, rotTopY, rotR1, rotTopY);
          rotGradR.addColorStop(0, '#b45309');
          rotGradR.addColorStop(0.55, '#d97706');
          rotGradR.addColorStop(1, '#92400e');
          ctx.fillStyle = rotGradR;
          ctx.fillRect(rotR0, rotTopY, rotR1 - rotR0, rotH);
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 1.25;
          ctx.strokeRect(rotR0, rotTopY, rotR1 - rotR0, rotH);
        }
        // Horizontal permanent-magnet lamination lines + inline "Rotor" engraving for instant clarity
        if (rotL1 > rotL0 && rotR1 > rotR0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(254, 243, 199, 0.36)';
          ctx.lineWidth = 0.8;
          for (const f of [0.32, 0.68]) {
            const ly = rotTopY + rotH * f;
            ctx.beginPath();
            ctx.moveTo(rotL0 + 1.5, ly); ctx.lineTo(rotL1 - 1.5, ly);
            ctx.moveTo(rotR0 + 1.5, ly); ctx.lineTo(rotR1 - 1.5, ly);
            ctx.stroke();
          }
          if (hasGroove && (rotL1 - rotL0) >= 18 && rotH >= 10) {
            ctx.fillStyle = '#fffbeb';
            ctx.font = (rotL1 - rotL0) >= 28
              ? '700 7.6px "SF Mono", "JetBrains Mono", sans-serif'
              : '700 6.8px "SF Mono", "JetBrains Mono", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('Rotor', 0.5 * (rotL0 + rotL1), rotTopY + rotH * 0.52, (rotL1 - rotL0) - 3);
            ctx.fillText('Rotor', 0.5 * (rotR0 + rotR1), rotTopY + rotH * 0.52, (rotR1 - rotR0) - 3);
          }
          ctx.restore();
        }

        // Legacy fallback no-flow solid structure (only when non-groove layout sets jNoFlowTop >= 0)
        if (
          !hasGroove &&
          s.params.chamberId === 'radiance_300' &&
          Number.isFinite(g.jNoFlowTop) && g.jNoFlowTop >= 0 &&
          Number.isFinite(g.iNoFlowL0) && g.iNoFlowL1 >= g.iNoFlowL0 &&
          Number.isFinite(g.iNoFlowR0) && g.iNoFlowR1 >= g.iNoFlowR0
        ) {
          const nfTopY = r.y + (s.ny - 1 - g.jNoFlowTop) * cellH;
          const nfBotY = r.y + r.h;
          const nfH = Math.max(4, nfBotY - nfTopY);
          const nfL0 = r.x + g.iNoFlowL0 * cellW;
          const nfL1 = r.x + (g.iNoFlowL1 + 1) * cellW;
          const nfR0 = r.x + g.iNoFlowR0 * cellW;
          const nfR1 = r.x + (g.iNoFlowR1 + 1) * cellW;
          this.drawHatchedRect(ctx, nfL0, nfTopY, Math.max(2, nfL1 - nfL0), nfH, '#e5e9f0', '#94a3b8', '#334155', 5);
          this.drawHatchedRect(ctx, nfR0, nfTopY, Math.max(2, nfR1 - nfR0), nfH, '#e5e9f0', '#94a3b8', '#334155', 5);
        }

        // 6. Rotating Quartz Support Cylinder (432/30) seated directly ON TOP OF Magnetic Rotor (438)
        //    and sleeved strictly inside Edge Ring downward outer shoulder!
        const suppTopY = r.y + (s.ny - 1 - g.jSuppTop) * cellH;
        const suppBotY = r.y + (s.ny - g.jSuppBot) * cellH;
        const suppH = Math.max(6, suppBotY - suppTopY);
        const cylL0 = r.x + g.iCylOutL * cellW;
        const cylL1 = r.x + (g.iCylInL + 1) * cellW;
        const cylR0 = r.x + g.iCylInR * cellW;
        const cylR1 = r.x + (g.iCylOutR + 1) * cellW;

        const qCylGradL = ctx.createLinearGradient(cylL0, suppTopY, cylL1, suppTopY);
        qCylGradL.addColorStop(0, '#bae6fd');
        qCylGradL.addColorStop(0.5, '#f0f9ff');
        qCylGradL.addColorStop(1, '#7dd3fc');
        ctx.fillStyle = qCylGradL;
        ctx.fillRect(cylL0, suppTopY, cylL1 - cylL0, suppH);
        const qCylGradR = ctx.createLinearGradient(cylR0, suppTopY, cylR1, suppTopY);
        qCylGradR.addColorStop(0, '#7dd3fc');
        qCylGradR.addColorStop(0.5, '#f0f9ff');
        qCylGradR.addColorStop(1, '#bae6fd');
        ctx.fillStyle = qCylGradR;
        ctx.fillRect(cylR0, suppTopY, cylR1 - cylR0, suppH);
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 1.05;
        ctx.strokeRect(cylL0, suppTopY, cylL1 - cylL0, suppH);
        ctx.strokeRect(cylR0, suppTopY, cylR1 - cylR0, suppH);

        // Mechanical rotor-to-support-cylinder mounting seat / locator collar (US20230107536A1 / EP1744356A1)
        if (hasGroove) {
          const seatH = Math.min(3.2, Math.max(2.0, cellH * 0.65));
          const seatPad = Math.max(1.2, cellW * 0.85);
          ctx.fillStyle = '#92400e';
          ctx.strokeStyle = '#451a03';
          ctx.lineWidth = 0.85;
          ctx.fillRect(cylL0 - seatPad, rotTopY - seatH * 0.55, (cylL1 - cylL0) + seatPad, seatH);
          ctx.strokeRect(cylL0 - seatPad, rotTopY - seatH * 0.55, (cylL1 - cylL0) + seatPad, seatH);
          ctx.fillRect(cylR0, rotTopY - seatH * 0.55, (cylR1 - cylR0) + seatPad, seatH);
          ctx.strokeRect(cylR0, rotTopY - seatH * 0.55, (cylR1 - cylR0) + seatPad, seatH);
        }

        // AMAT CENTURA® RADIANCE® (US10845249B2 FIG. 1 ITEMS 330/334/335):
        // Raised Central Water-Cooled Reflector Pedestal (iPedL..iPedR, y=0..jReflPedTop),
        // placing the polished nickel-plated Reflector Plate (335) ~5 mm beneath the wafer backside while
        // forming the inner vertical wall of the machined U-shaped Chamber Annular Groove (凹槽)!
        const hasRaisedPed = !!(g.hasRaisedReflectorPedestal && Number.isFinite(g.jReflPedTop) && g.jReflPedTop >= 0);
        let pedTopY = r.y + r.h;
        if (hasRaisedPed) {
          const pedColL = (Number.isFinite(g.iPedL) && g.iPedL > 0) ? g.iPedL : (g.iCylInL + 1);
          const pedColR = (Number.isFinite(g.iPedR) && g.iPedR >= pedColL) ? g.iPedR : (g.iCylInR - 1);
          const pedL = r.x + pedColL * cellW;
          const pedR = r.x + (pedColR + 1) * cellW;
          const pedW = Math.max(8, pedR - pedL);
          pedTopY = r.y + (s.ny - 1 - g.jReflPedTop) * cellH;
          const pedBotY = r.y + r.h;
          const pedH = Math.max(8, pedBotY - pedTopY);
          const plateH = Math.min(5.5, Math.max(3.5, pedH * 0.16));
          const bodyTopY = pedTopY + plateH;
          const bodyH = Math.max(4, pedBotY - bodyTopY);
          this.radiancePedestalRect = { x: pedL, y: pedTopY, w: pedW, h: pedH, plateH };

          // 1. Hatched water-cooled stainless/aluminum central pedestal body (330)
          this.drawHatchedRect(ctx, pedL, bodyTopY, pedW, bodyH, '#e5e9f0', '#94a3b8', '#334155', 7);
          // Fuse pedestal base seamlessly into Chamber Baseplate (53) so U-shaped chamber groove reads as one machined body
          if (hasGroove) {
            ctx.fillStyle = '#e5e9f0';
            ctx.fillRect(pedL + 1.0, pedBotY - 1.4, Math.max(4, pedW - 2.0), 2.8);
            // Emphasize inner groove wall & groove floor contour
            ctx.save();
            ctx.strokeStyle = '#1e293b';
            ctx.lineWidth = 1.4;
            const wallL1G = r.x + (g.iGrooveWallL1 + 1) * cellW;
            const wallR0G = r.x + g.iGrooveWallR0 * cellW;
            ctx.beginPath();
            ctx.moveTo(wallL1G, pedBotY);
            ctx.lineTo(pedL, pedBotY);
            ctx.lineTo(pedL, bodyTopY);
            ctx.moveTo(pedR, bodyTopY);
            ctx.lineTo(pedR, pedBotY);
            ctx.lineTo(wallR0G, pedBotY);
            ctx.stroke();
            ctx.restore();
          }

          // 2. Neat circular cooling water channels inside the raised pedestal body
          if (bodyH >= 10 && pedW >= 80) {
            const nCh = 5;
            const chR = Math.min(3.1, Math.max(1.8, bodyH * 0.16));
            const chY = pedBotY - Math.max(chR + 2.5, bodyH * 0.28);
            for (let k = 0; k < nCh; k++) {
              const cx = pedL + 18 + k * ((pedW - 36) / (nCh - 1));
              ctx.fillStyle = '#eff6ff';
              ctx.strokeStyle = '#1d4ed8';
              ctx.lineWidth = 1.0;
              ctx.beginPath();
              ctx.arc(cx, chY, chR, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }

          // 3. Polished nickel-plated Reflector Plate top surface (335, ~5 mm below wafer backside)
          const thPedState = (s.metrics && s.metrics.thermal) || null;
          const contamOnPed = !!(thPedState && thPedState.reflectorContamEnabled);
          const reflTopGrad = ctx.createLinearGradient(pedL, pedTopY, pedR, pedTopY);
          reflTopGrad.addColorStop(0, contamOnPed ? '#92400e' : '#cbd5e1');
          reflTopGrad.addColorStop(0.5, contamOnPed ? '#d97706' : '#f8fafc');
          reflTopGrad.addColorStop(1, contamOnPed ? '#92400e' : '#cbd5e1');
          ctx.fillStyle = reflTopGrad;
          ctx.fillRect(pedL, pedTopY, pedW, plateH);
          ctx.strokeStyle = contamOnPed ? '#b45309' : '#334155';
          ctx.lineWidth = 1.05;
          ctx.strokeRect(pedL, pedTopY, pedW, plateH);

          // 4. 7 Optical Pyrometer Light Pipes (P1–P7, item 334) rising through pedestal up to Reflector Plate surface
          const probesPed = (global.RTPConstants && global.RTPConstants.PYROMETER_PROBES) || [];
          const waferHalfMPed = (s.getChamber().waferDiaMm * 1e-3) * 0.5;
          for (const pr of probesPed) {
            const px = this.physToCanvas(g.xCenter + pr.rFrac * waferHalfMPed, 0).cx;
            if (px > pedL + 2 && px < pedR - 2) {
              ctx.fillStyle = '#1d4ed8';
              ctx.fillRect(px - 1.15, pedTopY - 0.5, 2.3, pedH + 1.0);
              ctx.fillStyle = '#e0f2fe';
              ctx.fillRect(px - 1.45, pedTopY - 0.5, 2.9, 1.8);
            }
          }
        } else {
          this.radiancePedestalRect = null;
        }

        // Radiance: exposed Reflector Plate (335) directly faces the wafer backside across the 5 mm cavity.
      }

      // Draw Rotating Wafer-Support Rings (exact solver-aligned polygons):
      //   - Vulcan (isFourLayer = true):
      //       Layer 3: Support Ring (teal #0d9488) directly below Uni Ring, with downward outer light-seal shoulder sleeving outside Support Cylinder
      //       Layer 4: Uni Ring (dark SiC graphite #475569) sitting atop Support Ring, inner bearing ledge under wafer edge, top flush with wafer top!
      //   - Radiance (isFourLayer = false):
      //       Single-piece Stepped SiC Edge Ring (inner bearing ledge + downward outer shoulder sleeving outside Support Cylinder)
      const wTopY = r.y + (s.ny - 1 - g.jWaferTop) * cellH;
      const wBotY = r.y + (s.ny - g.jWaferBot) * cellH;
      const wH = wBotY - wTopY;
      const ledgeBotY = r.y + (s.ny - g.jLedgeBot) * cellH;
      const shldBotY = r.y + (s.ny - g.jShoulderBot) * cellH;

      const eL0 = r.x + g.iEdgeL * cellW;
      const shldInL = r.x + (g.iShldInL + 1) * cellW;
      const wL = r.x + g.iWaferL * cellW;
      const ledgeInL = r.x + (g.iLedgeL + 1) * cellW;
      const ledgeInR = r.x + g.iLedgeR * cellW;
      const wR = r.x + (g.iWaferR + 1) * cellW;
      const shldInR = r.x + g.iShldInR * cellW;
      const eR1 = r.x + (g.iEdgeR + 1) * cellW;

      const drawRingPoly = (pts, fillStyle, strokeStyle, lineWidth) => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.fill();
        ctx.strokeStyle = strokeStyle || '#1e293b';
        ctx.lineWidth = lineWidth || 1.0;
        ctx.stroke();
      };

      if (g.isFourLayer) {
        const svBotPxRing = this.physToCanvas(0, g.jSvBot * s.dy).cy;
        const isVulcanDrop = !!(s.getChamber().id === 'vulcan_300' && s.params && s.params.liftPinsRaised);
        const ringDropY = isVulcanDrop ? Math.max(10, (svBotPxRing - wTopY) + 3.5) : 0;
        const wTopYRing = wTopY + ringDropY;
        const wBotYRing = wBotY + ringDropY;
        const shldBotYRing = shldBotY + ringDropY;
        const uniBotY = r.y + (s.ny - g.jUniRingBot) * cellH + ringDropY;
        const suppRingBotY = r.y + (s.ny - g.jSupportRingBot) * cellH + ringDropY;
        const srOuterTopY = r.y + (s.ny - 1 - g.jSupportRingOuterTop) * cellH + ringDropY;
        const srOutL = r.x + g.iSuppRingOutL * cellW;
        const srOutR = r.x + (g.iSuppRingOutR + 1) * cellW;
        const shldOutL = r.x + g.iShldOutL * cellW;
        const shldOutR = r.x + (g.iShldOutR + 1) * cellW;

        // Layer 3: Extended Stepped Support Ring (teal ceramic-carrier tone):
        //   - Inner shelf beneath Uni Ring (eL0..wL, uniBotY..suppRingBotY)
        //   - Outer stepped-up cover deck extending out to chamberRad - 3 mm rotating wall gap (srOutL..eL0, srOuterTopY..suppRingBotY)
        //   - Downward light-seal shoulder sleeving tightly outside Support Cylinder (shldOutL..shldInL, suppRingBotY..shldBotYRing)
        const srGrad = ctx.createLinearGradient(0, srOuterTopY, 0, shldBotYRing);
        srGrad.addColorStop(0, '#2dd4bf');
        srGrad.addColorStop(0.35, '#14b8a6');
        srGrad.addColorStop(0.75, '#0d9488');
        srGrad.addColorStop(1, '#0f766e');
        drawRingPoly([
          [srOutL, srOuterTopY],
          [eL0, srOuterTopY],
          [eL0, uniBotY],
          [wL, uniBotY],
          [wL, suppRingBotY],
          [shldInL, suppRingBotY],
          [shldInL, shldBotYRing],
          [shldOutL, shldBotYRing],
          [shldOutL, suppRingBotY],
          [srOutL, suppRingBotY]
        ], srGrad, '#134e4a', 1.05);

        drawRingPoly([
          [wR, uniBotY],
          [eR1, uniBotY],
          [eR1, srOuterTopY],
          [srOutR, srOuterTopY],
          [srOutR, suppRingBotY],
          [shldOutR, suppRingBotY],
          [shldOutR, shldBotYRing],
          [shldInR, shldBotYRing],
          [shldInR, suppRingBotY],
          [wR, suppRingBotY]
        ], srGrad, '#134e4a', 1.05);

        // Subtle crisp top-surface highlight on Support Ring outer stepped deck
        ctx.strokeStyle = 'rgba(204, 251, 241, 0.72)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(srOutL + 0.8, srOuterTopY + 0.8); ctx.lineTo(eL0 - 0.8, srOuterTopY + 0.8);
        ctx.moveTo(eR1 + 0.8, srOuterTopY + 0.8); ctx.lineTo(srOutR - 0.8, srOuterTopY + 0.8);
        ctx.stroke();

        // Layer 4: Uni Ring (Uniformity Ring — SiC graphite, top flush with wafer in Process, lowers below Slit Valve in Transfer)
        const urGrad = ctx.createLinearGradient(0, wTopYRing, 0, uniBotY);
        urGrad.addColorStop(0, '#64748b');
        urGrad.addColorStop(0.35, '#475569');
        urGrad.addColorStop(1, '#334155');
        drawRingPoly([
          [eL0, wTopYRing],
          [wL, wTopYRing],
          [wL, wBotYRing],
          [ledgeInL, wBotYRing],
          [ledgeInL, uniBotY],
          [eL0, uniBotY]
        ], urGrad, '#0f172a', 1.1);

        drawRingPoly([
          [wR, wTopYRing],
          [eR1, wTopYRing],
          [eR1, uniBotY],
          [ledgeInR, uniBotY],
          [ledgeInR, wBotYRing],
          [wR, wBotYRing]
        ], urGrad, '#0f172a', 1.1);

        // Subtle crisp top-surface highlight on Uni Ring emphasizing flush alignment with wafer top
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(eL0 + 0.8, wTopYRing + 0.8); ctx.lineTo(wL - 0.8, wTopYRing + 0.8);
        ctx.moveTo(wR + 0.8, wTopYRing + 0.8); ctx.lineTo(eR1 - 0.8, wTopYRing + 0.8);
        ctx.stroke();
      } else {
        drawRingPoly([
          [eL0, wTopY],
          [wL, wTopY],
          [wL, wBotY],
          [ledgeInL, wBotY],
          [ledgeInL, ledgeBotY],
          [shldInL, ledgeBotY],
          [shldInL, shldBotY],
          [eL0, shldBotY]
        ], '#64748b', '#1e293b', 1.0);

        drawRingPoly([
          [wR, wTopY],
          [eR1, wTopY],
          [eR1, shldBotY],
          [shldInR, shldBotY],
          [shldInR, ledgeBotY],
          [ledgeInR, ledgeBotY],
          [ledgeInR, wBotY],
          [wR, wBotY]
        ], '#64748b', '#1e293b', 1.0);
      }

      // Draw Lift Pins & Guide Tubes (Radiance Bottom Reflector sleeves / Vulcan Lower Quartz Window & Lamphead tubes)
      // Rendered right after Edge Ring / Uni Ring and immediately before the Silicon Wafer so raised pins cleanly meet the lifted wafer backside.
      const lpSpec = this.getLiftPinSpec();
      const waferTopYDraw = lpSpec ? lpSpec.waferTopY : wTopY;
      const waferBotYDraw = lpSpec ? lpSpec.waferBotY : wBotY;
      const waferHDraw = Math.max(g.isFourLayer ? 2.3 : 3, waferBotYDraw - waferTopYDraw);
      const liftPinsRaisedNow = !!(lpSpec && lpSpec.raised);

      // Ultra-faint dashed Process Seat outline (zero fill) when wafer is lifted onto Lift Pins
      if (liftPinsRaisedNow && Number.isFinite(wL) && Number.isFinite(wR) && Number.isFinite(wTopY) && Number.isFinite(wH) && wR > wL + 4) {
        ctx.save();
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.34)';
        ctx.lineWidth = 0.8;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(wL + 0.5, wTopY + 0.5, (wR - wL) - 1, Math.max(2, wH - 1));
        ctx.setLineDash([]);
        if ((wR - wL) >= 130 && (wTopY - waferBotYDraw) >= 14) {
          const seatLabelX = wL + (wR - wL) * 0.36;
          const seatLabelY = wTopY - 5.5;
          ctx.font = '500 7.2px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(241, 245, 249, 0.48)';
          ctx.fillText('Process Seat', seatLabelX, seatLabelY);
        }
        ctx.restore();
      }

      if (lpSpec) {
        this.drawLiftPinsSide(ctx, lpSpec);
      }

      // Draw Heated Silicon Wafer (12) — radially shaded by live 7-zone wafer temperature distribution!
      const thWafer = (s.metrics && s.metrics.thermal) || null;
      const waferHalfMmW = s.getChamber().waferDiaMm * 0.5;
      const waferTempColor = (tC, meanC, spanC) => {
        const tn = Math.max(0, Math.min(1, (tC - 200) / 1150));
        if (tn <= 0.08) return '#64748b';
        let cr = 145 + 105 * Math.pow(tn, 0.55);
        let cg = 105 + 78 * Math.pow(tn, 1.15) - 32 * (1 - tn);
        let cb = 130 - 105 * tn;
        // Subtle relative contrast shift so center-to-edge ΔT (5–40°C) is immediately legible across the wafer cross-section
        if (spanC > 0.6) {
          const rel = Math.max(-1, Math.min(1, (tC - meanC) / Math.max(8, spanC * 0.55)));
          cr += rel * 24;
          cg += rel * 44;
          cb -= rel * 28;
        }
        return `rgb(${Math.round(Math.max(40, Math.min(255, cr)))}, ${Math.round(Math.max(35, Math.min(245, cg)))}, ${Math.round(Math.max(20, Math.min(210, cb)))})`;
      };

      if (thWafer && s.thermalModel && typeof s.thermalModel.sampleWaferTempC === 'function') {
        const wGrad = ctx.createLinearGradient(wL, waferTopYDraw, wR, waferTopYDraw);
        const nStops = 24;
        const meanC = thWafer.meanTempC;
        const spanC = thWafer.radialDeltaTC;
        for (let k = 0; k <= nStops; k++) {
          const frac = k / nStops;
          const rAbsMm = Math.abs(frac * 2 - 1) * waferHalfMmW;
          const tLocal = s.thermalModel.sampleWaferTempC(rAbsMm);
          wGrad.addColorStop(frac, waferTempColor(tLocal, meanC, spanC));
        }
        ctx.fillStyle = wGrad;
      } else {
        ctx.fillStyle = waferTempColor(s.params.waferTempC, s.params.waferTempC, 0);
      }
      ctx.fillRect(wL, waferTopYDraw, wR - wL, waferHDraw);

      ctx.strokeStyle = liftPinsRaisedNow ? '#b45309' : '#1e293b';
      ctx.lineWidth = liftPinsRaisedNow ? 1.5 : 1.2;
      ctx.strokeRect(wL, waferTopYDraw, wR - wL, waferHDraw);

      // Vulcan Transfer Mode visual cue: Robot Blade entering through Left Slit Valve underneath the 780 µm wafer resting on 3× fixed quartz pins
      if (g.isFourLayer && liftPinsRaisedNow && s.getChamber().id === 'vulcan_300') {
        const svBotYCue = this.physToCanvas(0, g.jSvBot * s.dy).cy;
        const bladeY = Math.min(svBotYCue - 2.5, waferBotYDraw + Math.max(3.5, (svBotYCue - waferBotYDraw) * 0.52));
        const bladeX0 = r.x + 2;
        const bladeX1 = wL + (wR - wL) * 0.62;
        ctx.save();
        ctx.strokeStyle = '#059669';
        ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
        ctx.lineWidth = 1.15;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(bladeX0, bladeY - 2.2, bladeX1 - bladeX0, 4.4);
        ctx.strokeRect(bladeX0, bladeY - 2.2, bladeX1 - bladeX0, 4.4);
        ctx.setLineDash([]);
        // Compact pill label directly above wafer center in Transfer mode
        const cueText = '⇄ Robot Blade 從 Slit Valve 下方取放（四層支撐已降下）';
        ctx.font = '600 9px "Noto Sans TC", "PingFang TC", sans-serif';
        const tw = ctx.measureText(cueText).width;
        const pw = tw + 12;
        const ph = 15;
        const px = Math.max(r.x + 8, Math.min(r.x + r.w - pw - 8, 0.5 * (wL + wR) - pw * 0.5));
        const py = waferTopYDraw - ph - 6;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = 1.0;
        ctx.fillRect(px, py, pw, ph);
        ctx.strokeRect(px, py, pw, ph);
        ctx.fillStyle = '#065f46';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cueText, px + pw * 0.5, py + ph * 0.54);
        ctx.restore();
      }

      // Animated wafer rotation shimmer markers (projected cos(theta) motion — stopped when Lift Pins are raised!)
      if (s.params.rpm > 0.5 && !liftPinsRaisedNow) {
        const waferW = wR - wL;
        const midX = 0.5 * (wL + wR);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        for (let m = 0; m < 6; m++) {
          const ang = this.rotPhase + (m * Math.PI) / 3;
          const sinA = Math.sin(ang);
          if (sinA >= 0) {
            const mx = midX + Math.cos(ang) * (waferW * 0.46);
            ctx.fillRect(mx - 1.5, waferTopYDraw + 1, 3, Math.max(2, waferHDraw - 2));
          }
        }
      }

      // He Quench flow cues from Vulcan's 2 Upper Reflector (180) through-holes (jHeFace = jCoolBot = 70):
      //   - With MWBC installed (v94): He exits reflector bottom into standoff gap (j = 69), spreads laterally,
      //     and diffuses downward through the perforated MWBC quartz cover holes (j = 67..68) above wafer (inferred path).
      //   - Without MWBC: He exits directly from reflector plate (180) bottom into the open upper chamber.
      const heExitY = isNested ? (r.y + (s.ny - g.jHeFace) * cellH) : r.y;
      const pyroSightTopY = isNested
        ? (g.hasMwbc ? (r.y + (s.ny - g.jMwbcBot) * cellH) : (r.y + (s.ny - g.jCoolBot) * cellH))
        : r.y;
      if (isBottomHeat && (s.heQuenchSccm || 0) > 0.5 && g.hePorts && g.hePorts.length > 0) {
        const flowFrac = Math.min(1, (s.heQuenchSccm || 0) / 500);
        ctx.save();
        if (isNested && g.hasMwbc && Array.isArray(g.mwbcHoles) && g.mwbcHoles.length > 0) {
          const gapBotY = (Number.isFinite(g.jMwbcTop) && g.jMwbcTop >= 0)
            ? (r.y + (s.ny - 1 - g.jMwbcTop) * cellH)
            : (heExitY + cellH);
          const gapMidY = 0.5 * (heExitY + gapBotY);
          const mwbcBotY = r.y + (s.ny - g.jMwbcBot) * cellH;
          const spreadHalfPx = Math.min(68, Math.max(28, r.w * 0.14));

          // 1. Lateral He spreading glow & micro-arrows inside standoff gap (j = 69) from each reflector He port
          for (const ic of g.hePorts) {
            const nxPx = this.physToCanvas((ic + 0.5) * s.dx, 0).cx;
            const gLat = ctx.createLinearGradient(nxPx - spreadHalfPx, gapMidY, nxPx + spreadHalfPx, gapMidY);
            gLat.addColorStop(0, 'rgba(34, 211, 238, 0)');
            gLat.addColorStop(0.5, `rgba(34, 211, 238, ${0.42 + 0.28 * flowFrac})`);
            gLat.addColorStop(1, 'rgba(34, 211, 238, 0)');
            ctx.fillStyle = gLat;
            ctx.fillRect(nxPx - spreadHalfPx, heExitY, spreadHalfPx * 2, Math.max(2.0, gapBotY - heExitY));

            // Left / right lateral spreading micro-arrows inside standoff gap
            const arrowSpan = Math.min(18, Math.max(9, spreadHalfPx * 0.34));
            this.drawFlowArrow(ctx, nxPx - 2.5, gapMidY, nxPx - arrowSpan, gapMidY, '#06b6d4', 1.15);
            this.drawFlowArrow(ctx, nxPx + 2.5, gapMidY, nxPx + arrowSpan, gapMidY, '#06b6d4', 1.15);
          }

          // 2. Diffused downward He plumes & micro-arrows emerging through MWBC perforations into chamber above wafer
          const baseJetLen = Math.min(13, Math.max(6.5, (wTopY - mwbcBotY) * (0.20 + 0.18 * flowFrac)));
          for (let hk = 0; hk < g.mwbcHoles.length; hk++) {
            const [h0, h1] = g.mwbcHoles[hk];
            const hMidI = 0.5 * (h0 + h1);
            let minDistCells = Infinity;
            for (const ic of g.hePorts) {
              const d = Math.abs(hMidI - ic);
              if (d < minDistCells) minDistCells = d;
            }
            if (minDistCells > 96) continue;
            const atten = Math.exp(-(minDistCells * minDistCells) / (2 * 48 * 48));
            const strength = (0.35 + 0.65 * atten) * (0.55 + 0.45 * flowFrac);
            const hxMid = r.x + (hMidI + 0.5) * cellW;
            const jetLen = baseJetLen * (0.55 + 0.45 * atten);

            const pGrad = ctx.createRadialGradient(hxMid, mwbcBotY + 1, 0.8, hxMid, mwbcBotY + jetLen * 0.55, jetLen * 0.95);
            pGrad.addColorStop(0, `rgba(34, 211, 238, ${(0.34 * strength).toFixed(3)})`);
            pGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
            ctx.fillStyle = pGrad;
            ctx.beginPath();
            ctx.arc(hxMid, mwbcBotY + jetLen * 0.45, jetLen * 0.95, 0, Math.PI * 2);
            ctx.fill();

            if (minDistCells <= 52) {
              this.drawFlowArrow(ctx, hxMid, mwbcBotY + 0.8, hxMid, mwbcBotY + jetLen, '#22d3ee', 1.15);
            }
          }
        } else {
          const jetLen = Math.min(16, Math.max(8, (wTopY - heExitY) * (0.28 + 0.22 * flowFrac)));
          for (const ic of g.hePorts) {
            const nxPx = this.physToCanvas((ic + 0.5) * s.dx, 0).cx;
            const pGrad = ctx.createRadialGradient(nxPx, heExitY + 2, 1, nxPx, heExitY + jetLen * 0.7, jetLen * 1.1);
            pGrad.addColorStop(0, `rgba(34, 211, 238, ${0.32 + 0.22 * flowFrac})`);
            pGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
            ctx.fillStyle = pGrad;
            ctx.beginPath();
            ctx.arc(nxPx, heExitY + jetLen * 0.5, jetLen * 1.1, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(nxPx, heExitY + 1);
            ctx.lineTo(nxPx, heExitY + jetLen);
            ctx.stroke();
            this.drawFlowArrow(ctx, nxPx, heExitY + 1, nxPx, heExitY + jetLen, '#22d3ee', 1.55);
          }
        }
        ctx.restore();
      }

      // Lower-Cavity Inert Gas Purge Inlet Ports (j = 0 floor, symmetric pair in lower protection zone)
      if (s.params.chamberId !== 'radiance_300' && s.params.chamberId !== 'vulcan_300' && g.lowerPurgePorts && g.lowerPurgePorts.length > 0) {
        const purgeSlm = s.lowerPurgeSlm || 0;
        const purgeOn = purgeSlm > 0.05;
        const purgeFrac = Math.min(1, purgeSlm / 12);
        const botWallY = r.y + r.h;
        const stubDepth = isBottomHeat ? 14 : (g.hasRaisedReflectorPedestal ? 22 : 26);
        ctx.save();
        for (const [i0, i1] of g.lowerPurgePorts) {
          const pxL = r.x + i0 * cellW;
          const pxR = r.x + (i1 + 1) * cellW;
          const pxMid = 0.5 * (pxL + pxR);
          const pw = Math.max(4.5, pxR - pxL);

          // Vertical supply passage passing through bottom base plate
          ctx.fillStyle = purgeOn ? '#d1fae5' : '#f1f5f9';
          ctx.strokeStyle = purgeOn ? '#047857' : '#64748b';
          ctx.lineWidth = 1.0;
          ctx.fillRect(pxMid - pw * 0.42, botWallY, pw * 0.84, stubDepth);
          ctx.strokeRect(pxMid - pw * 0.42, botWallY, pw * 0.84, stubDepth);

          // Flush nozzle lip at chamber floor
          ctx.fillStyle = purgeOn ? '#059669' : '#64748b';
          ctx.fillRect(pxL - 0.8, botWallY - 1.6, Math.max(5.5, pxR - pxL + 1.6), 2.4);

          if (purgeOn) {
            const jetLen = Math.min(16, 7 + 8 * purgeFrac);
            const pGrad = ctx.createRadialGradient(pxMid, botWallY - 2, 1, pxMid, botWallY - jetLen * 0.55, jetLen * 0.95);
            pGrad.addColorStop(0, `rgba(16, 185, 129, ${0.32 + 0.25 * purgeFrac})`);
            pGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
            ctx.fillStyle = pGrad;
            ctx.beginPath();
            ctx.arc(pxMid, botWallY - jetLen * 0.45, jetLen * 0.95, 0, Math.PI * 2);
            ctx.fill();

            this.drawFlowArrow(ctx, pxMid, botWallY + stubDepth - 2, pxMid, botWallY - jetLen, '#059669', 1.45);
          }
        }
        ctx.restore();
      }

      // Faint optical sensing beams from the 7 radial pyrometers (P1-P7):
      const probes = (global.RTPConstants && global.RTPConstants.PYROMETER_PROBES) || [];
      const waferHalfM = (s.getChamber().waferDiaMm * 1e-3) * 0.5;
      const centerX = g.xCenter;
      const hasRaisedPedSight = !!(g.hasRaisedReflectorPedestal && Number.isFinite(g.jReflPedTop) && g.jReflPedTop >= 0);
      let radSightBotY = r.y + r.h;
      if (hasRaisedPedSight) {
        const pedTopYSight = r.y + (s.ny - 1 - g.jReflPedTop) * cellH;
        if (g.hasMwbc && Number.isFinite(g.jMwbcTop) && g.jMwbcTop >= 0) {
          const rawCovTopYSight = r.y + (s.ny - 1 - g.jMwbcTop) * cellH;
          radSightBotY = Math.max(wBotY + 3.0, Math.min(pedTopYSight - 4.2, rawCovTopYSight));
        } else {
          radSightBotY = pedTopYSight;
        }
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(29, 78, 216, 0.36)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      for (let k = 0; k < probes.length; k++) {
        const px = this.physToCanvas(centerX + probes[k].rFrac * waferHalfM, 0).cx;
        if (px > wL && px < wR) {
          ctx.beginPath();
          if (isBottomHeat) {
            ctx.moveTo(px, pyroSightTopY);
            ctx.lineTo(px, waferTopYDraw);
          } else {
            ctx.moveTo(px, radSightBotY);
            ctx.lineTo(px, waferBotYDraw);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    drawParticles(ctx) {
      const s = this.solver;
      const mode = this.viewMode;
      ctx.save();
      ctx.lineCap = 'round';

      for (let k = 0; k < this.particles.length; k++) {
        const pt = this.particles[k];
        if (s.params.chamberId === 'radiance_300') {
          const ciP = Math.min(s.nx - 1, Math.max(0, Math.floor(pt.x / s.dx)));
          const cjP = Math.min(s.ny - 1, Math.max(0, Math.floor(pt.y / s.dy)));
          if (s.cellType[s.idx(ciP, cjP)] !== F.CELL_FLUID) continue;
        }
        const p0 = this.physToCanvas(pt.px, pt.py);
        const p1 = this.physToCanvas(pt.x, pt.y);
        const segLen = Math.hypot(p1.cx - p0.cx, p1.cy - p0.cy);
        if (segLen > 35) continue; // skip teleported respawn

        const fadeIn = Math.min(1, pt.age * 4);
        const fadeOut = Math.min(1, (pt.maxAge - pt.age) * 2);
        const densityDim = (this.showVectors || this.showStreamlines) ? 0.56 : 0.82;
        const alpha = densityDim * Math.min(fadeIn, fadeOut);

        ctx.strokeStyle = pt.isHe
          ? `rgba(103, 232, 249, ${Math.min(1, alpha * 1.45)})`
          : (pt.isPurge
            ? `rgba(52, 211, 153, ${Math.min(1, alpha * 1.45)})`
            : (mode === 'temperature'
              ? `rgba(224, 242, 254, ${alpha})`
              : `rgba(248, 250, 252, ${alpha})`));
        ctx.lineWidth = (pt.isHe || pt.isPurge) ? 1.85 : 1.65;
        ctx.beginPath();
        ctx.moveTo(p0.cx, p0.cy);
        ctx.lineTo(p1.cx, p1.cy);
        ctx.stroke();

        ctx.fillStyle = pt.isHe
          ? `rgba(165, 243, 252, ${Math.min(1, alpha * 1.5)})`
          : (pt.isPurge
            ? `rgba(167, 243, 208, ${Math.min(1, alpha * 1.5)})`
            : `rgba(255, 255, 255, ${alpha})`);
        ctx.beginPath();
        ctx.arc(p1.cx, p1.cy, (pt.isHe || pt.isPurge) ? 1.5 : 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * Detect genuine swirling vortex cores using the 2D incompressible Q-criterion
     * (Okubo-Weiss: Q = -du/dy * dv/dx - 0.25*(du/dx - dv/dy)^2 > 0), rejecting pure shear layers.
     */
    detectVortexCores() {
      const s = this.solver;
      const nx = s.nx;
      const ny = s.ny;
      const inv2Dx = 0.5 / s.dx;
      const inv2Dy = 0.5 / s.dy;
      const Q = new Float32Array(nx * ny);
      const W = new Float32Array(nx * ny);
      let maxQChamber = 0;
      let maxQSv = 0;

      const svCheckMaxI = s.geom.iChamL + Math.max(4, Math.round(11e-3 / s.dx));
      const peakSpanI = Math.max(2, Math.round(5.5e-3 / s.dx));

      for (let j = 2; j < ny - 2; j++) {
        for (let i = 2; i < nx - 2; i++) {
          const id = s.idx(i, j);
          if (s.cellType[id] !== F.CELL_FLUID) continue;
          if (s.cellType[id - 1] !== F.CELL_FLUID || s.cellType[id + 1] !== F.CELL_FLUID ||
              s.cellType[id - nx] !== F.CELL_FLUID || s.cellType[id + nx] !== F.CELL_FLUID) continue;

          const uL = 0.5 * (s.u[s.uIdx(i - 1, j)] + s.u[s.uIdx(i, j)]);
          const uR = 0.5 * (s.u[s.uIdx(i + 1, j)] + s.u[s.uIdx(i + 2, j)]);
          const uD = 0.5 * (s.u[s.uIdx(i, j - 1)] + s.u[s.uIdx(i + 1, j - 1)]);
          const uU = 0.5 * (s.u[s.uIdx(i, j + 1)] + s.u[s.uIdx(i + 1, j + 1)]);
          const vL = 0.5 * (s.v[s.vIdx(i - 1, j)] + s.v[s.vIdx(i - 1, j + 1)]);
          const vR = 0.5 * (s.v[s.vIdx(i + 1, j)] + s.v[s.vIdx(i + 1, j + 1)]);
          const vD = 0.5 * (s.v[s.vIdx(i, j - 1)] + s.v[s.vIdx(i, j)]);
          const vU = 0.5 * (s.v[s.vIdx(i, j + 1)] + s.v[s.vIdx(i, j + 2)]);

          const dudx = (uR - uL) * inv2Dx;
          const dudy = (uU - uD) * inv2Dy;
          const dvdx = (vR - vL) * inv2Dx;
          const dvdy = (vU - vD) * inv2Dy;

          // Q > 0 iff rotation dominates strain (elliptic swirling region)
          const qVal = -dudy * dvdx - 0.25 * (dudx - dvdy) * (dudx - dvdy);
          if (qVal > 0) {
            Q[id] = qVal;
            W[id] = dvdx - dudy;
            if (i < svCheckMaxI) {
              if (qVal > maxQSv) maxQSv = qVal;
            } else if (j > s.geom.jWaferTop) {
              if (qVal > maxQChamber) maxQChamber = qVal;
            }
          }
        }
      }

      const candidates = [];
      const minQCh = Math.max(4.0, maxQChamber * 0.08);
      const minQSv = Math.max(0.5, maxQSv * 0.14);

      for (let j = 2; j < ny - 2; j++) {
        for (let i = peakSpanI; i < nx - peakSpanI; i++) {
          const id = s.idx(i, j);
          const qVal = Q[id];
          if (qVal <= 0) continue;
          const inSv = i < svCheckMaxI;
          if (!inSv && j <= s.geom.jWaferTop) continue; // Focus on upper process & Slit Valve vortices
          if (qVal < (inSv ? minQSv : minQCh)) continue;

          // Strict local maximum in physical ~11mm x 3-row neighborhood
          let isPeak = true;
          for (let dj = -1; dj <= 1 && isPeak; dj++) {
            for (let di = -peakSpanI; di <= peakSpanI; di++) {
              if (di === 0 && dj === 0) continue;
              if (Q[s.idx(i + di, j + dj)] > qVal) { isPeak = false; break; }
            }
          }
          if (!isPeak) continue;

          const p = this.physToCanvas((i + 0.5) * s.dx, (j + 0.5) * s.dy);
          candidates.push({
            i, j,
            x: (i + 0.5) * s.dx,
            y: (j + 0.5) * s.dy,
            cx: p.cx,
            cy: p.cy,
            q: qVal,
            omega: W[id],
            inSv,
            score: inSv ? (qVal / Math.max(1e-6, maxQSv)) * 1.15 : (qVal / Math.max(1e-6, maxQChamber))
          });
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      const picked = [];
      for (const c of candidates) {
        if (picked.length >= 6) break;
        const tooClose = picked.some((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) < 22);
        if (!tooClose) picked.push(c);
      }
      return picked;
    }

    drawVortexCoreMarkers(ctx, cores) {
      if (!cores || cores.length === 0) return;
      ctx.save();
      for (const core of cores) {
        const rad = 6.2;
        const ccw = core.omega > 0; // omega = dv/dx - du/dy > 0 is CCW in physical (x right, y up) = CCW on canvas!
        // Subtle dark circular halo for legibility on any colormap
        ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.beginPath();
        ctx.arc(core.cx, core.cy, rad + 1.8, 0, Math.PI * 2);
        ctx.fill();

        // Crisp circular rotation arc in vivid amber-gold
        ctx.strokeStyle = '#fde047';
        ctx.fillStyle = '#fde047';
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        if (ccw) {
          ctx.arc(core.cx, core.cy, rad - 0.8, 0.2, Math.PI * 1.65, true);
        } else {
          ctx.arc(core.cx, core.cy, rad - 0.8, -0.2, Math.PI * 1.35, false);
        }
        ctx.stroke();

        // Tiny directional arrowhead on the arc end
        const endAng = ccw ? (Math.PI * 1.65) : (Math.PI * 1.35);
        const ax = core.cx + (rad - 0.8) * Math.cos(endAng);
        const ay = core.cy + (rad - 0.8) * Math.sin(endAng);
        const tanAng = endAng + (ccw ? -Math.PI * 0.5 : Math.PI * 0.5);
        const hl = 3.6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - hl * Math.cos(tanAng - 0.6), ay - hl * Math.sin(tanAng - 0.6));
        ctx.lineTo(ax - hl * Math.cos(tanAng + 0.6), ay - hl * Math.sin(tanAng + 0.6));
        ctx.closePath();
        ctx.fill();

        // Center vortex eye dot
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(core.cx, core.cy, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * Unit-normalized bidirectional RK2 streamlines (Jobard-Lefer spacing):
     * Advances constant spatial arc-length ds regardless of speed so even 0.005 m/s
     * recirculation eddies inside the Slit Valve pocket & buoyancy rolls draw complete closed loops!
     */
    drawStreamlines(ctx) {
      const s = this.solver;
      const g = s.geom;
      const r = this.chamberRect;
      const maxSp = Math.max(0.02, s.metrics.maxSpeed || 0.1);
      const minSp = Math.max(1e-5, maxSp * 0.0004);
      const ds = 0.62 * Math.min(s.dx, s.dy);

      const cores = this.detectVortexCores();
      this._cachedVortexCores = cores;

      // Coarse occupancy grid to avoid tangled overlapping spaghetti
      const occCols = 52;
      const occRows = 22;
      const occ = new Uint8Array(occCols * occRows);
      const markOcc = (x, y) => {
        const oi = Math.min(occCols - 1, Math.max(0, Math.floor((x / s.W) * occCols)));
        const oj = Math.min(occRows - 1, Math.max(0, Math.floor((y / s.H) * occRows)));
        occ[oj * occCols + oi] = 1;
      };
      const isOcc = (x, y) => {
        const oi = Math.min(occCols - 1, Math.max(0, Math.floor((x / s.W) * occCols)));
        const oj = Math.min(occRows - 1, Math.max(0, Math.floor((y / s.H) * occRows)));
        return occ[oj * occCols + oi] !== 0;
      };

      const seeds = [];
      // 1. Priority seeds circling detected vortex cores & inside Slit Valve dead-zone pocket
      for (const c of cores) {
        seeds.push([c.x, c.y + 1.8 * s.dy, true]);
        seeds.push([c.x + 2.5 * s.dx, c.y, true]);
      }
      if (!g.isLaserDsa) {
        const svSeedStepI = Math.max(4, Math.round(11e-3 / s.dx));
        const svSeedStepJ = Math.max(2, Math.round(2.2e-3 / s.dy));
        const svSeedEndI = g.iChamL + Math.max(4, Math.round(11e-3 / s.dx));
        for (let sj = g.jSvBot + 1; sj <= g.jSvTop - 1; sj += svSeedStepJ) {
          for (let si = 2; si < svSeedEndI; si += svSeedStepI) {
            if (s.cellType[s.idx(si, sj)] === F.CELL_FLUID) {
              seeds.push([(si + 0.5) * s.dx, (sj + 0.5) * s.dy, true]);
            }
          }
        }
      }
      // 2. Stratified seeds across upper process channel (reveals cross-flow, DSA symmetric shield flow & buoyancy rolls)
      const mainSeedStepI = Math.max(12, Math.round(34e-3 / s.dx));
      const mainSeedStepJ = Math.max(4, Math.round(4.2e-3 / s.dy));
      const mainSeedStartI = g.isLaserDsa ? (g.iChamL + 4) : (g.iChamL + Math.max(6, Math.round(16e-3 / s.dx)));
      for (let sj = g.jWaferTop + 2; sj < s.ny - 1; sj += mainSeedStepJ) {
        for (let si = mainSeedStartI; si < s.nx - 4; si += mainSeedStepI) {
          if (s.cellType[s.idx(si, sj)] === F.CELL_FLUID) {
            seeds.push([(si + 0.5) * s.dx, (sj + 0.5) * s.dy, false]);
          }
        }
      }
      // 2b. Producer Pyra (v93): Extra streamline seeds strictly inside the local Inter-Site Passage above Heater/Wafer (j = 46..59; never inside solid wall)
      if (g.isPyraAnneal && g.twinSites && g.twinSites.centerDivider) {
        const cdSeed = g.twinSites.centerDivider;
        const midSeedI = Math.round(0.5 * (cdSeed.iL + cdSeed.iR));
        const j0P = Number.isFinite(cdSeed.jPassBot) ? cdSeed.jPassBot + 1 : 47;
        const j1P = Number.isFinite(cdSeed.jPassTop) ? cdSeed.jPassTop - 1 : 58;
        const stepJP = Math.max(2, Math.floor((j1P - j0P) / 4));
        for (let sj = j0P; sj <= j1P; sj += stepJP) {
          if (s.cellType[s.idx(midSeedI, sj)] === F.CELL_FLUID) {
            seeds.push([(midSeedI + 0.5) * s.dx, (sj + 0.5) * s.dy, true]);
          }
        }
      }

      const traceDir = (x0, y0, dirSign, maxSteps) => {
        const pts = [];
        let x = x0;
        let y = y0;
        let closed = false;
        let hasBackflow = false;

        for (let k = 0; k < maxSteps; k++) {
          const u0 = s.sampleU(x, y);
          const v0 = s.sampleV(x, y);
          const sp0 = Math.hypot(u0, v0);
          if (sp0 < minSp) break;
          if (g.isPyraAnneal) {
            if (g.twinSites && g.twinSites.A && g.twinSites.B) {
              // Twin Site Pyra (v93): Common Chamber Wall separates Site A & Site B;
              // local Inter-Site Passage above Heater/Wafer (jPassBot..jPassTop = 46..59) allows bidirectional pressure-equalizing flow;
              // each site sweeps inward toward its inner-bottom exhaust & drains downward (v < 0)
              const cdTr = g.twinSites.centerDivider;
              const xDivL = cdTr ? cdTr.iL * s.dx : g.xCenter;
              const xDivR = cdTr ? (cdTr.iR + 1) * s.dx : g.xCenter;
              const yPassBot = cdTr && Number.isFinite(cdTr.jPassBot) ? cdTr.jPassBot * s.dy : 46 * s.dy;
              const yPassTop = cdTr && Number.isFinite(cdTr.jPassTop) ? (cdTr.jPassTop + 1) * s.dy : 60 * s.dy;
              const inPassageBand = x >= xDivL && x <= xDivR && y >= yPassBot && y <= yPassTop;
              const xExhZoneA = (g.twinSites.A.iPedR + 1) * s.dx;
              const xExhZoneB = g.twinSites.B.iPedL * s.dx;
              const yPedTop = (g.jPedTop || 18) * s.dy;
              if (inPassageBand) {
                // Bidirectional equalizing flow inside the local Inter-Site Passage is normal
              } else if (x >= xExhZoneA && x <= xExhZoneB) {
                if (y < yPedTop && v0 > 0.004 * maxSp) hasBackflow = true;
              } else if (x < xExhZoneA) {
                if (u0 < -0.004 * maxSp) hasBackflow = true;
              } else if (u0 > 0.004 * maxSp) {
                hasBackflow = true;
              }
            } else {
              const isLeftSide = x < g.xCenter - 0.01;
              const isRightSide = x > g.xCenter + 0.01;
              if ((isLeftSide && u0 > 0.003 * maxSp) || (isRightSide && u0 < -0.003 * maxSp)) hasBackflow = true;
            }
          } else if (g.isLaserDsa) {
            // Astra DSA flows Right -> Left (u < 0); u > 0 indicates backflow recirculation
            if (u0 > 0.0025 * maxSp) hasBackflow = true;
          } else if (u0 < -0.0025 * maxSp) {
            hasBackflow = true;
          }

          const ux0 = (u0 / sp0) * dirSign;
          const vy0 = (v0 / sp0) * dirSign;
          const xm = x + 0.5 * ds * ux0;
          const ym = y + 0.5 * ds * vy0;
          if (xm <= 0 || xm >= s.W || ym <= 0 || ym >= s.H) break;
          if (g.isPyraAnneal) {
            const ciM = Math.min(s.nx - 1, Math.max(0, Math.floor(xm / s.dx)));
            const cjM = Math.min(s.ny - 1, Math.max(0, Math.floor(ym / s.dy)));
            if (s.cellType[s.idx(ciM, cjM)] !== F.CELL_FLUID) break;
          }

          const um = s.sampleU(xm, ym);
          const vm = s.sampleV(xm, ym);
          const spm = Math.hypot(um, vm);
          if (spm < minSp) break;

          x += ds * (um / spm) * dirSign;
          y += ds * (vm / spm) * dirSign;
          if (x <= 0 || x >= s.W || y <= 0 || y >= s.H) break;

          const ci = Math.min(s.nx - 1, Math.max(0, Math.floor(x / s.dx)));
          const cj = Math.min(s.ny - 1, Math.max(0, Math.floor(y / s.dy)));
          if (s.cellType[s.idx(ci, cj)] !== F.CELL_FLUID) break;

          pts.push([x, y]);
          if (k >= 7 && Math.hypot(x - x0, y - y0) < 1.35 * ds) {
            closed = true;
            pts.push([x0, y0]);
            break;
          }
        }
        return { pts, closed, hasBackflow };
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const [sx, sy, priority] of seeds) {
        if (!priority && isOcc(sx, sy)) continue;
        const ci0 = Math.min(s.nx - 1, Math.max(0, Math.floor(sx / s.dx)));
        const cj0 = Math.min(s.ny - 1, Math.max(0, Math.floor(sy / s.dy)));
        if (s.cellType[s.idx(ci0, cj0)] !== F.CELL_FLUID) continue;

        const fwd = traceDir(sx, sy, +1, priority ? 82 : 66);
        const bwd = fwd.closed ? { pts: [], closed: false, hasBackflow: false } : traceDir(sx, sy, -1, priority ? 52 : 44);
        const full = bwd.pts.reverse().concat([[sx, sy]], fwd.pts);
        if (full.length < 5) continue;

        // Mark occupancy along the trace so neighboring seeds stay nicely spaced
        for (let k = 0; k < full.length; k += 2) markOcc(full[k][0], full[k][1]);

        const isEddy = fwd.closed || fwd.hasBackflow || bwd.hasBackflow;
        const canvasPts = full.map(([px, py]) => this.physToCanvas(px, py));

        // Dark hairline casing for legibility on bright Inferno/Turbo regions
        ctx.strokeStyle = isEddy ? 'rgba(15, 23, 42, 0.50)' : 'rgba(15, 23, 42, 0.30)';
        ctx.lineWidth = isEddy ? 2.4 : 1.7;
        ctx.beginPath();
        ctx.moveTo(canvasPts[0].cx, canvasPts[0].cy);
        for (let k = 1; k < canvasPts.length; k++) ctx.lineTo(canvasPts[k].cx, canvasPts[k].cy);
        ctx.stroke();

        // Main ribbon stroke: amber-gold for recirculation/eddies, crisp white for main through-flow
        ctx.strokeStyle = isEddy ? 'rgba(253, 224, 71, 0.92)' : 'rgba(248, 250, 252, 0.62)';
        ctx.lineWidth = isEddy ? 1.35 : 0.95;
        ctx.beginPath();
        ctx.moveTo(canvasPts[0].cx, canvasPts[0].cy);
        for (let k = 1; k < canvasPts.length; k++) ctx.lineTo(canvasPts[k].cx, canvasPts[k].cy);
        ctx.stroke();

        // Mid-ribbon directional arrowheads showing flow circulation sense
        const arrowIdx = [Math.floor(canvasPts.length * 0.48)];
        if (canvasPts.length > 26) arrowIdx.push(Math.floor(canvasPts.length * 0.80));
        ctx.fillStyle = isEddy ? '#fde047' : 'rgba(248, 250, 252, 0.78)';
        for (const ai of arrowIdx) {
          if (ai < 1 || ai >= canvasPts.length) continue;
          const pA = canvasPts[ai - 1];
          const pB = canvasPts[ai];
          const dcx = pB.cx - pA.cx;
          const dcy = pB.cy - pA.cy;
          if (Math.hypot(dcx, dcy) < 0.4) continue;
          const ang = Math.atan2(dcy, dcx);
          const hl = isEddy ? 4.4 : 3.6;
          ctx.beginPath();
          ctx.moveTo(pB.cx, pB.cy);
          ctx.lineTo(pB.cx - hl * Math.cos(ang - 0.55), pB.cy - hl * Math.sin(ang - 0.55));
          ctx.lineTo(pB.cx - hl * Math.cos(ang + 0.55), pB.cy - hl * Math.sin(ang + 0.55));
          ctx.closePath();
          ctx.fill();
        }
      }

      if (!this.showVectors) {
        this.drawVortexCoreMarkers(ctx, cores);
      }
      ctx.restore();
    }

    /**
     * Adaptive Multi-Scale Velocity Vectors:
     *   - Log-compressed arrow lengths so low-speed stagnation eddies (0.005 m/s) stay crisp and legible
     *   - Denser sampling inside Slit Valve dead-zone pocket & shear entry
     *   - Color-coded backflow recirculation (amber-gold #fde047 for u < 0, crisp white for forward flow)
     *   - Overlaid with Q-criterion vortex core rotation markers (↺ / ↻)
     */
    drawVectors(ctx) {
      const s = this.solver;
      const g = s.geom;
      const r = this.chamberRect;
      const maxSp = Math.max(0.02, s.metrics.maxSpeed || 0.1);
      const minSp = Math.max(1e-5, maxSp * 0.0005);
      const scaleX = r.w / s.W;
      const scaleY = r.h / s.H;
      const hideWaferSeat = this.isLiftPinsRaisedSide() || !!(s.geom && s.geom.isScreenFla && s.liftArmRaised);

      const drawArrowAt = (i, j, minLen, maxLen) => {
        const id = s.idx(i, j);
        const ct = s.cellType[id];
        let u, v;
        if (ct === F.CELL_FLUID) {
          u = 0.5 * (s.u[s.uIdx(i, j)] + s.u[s.uIdx(i + 1, j)]);
          v = 0.5 * (s.v[s.vIdx(i, j)] + s.v[s.vIdx(i, j + 1)]);
        } else if (hideWaferSeat && ct === F.CELL_WAFER) {
          let jUp = j + 1;
          while (jUp < s.ny && s.cellType[s.idx(i, jUp)] === F.CELL_WAFER) jUp++;
          const hasUp = jUp < s.ny && s.cellType[s.idx(i, jUp)] === F.CELL_FLUID;
          let jDn = j - 1;
          while (jDn >= 0 && s.cellType[s.idx(i, jDn)] === F.CELL_WAFER) jDn--;
          const hasDn = jDn >= 0 && s.cellType[s.idx(i, jDn)] === F.CELL_FLUID;
          if (!hasUp && !hasDn) return;
          const uUp = hasUp ? 0.5 * (s.u[s.uIdx(i, jUp)] + s.u[s.uIdx(i + 1, jUp)]) : 0;
          const vUp = hasUp ? 0.5 * (s.v[s.vIdx(i, jUp)] + s.v[s.vIdx(i, jUp + 1)]) : 0;
          const uDn = hasDn ? 0.5 * (s.u[s.uIdx(i, jDn)] + s.u[s.uIdx(i + 1, jDn)]) : 0;
          const vDn = hasDn ? 0.5 * (s.v[s.vIdx(i, jDn)] + s.v[s.vIdx(i, jDn + 1)]) : 0;
          if (hasUp && hasDn) {
            const tFrac = (j - jDn) / Math.max(1, jUp - jDn);
            u = uDn * (1 - tFrac) + uUp * tFrac;
            v = vDn * (1 - tFrac) + vUp * tFrac;
          } else if (hasUp) {
            u = uUp;
            v = vUp;
          } else {
            u = uDn;
            v = vDn;
          }
        } else {
          return;
        }
        const sp = Math.hypot(u, v);
        if (sp < minSp) return;

        const p0 = this.physToCanvas((i + 0.5) * s.dx, (j + 0.5) * s.dy);
        const vxPx = u * scaleX;
        const vyPx = -v * scaleY;
        const vMagPx = Math.hypot(vxPx, vyPx);
        if (vMagPx < 1e-6) return;

        // Smooth logarithmic compression preserves relative magnitude while keeping dead-zone eddies readable
        const logNorm = Math.log10(1 + 99 * Math.min(1, sp / maxSp)) * 0.5;
        const len = minLen + logNorm * (maxLen - minLen);
        const dxA = (vxPx / vMagPx) * len;
        const dyA = (vyPx / vMagPx) * len;
        const sx = p0.cx - dxA * 0.35;
        const sy = p0.cy - dyA * 0.35;
        const ex = p0.cx + dxA * 0.65;
        const ey = p0.cy + dyA * 0.65;
        const ang = Math.atan2(dyA, dxA);
        const hl = Math.max(3.6, Math.min(5.0, len * 0.38));

        // Backflow highlights overturning recirculation eddies
        // (Astra DSA flows Right -> Left; Twin Site Pyra sweeps each site toward its own inner-bottom exhaust!)
        const xCellPhys = (i + 0.5) * s.dx;
        const yCellPhys = (j + 0.5) * s.dy;
        let isBackflow = false;
        if (g.isPyraAnneal) {
          if (g.twinSites && g.twinSites.A && g.twinSites.B) {
            // v93: Local Inter-Site Passage above Heater/Wafer (j = 46..59) permits bidirectional equalizing flow between Site A & Site B
            const cdVec = g.twinSites.centerDivider;
            const xDivLV = cdVec ? cdVec.iL * s.dx : g.xCenter;
            const xDivRV = cdVec ? (cdVec.iR + 1) * s.dx : g.xCenter;
            const yPassBotV = cdVec && Number.isFinite(cdVec.jPassBot) ? cdVec.jPassBot * s.dy : 46 * s.dy;
            const yPassTopV = cdVec && Number.isFinite(cdVec.jPassTop) ? (cdVec.jPassTop + 1) * s.dy : 60 * s.dy;
            const inPassageVec = xCellPhys >= xDivLV && xCellPhys <= xDivRV && yCellPhys >= yPassBotV && yCellPhys <= yPassTopV;
            const xExhZoneA = (g.twinSites.A.iPedR + 1) * s.dx;
            const xExhZoneB = g.twinSites.B.iPedL * s.dx;
            const yPedTop = (g.jPedTop || 40) * s.dy;
            if (inPassageVec) {
              isBackflow = false;
            } else if (xCellPhys >= xExhZoneA && xCellPhys <= xExhZoneB) {
              isBackflow = yCellPhys < yPedTop && v > 0.004 * maxSp;
            } else if (xCellPhys < xExhZoneA) {
              isBackflow = u < -0.004 * maxSp;
            } else {
              isBackflow = u > 0.004 * maxSp;
            }
          } else {
            isBackflow = (xCellPhys < g.xCenter - 0.01 && u > 0.003 * maxSp) || (xCellPhys > g.xCenter + 0.01 && u < -0.003 * maxSp);
          }
        } else if (g.isLaserDsa) {
          isBackflow = u > 0.002 * maxSp;
        } else {
          isBackflow = u < -0.002 * maxSp;
        }

        // Dark casing stroke for contrast over bright colormap zones
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.58)';
        ctx.lineWidth = isBackflow ? 2.5 : 2.1;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        // Crisp colored shaft + filled arrowhead
        ctx.strokeStyle = isBackflow ? '#fde047' : 'rgba(255, 255, 255, 0.90)';
        ctx.fillStyle = isBackflow ? '#fde047' : 'rgba(255, 255, 255, 0.94)';
        ctx.lineWidth = isBackflow ? 1.35 : 1.05;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - hl * Math.cos(ang - 0.55), ey - hl * Math.sin(ang - 0.55));
        ctx.lineTo(ex - hl * Math.cos(ang + 0.55), ey - hl * Math.sin(ang + 0.55));
        ctx.closePath();
        ctx.fill();
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();

      // 1. High-density grid inside recessed Slit Valve dead-zone pocket & inlet shear zone (Vulcan / Radiance ONLY)
      const svEndI = g.isLaserDsa ? g.iChamL : Math.min(s.nx - 2, g.iChamL + Math.max(8, Math.round(22e-3 / s.dx)));
      if (!g.isLaserDsa) {
        const svStepX = Math.max(3, Math.round(8.5e-3 / s.dx));
        const svStepY = Math.max(2, Math.round(2.1e-3 / s.dy));
        for (let j = g.jSvBot; j <= g.jSvTop; j += svStepY) {
          for (let i = 2; i < svEndI; i += svStepX) {
            drawArrowAt(i, j, 6.5, 11.5);
          }
        }
      }

      // 2. Main upper & lower chamber fluid grid
      const stepX = Math.max(6, Math.round(17e-3 / s.dx));
      const stepY = Math.max(3, Math.round(3.2e-3 / s.dy));
      for (let j = 2; j < s.ny - 1; j += stepY) {
        for (let i = svEndI + 1; i < s.nx - 2; i += stepX) {
          drawArrowAt(i, j, 7.2, 13.8);
        }
      }

      // 3. Draw Q-criterion Vortex Core markers (↻ / ↺)
      const cores = this.showStreamlines && this._cachedVortexCores ? this._cachedVortexCores : this.detectVortexCores();
      this.drawVortexCoreMarkers(ctx, cores);
      ctx.restore();
    }

    /**
     * Marching-squares thermal isotherms across fluid domain
     */
    drawIsotherms(ctx) {
      const s = this.solver;
      const nx = s.nx;
      const ny = s.ny;
      const r = this.chamberRect;
      const tMin = s.params.windowTempC;
      let tMax;
      if (s.geom && s.geom.isScreenFla) {
        const fla = (s.metrics && s.metrics.fla) || (s.flaThermalModel ? s.flaThermalModel.getState() : null);
        tMax = fla ? (fla.T_preheat + 0.75 * Math.max(80, fla.T_peak_surface - fla.T_preheat)) : 1000;
      } else if (s.geom && s.geom.isLaserDsa) {
        const dsa = (s.metrics && s.metrics.dsa) || (s.dsaThermalModel ? s.dsaThermalModel.getState() : null);
        tMax = dsa ? (dsa.preheatTempC + 0.75 * dsa.jumpTempC) : (s.params.waferTempC + 400);
      } else {
        const thMean = (s.metrics && typeof s.metrics.waferMeanTempC === 'number') ? s.metrics.waferMeanTempC : s.params.waferTempC;
        tMax = Math.max(s.params.waferTempC, thMean);
      }
      if (tMax - tMin < 60) return;

      const levels = [];
      const nLev = 5;
      for (let k = 1; k <= nLev; k++) {
        levels.push(tMin + (k / (nLev + 1)) * (tMax - tMin) + 273.15);
      }

      const cellW = r.w / nx;
      const cellH = r.h / ny;
      const hideWaferSeat = this.isLiftPinsRaisedSide() || !!(s.geom && s.geom.isScreenFla && s.liftArmRaised);
      const isIsoCell = (id) => {
        const ct = s.cellType[id];
        return ct === F.CELL_FLUID || (hideWaferSeat && ct === F.CELL_WAFER);
      };
      const getIsoTemp = (ci, cj, id) => {
        if (!hideWaferSeat || s.cellType[id] === F.CELL_FLUID) return s.T[id];
        let jUp = cj + 1;
        while (jUp < ny && s.cellType[s.idx(ci, jUp)] === F.CELL_WAFER) jUp++;
        const hasUp = jUp < ny && s.cellType[s.idx(ci, jUp)] === F.CELL_FLUID;
        let jDn = cj - 1;
        while (jDn >= 0 && s.cellType[s.idx(ci, jDn)] === F.CELL_WAFER) jDn--;
        const hasDn = jDn >= 0 && s.cellType[s.idx(ci, jDn)] === F.CELL_FLUID;
        if (hasUp && hasDn) {
          const tFrac = (cj - jDn) / Math.max(1, jUp - jDn);
          return s.T[s.idx(ci, jDn)] * (1 - tFrac) + s.T[s.idx(ci, jUp)] * tFrac;
        }
        if (hasUp) return s.T[s.idx(ci, jUp)];
        if (hasDn) return s.T[s.idx(ci, jDn)];
        return s.T[id];
      };

      ctx.save();
      ctx.strokeStyle = this.viewMode === 'temperature'
        ? 'rgba(255, 255, 255, 0.32)'
        : 'rgba(251, 191, 36, 0.28)';
      ctx.lineWidth = 1;

      for (const lev of levels) {
        ctx.beginPath();
        for (let j = 0; j < ny - 1; j++) {
          for (let i = 0; i < nx - 1; i++) {
            const id00 = s.idx(i, j);
            const id10 = id00 + 1;
            const id01 = id00 + nx;
            const id11 = id01 + 1;
            if (!isIsoCell(id00) || !isIsoCell(id10) || !isIsoCell(id01) || !isIsoCell(id11)) {
              continue;
            }
            const t00 = getIsoTemp(i, j, id00);
            const t10 = getIsoTemp(i + 1, j, id10);
            const t01 = getIsoTemp(i, j + 1, id01);
            const t11 = getIsoTemp(i + 1, j + 1, id11);
            const b0 = t00 > lev ? 1 : 0;
            const b1 = t10 > lev ? 2 : 0;
            const b2 = t11 > lev ? 4 : 0;
            const b3 = t01 > lev ? 8 : 0;
            const mask = b0 | b1 | b2 | b3;
            if (mask === 0 || mask === 15) continue;

            const pts = [];
            const x0 = r.x + (i + 0.5) * cellW;
            const y0 = r.y + (ny - 1 - j - 0.5) * cellH;

            if ((b0 !== (b1 >> 1))) {
              const f = (lev - t00) / (t10 - t00);
              pts.push([x0 + f * cellW, y0]);
            }
            if (((b1 >> 1) !== (b2 >> 2))) {
              const f = (lev - t10) / (t11 - t10);
              pts.push([x0 + cellW, y0 - f * cellH]);
            }
            if (((b3 >> 3) !== (b2 >> 2))) {
              const f = (lev - t01) / (t11 - t01);
              pts.push([x0 + f * cellW, y0 - cellH]);
            }
            if ((b0 !== (b3 >> 3))) {
              const f = (lev - t00) / (t01 - t00);
              pts.push([x0, y0 - f * cellH]);
            }

            if (pts.length >= 2) {
              ctx.moveTo(pts[0][0], pts[0][1]);
              ctx.lineTo(pts[1][0], pts[1][1]);
            }
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    drawAnnotations(ctx, vertMag, cw, chH) {
      const s = this.solver;
      const g = s.geom;
      const r = this.chamberRect;
      const ch = s.getChamber();
      const xChamPx = this.physToCanvas(g.xChamL, 0).cx;
      const chamMidX = 0.5 * (xChamPx + r.x + r.w);

      ctx.save();
      ctx.textBaseline = 'middle';

      const isBottomHeat = ch.heatingSide === 'bottom';

      // Compute top-right gap metadata pill FIRST so Fig. 1(a) title never overlaps it at any viewport width!
      const metaTxt = cw < 680
        ? (g.isVeecoLsa ? `Open ATM · ~760T · ${vertMag}×` : `${ch.upperGapMm}/${ch.lowerGapMm}mm · ${vertMag}×`)
        : (g.isVeecoLsa
          ? `開放常壓域 Open ATM (~760 Torr) · 縱向 ${vertMag}×`
          : (g.isScreenFla
            ? `閃光光學腔 上${ch.upperGapMm}/下${ch.lowerGapMm} mm · 縱向 ${vertMag}×`
            : (g.isMattsonHelios
              ? `薄型石英腔 上${ch.upperGapMm}/下${ch.lowerGapMm} mm · 縱向 ${vertMag}×`
              : (g.isPyraAnneal
                ? `上間距 ${ch.upperGapMm} mm · 加熱盤/排氣 ${ch.lowerGapMm} mm · 縱向 ${vertMag}×`
                : (g.isLaserDsa
                  ? `光學間距 ${ch.upperGapMm} mm · 承載台 ${ch.lowerGapMm} mm · 縱向 ${vertMag}×`
                  : (isBottomHeat
                    ? `上急冷 ${ch.upperGapMm} mm · 下光腔 ${ch.lowerGapMm} mm · 縱向 ${vertMag}×`
                    : `上間距 ${ch.upperGapMm} mm · 反射腔 ${ch.lowerGapMm} mm · 縱向 ${vertMag}×`))))));
      ctx.font = '500 9.2px "SF Mono", "JetBrains Mono", monospace';
      const metaW = ctx.measureText(metaTxt).width + 10;
      const pillX = (cw || (r.x + r.w + 12)) - metaW - 8;
      const pillY = 5;
      const maxTitleW = Math.max(110, pillX - 18);

      // Top Academic Figure Caption (Fig. 1(a)) — concise focus title ("Side View")
      ctx.font = '700 11.2px "Georgia", "Times New Roman", "Noto Serif TC", serif';
      ctx.fillStyle = '#111827';
      ctx.textAlign = 'left';
      ctx.fillText('Fig. 1(a)  Side View', 10, 14);

      // Draw top-right gap metadata pill cleanly clear of Fig. 1(a) title
      ctx.font = '500 9.2px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      this.roundRect(ctx, pillX, pillY, metaW, 18, 2);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.fillText(metaTxt, pillX + metaW - 5, pillY + 9.5);

      // VEECO LSA101® (v84) Dedicated Side-View Annotations (all drawn LAST with opaque pills + leader lines)
      if (g.isVeecoLsa) {
        const lsa = (s.metrics && s.metrics.lsa) || (s.lsaThermalModel ? s.lsaThermalModel.getState() : null);
        const peakC = Math.round(lsa ? lsa.T_peak_surface : 1300);
        const chuckC = Math.round(lsa ? lsa.T_chuck : 400);
        const dwellMs = lsa ? lsa.dwellTimeMs : 0.4;
        const speedMmS = Math.round(lsa ? lsa.scanSpeedMmS : 150);
        const pKw = lsa ? lsa.laserPowerDensityKwCm2 : 58.5;
        const fluJ = lsa && Number.isFinite(lsa.absorbedFluenceJCm2) ? lsa.absorbedFluenceJCm2.toFixed(1) : '15.4';
        const cwEff = cw || (r.x + r.w + (this.padR || 150));
        const chamLAnn = xChamPx;
        const chamRAnn = r.x + r.w;
        const chamWAnn = chamRAnn - chamLAnn;
        const lsaFont = chamWAnn >= 460 ? 8.4 : 7.4;

        const drawLsaPill = (txt, bx, by, fg, bg, bdr, fontPx, padXOpt, padVOpt) => {
          const padX = padXOpt !== undefined ? padXOpt : 9;
          const padV = padVOpt !== undefined ? padVOpt : 5.2;
          ctx.font = `700 ${fontPx}px "SF Mono", "JetBrains Mono", monospace`;
          const pw = ctx.measureText(txt).width + padX;
          const ph = fontPx + padV;
          ctx.fillStyle = bg;
          ctx.strokeStyle = bdr;
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, bx, by - ph * 0.5, pw, ph, 2.2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(txt, bx + pw * 0.5, by + 0.3);
          return { x: bx, y: by - ph * 0.5, w: pw, h: ph, cx: bx + pw * 0.5, cy: by };
        };

        const measureLsaPill2Line = (line1, line2, fontPx) => {
          ctx.font = `700 ${fontPx}px "SF Mono", "JetBrains Mono", monospace`;
          const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 7;
          const lineStep = fontPx + 1.2;
          const h = lineStep * 2 + 2.4;
          return { w, h, lineStep };
        };

        const drawLsaPill2Line = (line1, line2, bx, by, fg, bg, bdr, fontPx) => {
          const m = measureLsaPill2Line(line1, line2, fontPx);
          ctx.fillStyle = bg;
          ctx.strokeStyle = bdr;
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, bx, by - m.h * 0.5, m.w, m.h, 2.2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = fg;
          ctx.font = `700 ${fontPx}px "SF Mono", "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(line1, bx + m.w * 0.5, by - m.lineStep * 0.5 + 0.25);
          ctx.fillText(line2, bx + m.w * 0.5, by + m.lineStep * 0.5 + 0.25);
          return { x: bx, y: by - m.h * 0.5, w: m.w, h: m.h, cx: bx + m.w * 0.5, cy: by };
        };

        const drawLsaLeader = (x1, y1, x2, y2, col) => {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(x2, y2, 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };

        // Top status pill cleanly between Fig. 1(a) and top-right metadata pill
        const availHdrGap = pillX - 132;
        let badgeTxt = `Rofin CO₂ 10.6 µm Single · Peak ${peakC}°C · ${fluJ} J/cm² abs`;
        ctx.save();
        ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
        let bw = ctx.measureText(badgeTxt).width + 12;
        if (availHdrGap < bw + 8) {
          badgeTxt = `Rofin CO₂ 10.6 µm · Peak ${peakC}°C · ${fluJ} J/cm²`;
          bw = ctx.measureText(badgeTxt).width + 12;
        }
        if (availHdrGap < bw + 8) {
          badgeTxt = `CO₂ 10.6 µm · Peak ${peakC}°C`;
          bw = ctx.measureText(badgeTxt).width + 12;
        }
        const badgeFitsTop = availHdrGap >= bw + 8;
        const bx = badgeFitsTop ? Math.round(132 + (availHdrGap - bw) * 0.5) : 10;
        const by = badgeFitsTop ? 5 : 23.5;
        ctx.fillStyle = '#fef2f2';
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.1;
        this.roundRect(ctx, bx, by, bw, 16.5, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#b91c1c';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeTxt, bx + bw * 0.5, by + 8.5);
        ctx.restore();

        // Outer Loop L2 PID Feedback pill strictly above raised Outer Loop L2 blue dashed line (r.y - 25)
        const yLoop2Ann = this.lsaL2Y || (r.y - 25);
        ctx.save();
        const l2Font = cwEff >= 760 ? 8.0 : 7.4;
        ctx.font = `700 ${l2Font}px "SF Mono", "JetBrains Mono", monospace`;
        const l2Txt = 'Outer Loop L2 · 10 kHz Emission → E/T Logic (120) → LPF (130) → PID → Rofin CO₂';
        const l2W = Math.min(cwEff - 16, ctx.measureText(l2Txt).width + 12);
        const l2X = Math.max(8, Math.min(cwEff - l2W - 8, chamMidX - l2W * 0.5));
        const l2H = 14.0;
        const l2TopY = Math.max(by + 18.5, yLoop2Ann - l2H - 4.5);
        ctx.fillStyle = 'rgba(240, 249, 255, 0.97)';
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 0.95;
        this.roundRect(ctx, l2X, l2TopY, l2W, l2H, 2.2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0369a1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(l2Txt, l2X + l2W * 0.5, l2TopY + l2H * 0.52, l2W - 8);

        // Open ATM Boundary pill cleanly in upper-left of open-air domain (strictly left/above centered Spaceship!)
        const shipLAnn = this.lsaShipL || (chamMidX - 180);
        const shipRAnn = this.lsaShipR || (chamMidX + 180);
        const shipTopLAnn = this.lsaShipTopL || (chamMidX - 96);
        const shipTopRAnn = this.lsaShipTopR || (chamMidX + 96);
        const shipTopAnn = this.lsaShipTopY || (r.y + 20);
        const shipBotAnn = this.lsaShipBotY || (r.y + 160);
        const cmosXAnn = this.lsaCmosX || chamMidX;
        const pmtWallXAnn = this.lsaPmtWallX || (shipRAnn - 16);
        const pmtWallYAnn = this.lsaPmtWallY || (shipBotAnn - 24);
        const shipHAnn = Math.max(20, shipBotAnn - shipTopAnn);
        const xShipLeftWallAt = (yVal) => {
          const t = Math.max(0, Math.min(1, (yVal - shipTopAnn) / shipHAnn));
          return shipTopLAnn + t * (shipLAnn - shipTopLAnn);
        };
        const xShipRightWallAt = (yVal) => {
          const t = Math.max(0, Math.min(1, (yVal - shipTopAnn) / shipHAnn));
          return shipTopRAnn + t * (shipRAnn - shipTopRAnn);
        };
        const atmFont = Math.max(7.3, lsaFont - 0.5);
        let atmTxt = chamWAnn >= 340 ? 'Open ATM Boundary (~760 Torr · 自然對流)' : 'Open ATM (~760 Torr)';
        ctx.font = `600 ${atmFont}px "SF Mono", "JetBrains Mono", monospace`;
        let atmW = ctx.measureText(atmTxt).width + 10;
        let atmX = chamLAnn + 5;
        let atmY = r.y + 3.5;
        if (atmY + 14 > shipTopAnn - 2 && atmX + atmW > shipTopLAnn - 4) {
          atmTxt = 'Open ATM (~760T)';
          atmW = ctx.measureText(atmTxt).width + 8;
          atmX = Math.max(chamLAnn + 2, Math.min(shipTopLAnn - atmW - 6, chamLAnn + 5));
          if (atmX + atmW > shipTopLAnn - 4) {
            atmX = Math.max(chamLAnn + 2, chamMidX - atmW * 0.5);
            atmY = r.y - 16.5;
          }
        }
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.85;
        this.roundRect(ctx, atmX, atmY, atmW, 13, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(atmTxt, atmX + atmW * 0.5, atmY + 6.7);

        // Shared coordinates for collinear 74.5° Brewster beam, Line Image, Right 65°–75° emission & Dual-Layer Skirt
        const focalX = this.lsaFocalX || chamMidX;
        const focalY = this.lsaFocalY || (r.y + r.h * 0.62);
        const tmXAnn = this.lsaTmX || ((this.lsaBoxR || (chamLAnn - 16)) - 22);
        const tmYAnn = this.lsaTmY || (focalY - 110);
        const boxRAnn = this.lsaBoxR || (chamLAnn - 16);
        const enterXAnn = this.lsaEnterX || (shipLAnn + 10);
        const emitX = this.lsaEmitX || (shipLAnn + 70);
        const emitY = this.lsaEmitY || shipBotAnn;
        const beamSpanX = Math.max(1, focalX - tmXAnn);
        const beamSpanY = Math.max(1, focalY - tmYAnn);
        const yBeamAt = (bxVal) => tmYAnn + ((bxVal - tmXAnn) / beamSpanX) * beamSpanY;
        const xBeamAt = (byVal) => tmXAnn + ((byVal - tmYAnn) / beamSpanY) * beamSpanX;
        const openGapUnderShip = focalY - shipBotAnn;

        // Grating (36G) L1 callout pill cleanly in open whitespace ABOVE the exiting 74.5° CO2 beam
        // (crisp orange leader to golden Grating 36G on Turning Mirror 34 at Optical Module exit — zero beam crossing!)
        const grFont = Math.max(7.0, lsaFont - 0.5);
        const grTxt = 'Grating (36G)';
        ctx.font = `700 ${grFont}px "SF Mono", "JetBrains Mono", monospace`;
        const grW = ctx.measureText(grTxt).width + 9;
        const grH = grFont + 4.8;
        const grMinY = atmY + 13 + grH * 0.5 + 8;
        const grBx = Math.max(boxRAnn + 5, chamWAnn >= 480 ? (boxRAnn + 8) : (boxRAnn + 4));
        const grMaxY = yBeamAt(grBx + grW) - grH * 0.5 - 14;
        const grBy = chamWAnn >= 480
          ? Math.max(grMinY, Math.min(grMaxY, tmYAnn - 22))
          : Math.max(grMinY, Math.min(grMaxY, shipTopAnn - grH * 0.5 - 6));
        drawLsaLeader(grBx + 4, grBy + grH * 0.5, tmXAnn + 5, tmYAnn - 1.5, '#d97706');
        drawLsaPill(grTxt, grBx, grBy, '#b45309', 'rgba(255, 251, 235, 0.97)', '#d97706', grFont);

        const lowSkLX = this.lsaLowerSkirtLX || (chamMidX - 130);
        const lowSkRX = this.lsaLowerSkirtRX || (chamMidX + 80);
        const lowSkW = this.lsaLowerSkirtW || 40;
        const upSkLX = this.lsaUpperSkirtLX || lowSkLX;
        const upSkRX = this.lsaUpperSkirtRX || (lowSkRX + 20);
        const upSkW = this.lsaUpperSkirtW || 18;
        const upSkY = this.lsaUpperSkirtTopY || (focalY - 6);
        const lowSkY = this.lsaLowerSkirtTopY || focalY;
        const skBotY = this.lsaSkirtBotY || (focalY + 12);

        // Right Brewster Emission ray slope (computed before Line Image so compact views can clear right ray cleanly)
        const polX = this.lsaPolX || (chamRAnn + 28);
        const polY = this.lsaPolY || (focalY - 36);
        const relX = this.lsaRelayX || (polX + 42);
        const relY = this.lsaRelayY || (polY - 12);
        const fbMidX = 0.5 * ((this.lsaFbStartX || (relX + 18)) + (this.lsaFbEndX || (relX + 26)));
        const fbMidY = 0.5 * ((this.lsaFbStartY || (relY - 4)) + (this.lsaFbEndY || (r.y + 33)));
        const rightOptFont = (cwEff - chamRAnn) >= 165 ? 8.2 : 7.5;
        const emRaySlope = (polY - focalY) / Math.max(1, polX - focalX); // negative (rising rightward)
        const yEmRayAt = (rxVal) => focalY + (rxVal - focalX) * emRaySlope;

        const incTxt = '74.5° Brewster p-pol';
        const incFont = chamWAnn >= 480 ? lsaFont : Math.max(6.5, lsaFont - 0.8);
        ctx.font = `700 ${incFont}px "SF Mono", "JetBrains Mono", monospace`;
        const incW = ctx.measureText(incTxt).width + 9;
        const incH = incFont + 5.2;

        let incBx, incBy;
        if (chamWAnn >= 480) {
          // WIDE & MEDIUM SINGLE-VIEW (1252 px & 932 px):
          //   '74.5° Brewster p-pol' sits cleanly in open triangle ABOVE external red beam & LEFT of Spaceship's left sloped wall!
          incBy = Math.max(grBy + grH * 0.5 + incH * 0.5 + 12, Math.min(yBeamAt(enterXAnn - 16) - incH * 0.5 - 16, shipTopAnn + shipHAnn * 0.54));
          const leftWallClear = xShipLeftWallAt(incBy + incH * 0.5) - 10;
          incBx = Math.max(
            chamLAnn + 8,
            Math.min(leftWallClear - incW, Math.max(grBx + grW + 10, 0.5 * (chamLAnn + leftWallClear) - incW * 0.5))
          );
          const incCx = incBx + incW * 0.5;
          const incBeamY = yBeamAt(incCx);
          drawLsaLeader(incCx, incBy + incH * 0.5, incCx, incBeamY - 2.5, '#dc2626');
          drawLsaPill(incTxt, incBx, incBy, '#991b1b', 'rgba(255, 255, 255, 0.97)', '#fca5a5', incFont);
        } else {
          // COMPACT SPLIT-VIEW (625 px): place higher beside narrower upper slope of Spaceship so full pill clears left wall & red beam
          incBy = Math.max(
            grBy + grH * 0.5 + incH * 0.5 + 6,
            Math.min(yBeamAt(Math.min(enterXAnn - 6, boxRAnn + incW)) - incH * 0.5 - 12, shipTopAnn + shipHAnn * 0.14)
          );
          const leftWallClear = xShipLeftWallAt(incBy + incH * 0.5) - 5;
          incBx = Math.max(boxRAnn + 4, Math.min(leftWallClear - incW, chamLAnn + 2));
          const incLeadX = Math.max(chamLAnn + 6, Math.min(enterXAnn - 4, incBx + incW * 0.52));
          drawLsaLeader(incLeadX, incBy + incH * 0.5, incLeadX, yBeamAt(incLeadX) - 2, '#dc2626');
          drawLsaPill(incTxt, incBx, incBy, '#991b1b', 'rgba(255, 255, 255, 0.97)', '#fca5a5', incFont);
        }

        // 'Line Image' label strictly adjacent to the wafer focal point across ALL canvas widths (1252, 932, 625 px):
        //   - Wide single-view (1252 px, openGapUnderShip >= 34): preserved placement below Spaceship, right of post-exit red beam & left of vertical CMOS sightline
        //   - Medium single-view (932 px) & compact split-view (625 px): focal-right wedge strictly BELOW the 65°–75° cyan emission cone/ray and ABOVE wafer surface
        //     (zero intersection with red 74.5° CO2 beam, cyan emission cone/ray, CMOS dashed line, Spaceship underside, or Upper Skirt labels)
        const liTxt = 'Line Image';
        const isWideLineImg = chamWAnn >= 480 && openGapUnderShip >= 34;
        const liFont = isWideLineImg ? lsaFont : (openGapUnderShip >= 20 ? Math.max(7.2, lsaFont - 0.8) : 6.2);
        const liPadX = openGapUnderShip >= 20 ? 9 : 6.4;
        const liPadV = openGapUnderShip >= 20 ? 5.2 : 3.0;
        ctx.font = `700 ${liFont}px "SF Mono", "JetBrains Mono", monospace`;
        const liW = ctx.measureText(liTxt).width + liPadX;
        const liH = liFont + liPadV;

        let liBx, liBy;
        if (isWideLineImg) {
          liBy = Math.min(focalY - liH * 0.5 - 12, Math.max(shipBotAnn + liH * 0.5 + 4.5, 0.5 * (shipBotAnn + focalY) - 4));
          const xBeamAtLiBot = xBeamAt(liBy + liH * 0.5 + 2);
          liBx = Math.max(
            xBeamAtLiBot + 8,
            Math.min(cmosXAnn - liW - 10, 0.5 * (xBeamAtLiBot + cmosXAnn) - liW * 0.5)
          );
          if (liBx + liW > cmosXAnn - 6) {
            liBx = Math.max(chamLAnn + 6, cmosXAnn - liW - 8);
          }
          drawLsaLeader(liBx + liW, liBy + 2, focalX - 5, focalY - 3, '#dc2626');
          drawLsaPill(liTxt, liBx, liBy, '#991b1b', 'rgba(255, 255, 255, 0.97)', '#ef4444', liFont, liPadX, liPadV);
        } else {
          // Place deterministically in the focal-right wedge strictly below BOTH the cyan emission cone lower boundary
          // (focalX+1, focalY-1)->(polX, polY+6.5) and the cyan dashed ray stroke (lineWidth 2.6), and above wafer top surface.
          const waferGap = openGapUnderShip >= 20 ? 2.2 : 1.2;
          const liBotY = focalY - waferGap;
          const liTopY = Math.min(focalY - liH - 0.8, Math.max(shipBotAnn + 2.0, liBotY - liH));
          liBy = liTopY + liH * 0.5;

          const emSpanX = Math.max(1, polX - (focalX + 1));
          const coneBotSlope = Math.max(0.22, ((focalY - 1) - (polY + 6.5)) / emSpanX);
          const rayCenterSlope = Math.max(0.24, ((focalY - 1) - polY) / emSpanX);
          const coneClearY = openGapUnderShip >= 20 ? 3.5 : 2.5;
          const rayClearY = openGapUnderShip >= 20 ? 4.0 : 3.2;

          const xClearCone = (focalX + 1) + Math.max(0, (focalY - 1) - (liTopY - coneClearY)) / coneBotSlope;
          const xClearRay = (focalX + 1) + Math.max(0, (focalY - 1 + 1.5) - (liTopY - rayClearY)) / rayCenterSlope;
          const xEmSafe = Math.max(focalX + 26, xClearCone, xClearRay);

          // Clamp only to right chamber edge without ever pushing left into the cyan emission cone/ray
          const maxChamberBx = Math.max(xEmSafe, chamRAnn - liW - 3);
          liBx = Math.min(maxChamberBx, xEmSafe);

          drawLsaLeader(liBx, liBy + 1.4, focalX + 5, focalY - 1.2, '#dc2626');
          drawLsaPill(liTxt, liBx, liBy, '#991b1b', 'rgba(255, 255, 255, 0.97)', '#ef4444', liFont, liPadX, liPadV);
        }

        // 65°–75° Brewster angle pill cleanly ABOVE right cyan emission cone & RIGHT of Spaceship's right sloped wall (mirror of 74.5° pill!)
        const emAngTxt = chamWAnn >= 540 ? '65°–75° Brewster' : '65°–75°';
        const emAngFont = chamWAnn >= 480 ? lsaFont : Math.max(6.8, lsaFont - 0.5);
        ctx.font = `700 ${emAngFont}px "SF Mono", "JetBrains Mono", monospace`;
        const emAngW = ctx.measureText(emAngTxt).width + 9;
        const emAngH = emAngFont + 5.2;
        if (chamWAnn >= 480) {
          const emAngBy = Math.max(shipTopAnn + emAngH * 0.5 + 14, Math.min(yEmRayAt(chamRAnn - 12) - emAngH * 0.5 - 16, incBy));
          const rightWallClear = xShipRightWallAt(emAngBy + emAngH * 0.5) + 12;
          const emAngBx = Math.max(
            rightWallClear,
            Math.min(chamRAnn - emAngW - 6, 0.5 * (rightWallClear + chamRAnn) - emAngW * 0.5)
          );
          const emAngCx = emAngBx + emAngW * 0.5;
          drawLsaLeader(emAngCx, emAngBy + emAngH * 0.5, emAngCx, yEmRayAt(emAngCx) - 2.5, '#0284c7');
          drawLsaPill(emAngTxt, emAngBx, emAngBy, '#0369a1', 'rgba(255, 255, 255, 0.97)', '#7dd3fc', emAngFont);
        } else {
          const emAngBy = Math.max(shipTopAnn + emAngH * 0.5 + 4, Math.min(yEmRayAt(chamRAnn - 8) - emAngH * 0.5 - 10, shipTopAnn + shipHAnn * 0.34));
          const rightWallClear = xShipRightWallAt(emAngBy + emAngH * 0.5) + 4;
          const emAngBx = Math.max(rightWallClear, Math.min(chamRAnn - emAngW - 3, chamRAnn - emAngW - 4));
          const emAngCx = Math.max(pmtWallXAnn + 6, Math.min(chamRAnn - 4, emAngBx + emAngW * 0.5));
          drawLsaLeader(emAngCx, emAngBy + emAngH * 0.5, emAngCx, yEmRayAt(emAngCx) - 2, '#0284c7');
          drawLsaPill(emAngTxt, emAngBx, emAngBy, '#0369a1', 'rgba(255, 255, 255, 0.96)', '#7dd3fc', emAngFont);
        }

        const polTxt = 'P-polarizer';
        ctx.font = `700 ${rightOptFont}px "SF Mono", "JetBrains Mono", monospace`;
        const polW = ctx.measureText(polTxt).width + 9;
        const polBx = Math.max(chamRAnn + 8, Math.min(cwEff - polW - 6, polX - polW * 0.35));
        let polBy = Math.max((this.lsaDetBoxY || r.y) + (this.lsaDetBoxH || 30) + 9, polY - 21);

        const fbTxt = 'Fiber Bundle';
        ctx.font = `700 ${rightOptFont}px "SF Mono", "JetBrains Mono", monospace`;
        const fbW = ctx.measureText(fbTxt).width + 9;
        const fbBx = Math.max(chamRAnn + 8, Math.min(cwEff - fbW - 5, Math.max(polBx + polW + 4, (this.lsaFbCtrlX || fbMidX) - fbW * 0.35)));
        const fbBy = Math.max((this.lsaDetBoxY || r.y) + (this.lsaDetBoxH || 30) + 9, Math.min(relY - 12, fbMidY));
        if (fbBx < polBx + polW + 3 && Math.abs(fbBy - polBy) < 15) {
          polBy = Math.min(polY + 18, fbBy + 15);
        }

        drawLsaLeader(polBx + polW * 0.38, polBy + (polBy < polY ? (rightOptFont + 5) * 0.5 : -(rightOptFont + 5) * 0.5), polX, polY + (polBy < polY ? -9 : 9), '#0369a1');
        drawLsaPill(polTxt, polBx, polBy, '#0369a1', 'rgba(240, 249, 255, 0.96)', '#38bdf8', rightOptFont);

        const relTxt = 'Relay Lens';
        ctx.font = `700 ${rightOptFont}px "SF Mono", "JetBrains Mono", monospace`;
        const relW = ctx.measureText(relTxt).width + 9;
        const relBx = Math.max(chamRAnn + 8, Math.min(cwEff - relW - 6, relX - relW * 0.45));
        const relBy = relY + 18;
        drawLsaLeader(relBx + relW * 0.45, relBy - (rightOptFont + 5) * 0.5, relX, relY + 9, '#0284c7');
        drawLsaPill(relTxt, relBx, relBy, '#0369a1', 'rgba(240, 249, 255, 0.96)', '#38bdf8', rightOptFont);

        drawLsaLeader(fbBx + 4, fbBy, this.lsaFbStartX || fbMidX, this.lsaFbStartY || fbMidY, '#0284c7');
        drawLsaPill(fbTxt, fbBx, fbBy, '#0369a1', 'rgba(240, 249, 255, 0.96)', '#38bdf8', rightOptFont);

        // Lift Pins (700) pill position computed first so Skirt labels stay guaranteed clear on compact view too!
        const pinLX = this.lsaPinLX || (chamMidX - 96);
        const pinRX = this.lsaPinRX || (chamMidX + 96);
        const pinBarY = this.lsaPinBarY || (r.y + r.h - 20);
        const pinTxt = 'Lift Pins (700)';
        ctx.font = `700 ${lsaFont}px "SF Mono", "JetBrains Mono", monospace`;
        const pinW = ctx.measureText(pinTxt).width + 9;
        const pinH = lsaFont + 5.2;
        const leftAvail = pinLX - chamLAnn;
        const rightAvail = chamRAnn - pinRX;
        const pinPillY = Math.min(
          (this.lsaStageTopY || (r.y + r.h - 14)) - pinH * 0.5 - 3,
          Math.max(skBotY + pinH * 0.5 + 6, pinBarY - 6)
        );

        // Dual-Layer Water-Cooled Skirt (500) Callouts — mirror-symmetric & strictly clear of
        // 74.5° red beam, centered Spaceship, right cyan emission cone, and Lift Pins (700)!
        const skFont = Math.max(7.1, lsaFont - 0.3);
        const skPillH = skFont + 5.2;
        const shelfMidL = upSkLX + upSkW + 0.5 * Math.max(12, lowSkW - upSkW);
        const shelfMidR = lowSkRX + 0.5 * Math.max(12, lowSkW - upSkW);
        const isCompactSkirt = chamWAnn < 380;
        const pin2Font = 6.3;
        const pin2M = measureLsaPill2Line('Lift Pins', '(700)', pin2Font);
        const low2Font = isCompactSkirt ? 6.3 : Math.max(6.4, skFont - 0.6);
        const low2M = measureLsaPill2Line('Lower Skirt', '(500)', low2Font);
        const stageTopYAnn = this.lsaStageTopY || (r.y + r.h - 14);
        const useCompactPin2Line = chamWAnn < 540 && (isCompactSkirt || Math.max(leftAvail, rightAvail) < pinW + 6);
        const effPinH = useCompactPin2Line ? pin2M.h : pinH;
        const effPinPillY = useCompactPin2Line
          ? Math.min(stageTopYAnn - effPinH * 0.5 - 2.0, Math.max(skBotY + low2M.h + effPinH * 0.5 + 7.5, pinBarY - effPinH * 0.5 + 3.0))
          : pinPillY;

        if (chamWAnn >= 540) {
          // WIDE SINGLE-VIEW (1252 px): Preserved mirror-symmetric staggered Upper Skirt + Lower Skirt (500) on BOTH left and right!
          const upLbl = 'Upper Skirt';
          const lowLbl = 'Lower Skirt (500)';
          ctx.font = `700 ${skFont}px "SF Mono", "JetBrains Mono", monospace`;
          const upW = ctx.measureText(upLbl).width + 9;
          const lowW = ctx.measureText(lowLbl).width + 9;

          // Left Lower Skirt (500): sits cleanly below the 74.5° red beam & left of Spaceship/Line Image
          const upLTargetX = upSkLX + upSkW * 0.28;
          const lowLBy = upSkY - skPillH * 0.5 - 8.0;
          const lowLBx = Math.max(
            chamLAnn + upW + 14,
            upLTargetX + 5,
            Math.min(shipLAnn - lowW + 14, shelfMidL - lowW * 0.48)
          );
          const lowLTargetX = Math.max(upSkLX + upSkW + 4, Math.min(lowSkLX + lowSkW - 4, shelfMidL));
          const lowLLeadStartX = Math.max(lowLBx + 8, Math.min(lowLBx + lowW - 8, lowLTargetX));
          drawLsaLeader(lowLLeadStartX, lowLBy + skPillH * 0.5, lowLTargetX, lowSkY, '#2563eb');
          drawLsaPill(lowLbl, lowLBx, lowLBy, '#1d4ed8', 'rgba(239, 246, 255, 0.97)', '#3b82f6', skFont);

          // Left Upper Skirt: strictly LEFT and ABOVE Left Lower Skirt (500), zero leader crossing!
          const upLBx = Math.max(chamLAnn + 5, Math.min(lowLBx - upW - 10, upLTargetX - upW * 0.5));
          const yBeamAtUpR = yBeamAt(upLBx + upW);
          const upLBy = Math.min(
            lowLBy - skPillH - 10,
            Math.max(yBeamAtUpR + skPillH * 0.5 + 14, upSkY - skPillH * 0.5 - 32)
          );
          const upLLeadStartX = Math.max(upLBx + 8, Math.min(upLBx + upW - 8, upLTargetX));
          drawLsaLeader(upLLeadStartX, upLBy + skPillH * 0.5, upLTargetX, upSkY, '#1e3a8a');
          drawLsaPill(upLbl, upLBx, upLBy, '#1e3a8a', 'rgba(219, 234, 254, 0.97)', '#1d4ed8', skFont);

          // Right Lower Skirt (500): placed first over right Lower Skirt shelf so Right Upper Skirt stays strictly right of it!
          const upRTargetX = upSkRX + upSkW * 0.72;
          const lowRBy = upSkY - skPillH * 0.5 - 8.0;
          const lowRBx = Math.max(
            shipRAnn - 14,
            Math.min(chamRAnn - upW - lowW - 18, upRTargetX - lowW - 5, shelfMidR - lowW * 0.52)
          );
          const lowRLeadStartX = Math.max(lowRBx + 8, Math.min(lowRBx + lowW - 8, shelfMidR));
          drawLsaLeader(lowRLeadStartX, lowRBy + skPillH * 0.5, shelfMidR, lowSkY, '#2563eb');
          drawLsaPill(lowLbl, lowRBx, lowRBy, '#1d4ed8', 'rgba(239, 246, 255, 0.97)', '#3b82f6', skFont);

          // Right Upper Skirt: mirror-symmetric strictly RIGHT and ABOVE Right Lower Skirt (500), zero leader crossing!
          const upRBx = Math.min(chamRAnn - upW - 5, Math.max(lowRBx + lowW + 8, upRTargetX - upW * 0.45));
          const yConeAtUpL = yEmRayAt(upRBx);
          const upRBy = Math.min(
            lowRBy - skPillH - 10,
            Math.max(yConeAtUpL + skPillH * 0.5 + 14, upSkY - skPillH * 0.5 - 32)
          );
          const upRLeadStartX = Math.max(upRBx + 8, Math.min(upRBx + upW - 8, upRTargetX));
          drawLsaLeader(upRLeadStartX, upRBy + skPillH * 0.5, upRTargetX, upSkY, '#1e3a8a');
          drawLsaPill(upLbl, upRBx, upRBy, '#1e3a8a', 'rgba(219, 234, 254, 0.97)', '#1d4ed8', skFont);
        } else {
          // MEDIUM & COMPACT VIEWS (932 px & 625 px):
          //   - Mirror-symmetric Left & Right Upper Skirt cleanly ABOVE Left & Right Upper Skirts (below beams, outside Spaceship)
          //   - Mirror-symmetric Left & Right Lower Skirt (500) cleanly BELOW Left & Right Skirts (above Lift Pins, zero clipping/overlap!)
          const upFontC = isCompactSkirt ? 6.4 : skFont;
          const upPadX = isCompactSkirt ? 7 : 9;
          const upPadV = isCompactSkirt ? 4.0 : 5.2;
          const upLbl = 'Upper Skirt';
          ctx.font = `700 ${upFontC}px "SF Mono", "JetBrains Mono", monospace`;
          const upW = ctx.measureText(upLbl).width + upPadX;
          const upH = upFontC + upPadV;

          // Left Upper Skirt above Left Upper Skirt
          const upLBx = Math.max(chamLAnn + 2, Math.min(shipLAnn - upW - 3, upSkLX + upSkW * 0.5 - upW * 0.5));
          const yBeamAtUpRight = yBeamAt(upLBx + upW);
          const upLMaxY = upSkY - upH * 0.5 - (isCompactSkirt ? 2.4 : 8.5);
          const upLMinY = yBeamAtUpRight + upH * 0.5 + (isCompactSkirt ? 4.5 : 8.0);
          const upLBy = upLMinY <= upLMaxY
            ? Math.max(upLMinY, Math.min(upLMaxY, upSkY - upH * 0.5 - (isCompactSkirt ? 3.0 : 10.0)))
            : upLMaxY;
          const upLTargetX = Math.max(chamLAnn + 4, upSkLX + upSkW * 0.5);
          const upLLeadX = Math.max(upLBx + 6, Math.min(upLBx + upW - 6, upLTargetX));
          drawLsaLeader(upLLeadX, upLBy + upH * 0.5, upLTargetX, upSkY, '#1e3a8a');
          drawLsaPill(upLbl, upLBx, upLBy, '#1e3a8a', 'rgba(219, 234, 254, 0.97)', '#1d4ed8', upFontC, upPadX, upPadV);

          // Right Upper Skirt mirror-symmetric above Right Upper Skirt
          const upRBx = Math.min(chamRAnn - upW - 2, Math.max(shipRAnn + 3, upSkRX + upSkW * 0.5 - upW * 0.5));
          const yConeAtUpLeft = yEmRayAt(upRBx);
          const upRMaxY = upSkY - upH * 0.5 - (isCompactSkirt ? 2.4 : 8.5);
          const upRMinY = yConeAtUpLeft + upH * 0.5 + (isCompactSkirt ? 4.5 : 8.0);
          const upRBy = upRMinY <= upRMaxY ? Math.max(upRMinY, Math.min(upRMaxY, upLBy)) : upRMaxY;
          const upRTargetX = Math.min(chamRAnn - 4, upSkRX + upSkW * 0.5);
          const upRLeadX = Math.max(upRBx + 6, Math.min(upRBx + upW - 6, upRTargetX));
          drawLsaLeader(upRLeadX, upRBy + upH * 0.5, upRTargetX, upSkY, '#1e3a8a');
          drawLsaPill(upLbl, upRBx, upRBy, '#1e3a8a', 'rgba(219, 234, 254, 0.97)', '#1d4ed8', upFontC, upPadX, upPadV);

          // Left & Right Lower Skirt (500) cleanly BELOW Left & Right Skirts (auto 2-line pill on narrow split view!)
          const lowLblFull = 'Lower Skirt (500)';
          ctx.font = `700 ${skFont}px "SF Mono", "JetBrains Mono", monospace`;
          const lowFullW = ctx.measureText(lowLblFull).width + 9;
          const useSingleLineLowL = !isCompactSkirt && leftAvail >= lowFullW + 6;
          const useSingleLineLowR = !isCompactSkirt && rightAvail >= lowFullW + 6;

          const lowLH = useSingleLineLowL ? skPillH : low2M.h;
          const lowLW = useSingleLineLowL ? lowFullW : low2M.w;
          const lowRH = useSingleLineLowR ? skPillH : low2M.h;
          const lowRW = useSingleLineLowR ? lowFullW : low2M.w;
          const maxLowH = Math.max(lowLH, lowRH);
          const lowMaxY = effPinPillY - effPinH * 0.5 - maxLowH * 0.5 - (isCompactSkirt ? 4.0 : 8.0);
          const lowMinY = skBotY + maxLowH * 0.5 + (isCompactSkirt ? 3.5 : 8.0);
          const lowBy = lowMinY <= lowMaxY
            ? Math.min(lowMaxY, lowMinY + (isCompactSkirt ? 0.5 : 2.0))
            : Math.max(skBotY + maxLowH * 0.5 + 2.0, lowMaxY);
          const lowTargetY = lowSkY + Math.max(3.5, (this.lsaChuckTopY || (lowSkY + 6)) - lowSkY);
          const pinPadX = isCompactSkirt ? 1.5 : 5.0;
          const wallPadX = isCompactSkirt ? 2.0 : 5.0;

          const lowLBx = Math.max(chamLAnn + wallPadX, Math.min(pinLX - lowLW - pinPadX, shelfMidL - lowLW * 0.65));
          const lowLLeadX = Math.max(lowLBx + 6, Math.min(lowLBx + lowLW - 4, shelfMidL));
          drawLsaLeader(lowLLeadX, lowBy - lowLH * 0.5, shelfMidL, lowTargetY, '#2563eb');
          if (useSingleLineLowL) {
            drawLsaPill(lowLblFull, lowLBx, lowBy, '#1d4ed8', 'rgba(239, 246, 255, 0.97)', '#3b82f6', skFont);
          } else {
            drawLsaPill2Line('Lower Skirt', '(500)', lowLBx, lowBy, '#1d4ed8', 'rgba(239, 246, 255, 0.97)', '#3b82f6', low2Font);
          }

          const lowRBx = Math.min(chamRAnn - lowRW - wallPadX, Math.max(pinRX + pinPadX, shelfMidR - lowRW * 0.35));
          const lowRLeadX = Math.max(lowRBx + 4, Math.min(lowRBx + lowRW - 6, shelfMidR));
          drawLsaLeader(lowRLeadX, lowBy - lowRH * 0.5, shelfMidR, lowTargetY, '#2563eb');
          if (useSingleLineLowR) {
            drawLsaPill(lowLblFull, lowRBx, lowBy, '#1d4ed8', 'rgba(239, 246, 255, 0.97)', '#3b82f6', skFont);
          } else {
            drawLsaPill2Line('Lower Skirt', '(500)', lowRBx, lowBy, '#1d4ed8', 'rgba(239, 246, 255, 0.97)', '#3b82f6', low2Font);
          }
        }

        // Draw Lift Pins (700) pill with crisp leader line — strictly clear of Dual-Layer Skirt & never clipped!
        if (useCompactPin2Line) {
          const useLeft = leftAvail >= rightAvail;
          const pW2 = pin2M.w;
          const pinBx2 = useLeft
            ? Math.max(chamLAnn + 2, Math.min(pinLX - pW2 - 2.5, pinLX - pW2 - 4))
            : Math.min(chamRAnn - pW2 - 2, Math.max(pinRX + 2.5, pinRX + 4));
          const targetPinX = useLeft ? (pinLX - 1) : (pinRX + 1);
          const leadStartX = useLeft ? (pinBx2 + pW2) : pinBx2;
          drawLsaLeader(leadStartX, effPinPillY + 2, targetPinX, pinBarY, '#0f766e');
          drawLsaPill2Line('Lift Pins', '(700)', pinBx2, effPinPillY, '#0f766e', 'rgba(240, 253, 250, 0.97)', '#0f766e', pin2Font);
        } else if (leftAvail >= rightAvail && leftAvail >= pinW + 10) {
          const pinBx = Math.max(chamLAnn + 5, Math.min(pinLX - pinW - 8, pinLX - pinW - 14));
          drawLsaLeader(pinBx + pinW, pinPillY + 1, pinLX - 1, pinBarY, '#0f766e');
          drawLsaPill(pinTxt, pinBx, pinPillY, '#0f766e', 'rgba(240, 253, 250, 0.97)', '#0f766e', lsaFont);
        } else if (rightAvail >= pinW + 10) {
          const pinBx = Math.min(chamRAnn - pinW - 5, Math.max(pinRX + 8, pinRX + 14));
          drawLsaLeader(pinBx, pinPillY + 1, pinRX + 1, pinBarY, '#0f766e');
          drawLsaPill(pinTxt, pinBx, pinPillY, '#0f766e', 'rgba(240, 253, 250, 0.97)', '#0f766e', lsaFont);
        } else {
          const useLeft = leftAvail >= rightAvail;
          const pinBx = useLeft
            ? Math.max(chamLAnn + 5, pinLX - pinW - 4)
            : Math.min(chamRAnn - pinW - 5, pinRX + 4);
          const clampedBx = Math.max(chamLAnn + 5, Math.min(chamRAnn - pinW - 5, pinBx));
          const targetPinX = useLeft ? pinLX : pinRX;
          drawLsaLeader(useLeft ? (clampedBx + pinW * 0.7) : (clampedBx + pinW * 0.3), pinPillY + 4, targetPinX, pinBarY, '#0f766e');
          drawLsaPill(pinTxt, clampedBx, pinPillY, '#0f766e', 'rgba(240, 253, 250, 0.97)', '#0f766e', lsaFont);
        }
        ctx.restore();

        // Bottom engineering caption (2 concise lines, strictly centered & measured to fit within canvas width without clipping!)
        const botLine1Y = Math.min((chH || 450) - 20, r.y + r.h + 15);
        const botLine2Y = Math.min((chH || 450) - 8, botLine1Y + 11.5);
        const fullCenterX = cwEff * 0.5;
        const maxCapW = Math.max(200, cwEff - 16);
        const capFontFamily = '"Helvetica Neue", "Inter", "PingFang TC", sans-serif';

        const fitCaptionLine = (candidates, weight, startPx, minPx) => {
          for (let ci = 0; ci < candidates.length; ci++) {
            const txt = candidates[ci];
            const basePx = ci === 0 ? startPx : Math.max(minPx, startPx - 0.35);
            ctx.font = `${weight} ${basePx.toFixed(2)}px ${capFontFamily}`;
            if (ctx.measureText(txt).width <= maxCapW) {
              return { txt, fontPx: basePx };
            }
          }
          const fallbackTxt = candidates[candidates.length - 1];
          let fp = startPx - 0.3;
          while (fp > minPx) {
            ctx.font = `${weight} ${fp.toFixed(2)}px ${capFontFamily}`;
            if (ctx.measureText(fallbackTxt).width <= maxCapW) break;
            fp -= 0.2;
          }
          return { txt: fallbackTxt, fontPx: Math.max(minPx, fp) };
        };

        const line1Full = `純單光束 Rofin CO₂ 10.6 µm (${pKw.toFixed(1)} kW/cm² · ${fluJ} J/cm² abs) · Chuck ${chuckC}°C → Peak ${peakC}°C · vₓ=${speedMmS} mm/s (dwell ${dwellMs >= 1 ? dwellMs.toFixed(1) : dwellMs.toFixed(2)} ms)`;
        const line1Short = `Rofin CO₂ 10.6 µm (${pKw.toFixed(1)} kW/cm² · ${fluJ} J/cm²) · Chuck ${chuckC}°C → Peak ${peakC}°C · vₓ=${speedMmS} mm/s (${dwellMs >= 1 ? dwellMs.toFixed(1) : dwellMs.toFixed(2)} ms)`;
        const fit1 = fitCaptionLine([line1Full, line1Short], 600, 8.0, 6.2);

        const line2Full = 'US8014427B1 (CO₂→FM1–FM4→Knife-Edge→CRL→CFL→TM 34/36G 74.5°) → 置中 Spaceship (左雷射穿過 / 中 CMOS / 右 PMT 65°–75°) · US8691598B1 L1/L2 · US7731798B2 雙層水冷 Skirt';
        const line2Compact = 'US8014427B1 (CO₂→FM1–4→CRL/CFL→TM 34/36G 74.5°) → 置中 Spaceship (左雷射穿過 / 中 CMOS / 右 PMT 65°–75°) · US8691598B1 L1/L2 · US7731798B2 雙層 Skirt';
        const line2Tiny = 'US8014427B1 (74.5° TM 34/36G) → 置中 Spaceship (左雷射穿過 / 中 CMOS / 右 PMT 65°–75°) · US8691598B1 L1/L2 · US7731798B2 雙層 Skirt';
        const fit2 = fitCaptionLine([line2Full, line2Compact, line2Tiny], 500, 7.6, 6.0);

        ctx.textAlign = 'center';
        ctx.fillStyle = '#334155';
        ctx.font = `600 ${fit1.fontPx.toFixed(2)}px ${capFontFamily}`;
        ctx.fillText(fit1.txt, fullCenterX, botLine1Y, maxCapW);
        ctx.fillStyle = '#64748b';
        ctx.font = `500 ${fit2.fontPx.toFixed(2)}px ${capFontFamily}`;
        ctx.fillText(fit2.txt, fullCenterX, botLine2Y, maxCapW);
        ctx.restore();
        return;
      }

      // SCREEN LA-3000-U (FLA, v102) Dedicated Xenon Flash Lamp Array, Gas Ring (180° Dual Entry),
      // Quartz Bump Plate, Single-Side Lift Arm, Gate-Valve-Side ATM Exhaust & Honest Disclosures
      if (g.isScreenFla) {
        const isArmUpAnn = !!(this.flaLiftArmRaised || s.liftArmRaised);
        const fla = (s.metrics && s.metrics.fla) || (s.flaThermalModel ? s.flaThermalModel.getState() : null);
        const phaseId = isArmUpAnn ? 'transfer' : (fla ? fla.phaseId : 'preheat');
        const phaseTxt = isArmUpAnn
          ? ((pillX - 132) >= 245 ? '▲ 12點 Lift Arm 頂起晶圓 · Bump Plate 固定不動 · 閃光聯鎖待機' : '▲ 12點 Lift Arm 頂起晶圓')
          : (phaseId === 'flash'
            ? `⚡ Flash Fire (${fla.pulseWidthMs.toFixed(1)} ms · ${Math.round(fla.currentSurfaceTempC)}°C)`
            : (phaseId === 'quench'
              ? `Self-Quench (${Math.round(fla.currentSurfaceTempC)}°C → ${Math.round(fla.T_preheat)}°C)`
              : `Preheat Hold (${Math.round(fla ? fla.T_preheat : 450)}°C)`));
        const effP = Number.isFinite(s.metrics.actualPressureTorr) ? s.metrics.actualPressureTorr : s.params.pressureTorr;
        const halfFlowTxt = `${(s.params.carrierFlowSlm * 0.5).toFixed(1)} SLM`;

        // Live Phase / Transfer Status Badge cleanly between Fig. 1(a) title and top-right metadata pill
        ctx.save();
        ctx.font = '700 8.1px "SF Mono", "JetBrains Mono", "Helvetica Neue", sans-serif';
        const bw = ctx.measureText(phaseTxt).width + 12;
        const bx = (pillX - 132 >= bw + 8) ? Math.round(132 + (pillX - 132 - bw) * 0.5) : 10;
        const by = (pillX - 132 >= bw + 8) ? 5 : 24;
        ctx.fillStyle = isArmUpAnn ? '#fffbeb' : (phaseId === 'flash' ? '#e0f2fe' : (phaseId === 'quench' ? '#f0fdf4' : '#fff7ed'));
        ctx.strokeStyle = isArmUpAnn ? '#d97706' : (phaseId === 'flash' ? '#0284c7' : (phaseId === 'quench' ? '#059669' : '#d97706'));
        ctx.lineWidth = 1.1;
        this.roundRect(ctx, bx, by, bw, 17, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isArmUpAnn ? '#b45309' : (phaseId === 'flash' ? '#0369a1' : (phaseId === 'quench' ? '#047857' : '#b45309'));
        ctx.textAlign = 'center';
        ctx.fillText(phaseTxt, bx + bw * 0.5, by + 9);
        ctx.restore();

        // Top: Xenon Flash Lamp Array (Pulse) + Reflector
        const topShellY = this.upperLidTopY || (r.y - 10);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0369a1';
        ctx.font = '700 8.5px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          'Xenon Flash Lamp Array (Pulse) · Mirror Reflector (SCREEN LA-3000-U)',
          chamMidX,
          Math.max(30, topShellY - 9)
        );

        // Internal crisp window, Window Frame, Gas Ring, Bump Plate, 12 o'clock Lift Arm, Louver, 2-Tier Lamp Array & Lower Pyro labels
        const uQzY = this.flaUpperQzY || (r.y + 24);
        ctx.textAlign = 'center';
        ctx.font = '700 7.1px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#0369a1';
        ctx.fillText('Upper Quartz Window', chamMidX, Math.max(r.y + 11, uQzY + 0.3));
        if (typeof this.flaWindowFrameTopY === 'number' && typeof this.flaWindowFrameRx === 'number') {
          ctx.save();
          ctx.font = '700 6.2px "SF Mono", "JetBrains Mono", monospace';
          const wfTxt = 'Window Frame';
          const wfw = ctx.measureText(wfTxt).width + 4.4;
          const wfx = r.x + r.w - wfw - 3;
          const wfy = this.flaWindowFrameTopY - 4.8;
          ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 0.75;
          ctx.fillRect(wfx, wfy - 4.4, wfw, 8.8);
          ctx.strokeRect(wfx, wfy - 4.4, wfw, 8.8);
          ctx.fillStyle = '#334155';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(wfTxt, wfx + wfw * 0.5, wfy + 0.2);
          ctx.restore();
        }

        // On-canvas callout pills pointing to the Gas Ring OUTSIDE Bump Plate & flush 10/4 o'clock wall inlet ports!
        if (typeof this.flaGasRingTopY === 'number' && typeof this.flaGasRingLx === 'number' && typeof this.flaGasRingRx === 'number') {
          ctx.save();
          const drawFlaMiniPill = (txt, anchorX, midY, targetX, targetY, align, col, bg) => {
            ctx.font = '700 6.3px "Helvetica Neue", "Inter", sans-serif';
            const tw = ctx.measureText(txt).width;
            const leftX = align === 'right' ? (anchorX - tw) : (align === 'center' ? (anchorX - tw * 0.5) : anchorX);
            const lx0 = leftX + tw * 0.5;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.lineWidth = 2.4;
            ctx.beginPath(); ctx.moveTo(lx0, midY + 5.2); ctx.lineTo(targetX, targetY); ctx.stroke();
            ctx.strokeStyle = col;
            ctx.lineWidth = 0.95;
            ctx.beginPath(); ctx.moveTo(lx0, midY + 5.2); ctx.lineTo(targetX, targetY); ctx.stroke();
            ctx.fillStyle = bg || 'rgba(255, 255, 255, 0.93)';
            ctx.strokeStyle = col;
            ctx.lineWidth = 0.8;
            ctx.fillRect(leftX - 2.6, midY - 5.2, tw + 5.2, 10.4);
            ctx.strokeRect(leftX - 2.6, midY - 5.2, tw + 5.2, 10.4);
            ctx.textAlign = align;
            ctx.textBaseline = 'middle';
            ctx.fillStyle = col;
            ctx.fillText(txt, anchorX, midY + 0.2);
          };
          const wideSide = (r.x + r.w - xChamPx) >= 390;
          const grTagY = Math.max(uQzY + 15.0, this.flaGasRingTopY - 22.0);
          drawFlaMiniPill(
            wideSide ? `10點壁孔→金屬 Gas Ring (${halfFlowTxt})` : '10點孔→金屬氣環',
            xChamPx + 10,
            grTagY,
            this.flaGasRingLx,
            this.flaGasRingTopY + 1.0,
            'left',
            '#334155'
          );
          drawFlaMiniPill(
            wideSide ? `金屬多孔 Gas Ring (齊平晶圓) · 4點孔` : '金屬多孔 Gas Ring',
            r.x + r.w - 10,
            grTagY,
            this.flaGasRingRx,
            this.flaGasRingTopY + 1.0,
            'right',
            '#334155'
          );
          ctx.restore();
        }

        const lQzY = this.flaLowerQzY || (r.y + r.h - 22);
        // Clean non-overlapping labels for Louver, 2-Tier Halogen Lamp Array & Lower Backside Pyrometer!
        if (typeof this.flaLouverMidY === 'number') {
          ctx.save();
          ctx.font = '700 6.2px "SF Mono", "JetBrains Mono", monospace';
          const lvTxt = 'Louver';
          const lvw = ctx.measureText(lvTxt).width + 4.4;
          ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 0.75;
          ctx.fillRect(r.x + r.w - lvw - 4, this.flaLouverMidY - 4.4, lvw, 8.8);
          ctx.strokeRect(r.x + r.w - lvw - 4, this.flaLouverMidY - 4.4, lvw, 8.8);
          ctx.fillStyle = '#334155';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lvTxt, r.x + r.w - lvw * 0.5 - 4, this.flaLouverMidY + 0.2);
          ctx.restore();
        }
        ctx.save();
        ctx.font = '700 6.4px "SF Mono", "JetBrains Mono", monospace';
        const laTxt = `2-Tier Lamp Array (${Math.round(fla ? fla.T_preheat : 450)}°C)`;
        const law = ctx.measureText(laTxt).width + 5;
        const lay = Math.min(r.y + r.h - 7.5, lQzY + 13.5);
        ctx.fillStyle = 'rgba(255, 251, 235, 0.90)';
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 0.7;
        ctx.fillRect(xChamPx + 4, lay - 4.6, law, 9.2);
        ctx.strokeRect(xChamPx + 4, lay - 4.6, law, 9.2);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#9a3412';
        ctx.fillText(laTxt, xChamPx + 6.5, lay + 0.2);
        ctx.restore();

        if (this.flaPyro1Pos && this.flaPyro2Tip) {
          const tBackDisp = Math.round(fla ? fla.currentBacksideTempC : 450);
          const pLblX = r.x + r.w + 18;
          ctx.save();
          ctx.textBaseline = 'middle';
          // Pyro 1 (220 · ~11 o'clock lower-left oblique UPWARD sighting through slot 78) — crisp mini pill inside lower-left margin
          const p1Txt = `Pyro 1 (220·斜上 ${tBackDisp}°C)`;
          ctx.font = '700 6.2px "SF Mono", "JetBrains Mono", monospace';
          const p1w = ctx.measureText(p1Txt).width + 4.6;
          const p1x = xChamPx + 10;
          const p1y = Math.min(lQzY - 7.5, this.flaPyro1Pos.y + 1.0);
          ctx.fillStyle = 'rgba(239, 246, 255, 0.94)';
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 0.75;
          ctx.fillRect(p1x, p1y - 4.5, p1w, 9.0);
          ctx.strokeRect(p1x, p1y - 4.5, p1w, 9.0);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#1d4ed8';
          ctx.fillText(p1Txt, p1x + 2.3, p1y + 0.2);

          // Pyro 2 (230 · ~5 o'clock lower-right oblique UPWARD sighting through slot 73) — crisp external right-wall label
          ctx.textAlign = 'left';
          ctx.font = '700 7.1px "Helvetica Neue", "Inter", sans-serif';
          ctx.fillStyle = '#1d4ed8';
          ctx.fillText('Pyro 2 (230·斜上)', pLblX, this.flaPyro2Tip.tipY - 5.0);
          ctx.font = '600 6.8px "SF Mono", "JetBrains Mono", monospace';
          ctx.fillStyle = '#334155';
          ctx.fillText(`背面 ${tBackDisp}°C`, pLblX, this.flaPyro2Tip.tipY + 5.0);
          ctx.restore();
        }

        // Crisp Quartz Bump Plate pill (left-center below Bump Plate) + 12 o'clock Lift Arm pill (right-center below Bump Plate)
        if (typeof this.flaBumpPlateBotY === 'number') {
          ctx.save();
          const wideSide = (r.x + r.w - xChamPx) >= 390;
          const bpy = Math.min(lQzY - 8.0, this.flaBumpPlateBotY + 9.5);
          ctx.font = '700 6.4px "Helvetica Neue", "Inter", sans-serif';

          const bpTxt = wideSide ? 'Bump Plate (74) + 下層環 (71)' : 'Bump Plate 74+下環71';
          const bpw = ctx.measureText(bpTxt).width;
          const bpCx = chamMidX - (wideSide ? 64 : 46);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.93)';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.8;
          ctx.fillRect(bpCx - bpw * 0.5 - 2.6, bpy - 5.2, bpw + 5.2, 10.4);
          ctx.strokeRect(bpCx - bpw * 0.5 - 2.6, bpy - 5.2, bpw + 5.2, 10.4);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#0369a1';
          ctx.fillText(bpTxt, bpCx, bpy + 0.2);

          const armCol = isArmUpAnn ? '#b45309' : '#334155';
          const armBg = isArmUpAnn ? 'rgba(255, 251, 235, 0.96)' : 'rgba(255, 255, 255, 0.93)';
          const armTxt = isArmUpAnn
            ? (wideSide ? '▲ 12點 Lift Arm (頂起晶圓)' : '▲ 12點頂起晶圓')
            : (wideSide ? '12點單側 Lift Arm (縮回)' : '12點 Lift Arm');
          const aw = ctx.measureText(armTxt).width;
          const armCx = chamMidX + (wideSide ? 68 : 48);
          if (typeof this.flaLiftProngRx === 'number' && typeof this.flaLiftProngY === 'number') {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.lineWidth = 2.2;
            ctx.beginPath(); ctx.moveTo(armCx, bpy - 5.2); ctx.lineTo(this.flaLiftProngRx, this.flaLiftProngY + 2.5); ctx.stroke();
            ctx.strokeStyle = armCol;
            ctx.lineWidth = 0.9;
            ctx.beginPath(); ctx.moveTo(armCx, bpy - 5.2); ctx.lineTo(this.flaLiftProngRx, this.flaLiftProngY + 2.5); ctx.stroke();
          }
          ctx.fillStyle = armBg;
          ctx.strokeStyle = armCol;
          ctx.lineWidth = 0.8;
          ctx.fillRect(armCx - aw * 0.5 - 2.6, bpy - 5.2, aw + 5.2, 10.4);
          ctx.strokeRect(armCx - aw * 0.5 - 2.6, bpy - 5.2, aw + 5.2, 10.4);
          ctx.fillStyle = armCol;
          ctx.fillText(armTxt, armCx, bpy + 0.2);
          ctx.restore();
        }

        // LEFT (9 o'clock): ONLY Gate Valve & Gate-Valve-Side ATM Exhaust (NO external 9 o'clock or 3 o'clock gas labels!)
        const pcvPct = (s.metrics.pcvOpenPct || 0).toFixed(0);
        const pcvStuckOn = !!s.metrics.pcvAlarm;
        const leftEdge = (typeof this.svLeftMostX === 'number') ? this.svLeftMostX : (xChamPx - 46);
        const leftLblX = Math.max(62, leftEdge - 5);
        const exhTopY = this.flaExhTopY || (r.y + r.h * 0.44);
        const exhBotY = this.flaExhBotY || (r.y + r.h * 0.70);
        const exhMidY = 0.5 * (exhTopY + exhBotY);

        ctx.textAlign = 'right';
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#5b21b6';
        ctx.font = '700 8.1px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Gate Valve 側排氣', leftLblX, Math.max(36, exhTopY - 8));
        ctx.font = '600 7.2px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#475569';
        ctx.fillText(isArmUpAnn ? '9點傳片閘閥 (傳片位)' : '9點傳片閘閥 (閉)', leftLblX, Math.max(46, exhTopY + 2));
        const effG = Number.isFinite(s.params.gaugePressureTorr) ? s.params.gaugePressureTorr : 1.5;
        const effKpa = (effG * 101.325 / 760.0).toFixed(2);
        ctx.font = '700 7.4px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#047857';
        ctx.fillText(`+${effKpa} kPa (+${effG.toFixed(1)}T)`, leftLblX, exhMidY + 8);
        ctx.font = '600 7.1px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#475569';
        ctx.fillText(`${effP.toFixed(1)}T Abs`, leftLblX, exhMidY + 18);
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#334155';
        ctx.fillText(pcvStuckOn ? `閥卡滯 ${pcvPct}%` : `節流閥 ${pcvPct}%`, leftLblX, exhMidY + 28);

        // Bottom caption strictly BELOW lower assist housing (zero overlap!)
        const minBotY = (this.bottomHardwareY || (r.y + r.h + 18)) + 10;
        const botY1 = Math.min((chH || 450) - 18, minBotY);
        const botY2 = Math.min((chH || 450) - 6, botY1 + 11.5);
        const maxCapW = Math.max(180, Math.min(chamMidX - 8, (cw || 500) - chamMidX - 8) * 2);
        ctx.textAlign = 'center';
        ctx.fillStyle = isArmUpAnn ? '#b45309' : '#0369a1';
        ctx.font = '700 7.7px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          isArmUpAnn
            ? '▲ SCREEN LA-3000-U · 12點位置單側 Lift Arm 抬升 780µm 晶圓對齊 9點 Gate Valve · 閃光聯鎖待機'
            : 'SCREEN LA-3000-U · 780µm 晶圓托於石英凸點板 (Bump Plate) · Gas Ring 10點與4點對角雙進氣 → 9點 Gate Valve 排氣',
          chamMidX,
          botY1,
          maxCapW
        );
        ctx.fillStyle = '#4b5563';
        ctx.font = '500 7.3px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          '剖面切過 9點↔3點 (10點/4點進氣端與 12點單側 Lift Arm 採正交投影標示 · 請見右側上視圖方位) · 0 RPM 靜止',
          chamMidX,
          botY2,
          maxCapW
        );
        ctx.restore();
        return;
      }

      // Mattson Helios® XP Dedicated Double-Sided Linear Halogen Lamp, Thin Quartz Chamber, HotShield™, DTEC & Ripple™ Callouts
      if (g.isMattsonHelios) {
        const hel = (s.metrics && s.metrics.helios) || (s.heliosThermalModel ? s.heliosThermalModel.getState() : null);
        const topPct = hel ? Math.round(hel.topPowerPct) : Math.round((s.params.dtecTopRatio || 0.50) * 100);
        const botPct = 100 - topPct;
        const totKw = hel ? hel.totalPowerKw.toFixed(1) : '--';
        const rippleT = hel ? Math.round(hel.rippleCompTempC) : Math.round(s.params.waferTempC);
        const effP = Number.isFinite(s.metrics.actualPressureTorr) ? s.metrics.actualPressureTorr : s.params.pressureTorr;

        const isHelTiltedAnn = !!(this.heliosTiltRaised || s.ringTiltRaised);
        // Amber Single-Side Ring-Tilt Transfer status pill in top header gap (strictly clear of Fig. 1(a) and metadata pill)
        if (isHelTiltedAnn) {
          ctx.save();
          ctx.font = '700 8.0px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const availTopGap = pillX - 130;
          const fullBadgeTxt = '▲ Tilt Cylinder 下壓 → Seesaw (Fulcrum 58500059) 頂起左側石英支撐件 · 支撐件下方進片放 Pin';
          const medBadgeTxt = '▲ Tilt Cylinder 下壓 → Seesaw 頂起左側 · 下方進片放 Pin';
          const tinyBadgeTxt = '▲ Tilt Cylinder → Seesaw ↑';
          let badgeTxt = fullBadgeTxt;
          let bw = ctx.measureText(badgeTxt).width + 12;
          if (availTopGap < bw + 8) {
            badgeTxt = medBadgeTxt;
            bw = ctx.measureText(badgeTxt).width + 10;
          }
          if (availTopGap < bw + 8) {
            badgeTxt = tinyBadgeTxt;
            bw = ctx.measureText(badgeTxt).width + 10;
          }
          if (availTopGap >= bw + 4) {
            const bh = 17;
            const bx = Math.round(130 + Math.max(3, (availTopGap - bw) * 0.5));
            const by = 5;
            ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
            ctx.strokeStyle = '#d97706';
            ctx.lineWidth = 1.2;
            this.roundRect(ctx, bx, by, bw, bh, 2.5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#b45309';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeTxt, bx + bw * 0.5, by + bh * 0.5 + 0.5);
          }
          ctx.restore();
        }

        // Top: Upper Linear Halogen Lamps (18) + Cooled Reflector + DTEC Top %
        const topShellY = this.upperLidTopY || (r.y - 10);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#9a3412';
        ctx.font = '700 8.5px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          `Upper Linear Halogen Lamps (18) & Cooled Reflector (DTEC 上 ${topPct}% · 總 ${totKw} kW)`,
          chamMidX,
          Math.max(30, topShellY - 9)
        );

        // Subtle Upper Quartz Wall (6) callout inside upper-left corner of chamber
        const uQzY = this.heliosUpperQzY || (r.y + 18);
        ctx.textAlign = 'left';
        ctx.font = '700 7.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#0369a1';
        ctx.fillText('Upper Quartz Wall (6)', xChamPx + 5, Math.max(r.y + 12, uQzY - 5));

        // Helios upper-assembly callouts placed in blank margins with leader lines (zero overlap)
        {
          const shellTop = this.upperLidTopY || (r.y - 10);
          const labelY = Math.max(16, shellTop - 22);
          const drawLeader = (x1, y1, x2, y2, color) => {
            ctx.save();
            ctx.strokeStyle = 'rgba(255,255,255,0.95)';
            ctx.lineWidth = 3.0;
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.05;
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
            ctx.fillStyle = color;
            ctx.beginPath(); ctx.arc(x2, y2, 1.7, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          };
          const drawTag = (text, x, y, align, color) => {
            ctx.save();
            ctx.font = '700 8px "Helvetica Neue", "Inter", sans-serif';
            ctx.textAlign = align;
            ctx.textBaseline = 'middle';
            const w = ctx.measureText(text).width;
            const left = align === 'right' ? x - w : (align === 'center' ? x - w / 2 : x);
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            ctx.fillRect(left - 3, y - 7, w + 6, 14);
            ctx.strokeStyle = color;
            ctx.lineWidth = 0.8;
            ctx.strokeRect(left - 3, y - 7, w + 6, 14);
            ctx.fillStyle = color;
            ctx.fillText(text, x, y);
            ctx.restore();
            return { left, right: left + w, y };
          };
          const collarTargetX = typeof this.heliosCollarL0 === 'number' ? 0.5 * (this.heliosCollarL0 + (this.heliosCollarL0 + 8)) : (xChamPx + 18);
          const collarTargetY = typeof this.heliosPlenMidY === 'number' ? this.heliosPlenMidY : (uQzY + 8);
          const collarTag = drawTag('Collar Ring (38)', Math.max(8, xChamPx - 78), labelY, 'left', '#0369a1');
          drawLeader(collarTag.right + 3, labelY + 6, collarTargetX, collarTargetY, '#0369a1');

          const tgfTargetX = typeof this.heliosTgfBendX === 'number' ? this.heliosTgfBendX : (r.x + r.w - 30);
          const tgfTargetY = typeof this.heliosTgfEntryCy === 'number' ? this.heliosTgfEntryCy : (collarTargetY + 12);
          const tgfTag = drawTag('TGF Tube (40)', Math.min(r.x + r.w + 4, (r.x + r.w) + 2), labelY, 'right', '#075985');
          // If the right margin is narrow, keep the tag just left of the canvas edge.
          drawLeader(tgfTag.left - 2, labelY + 6, tgfTargetX, tgfTargetY, '#075985');

          const linerTargetX = 0.5 * ((this.heliosLinerL || chamMidX) + (this.heliosLinerR || chamMidX));
          const linerTargetY = 0.5 * ((this.heliosLinerTopY || collarTargetY) + (this.heliosLinerBotY || collarTargetY + 6));
          const linerTagY = collarTargetY + 28;
          const linerTag = drawTag('多孔石英分氣板 / Liner Plate (36)', Math.max(6, xChamPx - 8), linerTagY, 'right', '#5b21b6');
          drawLeader(linerTag.right + 3, linerTagY, Math.min(linerTargetX, (this.heliosLinerL || linerTargetX) + 18), linerTargetY, '#5b21b6');
        }

        // Compact Wafer Tray (22) & Central Shaft (32) / Central Bearing micro-callouts tucked in open lower-left space
        if (typeof this.heliosTrayTopY === 'number' && typeof this.heliosBearL === 'number') {
          ctx.save();
          ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
          ctx.lineWidth = 2.4;
          const trayLblX = this.physToCanvas(g.xCenter - 0.056, 0).cx;
          const trayLblY = Math.max((this.heliosWaferBotY || 0) + 6.2, this.heliosTrayTopY - 5.2);
          ctx.textAlign = 'center';
          ctx.strokeText('Wafer Tray (22)', trayLblX, trayLblY);
          ctx.fillStyle = '#0369a1';
          ctx.fillText('Wafer Tray (22)', trayLblX, trayLblY);

          const bearLblX = this.heliosBearL - 4.0;
          if (bearLblX > xChamPx + 58) {
            ctx.textAlign = 'right';
            ctx.strokeText('中心軸心 (32) / Cage-Ball', bearLblX, this.heliosBearCy - 2.0);
            ctx.fillStyle = '#1e293b';
            ctx.fillText('中心軸心 (32) / Cage-Ball', bearLblX, this.heliosBearCy - 2.0);
          }
          ctx.restore();
        }

        const lQzY = this.heliosLowerQzY || (r.y + r.h - 18);
        ctx.textAlign = 'left';
        ctx.font = '700 7.0px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#0369a1';
        ctx.fillText('Lower Quartz Wall (7)', xChamPx + 5, Math.min(r.y + r.h - 10, lQzY + 6));

        // On-canvas 6-Segment Thin SiC Guide Ring / HotShield™ callout (US6752625B1 — floating schematic; underside support omitted in v90)
        if (typeof this.heliosHsR1 === 'number' && typeof this.heliosHsLipTopY === 'number') {
          ctx.save();
          const drawHeliosCalloutPill = (txt, rightX, midY, targetX, targetY, strokeCol, textCol, fontStr) => {
            ctx.font = fontStr || '700 6.7px "Helvetica Neue", "Inter", sans-serif';
            const tw = ctx.measureText(txt).width;
            const leftX = rightX - tw;
            const boxH = 11.4;
            const anchorX = Math.max(leftX + 5, Math.min(rightX - 5, targetX));
            const anchorY = targetY > midY ? (midY + boxH * 0.5) : (targetY < midY ? (midY - boxH * 0.5) : midY);
            const useSideAnchor = Math.abs(targetY - midY) < 6.0;
            const lx0 = useSideAnchor ? (targetX >= rightX ? (rightX + 3) : (leftX - 3)) : anchorX;
            const ly0 = useSideAnchor ? midY : anchorY;

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(lx0, ly0);
            ctx.lineTo(targetX, targetY);
            ctx.stroke();
            ctx.strokeStyle = strokeCol;
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.moveTo(lx0, ly0);
            ctx.lineTo(targetX, targetY);
            ctx.stroke();
            ctx.fillStyle = strokeCol;
            ctx.beginPath();
            ctx.arc(targetX, targetY, 1.6, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = 'rgba(255, 255, 255, 0.93)';
            ctx.strokeStyle = strokeCol;
            ctx.lineWidth = 0.8;
            ctx.fillRect(leftX - 2.8, midY - boxH * 0.5, tw + 5.6, boxH);
            ctx.strokeRect(leftX - 2.8, midY - boxH * 0.5, tw + 5.6, boxH);
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = textCol;
            ctx.fillText(txt, rightX, midY + 0.2);
          };

          // Upper-right open channel: 6-Segment Thin SiC Guide Ring / HotShield™
          const linerBotRefY = typeof this.heliosLinerBotY === 'number' ? this.heliosLinerBotY : (uQzY + 22);
          const hsTopRefY = (isHelTiltedAnn && typeof this.heliosLiftedRightHsTopY === 'number')
            ? this.heliosLiftedRightHsTopY
            : this.heliosHsLipTopY;
          const hsTagY = Math.max(linerBotRefY + 13.5, Math.min(hsTopRefY - 9.5, 0.5 * (linerBotRefY + 9.0 + hsTopRefY)));
          const hsTargetX = 0.5 * ((this.heliosHsLipInR || (this.heliosHsR1 - 12)) + this.heliosHsR1);
          const hsMaxRightX = Math.min(r.x + r.w - 14, (typeof this.heliosCollarR0 === 'number' ? (this.heliosCollarR0 + 6) : (r.x + r.w - 16)));
          const hsFullTxt = '6×60° Thin SiC Guide Ring / HotShield™';
          const hsShortTxt = '6×60° Thin SiC Guide Ring';
          ctx.font = '700 6.7px "Helvetica Neue", "Inter", sans-serif';
          const hsPillTxt = (hsMaxRightX - xChamPx) >= (ctx.measureText(hsFullTxt).width + 44) ? hsFullTxt : hsShortTxt;
          drawHeliosCalloutPill(hsPillTxt, hsMaxRightX, hsTagY, hsTargetX, hsTopRefY, '#c2410c', '#9a3412', '700 6.7px "Helvetica Neue", "Inter", sans-serif');

          // Lower-right open space: Rear Bearing Si Pivot (58500029) & Quartz Support (58600071)
          if (typeof this.heliosRbInR === 'number' && typeof this.heliosRbTopY === 'number' && typeof this.heliosPivX === 'number') {
            const supFullTxt = '石英支撐件(58600071) / 後支點(58500029)';
            const supShortTxt = '石英支撐件 / 後支點(29)';
            const supTinyTxt = '後支點(29)';
            ctx.font = '700 6.4px "Helvetica Neue", "Inter", sans-serif';
            const pyroClearX = (typeof this.heliosPyroX === 'number' ? this.heliosPyroX : (chamMidX + 26)) + 8;
            const supRightX = Math.max(pyroClearX + 66, this.heliosRbInR - 6);
            const availSupW = supRightX - pyroClearX;
            const supTxt = availSupW >= ctx.measureText(supFullTxt).width + 6
              ? supFullTxt
              : (availSupW >= ctx.measureText(supShortTxt).width + 6 ? supShortTxt : supTinyTxt);
            const supY = Math.max((this.heliosWaferBotY || (r.y + 40)) + 8.5, (this.heliosTrayTopY || (r.y + 52)) - 8.5);
            drawHeliosCalloutPill(supTxt, supRightX, supY, this.heliosPivX - 2.0, this.heliosPivY, '#0369a1', '#075985', '700 6.4px "Helvetica Neue", "Inter", sans-serif');
          }

          // Left-upper external Tilt Cylinder callout positioned strictly ABOVE Door-side Exh (14) (zero overlap!)
          if (typeof this.heliosCylCx === 'number' && typeof this.heliosCylTopY === 'number') {
            const cylCol = isHelTiltedAnn ? '#b45309' : '#334155';
            const cylBg = isHelTiltedAnn ? 'rgba(255, 251, 235, 0.96)' : 'rgba(255, 255, 255, 0.94)';
            const cylTxt = isHelTiltedAnn ? 'Tilt Cylinder ▼ 下壓' : 'Tilt Cylinder (門端上方)';
            ctx.font = '700 6.4px "Helvetica Neue", "Inter", sans-serif';
            const ctw = ctx.measureText(cylTxt).width;
            const exhTopRefY = this.heliosLeftExhTopY || (r.y + r.h * 0.28);
            const cRightX = Math.max(ctw + 8, this.heliosCylCx - 10);
            const cMidY = Math.max(38, Math.min(this.heliosCylTopY - 8.0, exhTopRefY - 24.5));
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(cRightX + 2.5, cMidY + 1.5);
            ctx.lineTo(this.heliosCylCx - 4.0, this.heliosCylTopY + 5.0);
            ctx.stroke();
            ctx.strokeStyle = cylCol;
            ctx.lineWidth = 0.95;
            ctx.beginPath();
            ctx.moveTo(cRightX + 2.5, cMidY + 1.5);
            ctx.lineTo(this.heliosCylCx - 4.0, this.heliosCylTopY + 5.0);
            ctx.stroke();
            ctx.fillStyle = cylCol;
            ctx.beginPath();
            ctx.arc(this.heliosCylCx - 4.0, this.heliosCylTopY + 5.0, 1.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = cylBg;
            ctx.strokeStyle = cylCol;
            ctx.lineWidth = 0.85;
            ctx.fillRect(cRightX - ctw - 2.6, cMidY - 5.4, ctw + 5.2, 10.8);
            ctx.strokeRect(cRightX - ctw - 2.6, cMidY - 5.4, ctw + 5.2, 10.8);
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = cylCol;
            ctx.fillText(cylTxt, cRightX, cMidY + 0.2);
          }

          if (typeof this.heliosFulcX === 'number' && typeof this.heliosFulcY === 'number') {
            const lTiltStroke = isHelTiltedAnn ? '#b45309' : '#0284c7';
            const lTiltText = isHelTiltedAnn ? '#92400e' : '#0369a1';
            const lTiltBg = isHelTiltedAnn ? 'rgba(255, 251, 235, 0.96)' : 'rgba(255, 255, 255, 0.93)';
            const lFullTxt = isHelTiltedAnn ? 'Seesaw ↑ (Fulcrum 58500059)' : 'Seesaw / Fulcrum (58500059)';
            const lTinyTxt = isHelTiltedAnn ? 'Seesaw ↑ (58500059)' : 'Seesaw (58500059)';
            ctx.font = '700 6.3px "Helvetica Neue", "Inter", sans-serif';
            const trayLblLeftGuard = this.physToCanvas(g.xCenter - 0.088, 0).cx;
            const lBoxLeft = this.heliosRbInL + 4;
            const availLeftW = trayLblLeftGuard - lBoxLeft;
            const lTxt = availLeftW >= ctx.measureText(lFullTxt).width + 6 ? lFullTxt : lTinyTxt;
            const ltw = ctx.measureText(lTxt).width;
            const lBoxH = 11.2;
            const lBoxY = Math.max((this.heliosWaferBotY || (r.y + 40)) + 8.5, (this.heliosTrayTopY || (r.y + 52)) - 8.5);
            const tX = this.heliosFulcX + 2.0;
            const tY = this.heliosFulcY;

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(lBoxLeft - 2.5, lBoxY);
            ctx.lineTo(tX, tY);
            ctx.stroke();
            ctx.strokeStyle = lTiltStroke;
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.moveTo(lBoxLeft - 2.5, lBoxY);
            ctx.lineTo(tX, tY);
            ctx.stroke();
            ctx.fillStyle = lTiltStroke;
            ctx.beginPath();
            ctx.arc(tX, tY, 1.6, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = lTiltBg;
            ctx.strokeStyle = lTiltStroke;
            ctx.lineWidth = 0.85;
            ctx.fillRect(lBoxLeft - 2.5, lBoxY - lBoxH * 0.5, ltw + 5.2, lBoxH);
            ctx.strokeRect(lBoxLeft - 2.5, lBoxY - lBoxH * 0.5, ltw + 5.2, lBoxH);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = lTiltText;
            ctx.fillText(lTxt, lBoxLeft, lBoxY + 0.2);
          }
          ctx.restore();
        }

        // LEFT (9 o'clock): Door-side ATM Back-Pressure Exhaust (14)
        const pcvPct = (s.metrics.pcvOpenPct || 0).toFixed(0);
        const pcvStuckOn = !!s.metrics.pcvAlarm;
        const leftExhEdge = (typeof this.svLeftMostX === 'number') ? this.svLeftMostX : (xChamPx - 46);
        const exhLabelX = Math.max(66, leftExhEdge - 5);
        const exhTopY = this.heliosLeftExhTopY || (r.y + r.h * 0.28);
        const exhBotY = this.heliosLeftExhBotY || (r.y + r.h * 0.72);
        const exhMidY = 0.5 * (exhTopY + exhBotY);

        ctx.textAlign = 'right';
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#5b21b6';
        ctx.font = '700 8.3px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Door-side Exh (14)', exhLabelX, Math.max(32, exhTopY - 11));
        ctx.font = '600 7.4px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#475569';
        ctx.fillText('常壓門端排氣', exhLabelX, Math.max(42, exhTopY - 1));
        ctx.font = '600 7.8px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#047857';
        ctx.fillText(`${Math.round(effP)}T ATM`, exhLabelX, exhMidY + 11);
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#334155';
        ctx.fillText(pcvStuckOn ? `背壓閥鎖定 ${pcvPct}%` : '常壓背壓控制', exhLabelX, exhMidY + 22);

        // RIGHT (3 o'clock): Multi-Zone Porous Quartz Main Gas Inlet Plate (26/60/61, Zones 66/67/68)
        const inTopY = this.heliosInletTopY || (r.y + r.h * 0.28);
        const inBotY = this.heliosInletBotY || (r.y + r.h * 0.72);
        const inLabelX = Math.min((cw || 500) - 6, r.x + r.w + 4);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '700 8.1px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('側進氣板 (26/60/61)', inLabelX, Math.max(32, inTopY - 22));
        ctx.font = '600 7.5px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#111827';
        ctx.fillText(`${s.params.carrierFlowSlm.toFixed(1)} SLM ${s.params.gasId}`, inLabelX, Math.max(42, inTopY - 12));
        ctx.fillStyle = '#047857';
        ctx.fillText('O₂ < 1 ppm', inLabelX, inBotY + 10);

        // Bottom caption y-positions computed first so the lower-right legend box stays strictly ABOVE botY1 (zero overlap!)
        const minBotY = (this.bottomHardwareY || (r.y + r.h + 30)) + 10;
        const botY1 = Math.min((chH || 450) - 18, minBotY);
        const botY2 = Math.min((chH || 450) - 6, botY1 + 11.5);

        // Compact hardware legend tucked cleanly at lower-right below right Multi-Zone Inlet & strictly above botY1 (zero overlap!)
        const helLegItems = [
          { lines: ['300mm 晶圓 (780µm)'], fill: '#f59e0b', stroke: '#1e293b' },
          { lines: ['6×60° 薄型 SiC', 'Guide Ring / HotShield™'], fill: '#ea580c', stroke: '#431407' },
          { lines: ['Ring-Tilt 托盤/支點'], fill: '#bae6fd', stroke: '#0369a1' },
          { lines: ['分氣板 / Collar (36/38)'], fill: '#c4b5fd', stroke: '#5b21b6' },
          { lines: ['折彎 TGF Tube (40)'], fill: '#7dd3fc', stroke: '#0284c7' },
          { lines: ['側進氣板 (26/60/61)'], fill: '#dbeafe', stroke: '#1d4ed8' },
          { lines: ['Tray / 中心軸承 (22/32)'], fill: '#94a3b8', stroke: '#0f172a' },
          { lines: ['雙面單層平行鹵素燈'], fill: '#fde047', stroke: '#78350f' }
        ];
        const totalLegLines = helLegItems.reduce((acc, it) => acc + it.lines.length, 0);
        const rowH = 7.3;
        const padV = 2.0;
        const legH = totalLegLines * rowH + padV * 2;
        const availRightW = Math.max(78, (cw || 500) - (r.x + r.w) - 6);
        const legW = Math.min(118, availRightW);
        const legX = Math.min((cw || 500) - legW - 4, r.x + r.w + 3);
        const legY = Math.max(inBotY + 14, Math.min(botY1 - legH - 6.5, r.y + r.h - legH + 4));
        const legTextX = legX + 10.6;
        const legTextMaxW = Math.max(40, (legX + legW - 2.4) - legTextX);

        let legFontPx = 6.4;
        const measureMaxLegW = (fp) => {
          ctx.font = `600 ${fp.toFixed(2)}px "Helvetica Neue", "Inter", sans-serif`;
          let mW = 0;
          for (let k = 0; k < helLegItems.length; k++) {
            for (let j = 0; j < helLegItems[k].lines.length; j++) {
              const w = ctx.measureText(helLegItems[k].lines[j]).width;
              if (w > mW) mW = w;
            }
          }
          return mW;
        };
        while (legFontPx > 5.4 && measureMaxLegW(legFontPx) > legTextMaxW) {
          legFontPx = Math.max(5.4, legFontPx - 0.2);
        }

        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, legX, legY, legW, legH, 2);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.font = `600 ${legFontPx.toFixed(2)}px "Helvetica Neue", "Inter", sans-serif`;
        let lineCursor = 0;
        for (let k = 0; k < helLegItems.length; k++) {
          const item = helLegItems[k];
          const nLines = item.lines.length;
          const swatchY = legY + padV + (lineCursor + nLines * 0.5) * rowH;
          ctx.fillStyle = item.fill;
          ctx.strokeStyle = item.stroke;
          ctx.lineWidth = 0.85;
          ctx.fillRect(legX + 3.5, swatchY - 2.4, 4.8, 4.8);
          ctx.strokeRect(legX + 3.5, swatchY - 2.4, 4.8, 4.8);
          ctx.fillStyle = '#1e293b';
          for (let j = 0; j < nLines; j++) {
            const iy = legY + padV + (lineCursor + j + 0.5) * rowH;
            ctx.fillText(item.lines[j], legTextX, iy + 0.3, legTextMaxW);
          }
          lineCursor += nLines;
        }

        // Bottom caption strictly BELOW lower reflector shell, Ripple™ housing & lower-right legend box (zero overlap!)
        const maxCapW = Math.max(180, Math.min(chamMidX - 8, (cw || 500) - chamMidX - 8) * 2);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#9a3412';
        ctx.font = '700 7.7px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          `Lower Lamps (19) (DTEC 下 ${botPct}%) · 上下單層平行 · 中心盲孔軸承座 (32) · ${isHelTiltedAnn ? '0 RPM (傳片停止)' : `${Math.round(s.params.rpm)} RPM`} · WO2009109896A1 / US6752625B1`,
          chamMidX,
          botY1,
          maxCapW
        );
        ctx.fillStyle = isHelTiltedAnn ? '#b45309' : '#1e40af';
        ctx.font = '600 7.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillText(
          isHelTiltedAnn
            ? '▲ 左側門端上方 Tilt Cylinder 下壓 → Seesaw 繞 Fulcrum (58500059) 頂起石英支撐件 · Robot 從支撐件下方進片放於 Pin 上'
            : `Ripple™ (${rippleT}°C · MBC) · 780µm 晶圓 · 左側門端上方 Tilt Cylinder → Seesaw (Fulcrum 58500059) → 石英支撐件(58600071)＋SiC Guide Ring`,
          chamMidX,
          botY2,
          maxCapW
        );
        ctx.restore();
        return;
      }

      // Producer Pyra Twin Site Dedicated Hardware, Common Gas Delivery, Dual-Zone Pedestal & Dual Site Inner-Bottom Exhaust Callouts
      if (g.isPyraAnneal) {
        const py = (s.metrics && s.metrics.pyra) || (s.pyraThermalModel ? s.pyraThermalModel.getState() : null);
        const lpPyra = this.getLiftPinSpec();
        const pinsUp = !!(lpPyra && lpPyra.raised);
        const vacTxt = pinsUp ? 'Chuck Vac: OFF (Released)' : 'Chuck Vac: ON (Clamped)';
        const gasDisp = s.params.gasId;

        const headTopY = this.upperLidTopY || (r.y - 46);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '700 8.2px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(`Common Gas Delivery · ${s.params.carrierFlowSlm.toFixed(1)} SLM ${gasDisp} (50% / 50%)`, chamMidX, Math.max(28, headTopY - 6));

        if (pinsUp) {
          ctx.save();
          ctx.font = '700 8.1px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const availTopGap = pillX - 130;
          const fullBadgeTxt = '▲ 雙站頂起 · 對齊正面 Dual Slit Valves';
          const shortBadgeTxt = '▲ 雙站頂起 · 正面 Dual SV';
          const tinyBadgeTxt = '▲ 雙站頂起';
          let badgeTxt = fullBadgeTxt;
          let bw = ctx.measureText(badgeTxt).width + 12;
          if (availTopGap < bw + 8) {
            badgeTxt = shortBadgeTxt;
            bw = ctx.measureText(badgeTxt).width + 10;
          }
          if (availTopGap < bw + 8) {
            badgeTxt = tinyBadgeTxt;
            bw = ctx.measureText(badgeTxt).width + 10;
          }
          const bh = 17;
          const bx = Math.round(130 + Math.max(4, (availTopGap - bw) * 0.5));
          const by = 5;
          ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.2;
          this.roundRect(ctx, bx, by, bw, bh, 2.5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#b45309';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeTxt, bx + bw * 0.5, by + bh * 0.5 + 0.5);
          ctx.restore();
        }

        // Compact Left Hardware Legend (Dual Slit Valves sit on front face; left outer wall is clean & symmetric)
        const pyraLegItems = [
          { label: 'Inner Coil (0–95)', fill: '#fb923c', stroke: '#7c2d12' },
          { label: 'Outer Coil (95–155)', fill: '#facc15', stroke: '#854d0e' },
          { label: '3× Lift Pins (雙站)', fill: '#bae6fd', stroke: '#0369a1' }
        ];
        const rowH = 11.2;
        const padV = 4.5;
        const legH = pyraLegItems.length * rowH + padV * 2;
        const legW = Math.min(96, Math.max(76, xChamPx - 8));
        const legX = Math.max(4, xChamPx - legW - 5);
        const legY = Math.max(r.y + 4, Math.min(r.y + r.h - legH + 4, r.y + r.h * 0.50 - legH * 0.5));

        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, legX, legY, legW, legH, 2);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.font = '600 7.2px "Helvetica Neue", "Inter", sans-serif';
        for (let k = 0; k < pyraLegItems.length; k++) {
          const item = pyraLegItems[k];
          const iy = legY + padV + (k + 0.5) * rowH;
          ctx.fillStyle = item.fill;
          ctx.strokeStyle = item.stroke;
          ctx.lineWidth = 0.9;
          ctx.fillRect(legX + 4.0, iy - 2.8, 5.4, 5.4);
          ctx.strokeRect(legX + 4.0, iy - 2.8, 5.4, 5.4);
          ctx.fillStyle = '#1e293b';
          ctx.fillText(item.label, legX + 11.5, iy + 0.3);
        }

        // Right Dual-Zone Heater & Process Summary Box strictly in blank white margin OUTSIDE right chamber wall
        const dispPTorr = Number.isFinite(s.metrics.actualPressureTorr) ? s.metrics.actualPressureTorr : s.params.pressureTorr;
        const rightBoxX = r.x + r.w + 11;
        const availRightSpace = (cw || 500) - rightBoxX - 5;
        if (availRightSpace >= 58) {
          const rightBoxW = Math.min(94, availRightSpace);
          const rightBoxH = py ? 46 : 34;
          const rightMidY = r.y + r.h * 0.50;
          const rightBoxY = rightMidY - rightBoxH * 0.5;
          ctx.fillStyle = 'rgba(255, 251, 245, 0.96)';
          ctx.strokeStyle = '#fdba74';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, rightBoxX, rightBoxY, rightBoxW, rightBoxH, 2);
          ctx.fill();
          ctx.stroke();

          ctx.textAlign = 'left';
          ctx.fillStyle = '#9a3412';
          ctx.font = '700 7.3px "SF Mono", "JetBrains Mono", monospace';
          ctx.fillText('Dual-Zone', rightBoxX + 5, rightBoxY + 9);
          ctx.font = '600 7.1px "SF Mono", "JetBrains Mono", monospace';
          if (py) {
            ctx.fillStyle = '#c2410c';
            ctx.fillText(`內區 ${Math.round(py.innerPowerPct)}%`, rightBoxX + 5, rightBoxY + 20);
            ctx.fillStyle = '#b45309';
            ctx.fillText(`外區 ${Math.round(py.outerPowerPct)}%`, rightBoxX + 5, rightBoxY + 30);
            ctx.fillStyle = '#334155';
            ctx.fillText(`${Math.round(dispPTorr)}T · 0RPM`, rightBoxX + 5, rightBoxY + 40);
          } else {
            ctx.fillStyle = '#334155';
            ctx.fillText(`${Math.round(dispPTorr)} Torr`, rightBoxX + 5, rightBoxY + 20);
            ctx.fillText('0 RPM', rightBoxX + 5, rightBoxY + 29);
          }
        }

        // Bottom Site A & Site B Chuck Vacuum Status Pills (outboard of the two upper drop-legs — zero overlap with Y-manifold or single PCV!)
        const pcvPct = (s.metrics.pcvOpenPct || 0).toFixed(0);
        const pcvStuckOn = !!s.metrics.pcvAlarm;
        const exA = this.pyraSiteAExh || { cx: chamMidX - 24, l: chamMidX - 32, r: chamMidX - 16, w: 16, y: r.y + r.h + 41, legMidY: r.y + r.h + 17, endY: r.y + r.h + 55 };
        const exB = this.pyraSiteBExh || { cx: chamMidX + 24, l: chamMidX + 16, r: chamMidX + 32, w: 16, y: r.y + r.h + 41, legMidY: r.y + r.h + 17, endY: r.y + r.h + 55 };
        const dropEndPy = this.exhaustDropEndY || exA.endY || (r.y + r.h + 55);
        const tsAnn = g.twinSites;

        if (tsAnn && tsAnn.A && tsAnn.B) {
          const siteACx = this.physToCanvas(tsAnn.A.xCenter, 0).cx;
          const siteBCx = this.physToCanvas(tsAnn.B.xCenter, 0).cx;
          const leftLimitR = exA.l - 5;
          const rightLimitL = exB.r + 5;
          const maxSpanL = Math.max(40, leftLimitR - xChamPx);
          const maxSpanR = Math.max(40, (r.x + r.w) - rightLimitL);
          const minSiteSpan = Math.min(maxSpanL, maxSpanR);

          ctx.font = '700 7.4px "SF Mono", "JetBrains Mono", monospace';
          const shortVacTxt = pinsUp ? 'Chuck Vac: OFF' : 'Chuck Vac: ON';
          const tinyVacTxt = pinsUp ? 'Vac: OFF' : 'Vac: ON';
          let pillVacTxt = vacTxt;
          if ((ctx.measureText(pillVacTxt).width + 10) > minSiteSpan) pillVacTxt = shortVacTxt;
          if ((ctx.measureText(pillVacTxt).width + 10) > minSiteSpan) pillVacTxt = tinyVacTxt;
          const pillVacW = Math.min(minSiteSpan - 2, ctx.measureText(pillVacTxt).width + 10);
          const pillVacH = 14;
          const pillVacY = Math.max(r.y + r.h + 11, (exA.legMidY || (r.y + r.h + 17)) - pillVacH * 0.5);

          const drawVacPill = (targetCx, minX, maxX) => {
            const px = Math.max(minX, Math.min(maxX - pillVacW, targetCx - pillVacW * 0.5));
            ctx.fillStyle = pinsUp ? 'rgba(255, 251, 235, 0.96)' : 'rgba(236, 253, 245, 0.96)';
            ctx.strokeStyle = pinsUp ? '#d97706' : '#059669';
            ctx.lineWidth = 0.9;
            this.roundRect(ctx, px, pillVacY, pillVacW, pillVacH, 2);
            ctx.fill();
            ctx.stroke();
            ctx.textAlign = 'center';
            ctx.fillStyle = pinsUp ? '#b45309' : '#047857';
            ctx.fillText(pillVacTxt, px + pillVacW * 0.5, pillVacY + pillVacH * 0.5 + 0.4);
          };

          drawVacPill(siteACx, xChamPx, leftLimitR);
          drawVacPill(siteBCx, rightLimitL, r.x + r.w);
        }

        // v91: Dedicated single-line converged exhaust & shared single PCV label strictly BELOW trunk & pump arrow
        const exhLineY = Math.min((chH || 450) - 21, dropEndPy + 15);
        const maxExhW = Math.max(180, (cw || 500) - 16);
        ctx.font = '700 7.9px "SF Mono", "JetBrains Mono", monospace';
        const exhSingleTxt = pcvStuckOn
          ? `Site A + Site B 排氣管匯流 → 共用單一 PCV 卡滯 (${pcvPct}%) → Pump`
          : `Site A + Site B 排氣管匯流 → 共用單一 PCV (${pcvPct}%) → Pump`;
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#5b21b6';
        ctx.textAlign = 'center';
        ctx.fillText(exhSingleTxt, chamMidX, exhLineY, maxExhW);

        // v93: Clean non-overlapping Common Chamber Wall + Heater-above Inter-Site Passage callouts
        // placed over the long lower central wall (below the raised j = 46..59 passage) with an upward leader line
        // pointing into the passage — zero overlap with passage flow, Showerheads, wafers, pedestals, or exhaust ports!
        if (this.pyraPassageBox && tsAnn && tsAnn.A && tsAnn.B) {
          const pb = this.pyraPassageBox;
          const clearL = this.physToCanvas((tsAnn.A.iShowerR + 2) * s.dx, 0).cx;
          const clearR = this.physToCanvas((tsAnn.B.iShowerL - 1) * s.dx, 0).cx;
          const clearW = Math.max(32, clearR - clearL);
          const maxPillW = Math.max(30, clearW - 4);
          const lowerWallAvailH = Math.max(0, (r.y + r.h) - pb.botY);

          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          // Always render full text "Heater 上方局部連通通道 / Passage" (1 line on 1600×1000 single view;
          // wraps cleanly to 2 or 3 lines on narrower split panes without truncating or clipping)
          const singleLineTxt = 'Heater 上方局部連通通道 / Passage';
          const twoLineTxt = ['Heater 上方局部連通通道', '/ Passage'];
          const threeLineTxt = ['Heater 上方', '局部連通通道', '/ Passage'];

          let passFontPx = 7.0;
          ctx.font = `700 ${passFontPx}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
          let passLines = [singleLineTxt];
          const w1 = ctx.measureText(singleLineTxt).width + 10;
          if (w1 > maxPillW) {
            passFontPx = 6.6;
            ctx.font = `700 ${passFontPx}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
            const w2 = Math.max(ctx.measureText(twoLineTxt[0]).width, ctx.measureText(twoLineTxt[1]).width) + 9;
            if (w2 <= maxPillW) {
              passLines = twoLineTxt;
            } else {
              passFontPx = 6.2;
              ctx.font = `700 ${passFontPx}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
              const w2s = Math.max(ctx.measureText(twoLineTxt[0]).width, ctx.measureText(twoLineTxt[1]).width) + 8;
              if (w2s <= maxPillW) {
                passLines = twoLineTxt;
              } else {
                passLines = threeLineTxt;
                const w3 = Math.max(...threeLineTxt.map((ln) => ctx.measureText(ln).width)) + 8;
                if (w3 > maxPillW) {
                  passFontPx = Math.max(5.2, passFontPx * ((maxPillW - 8) / Math.max(1, w3 - 8)));
                  ctx.font = `700 ${passFontPx.toFixed(2)}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
                }
              }
            }
          }

          let maxLineW = 0;
          for (const ln of passLines) {
            const lw = ctx.measureText(ln).width;
            if (lw > maxLineW) maxLineW = lw;
          }
          const passLineStep = passFontPx + 2.2;
          const passPillW = Math.min(maxPillW, maxLineW + 10);
          const passPillH = passLines.length === 1 ? 13.5 : (passLines.length * passLineStep + 4.5);
          const leaderGap = Math.max(6, Math.min(11, lowerWallAvailH * 0.08));
          const passPillY = Math.min((r.y + r.h) - passPillH - 18, pb.botY + leaderGap);
          const passPillX = pb.cx - passPillW * 0.5;

          // Upward leader line from passage pill top into the lower edge of the open Inter-Site Passage above Heater
          const tipY = Math.max(pb.midY, pb.botY - 5);
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(pb.cx, passPillY);
          ctx.lineTo(pb.cx, tipY);
          ctx.stroke();
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(pb.cx, passPillY);
          ctx.lineTo(pb.cx, tipY);
          ctx.stroke();
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(pb.cx, tipY, 1.9, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = 'rgba(240, 249, 255, 0.96)';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.9;
          this.roundRect(ctx, passPillX, passPillY, passPillW, passPillH, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0369a1';
          for (let li = 0; li < passLines.length; li++) {
            const ly = passPillY + passPillH * 0.5 + (li - (passLines.length - 1) * 0.5) * passLineStep + 0.25;
            ctx.fillText(passLines[li], pb.cx, ly, passPillW - 5);
          }

          // Place Common Chamber Wall tag ("中央腔壁") cleanly below the passage pill on the long lower wall segment
          const wallH = 12.0;
          const wallMinY = passPillY + passPillH + 7;
          const wallMaxY = (r.y + r.h) - wallH - 22;
          if (wallMaxY >= wallMinY) {
            ctx.font = '700 6.7px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
            const wallTxt = (ctx.measureText('中央腔壁').width + 8 <= maxPillW) ? '中央腔壁' : 'Wall';
            const wallW = Math.min(maxPillW, ctx.measureText(wallTxt).width + 8);
            const wallY = Math.min(wallMaxY, wallMinY + Math.min(10, (wallMaxY - wallMinY) * 0.35));
            ctx.fillStyle = 'rgba(248, 250, 252, 0.95)';
            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 0.85;
            this.roundRect(ctx, pb.cx - wallW * 0.5, wallY, wallW, wallH, 1.8);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#1e293b';
            ctx.fillText(wallTxt, pb.cx, wallY + wallH * 0.5 + 0.3, wallW - 4);
          }
          ctx.restore();
        }

        // Bottom Twin Chamber Title strictly below converged PCV row (guaranteed zero overlap!)
        ctx.textAlign = 'center';
        ctx.fillStyle = '#334155';
        ctx.font = '600 8.3px "Helvetica Neue", "Inter", sans-serif';
        const botY = Math.min((chH || 450) - 7, exhLineY + 14);
        const botPyraTxt = (cw || 500) < 480
          ? `Producer® Twin Chamber® · 中央腔壁＋Heater 上方局部連通通道 (${Math.round(dispPTorr)}T) · 共用單一 PCV`
          : `Producer® Twin Chamber® · 中央腔壁 (Common Chamber Wall)＋Heater 上方局部連通通道 (Passage) · 內側下排匯流共用單一 PCV (${Math.round(dispPTorr)} Torr)`;
        ctx.fillText(botPyraTxt, chamMidX, botY, Math.max(180, (cw || 500) - 16));
        ctx.restore();
        return;
      }

      // Astra DSA Dedicated Hardware, Right-Inlet (Opposite Door) -> Left Door-side Exhaust & Heated Vacuum Chuck Callouts
      if (g.isLaserDsa) {
        const dsa = (s.metrics && s.metrics.dsa) || (s.dsaThermalModel ? s.dsaThermalModel.getState() : null);
        const preC = dsa ? Math.round(dsa.preheatTempC) : Math.round(s.params.waferTempC);
        const peakC = dsa ? Math.round(dsa.peakTempC) : 1100;
        const dwellStr = dsa ? dsa.dwellTimeMs.toFixed(2) : '0.50';
        const scanX = dsa ? dsa.scanXMm : 0;
        const dsaPinsUpAnn = !!this.dsaPinsRaised;
        const vacClamped = dsaPinsUpAnn ? false : (dsa ? (dsa.vacuumChuckClamped !== false) : true);
        const vacTxt = vacClamped ? 'Chuck Vac: ON (Clamped)' : 'Chuck Vac: OFF (Unclamped)';

        // Top External Gantry callout cleanly above the horizontal Gantry guide rail (zero overlap with Fig. 1(a) header)
        const railTopY = (this.dsaGantryGeom && Number.isFinite(this.dsaGantryGeom.railTopY))
          ? this.dsaGantryGeom.railTopY
          : (this.upperLidTopY || (r.y - 39));
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 8.4px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        ctx.fillText(
          'Gantry (龍門水平導軌) · 固定高度移動式光學頭',
          chamMidX,
          Math.max(30, railTopY - 10)
        );

        // Subtle continuous Quartz Window label tucked inside the glass bar on the side opposite the vertical laser beam
        const focalPx = this.dsaFocalPx || chamMidX;
        if (Number.isFinite(this.dsaWinL) && Number.isFinite(this.dsaWinR) && Number.isFinite(this.dsaWinBotY)) {
          const winLblRight = focalPx < chamMidX;
          const winLblX = winLblRight ? (this.dsaWinR - 6) : (this.dsaWinL + 6);
          const winLblY = 0.5 * ((this.dsaWinOuterTopY || (r.y - 4)) + this.dsaWinBotY) + 0.4;
          ctx.save();
          ctx.textAlign = winLblRight ? 'right' : 'left';
          ctx.font = '700 6.9px "SF Mono", "JetBrains Mono", monospace';
          ctx.fillStyle = '#0369a1';
          const maxWinLblW = Math.max(48, Math.abs(focalPx - winLblX) - 10);
          ctx.fillText('連續 Quartz Window (316mm)', winLblX, winLblY, maxWinLblW);
          ctx.restore();
        }

        // 90° Vertical Laser Beam live focal callout inside upper chamber (hidden in Transfer mode when laser is OFF)
        if (!dsaPinsUpAnn) {
          const wTopY = this.dsaWaferTopY || (r.y + r.h * 0.5);
          const calloutRight = focalPx < chamMidX;
          const lblX = calloutRight ? Math.min(r.x + r.w - 8, focalPx + 14) : Math.max(xChamPx + 8, focalPx - 14);
          const lblY = Math.max((this.dsaWinBotY || (r.y + 8)) + 11, wTopY - 18);
          ctx.save();
          ctx.textAlign = calloutRight ? 'left' : 'right';
          ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
          const beamTxt = `90° 垂直雷射 · ${peakC}°C (${dwellStr}ms)`;
          const tw = ctx.measureText(beamTxt).width + 8;
          const bx = calloutRight ? lblX - 4 : lblX - tw + 4;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
          ctx.strokeStyle = '#f97316';
          ctx.lineWidth = 0.9;
          this.roundRect(ctx, bx, lblY - 7, tw, 14, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#c2410c';
          ctx.fillText(beamTxt, lblX, lblY + 0.5);
          ctx.restore();
        }

        // LEFT (9 o'clock, Door side): Door-side Exhaust + Differential Pressure Control Valve Callout
        const pcvPct = (s.metrics.pcvOpenPct || 0).toFixed(0);
        const pcvStuckOn = !!s.metrics.pcvAlarm;
        const effP = Number.isFinite(s.metrics.actualPressureTorr) ? s.metrics.actualPressureTorr : s.params.pressureTorr;
        const effG = Number.isFinite(s.metrics.actualGaugePressureTorr) ? s.metrics.actualGaugePressureTorr : (s.params.gaugePressureTorr || 2.0);
        const gSign = effG >= 0 ? '+' : '';
        const leftExhEdge = (typeof this.svLeftMostX === 'number') ? this.svLeftMostX : (xChamPx - 48);
        const exhLabelX = Math.max(66, leftExhEdge - 5);
        const exhTopY = this.dsaLeftExhTopY || (r.y + r.h * 0.28);
        const exhBotY = this.dsaLeftExhBotY || (r.y + r.h * 0.48);
        const exhMidY = 0.5 * (exhTopY + exhBotY);

        ctx.textAlign = 'right';
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#5b21b6';
        ctx.font = '700 8.5px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText((cw || 500) < 520 ? 'Door Exhaust' : 'Door-side Exhaust', exhLabelX, Math.max(30, exhTopY - 12));
        ctx.font = '600 8.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#475569';
        ctx.fillText('傳片門側排氣 (9時)', exhLabelX, exhMidY - 2);
        ctx.font = '600 8.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#111827';
        ctx.fillText(pcvStuckOn ? `閥卡滯 ${pcvPct}%` : `控壓閥 ${pcvPct}%`, exhLabelX, exhMidY + 10);
        ctx.fillStyle = '#047857';
        ctx.fillText(`${gSign}${effG.toFixed(1)}T Gauge`, exhLabelX, exhMidY + 21);
        ctx.fillStyle = '#475569';
        ctx.fillText(`${effP.toFixed(1)}T Abs`, exhLabelX, exhMidY + 32);

        // Sink label neatly centered under left Door-side Exhaust drop-leg
        const pumpCx = this.exhaustDropCenterX || (xChamPx - 30);
        const pumpY = Math.min((chH || 450) - 9, (this.exhaustDropEndY || (r.y + r.h + 24)) + 9);
        ctx.textAlign = 'center';
        ctx.fillStyle = pcvStuckOn ? '#b91c1c' : '#5b21b6';
        ctx.font = '600 8.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillText(`${gSign}${effG.toFixed(1)}T → Exh`, Math.max(36, pumpCx), pumpY);

        // Fault 4 O2 micro-leak callout along left Door seal if active
        const o2LeakNow = Math.round(s.params.o2LeakPpm || 0);
        if (o2LeakNow > 0) {
          ctx.save();
          ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
          ctx.beginPath();
          ctx.arc(xChamPx, exhMidY, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          this.drawFlowArrow(ctx, xChamPx - 2, exhMidY, xChamPx + 11, exhMidY, '#dc2626', 1.35);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#b91c1c';
          ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
          ctx.fillText(`⚠ O₂微漏 +${o2LeakNow}ppm`, exhLabelX, exhMidY + 44);
          ctx.restore();
        }

        // RIGHT (3 o'clock, opposite Door): Main Process Gas Inlet Callout
        const inTopY = this.dsaInletTopY || (r.y + r.h * 0.28);
        const inBotY = this.dsaInletBotY || (r.y + r.h * 0.48);
        const inLabelX = Math.min((cw || 500) - 6, r.x + r.w + 4);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '700 9.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Gas Inlet (門對面)', inLabelX, Math.max(30, inTopY - 16));
        ctx.font = '600 8.2px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#334155';
        ctx.fillText('主製程進氣 (3時)', inLabelX, Math.max(41, inTopY - 5));
        ctx.font = '600 8.5px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#111827';
        ctx.fillText(`${s.params.carrierFlowSlm.toFixed(1)} SLM ${s.params.gasId}`, inLabelX, inBotY + 11);

        // Open-Top Quartz Riverbed Flow-Guide callout cleanly inside upper-left chamber (strictly below continuous Quartz Window!)
        const minCalloutY = (Number.isFinite(this.dsaWinBotY) ? (this.dsaWinBotY + 3) : (r.y + 10));

        if (dsaPinsUpAnn) {
          // Two-Stage Transfer Banner cleanly centered inside upper chamber (compact in Split View so font is never squashed)
          ctx.save();
          const trTxt = (cw || 500) < 760
            ? '▲ 兩段頂起 Transfer · Shadow Ring(高位) ＋ Wafer(傳片位) · Vac OFF'
            : '▲ 兩段式頂起 Transfer · Shadow Pins(232) 頂起 SiC Shadow Ring(高位) ＋ Lift Pins(230) 頂起 Wafer(中位) · Vac OFF';
          ctx.font = '700 7.4px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const maxTrW = Math.max(150, (r.x + r.w - xChamPx) - 12);
          const trw = Math.min(maxTrW, ctx.measureText(trTxt).width + 10);
          const trx = chamMidX - trw * 0.5;
          const tryY = minCalloutY + 1;
          ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.05;
          this.roundRect(ctx, trx, tryY, trw, 13.5, 2.2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#b45309';
          ctx.textAlign = 'center';
          ctx.fillText(trTxt, chamMidX, tryY + 7.0, trw - 6);
          ctx.restore();
        }

        if (g.hasQuartzFlowGuide && Number.isFinite(this.dsaQuartzL) && Number.isFinite(this.dsaQuartzTopY)) {
          ctx.save();
          const qTxt = 'Quartz 導流槽 (河道·示意)';
          ctx.font = '700 7.4px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const qtw = ctx.measureText(qTxt).width + 8;
          const qbx = Math.max(xChamPx + 4, Math.min(r.x + r.w - qtw - 8, this.dsaQuartzL + 4));
          const qby = dsaPinsUpAnn
            ? Math.max(minCalloutY + 17.5, Math.min(this.dsaQuartzTopY - 14.5, minCalloutY + 18.5))
            : Math.max(minCalloutY, Math.min(this.dsaQuartzTopY - 16, minCalloutY + 4));
          const qAncX = 0.5 * (this.dsaQuartzL + this.dsaQuartzR);
          const qAncY = 0.5 * (this.dsaQuartzTopY + (this.dsaQuartzBedTopY || this.dsaQuartzTopY));

          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(qbx + Math.min(18, qtw * 0.35), qby + 13);
          ctx.lineTo(qAncX, qAncY);
          ctx.stroke();

          ctx.fillStyle = 'rgba(240, 249, 255, 0.95)';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, qbx, qby, qtw, 13, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0369a1';
          ctx.textAlign = 'center';
          ctx.fillText(qTxt, qbx + qtw * 0.5, qby + 6.8);
          ctx.restore();
        }

        // Upper-right SiC Shadow Ring (226) callout cleanly balanced opposite Quartz callout in Process state
        // (hidden in Transfer mode because the amber Transfer banner sits cleanly directly above the elevated SiC Shadow Ring)
        if (!dsaPinsUpAnn && g.hasShadowRing && Number.isFinite(this.dsaShadowOutR) && Number.isFinite(this.dsaShadowTopY)) {
          ctx.save();
          const sTxt = 'SiC Shadow Ring (3mm遮緣)';
          ctx.font = '700 7.4px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const stw = ctx.measureText(sTxt).width + 8;
          const sbx = Math.min(r.x + r.w - stw - 4, Math.max(chamMidX + 8, this.dsaShadowOutR - stw + 4));
          const sby = Math.max(minCalloutY, Math.min(this.dsaShadowTopY - 16, minCalloutY + 4));
          const sAncX = 0.5 * ((this.dsaShadowBaseInR || (this.dsaShadowOutR - 10)) + this.dsaShadowOutR);
          const sAncY = this.dsaShadowTopY + 1.5;

          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(sbx + stw * 0.72, sby + 13);
          ctx.lineTo(sAncX, sAncY);
          ctx.stroke();

          ctx.fillStyle = 'rgba(241, 245, 249, 0.96)';
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, sbx, sby, stw, 13, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'center';
          ctx.fillText(sTxt, sbx + stw * 0.5, sby + 6.8);
          ctx.restore();
        }

        // Compact hardware legend tucked cleanly at lower-right (below right Gas Inlet manifold, zero overlap!)
        const dsaLegItems = [
          { label: '300mm 晶圓 (780µm)', fill: '#ef4444', stroke: '#7f1d1d' },
          { label: 'Heated Vac Chuck', fill: '#b45309', stroke: '#451a03' },
          { label: 'X-Y Stage / 腔底', fill: '#94a3b8', stroke: '#1e293b' }
        ];
        if (g.hasShadowRing) {
          dsaLegItems.push({ label: 'SiC Shadow Ring', fill: '#334155', stroke: '#0f172a' });
        }
        if (g.hasQuartzFlowGuide) {
          dsaLegItems.push({ label: 'Quartz 導流槽', fill: '#bae6fd', stroke: '#0284c7' });
        }
        const rowH = dsaLegItems.length >= 5 ? 9.6 : 10.6;
        const padV = dsaLegItems.length >= 5 ? 3.5 : 4;
        const legH = dsaLegItems.length * rowH + padV * 2;
        const availRightW = Math.max(76, (cw || 500) - (r.x + r.w) - 8);
        const legW = Math.min(100, availRightW);
        const legX = Math.min((cw || 500) - legW - 4, r.x + r.w + 4);
        const legY = Math.max(inBotY + 18, r.y + r.h - legH + 4);

        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, legX, legY, legW, legH, 2);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.font = '600 7.2px "Helvetica Neue", "Inter", sans-serif';
        for (let k = 0; k < dsaLegItems.length; k++) {
          const item = dsaLegItems[k];
          const iy = legY + padV + (k + 0.5) * rowH;
          ctx.fillStyle = item.fill;
          ctx.strokeStyle = item.stroke;
          ctx.lineWidth = 0.9;
          ctx.fillRect(legX + 4.0, iy - 2.6, 5.2, 5.2);
          ctx.strokeRect(legX + 4.0, iy - 2.6, 5.2, 5.2);
          ctx.fillStyle = '#1e293b';
          ctx.fillText(item.label, legX + 11.5, iy + 0.3);
        }

        // Chuck Vacuum Status Badge right beside Heated Vacuum Chuck over flush metallic deck
        const chuckBadgeY = this.dsaChuckMidY || (r.y + r.h * 0.72);
        ctx.save();
        ctx.font = '700 7.9px "SF Mono", "JetBrains Mono", monospace';
        const vtw = ctx.measureText(vacTxt).width + 8;
        const vbx = Math.min(r.x + r.w - vtw - 4, Math.max(xChamPx + 4, (this.dsaChuckR || (chamMidX + 70)) - vtw + 14));
        const vby = Math.min(r.y + r.h - 15, chuckBadgeY + 12);
        ctx.fillStyle = vacClamped ? 'rgba(236, 253, 245, 0.97)' : 'rgba(255, 251, 235, 0.97)';
        ctx.strokeStyle = vacClamped ? '#059669' : '#d97706';
        ctx.lineWidth = 1.05;
        this.roundRect(ctx, vbx, vby, vtw, 13.5, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = vacClamped ? '#047857' : '#b45309';
        ctx.textAlign = 'center';
        ctx.fillText(vacTxt, vbx + vtw * 0.5, vby + 7.0);
        ctx.restore();

        // Bottom architecture captions strictly BELOW bottom hardware & exhaust drop-leg (zero overlap)
        ctx.textAlign = 'center';
        const minBotY1 = (this.bottomHardwareY || (r.y + r.h + 24)) + 14;
        const botY1 = Math.min((chH || 450) - 18, minBotY1);
        const botY2 = Math.min((chH || 450) - 6, botY1 + 11.5);
        const maxCapW = Math.max(200, (r.x + r.w - xChamPx) + 28);
        ctx.fillStyle = '#0f172a';
        ctx.font = '600 8.1px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        ctx.fillText(
          'Astra™ DSA · 腔外移動式 Gantry 垂直雷射 · SiC Shadow Ring(226) ＋ 3× Shadow/Lift Pins (US7923280B2)',
          chamMidX,
          botY1,
          maxCapW
        );
        ctx.fillStyle = '#4b5563';
        ctx.font = '500 7.9px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        ctx.fillText(
          `右側進氣 → 左側 Quartz 河道導流槽 → Door-side Exhaust · 780µm 晶圓 · Chuck (${preC}°C · ${dsaPinsUpAnn ? '兩段頂起 Transfer' : `x=${scanX >= 0 ? '+' : ''}${Math.round(scanX)}mm`})`,
          chamMidX,
          botY2,
          maxCapW
        );
        ctx.restore();
        return;
      }

      // Vulcan Upper Reflector 2-Hole Micro-He Quench & MWBC inferred flow-path callout
      // Placed cleanly in the blank whitespace to the RIGHT of P1–P7 (left-aligned, strictly below top-right
      // metadata pill & above upper lid, clear of P1–P7, He supply stub/arrow, lid & narrow split edges!)
      if (isBottomHeat && g.hePorts && g.hePorts.length > 0) {
        const heSccm = Math.round(s.heQuenchSccm || 0);
        const heOn = heSccm > 0;
        const lidTop = this.upperLidTopY || (r.y - 18);
        const cwEff = cw || (r.x + r.w + (this.padR || 88));
        const waferHalfMV = (ch.waferDiaMm * 1e-3) * 0.5;
        const probesV = (global.RTPConstants && global.RTPConstants.PYROMETER_PROBES) || [];
        const thV = (s.metrics && s.metrics.thermal) || null;
        const compactPyroV = (r.w < 340);

        ctx.save();
        ctx.font = compactPyroV
          ? '600 7.4px "SF Mono", "JetBrains Mono", monospace'
          : '600 7.9px "SF Mono", "JetBrains Mono", monospace';
        let pyroRightEdge = this.physToCanvas(g.xCenter + 0.9313 * waferHalfMV, 0).cx + 18;
        if (probesV.length > 0) {
          pyroRightEdge = -Infinity;
          for (let k = 0; k < probesV.length; k++) {
            const pr = probesV[k];
            const px = this.physToCanvas(g.xCenter + pr.rFrac * waferHalfMV, 0).cx;
            const tPyro = thV && thV.T_pyroC && thV.T_pyroC[k] !== undefined
              ? Math.round(thV.T_pyroC[k])
              : null;
            const lblTxt = tPyro !== null
              ? (compactPyroV ? `${pr.id}:${tPyro}` : `${pr.id} ${tPyro}°`)
              : pr.id;
            const halfW = Math.max(3.5, ctx.measureText(lblTxt).width * 0.5);
            if (px + halfW > pyroRightEdge) pyroRightEdge = px + halfW;
          }
        }

        const gapFromP7 = compactPyroV ? 7 : 10;
        const calloutX = Math.round(pyroRightEdge + gapFromP7);
        const calloutMaxW = Math.max(48, (cwEff - 6) - calloutX);
        const compactCallout = calloutMaxW < 116;

        // Vertical placement strictly between top-right metadata pill bottom (pillY + 18 = 23) and upper lid top (lidTop >= 54)
        const minY1 = (pillY + 18) + 6.5;
        const lineGap = compactCallout ? 11.5 : 12.5;
        const y2 = Math.max(minY1 + (compactCallout ? 9.5 : 10.5), lidTop - 9.0);
        const y1 = Math.max(minY1, y2 - lineGap);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        if (g.hasMwbc) {
          const f1Px = compactCallout ? 7.4 : (heOn ? 8.2 : 8.1);
          const f2Px = compactCallout ? 7.2 : 7.9;
          ctx.fillStyle = heOn ? '#0e7490' : '#0f766e';
          ctx.font = heOn
            ? `700 ${f1Px}px "SF Mono", "JetBrains Mono", monospace`
            : `600 ${f1Px}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
          ctx.fillText(
            heOn ? `He ${heSccm} sccm · 反射板2孔` : `反射板(180) He 2孔 (待機)`,
            calloutX,
            y1,
            calloutMaxW
          );
          ctx.fillStyle = heOn ? '#0369a1' : '#0e7490';
          ctx.font = `600 ${f2Px}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
          ctx.fillText(
            '→ 間隙 → MWBC多孔(推定)',
            calloutX,
            y2,
            calloutMaxW
          );
        } else {
          const fPx = compactCallout ? 7.4 : (heOn ? 8.3 : 8.1);
          ctx.fillStyle = heOn ? '#0e7490' : '#0f766e';
          ctx.font = heOn
            ? `700 ${fPx}px "SF Mono", "JetBrains Mono", monospace`
            : `600 ${fPx}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
          const singleTxt = heOn ? `He ${heSccm} sccm (反射板2孔直出)` : `反射板(180) He 2孔 (待機·直出)`;
          if (ctx.measureText(singleTxt).width <= calloutMaxW) {
            const ySingle = Math.max(minY1 + 2.0, lidTop - 13.5);
            ctx.fillText(singleTxt, calloutX, ySingle, calloutMaxW);
          } else {
            const l1Txt = heOn ? `He ${heSccm} sccm` : `反射板(180) He 2孔`;
            const l2Txt = heOn ? `(反射板2孔直出)` : `(待機·直出)`;
            ctx.fillText(l1Txt, calloutX, y1, calloutMaxW);
            ctx.font = `600 ${Math.max(7.1, fPx - 0.2)}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
            ctx.fillText(l2Txt, calloutX, y2, calloutMaxW);
          }
        }
        ctx.restore();
      }

      // Left Slit Valve (Closed) & Ceiling Gas Insert Callouts
      const svTopY = this.physToCanvas(0, (g.jSvTop + 1) * s.dy).cy;
      const svBotY = this.physToCanvas(0, g.jSvBot * s.dy).cy;
      const svMidY = 0.5 * (svTopY + svBotY);
      const hasInsert = s.params.insertType && s.params.insertType !== 'none';
      const angStr = hasInsert && s.params.insertAngleDeg ? ` ${s.params.insertAngleDeg > 0 ? '+' : ''}${s.params.insertAngleDeg}°` : '';
      const inLabelX = Math.max(62, xChamPx - 13);
      const inLabelY0 = Math.max(30, isBottomHeat ? (svTopY - 46) : (svTopY - 40));
      ctx.textAlign = 'right';
      ctx.fillStyle = '#1d4ed8';
      ctx.font = '700 9.5px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillText(hasInsert ? `Insert ${s.params.insertHoles}孔${angStr}` : `開放狹縫`, inLabelX, inLabelY0);
      ctx.fillStyle = '#111827';
      ctx.font = '600 9.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`${s.params.carrierFlowSlm.toFixed(1)} SLM ${s.params.gasId}`, inLabelX, inLabelY0 + 11);

      // Closed Slit Valve Architecture Callout cleanly left of the SVB / 45° Bellows Cylinder
      const svType = g.slitValveType || 'vulcan_lmotion';
      const isPlug = g.slitValveDoorFace === 'plug';
      const depthMm = Math.round(g.svDeadDepthMm || 0);
      const svLeftEdge = (typeof this.svLeftMostX === 'number') ? this.svLeftMostX : (r.x - 20);
      const svLabelX = Math.max(58, svLeftEdge - 7);
      const svLabelY = svType === 'centura_45deg' ? (svMidY - 8) : svMidY;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#b91c1c';
      ctx.font = '700 9.2px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillText(svType === 'centura_45deg' ? 'Centura 45°' : 'Vulcan SVB', svLabelX, svLabelY - 10);
      ctx.fillStyle = '#334155';
      ctx.font = '600 8.5px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillText(svType === 'centura_45deg' ? '斜向閥座 (關)' : 'L-Motion (關)', svLabelX, svLabelY + 1);
      ctx.fillStyle = '#4b5563';
      ctx.font = '500 8.2px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(isPlug ? `凸台 · ${depthMm}mm` : `死區 ${depthMm}mm`, svLabelX, svLabelY + 12);

      // Left Lower Callouts:
      //   Astra DSA: already rendered above
      //   Vulcan Architecture B: Color-coded 4-layer rotating support stack legend (Uni Ring -> Support Ring -> Support Cyl -> Rotor) + Lead-Screw Lift
      //   Radiance Architecture A: Concentric Rotor Cover + Maglev Stator/Rotor
      if (g.isLaserDsa) {
        // DSA legend already rendered cleanly above
      } else if (g.isNestedBackside) {
        const lsX = Math.max(76, (this.leadScrewLeftX || (xChamPx - 40)) - 3);
        const legItems = [
          { label: 'Uni Ring', fill: '#475569', stroke: '#0f172a' },
          { label: 'Support Ring', fill: '#0d9488', stroke: '#134e4a' },
          { label: 'Support Cyl', fill: '#bae6fd', stroke: '#0369a1' },
          { label: 'Rotor (磁浮)', fill: '#b45309', stroke: '#78350f' }
        ];
        const rowH = 10.6;
        const padV = 4;
        const legH = legItems.length * rowH + padV * 2;
        const legW = Math.min(82, Math.max(70, lsX - 6));
        const legX = Math.max(4, lsX - legW - 2);
        const minLegY = svBotY + 22;
        const idealLegY = (this.leadScrewMidY || (r.y + r.h * 0.72)) - legH * 0.5;
        const maxLegY = Math.max(minLegY, r.y + r.h + 10 - legH);
        const legY = Math.max(minLegY, Math.min(maxLegY, idealLegY));

        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, legX, legY, legW, legH, 2);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.font = '600 8.0px "Helvetica Neue", "Inter", sans-serif';
        for (let k = 0; k < legItems.length; k++) {
          const item = legItems[k];
          const iy = legY + padV + (k + 0.5) * rowH;
          ctx.fillStyle = item.fill;
          ctx.strokeStyle = item.stroke;
          ctx.lineWidth = 0.9;
          ctx.fillRect(legX + 4.5, iy - 3.2, 6.4, 6.4);
          ctx.strokeRect(legX + 4.5, iy - 3.2, 6.4, 6.4);
          ctx.fillStyle = '#1e293b';
          ctx.fillText(item.label, legX + 13.5, iy + 0.3);
        }

        // Compact Lead-Screw label tucked directly beneath stepper motor
        const screwCx = this.leadScrewCenterX || (xChamPx - 28);
        const motorBot = this.leadScrewMotorBotY || (r.y + r.h + 18);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '600 7.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('螺桿升降', Math.max(24, screwCx - 4), Math.min((chH || 450) - 8, motorBot + 7));
      } else if (g.hasRadianceRotorGroove) {
        // Centura® Radiance® (v97): Clean clamped color-coded legend box matching Vulcan's publication layout (zero left clipping!)
        const legItemsRad = [
          { label: 'Rotor Cover', fill: '#64748b', stroke: '#1e293b' },
          { label: 'Support Cyl', fill: '#bae6fd', stroke: '#0369a1' },
          { label: 'Rotor (凹槽內)', fill: '#b45309', stroke: '#78350f' },
          { label: 'Stator (外部)', fill: '#fef3c7', stroke: '#b45309' }
        ];
        const rowH = 10.6;
        const padV = 4;
        const legH = legItemsRad.length * rowH + padV * 2;
        const availLeft = Math.max(70, xChamPx - 12);
        const legW = Math.min(86, Math.max(72, availLeft - 4));
        const legX = Math.max(4, xChamPx - 10 - legW);
        const minLegY = svBotY + 18;
        const idealLegY = r.y + r.h - legH + 2;
        const maxLegY = Math.max(minLegY, r.y + r.h + 14 - legH);
        const legY = Math.max(minLegY, Math.min(maxLegY, idealLegY));

        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, legX, legY, legW, legH, 2);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '600 7.9px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        for (let k = 0; k < legItemsRad.length; k++) {
          const item = legItemsRad[k];
          const iy = legY + padV + (k + 0.5) * rowH;
          ctx.fillStyle = item.fill;
          ctx.strokeStyle = item.stroke;
          ctx.lineWidth = 0.9;
          ctx.fillRect(legX + 4.5, iy - 3.2, 6.4, 6.4);
          ctx.strokeRect(legX + 4.5, iy - 3.2, 6.4, 6.4);
          ctx.fillStyle = '#1e293b';
          ctx.fillText(item.label, legX + 13.5, iy + 0.3, legW - 16);
        }
      } else {
        const rcMidY = this.physToCanvas(0, 0.5 * (g.jRcBot + g.jRcTop + 1) * s.dy).cy;
        const stTopY = this.physToCanvas(0, (g.jRotorTop + 1) * s.dy).cy;
        const stBotY = this.physToCanvas(0, g.jRotorBot * s.dy).cy;
        const rcLabelX = xChamPx - 20;
        const rcMinY = svType !== 'centura_45deg' ? (svBotY + 30) : (svBotY + 18);
        const rcLabelY = Math.max(stTopY + 5, rcMinY);
        const stLabelY = Math.max(stBotY + 2, rcLabelY + 11.5);

        ctx.save();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(rcLabelX + 2, rcLabelY - 1);
        ctx.lineTo(xChamPx - 8, rcLabelY - 1);
        ctx.lineTo(xChamPx - 1, rcMidY);
        ctx.stroke();
        ctx.restore();

        ctx.textAlign = 'right';
        ctx.fillStyle = '#1f2937';
        ctx.font = '600 8.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(`Rotor Cover`, rcLabelX, rcLabelY);
        ctx.fillStyle = '#b45309';
        ctx.font = '600 8.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(`磁浮定/轉子`, rcLabelX, stLabelY);
      }

      // Right Exhaust & PCV Callout — right-edge clamped so it NEVER clips at any pane width!
      const pcvPct = (s.metrics.pcvOpenPct || 0).toFixed(0);
      const pcvDeg = (s.metrics.pcvAngleDeg || ((s.metrics.pcvOpenPct || 0) * 0.9)).toFixed(0);
      const eTopY = this.physToCanvas(s.W, (g.jExhSideTop + 1) * s.dy).cy;
      const pcvStuckOn = !!s.metrics.pcvAlarm;
      const pcvTxt = pcvStuckOn ? `PCV 卡滯 ${pcvPct}%` : `PCV ${pcvPct}% (${pcvDeg}°)`;
      ctx.font = '600 9.0px "SF Mono", "JetBrains Mono", monospace';
      const pcvW = ctx.measureText(pcvTxt).width;
      const exLabelX = Math.max(r.x + r.w + 4, Math.min(r.x + r.w + 6, (cw || 500) - pcvW - 6));
      ctx.fillStyle = (s.metrics.pumpOverloaded || pcvStuckOn) ? '#dc2626' : '#334155';
      ctx.font = '700 9.4px "Helvetica Neue", "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(g.isNestedBackside ? `排氣 Port 166` : `排氣 Port 32`, exLabelX, eTopY - 20);
      ctx.font = '600 9.0px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = pcvStuckOn ? '#dc2626' : '#111827';
      ctx.fillText(pcvTxt, exLabelX, eTopY - 9);

      // Fault 4 O2 Micro-Leak callout near left Slit Valve O-ring when active
      const o2LeakNow = Math.round(s.params.o2LeakPpm || 0);
      if (o2LeakNow > 0) {
        const leakX = this.physToCanvas((g.iSvFlange + 1) * s.dx, 0).cx;
        ctx.save();
        ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
        ctx.beginPath();
        ctx.arc(leakX, svMidY, 8.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        this.drawFlowArrow(ctx, leakX - 3, svMidY, leakX + 11, svMidY, '#dc2626', 1.4);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#b91c1c';
        ctx.font = '700 8.5px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillText(`⚠ O₂微漏 +${o2LeakNow}ppm`, Math.max(76, svLabelX), svLabelY + 23);
        ctx.restore();
      }

      // Exhaust sink label neatly centered under exhaust drop-leg (Atm Exhaust on Vulcan vs Dry Pump on Radiance)
      ctx.textAlign = 'center';
      ctx.fillStyle = pcvStuckOn ? '#b91c1c' : '#334155';
      ctx.font = '600 8.8px "SF Mono", "JetBrains Mono", monospace';
      const pumpCx = this.exhaustDropCenterX || (r.x + r.w + 42);
      const pumpY = Math.min((chH || 450) - 9, (this.exhaustDropEndY || (r.y + r.h + 38)) + 11);
      const dispPTorr = Number.isFinite(s.metrics.actualPressureTorr) ? s.metrics.actualPressureTorr : s.params.pressureTorr;
      const pTxt = dispPTorr < 20 ? dispPTorr.toFixed(1) : Math.round(dispPTorr);
      const sinkTxt = ch.isAtmospheric ? `${pTxt}T → Exh` : `${pTxt}T → Pump`;
      ctx.fillText(sinkTxt, Math.min(cw - 30, pumpCx), pumpY);

      // Lower-Cavity Inert Gas Purge Inlet Callout (clear of bottom caption, lead screw, and P1–P7 pyrometers!)
      if (s.params.chamberId !== 'radiance_300' && s.params.chamberId !== 'vulcan_300' && g.lowerPurgePorts && g.lowerPurgePorts.length > 0) {
        const pSlm = s.lowerPurgeSlm || 0;
        const pOn = pSlm > 0.05;
        const leftPort = g.lowerPurgePorts[0];
        const portCx = this.physToCanvas((0.5 * (leftPort[0] + leftPort[1] + 1)) * s.dx, 0).cx;
        const purgeLblY = isBottomHeat
          ? (r.y + r.h + 21)
          : (g.hasRaisedReflectorPedestal ? (r.y + r.h + 29) : (r.y + r.h + 36));
        ctx.textAlign = isBottomHeat ? 'center' : 'left';
        ctx.fillStyle = pOn ? '#047857' : '#b91c1c';
        ctx.font = '700 8.3px "SF Mono", "JetBrains Mono", monospace';
        const purgeLblX = isBottomHeat ? Math.max(xChamPx + 42, portCx) : Math.max(xChamPx - 2, portCx - 2);
        ctx.fillText(
          pOn ? `↑ 下腔 Purge ${pSlm.toFixed(1)} SLM` : `下腔 Purge 0 SLM`,
          purgeLblX,
          purgeLblY
        );
      }

      // Radiance Raised Reflector Pedestal / 5 mm Reflector Plate compact label (strictly between left lift pin & center, zero overlap!)
      if (!isBottomHeat && g.hasRaisedReflectorPedestal && this.radiancePedestalRect && this.radiancePedestalRect.h >= 20) {
        const prRect = this.radiancePedestalRect;
        const leftPinPx = this.physToCanvas(g.xCenter - ((ch.liftPinPcrMm || 95) * 0.8660254) * 1e-3, 0).cx;
        const centerPx = this.physToCanvas(g.xCenter, 0).cx;
        const slotW = centerPx - leftPinPx - 10;
        const pedLblTxt = ch.id === 'radiance_300' ? '5 mm 反射腔' : (g.hasMwbc ? 'MWBC · 5mm 腔' : '5mm 反射板(335)');
        ctx.save();
        ctx.font = '700 7.5px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        const tw = ctx.measureText(pedLblTxt).width + 8;
        if (slotW >= 42) {
          const pillW = Math.min(tw, Math.max(42, slotW));
          const pillH = 11.5;
          const pillCx = 0.5 * (leftPinPx + centerPx);
          const pillXPed = Math.max(prRect.x + 4, pillCx - pillW * 0.5);
          const pillYPed = prRect.y + prRect.plateH + 2.5;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.strokeStyle = g.hasMwbc ? '#0284c7' : '#475569';
          ctx.lineWidth = 0.85;
          this.roundRect(ctx, pillXPed, pillYPed, pillW, pillH, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = g.hasMwbc ? '#0369a1' : '#1e293b';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(pedLblTxt, pillXPed + pillW * 0.5, pillYPed + pillH * 0.52, pillW - 4);
        }
        ctx.restore();
      }

      // Bottom architecture caption strictly BELOW bottom hardware (guaranteed zero overlap with lamphead/pyrometers/pump)
      if (!g.isLaserDsa) {
        // Prominent Transfer / Pins Up status badge when Lift Pins are raised (Radiance / Vulcan only)
        const lpAnn = this.getLiftPinSpec();
        if (lpAnn && lpAnn.raised) {
          const badgeTxt = s.getChamber().id === 'vulcan_300'
            ? '▼ 螺桿降下四層支撐 · Transfer · 晶圓坐落固定頂針 · 旋轉停止'
            : '▲ Lift Pins 頂起 · Transfer / Pins Up · 旋轉停止';
          ctx.save();
          ctx.font = '700 8.8px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const bw = ctx.measureText(badgeTxt).width + 14;
          const bh = 17;
          let bx;
          let by;
          if (pillX - 134 >= bw + 8) {
            bx = Math.round(134 + (pillX - 134 - bw) * 0.5);
            by = 5;
          } else {
            bx = 10;
            by = 25;
          }
          ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.25;
          this.roundRect(ctx, bx, by, bw, bh, 2.5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#b45309';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeTxt, bx + bw * 0.5, by + bh * 0.5 + 0.5);
          ctx.restore();
        }

        ctx.textAlign = 'center';
        ctx.fillStyle = '#4b5563';
        ctx.font = '500 8.6px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        const pinRLabel = Math.round(ch.liftPinPcrMm || 95);
        const botLabel = g.isNestedBackside
          ? (g.hasMwbc
            ? ((cw || 600) < 540
              ? `下燈頭(106)·四層支撐·MWBC多孔石英蓋板(孔數孔徑未揭露，示意)·He間隙→多孔(推定)`
              : `內嵌下燈頭(106) · 四層旋轉支撐 · 3×頂針(r=${pinRLabel}mm) · MWBC多孔石英蓋板(28·孔數孔徑未揭露，示意) · He經間隙→多孔(推定)`)
            : `內嵌下燈頭(106) · 四層旋轉支撐 · 3×固定石英頂針(r=${pinRLabel}mm) · 上冷卻反射板(180) He直出`)
          : (g.hasMwbc && ch.id !== 'radiance_300'
            ? `水冷蜂巢燈頭(310) · 階梯 Edge Ring/支撐筒 · 5mm 反射腔+MWBC · 3×頂針 · P1–P7`
            : (ch.id === 'radiance_300'
              ? ((cw || 600) < 560
                ? `蜂巢燈頭(310) · 腔體環形凹槽內磁浮轉子承載石英支撐筒 · 外部定子 · 5mm反射腔 · 3×頂針 · P1–P7`
                : `水冷蜂巢燈頭(310) · 腔體環形凹槽(444)內置磁浮轉子(438)承載石英支撐筒(432) · 薄壁(108)外側定子(448) · 5mm反射腔 · 3×頂針 · P1–P7`)
              : `水冷蜂巢燈頭(310) · 階梯 Edge Ring/支撐筒 · 5mm 水冷反射台座(330/335) · 3×頂針 · P1–P7`));
        const minBotY = g.isNestedBackside
          ? Math.max((this.bottomHardwareY || (r.y + r.h + 24)) + 16, (this.exhaustDropEndY || (r.y + r.h + 22)) + 23)
          : ((this.bottomHardwareY || (r.y + r.h + 38)) + 13);
        const botY = Math.min((chH || 450) - 8, minBotY);
        if (g.isNestedBackside || ch.id === 'radiance_300') {
          ctx.fillText(botLabel, (cw || 600) * 0.5, botY, Math.max(220, (cw || 600) - 16));
        } else {
          ctx.fillText(botLabel, chamMidX, botY);
        }
      }

      ctx.restore();
    }

    drawHoverProbe(ctx, cw, ch) {
      const h = this.hover;
      const probe = this.solver.probeAt(h.fx, h.fy);
      const r = this.chamberRect;
      const cx = r.x + h.fx * r.w;
      const cy = r.y + (1 - h.fy) * r.h;

      ctx.save();
      // Crosshair (crisp dark hairline)
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, r.y); ctx.lineTo(cx, r.y + r.h);
      ctx.moveTo(r.x, cy); ctx.lineTo(r.x + r.w, cy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // MATLAB-style crisp white Data Cursor box
      const lines = [
        `${probe.regionName}  (r=${probe.xMm >= 0 ? '+' : ''}${probe.xMm.toFixed(1)} mm, z=${probe.yFromWaferMm >= 0 ? '+' : ''}${probe.yFromWaferMm.toFixed(1)} mm)`,
        `|V| = ${probe.speed.toFixed(3)} m/s  (u=${probe.u.toFixed(2)}, v=${probe.v.toFixed(2)}, u_θ=${(probe.w || 0).toFixed(2)})`,
        `T = ${probe.tempC.toFixed(1)} °C   |   ΔP = ${probe.deltaPPa.toFixed(3)} Pa`,
        `O₂ = ${probe.o2Ppm < 10 ? probe.o2Ppm.toFixed(2) : Math.round(probe.o2Ppm)} ppm   |   τ = ${probe.ageSec.toFixed(2)} s`
      ];

      ctx.font = '500 10.5px "SF Mono", "JetBrains Mono", monospace';
      const boxW = 362;
      const boxH = 74;
      let bx = cx + 14;
      let by = cy - boxH - 12;
      if (bx + boxW > cw - 8) bx = cx - boxW - 14;
      if (by < 8) by = cy + 14;
      if (by + boxH > ch - 8) by = ch - boxH - 8;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      this.roundRect(ctx, bx, by, boxW, boxH, 2);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillStyle = i === 0 ? '#1d4ed8' : '#111827';
        ctx.fillText(lines[i], bx + 9, by + 7 + i * 15.5);
      }

      ctx.restore();
    }

    /**
     * Draw authentic AMAT RTP Slit Valve mechanical cross-section:
     *   - vulcan_lmotion: Standalone water-cooled Slit Valve Body (SVB) bolted to Base Ring flange,
     *     recessed lower drop pocket, VAT-style L-Motion gate plate (↑ then →), twin molded O-rings
     *   - centura_45deg: Two-Piece Slit Valve Insert (US6045620A) with machined 45° inclined seat,
     *     parallel 45° door (US5226632A), perpendicular diagonal linear shaft + accordion vacuum bellows
     *   - Optional Thermal Door Plug protruding into tunnel to shrink dead-volume pocket
     *   - Base Ring ceiling-mounted Gas Injection Cartridge 304 (US8888916B2)
     */
    drawSlitValveAssembly(ctx) {
      const s = this.solver;
      const g = s.geom;
      const r = this.chamberRect;
      const xChamPx = this.physToCanvas(g.xChamL, 0).cx;

      // Veeco LSA101®: Open Atmospheric Scanning Platform — NO Slit Valve, NO Gate Valve, NO Vacuum Port!
      if (g.isVeecoLsa) {
        this.svLeftMostX = xChamPx;
        return;
      }

      // SCREEN LA-3000-U (v102): Left 9 o'clock Gate Valve & Gate-Valve-Side Positive-Pressure Exhaust Plenum
      // Strictly aligned vertically with g.jExhSideBot .. g.jExhSideTop (above metallic Gas Ring, centered on lifted wafer & Robot blade!)
      if (g.isScreenFla) {
        const eTopY = this.physToCanvas(g.xChamL, (g.jExhSideTop + 1) * s.dy).cy;
        const eBotY = Math.max(eTopY + 18, this.physToCanvas(g.xChamL, g.jExhSideBot * s.dy).cy);
        const eMidY = 0.5 * (eTopY + eBotY);
        const dropEndY = this.flaDropEndY || (r.y + r.h + 20);
        const pcvPct = s.metrics.pcvOpenPct || 35;
        const pcvOver = !!(s.metrics.pumpOverloaded || s.metrics.pcvAlarm);

        const leftDropW = 17;
        const neckW = Math.max(12, Math.min(20, (xChamPx - r.x) * 0.34));
        const leftDropX = Math.max(66, xChamPx - neckW - leftDropW);

        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#5b21b6';
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(xChamPx, eTopY);
        ctx.lineTo(leftDropX, eTopY);
        ctx.lineTo(leftDropX, dropEndY);
        ctx.lineTo(leftDropX + leftDropW, dropEndY);
        ctx.lineTo(leftDropX + leftDropW, eBotY);
        ctx.lineTo(xChamPx, eBotY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Sealed Gate Valve plate on outer left of Gate-Valve-Side Exhaust throat + crimson O-ring dots
        const doorW = 8;
        const doorX = leftDropX - doorW;
        this.drawHatchedRect(ctx, doorX, eTopY - 3, doorW, (eBotY - eTopY) + 6, '#cbd5e1', '#64748b', '#1e293b', 4.5);
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(leftDropX - 0.8, eTopY - 1.0, 1.7, 0, Math.PI * 2);
        ctx.arc(leftDropX - 0.8, eBotY + 1.0, 1.7, 0, Math.PI * 2);
        ctx.fill();

        const vx = leftDropX + leftDropW * 0.5;
        const vy = Math.min(dropEndY - 16, Math.max(eBotY + 14, 0.5 * (eBotY + dropEndY)));
        this.drawFlowArrow(ctx, xChamPx - 3, eMidY, leftDropX + leftDropW - 2, eMidY, '#5b21b6', 1.4);
        this.drawFlowArrow(ctx, vx, eMidY + 5, vx, vy - 10, '#5b21b6', 1.35);

        const angle = (((pcvPct / 100) * 90) * Math.PI) / 180;
        const bladeR = leftDropW * 0.40;
        ctx.save();
        ctx.translate(vx, vy);
        ctx.rotate(angle);
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#7c3aed';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-bladeR, 0);
        ctx.lineTo(bladeR, 0);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        this.svLeftMostX = doorX;
        this.flaExhTopY = eTopY;
        this.flaExhBotY = eBotY;
        this.exhaustDropCenterX = vx;
        this.exhaustDropEndY = dropEndY;
        return;
      }

      // Mattson Helios® XP: Left Door-side Exhaust Plenum (9 o'clock, STEAG/AST US5965047A route) + Closed Door + ATM Throttle Damper
      if (g.isMattsonHelios) {
        const eTopY = this.physToCanvas(g.xChamL, (g.jExhSideTop + 1) * s.dy).cy;
        const eBotY = this.physToCanvas(g.xChamL, g.jExhSideBot * s.dy).cy;
        const eMidY = 0.5 * (eTopY + eBotY);
        const dropEndY = this.heliosDropEndY || (r.y + r.h + 22);
        const pcvPct = s.metrics.pcvOpenPct || 35;
        const pcvOver = !!(s.metrics.pumpOverloaded || s.metrics.pcvAlarm);

        const leftDropW = 18;
        const neckW = Math.max(13, Math.min(22, (xChamPx - r.x) * 0.36));
        const leftDropX = Math.max(64, xChamPx - neckW - leftDropW);

        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#5b21b6';
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(xChamPx, eTopY);
        ctx.lineTo(leftDropX, eTopY);
        ctx.lineTo(leftDropX, dropEndY);
        ctx.lineTo(leftDropX + leftDropW, dropEndY);
        ctx.lineTo(leftDropX + leftDropW, eBotY);
        ctx.lineTo(xChamPx, eBotY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Sealed quartz/metal door flange on outer left side
        const doorW = 8;
        const doorX = leftDropX - doorW;
        this.drawHatchedRect(ctx, doorX, eTopY - 4, doorW, (eBotY - eTopY) + 8, '#cbd5e1', '#64748b', '#1e293b', 4.5);
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(leftDropX - 0.8, eTopY - 1.5, 1.8, 0, Math.PI * 2);
        ctx.arc(leftDropX - 0.8, eBotY + 1.5, 1.8, 0, Math.PI * 2);
        ctx.fill();

        // Leftward exit arrows (upper & lower sub-channels converging) + downward exhaust arrow
        const vx = leftDropX + leftDropW * 0.5;
        const vy = Math.min(dropEndY - 18, Math.max(eBotY + 14, 0.5 * (eBotY + dropEndY)));
        this.drawFlowArrow(ctx, xChamPx - 3, eMidY - (eBotY - eTopY) * 0.22, leftDropX + leftDropW - 2, eMidY - (eBotY - eTopY) * 0.22, '#5b21b6', 1.35);
        this.drawFlowArrow(ctx, xChamPx - 3, eMidY + (eBotY - eTopY) * 0.22, leftDropX + leftDropW - 2, eMidY + (eBotY - eTopY) * 0.22, '#5b21b6', 1.35);
        this.drawFlowArrow(ctx, vx, eMidY + 6, vx, vy - 10, '#5b21b6', 1.35);

        // Animated ATM Exhaust Throttle Damper
        const angle = (((pcvPct / 100) * 90) * Math.PI) / 180;
        const bladeR = leftDropW * 0.40;
        ctx.save();
        ctx.translate(vx, vy);
        ctx.rotate(angle);
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#7c3aed';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-bladeR, 0);
        ctx.lineTo(bladeR, 0);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        this.svLeftMostX = doorX;
        this.heliosLeftExhTopY = eTopY;
        this.heliosLeftExhBotY = eBotY;
        this.exhaustDropCenterX = vx;
        this.exhaustDropEndY = dropEndY;
        return;
      }

      // Producer Pyra: Dual Slit Valves sit on the front face (out of cross-section plane);
      // left outer wall is clean & symmetric with right outer wall (no protruding gate or O-rings).
      if (g.isPyraAnneal) {
        this.svLeftMostX = xChamPx;
        return;
      }

      // Astra DSA: Left Door-side Exhaust Plenum (9 o'clock, Door side) + Differential Pressure Butterfly Valve + Closed Transfer Door
      if (g.isLaserDsa) {
        const eTopY = this.physToCanvas(g.xChamL, (g.jExhSideTop + 1) * s.dy).cy;
        const eBotY = this.physToCanvas(g.xChamL, g.jExhSideBot * s.dy).cy;
        const eMidY = 0.5 * (eTopY + eBotY);
        const dropEndY = this.dsaDropEndY || (r.y + r.h + 22);
        const pcvPct = s.metrics.pcvOpenPct || 25;
        const pcvOver = !!(s.metrics.pumpOverloaded || s.metrics.pcvAlarm);

        const leftDropW = 19;
        const neckW = Math.max(14, Math.min(24, (xChamPx - r.x) * 0.38));
        const leftDropX = Math.max(64, xChamPx - neckW - leftDropW);

        // L-shaped Door-side Exhaust plenum exiting leftward from xChamPx -> 90° downward to Differential Pressure Throttle Valve
        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#5b21b6';
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(xChamPx, eTopY);
        ctx.lineTo(leftDropX, eTopY);
        ctx.lineTo(leftDropX, dropEndY);
        ctx.lineTo(leftDropX + leftDropW, dropEndY);
        ctx.lineTo(leftDropX + leftDropW, eBotY);
        ctx.lineTo(xChamPx, eBotY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Sealed Transfer Door plate on outer left side of Door-side Exhaust flange + twin crimson O-ring dots
        const doorW = 8;
        const doorX = leftDropX - doorW;
        this.drawHatchedRect(ctx, doorX, eTopY - 4, doorW, (eBotY - eTopY) + 8, '#cbd5e1', '#64748b', '#1e293b', 4.5);
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(leftDropX - 0.8, eTopY - 1.5, 1.8, 0, Math.PI * 2);
        ctx.arc(leftDropX - 0.8, eBotY + 1.5, 1.8, 0, Math.PI * 2);
        ctx.fill();

        // Leftward exit arrow + downward drop arrow inside Door-side Exhaust duct
        const vx = leftDropX + leftDropW * 0.5;
        const vy = Math.min(dropEndY - 22, Math.max(eBotY + 22, 0.5 * (eBotY + dropEndY)));
        this.drawFlowArrow(ctx, xChamPx - 3, eMidY, leftDropX + leftDropW - 2, eMidY, '#5b21b6', 1.5);
        this.drawFlowArrow(ctx, vx, eMidY + 6, vx, vy - 12, '#5b21b6', 1.45);

        // Animated Differential Pressure Butterfly Valve inside left vertical exhaust drop-leg
        const angle = (((pcvPct / 100) * 90) * Math.PI) / 180;
        const bladeR = leftDropW * 0.42;
        ctx.save();
        ctx.translate(vx, vy);
        ctx.rotate(angle);
        ctx.strokeStyle = pcvOver ? '#dc2626' : '#7c3aed';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(-bladeR, 0);
        ctx.lineTo(bladeR, 0);
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        this.svLeftMostX = doorX;
        this.dsaLeftExhTopY = eTopY;
        this.dsaLeftExhBotY = eBotY;
        this.exhaustDropCenterX = vx;
        this.exhaustDropEndY = dropEndY;
        return;
      }

      const xFlangePx = this.physToCanvas(g.iSvFlange * s.dx, 0).cx;
      const svTopY = this.physToCanvas(0, (g.jSvTop + 1) * s.dy).cy;
      const svBotY = this.physToCanvas(0, g.jSvBot * s.dy).cy;
      const svH = Math.max(14, svBotY - svTopY);
      const insX0 = this.physToCanvas(g.iIns0 * s.dx, 0).cx;
      const insX1 = this.physToCanvas((g.iIns1 + 1) * s.dx, 0).cx;
      const insCx = 0.5 * (insX0 + insX1);
      const xPlugPx = this.physToCanvas(g.iPlugEnd * s.dx, 0).cx;
      const hasInsert = s.params.insertType && s.params.insertType !== 'none';
      const isUp = hasInsert && (s.params.insertAngleDeg || 0) > 0;
      const svType = g.slitValveType || 'vulcan_lmotion';
      const isPlug = g.slitValveDoorFace === 'plug';

      const drawCoolingDot = (cx, cy) => {
        ctx.fillStyle = '#eff6ff';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };

      if (svType === 'centura_45deg') {
        // --- CENTURA 45° DIAGONAL SLIT VALVE (AMAT US5226632A + US6045620A + US6089543A) ---
        const doorTopX = this.physToCanvas(g.iDoorTop * s.dx, 0).cx;
        const doorBotX = this.physToCanvas(g.iDoorBot * s.dx, 0).cx;
        const dxS = doorBotX - doorTopX;
        const dyS = svBotY - svTopY;
        const lenS = Math.hypot(dxS, dyS) || 1;
        const ux = dxS / lenS;   // unit tangent along 45° seat (top-left -> bottom-right)
        const uy = dyS / lenS;
        const nx = -uy;          // outward normal pointing DOWN-AND-LEFT (into Transfer Chamber)
        const ny = ux;

        // Upper & Lower machined Two-Piece Slit Valve Insert + Base Ring blocks beveled to exact 45° seat
        const topBevelX = doorTopX - ux * 12;
        const botBevelX = doorBotX + ux * 11;

        this.drawHatchedPoly(ctx, [
          [topBevelX, svTopY - 12],
          [xChamPx, svTopY - 12],
          [xChamPx, svTopY],
          [doorTopX, svTopY]
        ], '#e2e8f0', '#94a3b8', '#334155', 5);

        this.drawHatchedPoly(ctx, [
          [doorBotX, svBotY],
          [xChamPx, svBotY],
          [xChamPx, svBotY + 11],
          [botBevelX, svBotY + 11]
        ], '#e2e8f0', '#94a3b8', '#334155', 5);

        // Two-Piece Insert / Base Ring bolted interface seam + water cooling conduits
        ctx.save();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(xFlangePx, svTopY - 12); ctx.lineTo(xFlangePx, svTopY);
        ctx.moveTo(xFlangePx, svBotY); ctx.lineTo(xFlangePx, svBotY + 11);
        ctx.stroke();
        ctx.restore();
        drawCoolingDot(0.5 * (doorTopX + xFlangePx) + 1, svTopY - 6);
        drawCoolingDot(0.5 * (doorBotX + xFlangePx) + 2, svBotY + 5.5);

        // Optional Thermal Door Plug extending horizontally right from 45° door face to xPlugPx
        if (isPlug && xPlugPx > doorBotX + 2) {
          this.drawHatchedPoly(ctx, [
            [doorTopX + 0.5, svTopY + 1],
            [xPlugPx, svTopY + 1],
            [xPlugPx, svBotY - 1],
            [doorBotX + 0.5, svBotY - 1]
          ], '#cbd5e1', '#64748b', '#1e293b', 5);
        }

        // 45° Inclined Slit Valve Door (28) pressed normally onto inclined seat
        const extT = 7;
        const extB = 7;
        const doorThick = 8.5;
        const pT0x = doorTopX - ux * extT, pT0y = svTopY - uy * extT;
        const pB0x = doorBotX + ux * extB, pB0y = svBotY + uy * extB;
        const pB1x = pB0x + nx * doorThick, pB1y = pB0y + ny * doorThick;
        const pT1x = pT0x + nx * doorThick, pT1y = pT0y + ny * doorThick;

        this.drawHatchedPoly(ctx, [
          [pT0x, pT0y], [pB0x, pB0y], [pB1x, pB1y], [pT1x, pT1y]
        ], '#cbd5e1', '#64748b', '#1e293b', 4.5);

        // Twin crimson Molded-in-Place O-ring dots pressed normally against 45° seat (US6089543A)
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(doorTopX - ux * 3.5 + nx * 0.8, svTopY - uy * 3.5 + ny * 0.8, 2.2, 0, Math.PI * 2);
        ctx.arc(doorBotX + ux * 3.5 + nx * 0.8, svBotY + uy * 3.5 + ny * 0.8, 2.2, 0, Math.PI * 2);
        ctx.fill();

        // Diagonal Linear Actuator Shaft (36) + Corrugated Accordion Vacuum Bellows Sleeve (46) perpendicular to 45° seat!
        const midBackX = 0.5 * (pT1x + pB1x);
        const midBackY = 0.5 * (pT1y + pB1y);
        const shaftLen = Math.max(15, Math.min(20, (r.x - 58) * 0.42));
        const endX = midBackX + nx * shaftLen;
        const endY = midBackY + ny * shaftLen;

        // Inner shaft centerline
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(midBackX, midBackY);
        ctx.lineTo(endX, endY);
        ctx.stroke();

        // Corrugated Stainless Bellows Sleeve (zig-zag folds around diagonal shaft)
        const nFolds = 5;
        const belW = 5.5;
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.1;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          for (let f = 0; f <= nFolds * 2; f++) {
            const frac = (f / (nFolds * 2)) * 0.78 + 0.08;
            const amp = (f % 2 === 0) ? (belW * 0.52) : belW;
            const px = midBackX + nx * (shaftLen * frac) + ux * (side * amp);
            const py = midBackY + ny * (shaftLen * frac) + uy * (side * amp);
            if (f === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }

        // Compact Pneumatic Actuator Cylinder Housing (40) at end of diagonal shaft
        const cylW = 13;
        const cylH = 9;
        ctx.save();
        ctx.translate(endX, endY);
        ctx.rotate(Math.atan2(ny, nx));
        ctx.fillStyle = '#e2e8f0';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.1;
        ctx.fillRect(-2, -cylW * 0.5, cylH, cylW);
        ctx.strokeRect(-2, -cylW * 0.5, cylH, cylW);
        ctx.restore();

        // Record true leftmost hardware x so annotations never overlap the diagonal bellows/cylinder
        this.svLeftMostX = Math.min(pT1x, endX + nx * cylH - 4);

      } else {
        // --- VULCAN (VANTAGE) L-MOTION STANDALONE SLIT VALVE BODY (SVB, VAT MONOVAT / L-VAT STYLE) ---
        const svbLeft = r.x - 19;
        const dropBotY = svBotY + 13;
        this.svLeftMostX = svbLeft;

        // 1. Base Ring Wall Section (xFlangePx .. xChamPx) — holds Gas Insert Cartridge
        this.drawHatchedRect(ctx, xFlangePx, svTopY - 12, xChamPx - xFlangePx, 12, '#e2e8f0', '#94a3b8', '#334155', 5);
        this.drawHatchedRect(ctx, xFlangePx, svBotY, xChamPx - xFlangePx, 11, '#e2e8f0', '#94a3b8', '#334155', 5);

        // 2. Standalone Slit Valve Body (SVB) Modular Valve Housing bolted at xFlangePx
        // Top SVB wall (svbLeft .. xFlangePx)
        this.drawHatchedRect(ctx, svbLeft, svTopY - 13, xFlangePx - svbLeft, 13, '#dde5ef', '#94a3b8', '#1e293b', 5);
        // Bottom SVB chamber-side throat (r.x .. xFlangePx)
        this.drawHatchedRect(ctx, r.x, svBotY, xFlangePx - r.x, 11, '#dde5ef', '#94a3b8', '#1e293b', 5);

        // Recessed L-Motion Gate Drop Cavity inside SVB (clean light interior vacuum space below slot)
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(svbLeft + 4, svTopY, (r.x - svbLeft - 4), dropBotY - svTopY);
        // Left SVB outer housing wall + bottom cap + right drop-pocket wall
        this.drawHatchedRect(ctx, svbLeft, svTopY, 5, dropBotY - svTopY + 5, '#dde5ef', '#94a3b8', '#1e293b', 5);
        this.drawHatchedRect(ctx, svbLeft, dropBotY, (r.x - svbLeft) + 5, 5, '#dde5ef', '#94a3b8', '#1e293b', 5);
        this.drawHatchedRect(ctx, r.x, svBotY + 11, 5, dropBotY - (svBotY + 11), '#dde5ef', '#94a3b8', '#1e293b', 5);

        // Water-cooling conduit cross-sections inside SVB top & bottom walls + flange O-ring seal dots
        drawCoolingDot(0.5 * (r.x + xFlangePx), svTopY - 6.5);
        drawCoolingDot(0.5 * (r.x + xFlangePx), svBotY + 5.5);
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(xFlangePx, svTopY - 2.5, 1.6, 0, Math.PI * 2);
        ctx.arc(xFlangePx, svBotY + 2.5, 1.6, 0, Math.PI * 2);
        ctx.fill();

        // Optional Thermal Door Plug projecting rightward from L-Motion gate face to xPlugPx
        if (isPlug && xPlugPx > r.x + 2) {
          this.drawHatchedRect(ctx, r.x, svTopY + 1, xPlugPx - r.x, svH - 2, '#cbd5e1', '#64748b', '#1e293b', 5);
        }

        // L-Motion Gate Plate sealed normally against chamber-side SVB flange (x = r.x)
        const gateW = 8.5;
        const gateX = r.x - gateW;
        const gateY = svTopY - 5;
        const gateH = svH + 10;
        this.drawHatchedRect(ctx, gateX, gateY, gateW, gateH, '#cbd5e1', '#64748b', '#1e293b', 4.5);

        // Twin crimson Molded-in-Place Viton/FFKM O-ring dots pressed against SVB seat
        ctx.fillStyle = '#dc2626';
        ctx.beginPath();
        ctx.arc(r.x - 0.8, svTopY - 2.5, 2.2, 0, Math.PI * 2);
        ctx.arc(r.x - 0.8, svBotY + 2.5, 2.2, 0, Math.PI * 2);
        ctx.fill();

        // L-Motion vertical stem + compact actuator + crisp L-motion symbol (↑ then →) inside lower pocket
        const stemX = gateX + gateW * 0.5;
        ctx.fillStyle = '#94a3b8';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.9;
        ctx.fillRect(stemX - 1.8, gateY + gateH, 3.6, (dropBotY + 9) - (gateY + gateH));
        ctx.strokeRect(stemX - 1.8, gateY + gateH, 3.6, (dropBotY + 9) - (gateY + gateH));
        // Pneumatic actuator cylinder beneath SVB
        ctx.fillStyle = '#e2e8f0';
        ctx.strokeStyle = '#1e293b';
        ctx.fillRect(stemX - 4.5, dropBotY + 4, 9, 4.5);
        ctx.strokeRect(stemX - 4.5, dropBotY + 4, 9, 4.5);

        // Tiny crisp L-motion trajectory cue (↑ then →) in lower drop pocket
        ctx.save();
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.1;
        const lx = svbLeft + 7.5;
        const ly0 = dropBotY - 2;
        const ly1 = svBotY + 6;
        ctx.beginPath();
        ctx.moveTo(lx, ly0);
        ctx.lineTo(lx, ly1);
        ctx.lineTo(lx + 5.5, ly1);
        ctx.stroke();
        ctx.fillStyle = '#1d4ed8';
        ctx.beginPath();
        ctx.moveTo(lx + 6.5, ly1);
        ctx.lineTo(lx + 3.5, ly1 - 2);
        ctx.lineTo(lx + 3.5, ly1 + 2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // --- Gas Injection Cartridge 304 (US8888916B2) seated in Base Ring ceiling notch (or floor if upward) ---
      ctx.fillStyle = '#dbeafe';
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.2;
      if (!isUp) {
        // Flange lid (341/346) sitting atop Base Ring notch
        ctx.fillRect(insX0 - 3, svTopY - 15, (insX1 - insX0) + 6, 3.5);
        ctx.strokeRect(insX0 - 3, svTopY - 15, (insX1 - insX0) + 6, 3.5);
        // Cartridge body inside Base Ring ceiling wall
        ctx.fillRect(insX0 - 1, svTopY - 12, (insX1 - insX0) + 2, 12);
        ctx.strokeRect(insX0 - 1, svTopY - 12, (insX1 - insX0) + 2, 12);
        // Supply tube + downward injection arrow
        ctx.fillRect(insCx - 3.5, svTopY - 26, 7, 11);
        ctx.strokeRect(insCx - 3.5, svTopY - 26, 7, 11);
        this.drawFlowArrow(ctx, insCx, svTopY - 24, insCx, svTopY + 11, '#1d4ed8', 1.55);
      } else {
        ctx.fillRect(insX0 - 3, svBotY + 10.5, (insX1 - insX0) + 6, 3.5);
        ctx.strokeRect(insX0 - 3, svBotY + 10.5, (insX1 - insX0) + 6, 3.5);
        ctx.fillRect(insX0 - 1, svBotY, (insX1 - insX0) + 2, 11);
        ctx.strokeRect(insX0 - 1, svBotY, (insX1 - insX0) + 2, 11);
        ctx.fillRect(insCx - 3.5, svBotY + 14, 7, 11);
        ctx.strokeRect(insCx - 3.5, svBotY + 14, 7, 11);
        this.drawFlowArrow(ctx, insCx, svBotY + 23, insCx, svBotY - 11, '#1d4ed8', 1.55);
      }
    }

    drawHatchedPoly(ctx, pts, fillCol, hatchCol, strokeCol, step) {
      if (!pts || pts.length < 3) return;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath();
      ctx.fillStyle = fillCol;
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = hatchCol;
      ctx.lineWidth = 0.85;
      const sp = step || 6;
      const w = maxX - minX, h = maxY - minY;
      ctx.beginPath();
      for (let d = -h; d < w + h; d += sp) {
        ctx.moveTo(minX + d, minY + h);
        ctx.lineTo(minX + d + h, minY);
      }
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    drawHatchedRect(ctx, x, y, w, h, fillCol, hatchCol, strokeCol, step) {
      ctx.save();
      ctx.fillStyle = fillCol;
      ctx.fillRect(x, y, w, h);
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.strokeStyle = hatchCol;
      ctx.lineWidth = 0.85;
      const sp = step || 6;
      ctx.beginPath();
      for (let d = -h; d < w + h; d += sp) {
        ctx.moveTo(x + d, y + h);
        ctx.lineTo(x + d + h, y);
      }
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x, y, w, h);
    }

    drawFlowArrow(ctx, x1, y1, x2, y2, color, lw) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw || 1.8;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const hl = 6;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - hl * Math.cos(ang - 0.5), y2 - hl * Math.sin(ang - 0.5));
      ctx.lineTo(x2 - hl * Math.cos(ang + 0.5), y2 - hl * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    roundRect(ctx, x, y, w, h, rad) {
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    }
  }

  global.ChamberRenderer = ChamberRenderer;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
