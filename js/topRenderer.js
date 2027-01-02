/**
 * High-DPI 2D Top-Down (x-z Horizontal Plane) CFD Renderer
 * for AMAT Vantage® Vulcan® / Centura® Radiance® RTP Chambers.
 *
 * Renders:
 *   - Smoothly clipped circular CFD heatmap (Velocity, Temperature, Pressure, O2, Vorticity, Age)
 *   - RK2-advected Lagrangian swirl/cross-flow tracer particles
 *   - Subsampled horizontal velocity vectors
 *   - Marching-squares horizontal thermal isotherms
 *   - Authentic Top-Down Hardware CAD (Slit-Valve 7-Nozzle Diffuser, Rotating Wafer + Notch,
 *     SiC Edge Ring, 7 Radial Pyrometer Sensors, Side Exhaust + PCV or 360° Base-Ring Exhaust)
 *   - Interactive Hover Probe Reticle & Polar/Cartesian Tooltip
 */
(function (global) {
  'use strict';

  const CM = global.RTPColormaps;
  const TF = global.TopDownFlags;

  class TopDownRenderer {
    constructor(canvas, topSolver) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.solver = topSolver;

      this.fieldCanvas = document.createElement('canvas');
      this.fieldCanvas.width = topSolver.n;
      this.fieldCanvas.height = topSolver.n;
      this.fieldCtx = this.fieldCanvas.getContext('2d');
      this.imgData = this.fieldCtx.createImageData(topSolver.n, topSolver.n);

      this.viewMode = 'velocity';
      this.showParticles = true;
      this.showVectors = true;
      this.showStreamlines = true;
      this.showIsotherms = true;
      this.showAnnotations = true;

      // Bounding box of the circular chamber in CSS pixels
      this.circle = { cx: 200, cy: 200, rad: 150 };
      this.lsaRightPanel = null;
      this.rotPhase = 0;
      this.hover = null;
      this.scaleRange = { min: 0, max: 1, isLog: false, label: '', unit: '' };

      this.particles = [];
      this.initParticles(320);
    }

    initParticles(count) {
      this.particles = [];
      for (let i = 0; i < count; i++) {
        this.particles.push(this.createParticle(true));
      }
    }

    createParticle(randomDomain) {
      const s = this.solver;
      const rMax = s.rFluidMax - 0.5 * s.dx;
      let x = s.cx;
      let z = s.cz;

      const rnd = Math.random();
      let isHe = false;
      const heSccm = s.heQuenchSccm || 0;
      const heActive = heSccm > 0.5 && s.heNozzles && s.heNozzles.length > 0;
      const heProb = heActive ? (0.06 + 0.09 * Math.min(1, heSccm / 500)) : 0;
      if (s.isVeecoLsa) {
        // Veeco LSA101®: Open Atmospheric Ambient (~760 Torr) rectangular scanning platform
        const halfSpan = Math.max(0.05, s.R - 1.5 * s.dx);
        if (randomDomain || rnd < 0.45) {
          x = s.cx + (Math.random() * 2 - 1) * halfSpan;
          z = s.cz + (Math.random() * 2 - 1) * halfSpan;
        } else {
          // Mild ambient entrainment along open perimeter edges
          const edge = Math.floor(Math.random() * 4);
          if (edge === 0) { x = s.cx - halfSpan; z = s.cz + (Math.random() * 2 - 1) * halfSpan; }
          else if (edge === 1) { x = s.cx + halfSpan; z = s.cz + (Math.random() * 2 - 1) * halfSpan; }
          else if (edge === 2) { x = s.cx + (Math.random() * 2 - 1) * halfSpan; z = s.cz - halfSpan; }
          else { x = s.cx + (Math.random() * 2 - 1) * halfSpan; z = s.cz + halfSpan; }
        }
      } else if (s.isScreenFla) {
        // SCREEN LA-3000-U (v102): 360° Annular Gas Ring fed at 10 o'clock (+150° phys) & diagonal 4 o'clock (-30° phys)
        if (randomDomain || rnd < 0.16) {
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * rMax;
          x = s.cx + rad * Math.cos(ang);
          z = s.cz + rad * Math.sin(ang);
        } else if (rnd < 0.56) {
          // Mild concentration around 10 o'clock (+5π/6) & diagonal 4 o'clock (-π/6) Gas Ring entry zones
          const baseAng = Math.random() < 0.5 ? ((5.0 * Math.PI) / 6.0) : (-Math.PI / 6.0);
          const ang = baseAng + (Math.random() * 2 - 1) * 0.55;
          const rad = rMax - (0.4 + Math.random() * 1.4) * s.dx;
          x = s.cx + rad * Math.cos(ang);
          z = s.cz + rad * Math.sin(ang);
        } else {
          const ang = Math.random() * Math.PI * 2;
          const rad = rMax - (0.4 + Math.random() * 1.4) * s.dx;
          x = s.cx + rad * Math.cos(ang);
          z = s.cz + rad * Math.sin(ang);
        }
      } else if (s.isMattsonHelios) {
        // Mattson Helios® XP (WO2009109896A1 Fig. 2/3): Square/rectangular quartz cavity —
        // Right vertical multi-zone porous side inlet plate (82%) + Porous Liner Plate central array (18%) -> Left Door-side exhaust
        const halfW = Math.max(0.05, (s.heliosHalfW || rMax) - 0.8 * s.dx);
        const halfH = Math.max(0.05, (s.heliosHalfH || rMax) - 0.8 * s.dx);
        const cornerR = s.heliosCornerRad || 0;
        if (randomDomain || rnd < 0.16) {
          let picked = false;
          for (let tries = 0; tries < 8; tries++) {
            const rx = (Math.random() * 2 - 1) * halfW;
            const rz = (Math.random() * 2 - 1) * halfH;
            const qx = Math.abs(rx) - (halfW - cornerR);
            const qz = Math.abs(rz) - (halfH - cornerR);
            if (qx <= 0 || qz <= 0 || Math.hypot(qx, qz) <= cornerR) {
              x = s.cx + rx;
              z = s.cz + rz;
              picked = true;
              break;
            }
          }
          if (!picked) {
            x = s.cx + (Math.random() * 2 - 1) * Math.max(0.02, halfW - cornerR);
            z = s.cz + (Math.random() * 2 - 1) * Math.max(0.02, halfH - cornerR);
          }
        } else if (rnd < 0.31) {
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * Math.min(halfW, s.RlinerPorous || 0.146);
          x = s.cx + rad * Math.cos(ang);
          z = s.cz + rad * Math.sin(ang);
        } else {
          const inHalfZ = Math.min(halfH - cornerR, s.heliosInletHalfZ || (halfH * 0.84));
          x = s.cx + halfW - 0.4 * s.dx;
          z = s.cz + (Math.random() * 2 - 1) * inHalfZ;
        }
      } else if (s.isPyraAnneal) {
        // Producer Pyra Twin Site: spawn 50%/50% across Site A & Site B Matte Showerhead disks (draining to each site's Heater Inner-Bottom Exhaust)
        const siteSpawn = (s.twinSites && s.twinSites.A && s.twinSites.B)
          ? (Math.random() < 0.5 ? s.twinSites.A : s.twinSites.B)
          : { cx: s.cx, cz: s.cz };
        const ang = Math.random() * Math.PI * 2;
        const rSpawnMax = randomDomain ? rMax : Math.min(rMax, s.Rshowerhead || 0.158);
        const rad = Math.sqrt(Math.random()) * rSpawnMax;
        x = siteSpawn.cx + rad * Math.cos(ang);
        z = siteSpawn.cz + rad * Math.sin(ang);
      } else if (s.isLaserDsa) {
        if (randomDomain || rnd < 0.16) {
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * rMax;
          x = s.cx + rad * Math.cos(ang);
          z = s.cz + rad * Math.sin(ang);
        } else {
          // Main Process Gas Inlet along Right 3 o'clock arc (opposite Door), flowing right-to-left (no top Window Purge)
          const inHalfRad = (s.dsaInletArcDeg || 26) * (Math.PI / 180);
          const ang = (Math.random() * 2 - 1) * inHalfRad;
          const rad = rMax - 0.5 * s.dx;
          x = s.cx + rad * Math.cos(ang);
          z = s.cz + rad * Math.sin(ang);
        }
      } else if (randomDomain || rnd < 0.18) {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * rMax;
        x = s.cx + rad * Math.cos(ang);
        z = s.cz + rad * Math.sin(ang);
      } else if (heActive && rnd < (0.18 + heProb)) {
        const nz = s.heNozzles[Math.floor(Math.random() * s.heNozzles.length)];
        x = nz.x + (Math.random() - 0.5) * s.dx * 1.1;
        z = nz.z + (Math.random() - 0.5) * s.dx * 1.1;
        isHe = true;
      } else if (rnd < 0.28) {
        // Seed tracer particles inside active fluid portion of closed Slit Valve pocket (respects Door Plug)
        const xLeft = s.xSvFluidLeft || s.xSvDoor;
        x = xLeft + 0.5 * s.dx + Math.random() * Math.max(s.dx, (s.cx - s.R) - xLeft + 0.012);
        z = s.cz + (Math.random() * 2 - 1) * (s.svHalfW - 0.5 * s.dx);
      } else if (s.insertOrifices && s.insertOrifices.length > 0) {
        // Spawn tracer particles directly out of the discrete Gas Insert orifices (weighted by 1D manifold ratio!)
        let totW = 0;
        for (const h of s.insertOrifices) totW += h.areaWeight;
        let pick = Math.random() * totW;
        let chosen = s.insertOrifices[0];
        for (const h of s.insertOrifices) {
          pick -= h.areaWeight;
          if (pick <= 0) { chosen = h; break; }
        }
        x = chosen.x + 0.35 * s.dx;
        z = chosen.z + (Math.random() - 0.5) * s.dx * 0.5;
      } else {
        x = s.cx - s.R + 0.8 * s.dx;
        z = s.cz + (Math.random() * 2 - 1) * s.R * 0.45;
      }

      return {
        x, z,
        px: x, pz: z,
        isHe,
        age: 0,
        maxAge: 2.0 + Math.random() * 2.8
      };
    }

    updateParticles(visualDt, physDt) {
      const s = this.solver;
      const refSpeed = Math.max(0.08, s.metrics.maxSpeed || 0.2);
      const advectDt = (s.D / (2.3 * refSpeed)) * visualDt;

      for (let k = 0; k < this.particles.length; k++) {
        const pt = this.particles[k];
        pt.px = pt.x;
        pt.pz = pt.z;

        const u0 = s.sampleU(pt.x, pt.z);
        const v0 = s.sampleV(pt.x, pt.z);
        const xm = pt.x + 0.5 * advectDt * u0;
        const zm = pt.z + 0.5 * advectDt * v0;
        const um = s.sampleU(xm, zm);
        const vm = s.sampleV(xm, zm);

        pt.x += advectDt * um;
        pt.z += advectDt * vm;
        const localSp = Math.hypot(um, vm);
        const ageMult = localSp < 0.02 * refSpeed ? 3.2 : (localSp < 0.06 * refSpeed ? 1.6 : 1.0);
        pt.age += visualDt * ageMult;

        const ci = Math.floor(pt.x / s.dx);
        const cj = Math.floor(pt.z / s.dx);
        const inDomain = ci >= 0 && ci < s.n && cj >= 0 && cj < s.n;
        const inFluid = inDomain && s.cellType[s.idx(ci, cj)] === TF.TOP_FLUID;
        if (!inFluid || pt.age > pt.maxAge) {
          this.particles[k] = this.createParticle(false);
        }
      }

      // CCW visual rotation matching solver Couette swirl (-omega*z, +omega*x) on unified physical time
      // Frozen when Lift Pins or Mattson Helios Ring-Tilt are raised (Transfer state)
      const chRot = typeof s.getChamber === 'function' ? s.getChamber() : null;
      const pinsRaised = !!(s.liftPinsRaised || s.ringTiltRaised || (chRot && (chRot.hasLiftPins || chRot.hasRingTilt) && chRot.chamberArch !== 'laser_dsa' && s.params && s.params.liftPinsRaised));
      if (!pinsRaised) {
        const rotDt = physDt !== undefined ? physDt : visualDt;
        this.rotPhase = (this.rotPhase + (s.params.rpm / 60) * rotDt * 2 * Math.PI) % (2 * Math.PI);
      }
    }

    /**
     * Defensive Lift Pins geometry & state resolver for Top-Down (x-z) rendering.
     * Returns null for Astra DSA or when chamber/circle dimensions are unavailable.
     */
    getTopLiftPinSpec() {
      const s = this.solver;
      const c = this.circle;
      if (!s || !c || !Number.isFinite(c.rad) || c.rad <= 10 || !Number.isFinite(s.R) || s.R <= 0) return null;
      const ch = typeof s.getChamber === 'function' ? s.getChamber() : null;
      if (!ch || !ch.hasLiftPins || ch.chamberArch === 'laser_dsa' || s.isLaserDsa) return null;

      const waferHalfMm = (Number.isFinite(ch.waferDiaMm) ? ch.waferDiaMm : 300) * 0.5;
      const rawPcrMm = Number.isFinite(ch.liftPinPcrMm) ? ch.liftPinPcrMm : 95.0;
      const pcrMm = Math.max(10, Math.min(waferHalfMm - 8, rawPcrMm));
      const pinRadPx = c.rad * ((pcrMm * 1e-3) / s.R);
      if (!Number.isFinite(pinRadPx) || pinRadPx <= 2) return null;

      const rawAngles = Array.isArray(ch.liftPinAnglesDeg) && ch.liftPinAnglesDeg.length > 0
        ? ch.liftPinAnglesDeg
        : [90, 210, 330];
      const raised = !!(s.params && s.params.liftPinsRaised);
      const pins = [];
      let pinGroups = null;
      if (s.isPyraAnneal && s.twinSites && s.twinSites.A && s.twinSites.B) {
        pinGroups = [];
        for (const site of [s.twinSites.A, s.twinSites.B]) {
          const pSite = this.physToCanvas(site.cx, site.cz);
          const grpPins = [];
          for (let k = 0; k < rawAngles.length; k++) {
            const deg = Number(rawAngles[k]);
            if (!Number.isFinite(deg)) continue;
            const rad = (deg * Math.PI) / 180;
            const x = pSite.cx + Math.cos(rad) * pinRadPx;
            const y = pSite.cy - Math.sin(rad) * pinRadPx;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            const pObj = { index: k, siteId: site.id, deg, x, y };
            grpPins.push(pObj);
            pins.push(pObj);
          }
          if (grpPins.length > 0) pinGroups.push({ siteId: site.id, cx: pSite.cx, cy: pSite.cy, pins: grpPins });
        }
      } else {
        for (let k = 0; k < rawAngles.length; k++) {
          const deg = Number(rawAngles[k]);
          if (!Number.isFinite(deg)) continue;
          const rad = (deg * Math.PI) / 180;
          const x = c.cx + Math.cos(rad) * pinRadPx;
          const y = c.cy - Math.sin(rad) * pinRadPx;
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          pins.push({ index: k, deg, x, y });
        }
      }
      if (pins.length === 0) return null;

      return {
        supported: true,
        raised,
        isNested: ch.chamberArch === 'nested_backside',
        pcrMm,
        pinRadPx,
        pins,
        pinGroups
      };
    }

    physToCanvas(x, z) {
      const c = this.circle;
      const s = this.solver;
      const pxPerM = c.rad / s.R;
      return {
        cx: c.cx + (x - s.cx) * pxPerM,
        cy: c.cy - (z - s.cz) * pxPerM
      };
    }

    canvasToNorm(px, py) {
      const c = this.circle;
      const s = this.solver;
      const pxPerM = c.rad / s.R;
      const x = s.cx + (px - c.cx) / pxPerM;
      const z = s.cz - (py - c.cy) / pxPerM;
      const fx = x / s.Ldom;
      const fz = z / s.Ldom;
      if (fx < 0 || fx > 1 || fz < 0 || fz > 1) return null;
      const ci = Math.min(s.n - 1, Math.max(0, Math.floor(fx * s.n)));
      const cj = Math.min(s.n - 1, Math.max(0, Math.floor(fz * s.n)));
      if (s.cellType[s.idx(ci, cj)] !== TF.TOP_FLUID) return null;
      return { fx, fz };
    }

    renderFieldBuffer() {
      const s = this.solver;
      const m = s.metrics;
      const n = s.n;
      const data = this.imgData.data;
      const mode = this.viewMode;
      const lut = (CM.MAPS[mode] || CM.MAPS.velocity).lut;

      let minVal = 0;
      let maxVal = 1;
      let isLog = false;

      if (mode === 'velocity') {
        minVal = 0;
        maxVal = Math.max(0.06, m.maxSpeed * 0.92);
      } else if (mode === 'temperature') {
        minVal = Math.max(20, s.params.windowTempC - 10);
        if (s.isVeecoLsa) {
          const lsa = s.lsaThermalModel ? s.lsaThermalModel.getState() : null;
          minVal = 20;
          const peakC = lsa ? lsa.T_peak_surface : 1300;
          const chuckC = lsa ? lsa.T_chuck : 400;
          const topT = 0.58 * (chuckC + 0.72 * Math.max(120, peakC - chuckC)) + 0.42 * 25.0;
          maxVal = Math.max(minVal + 80, topT);
        } else if (s.isScreenFla) {
          const fla = s.flaThermalModel ? s.flaThermalModel.getState() : null;
          const peakC = fla ? Math.max(fla.T_peak_surface, fla.currentSurfaceTempC) : 1150;
          const preC = fla ? fla.T_preheat : 450;
          const topT = 0.58 * (preC + 0.85 * Math.max(80, peakC - preC)) + 0.42 * s.params.windowTempC;
          maxVal = Math.max(minVal + 60, topT);
        } else if (s.isMattsonHelios) {
          const hel = s.heliosThermalModel ? s.heliosThermalModel.getState() : null;
          const helMean = hel && Number.isFinite(hel.waferMeanTempC) ? hel.waferMeanTempC : s.params.waferTempC;
          const topT = 0.60 * helMean + 0.40 * s.params.windowTempC;
          maxVal = Math.max(minVal + 50, topT);
        } else if (s.isPyraAnneal) {
          const py = s.pyraThermalModel ? s.pyraThermalModel.getState() : null;
          const pyMean = py && Number.isFinite(py.waferMeanTempC) ? py.waferMeanTempC : s.params.waferTempC;
          const topT = 0.62 * pyMean + 0.38 * s.params.windowTempC;
          maxVal = Math.max(minVal + 50, topT);
        } else if (s.isLaserDsa && s.dsaThermalModel) {
          const dsa = s.dsaThermalModel.getState();
          const topT = 0.56 * (dsa.preheatTempC + 0.85 * dsa.jumpTempC) + 0.44 * s.params.windowTempC;
          maxVal = Math.max(minVal + 80, topT);
        } else {
          // Mid-plane gas temp spans from inlet/window up to ~0.60*Tw + 0.40*Twin
          const topT = 0.58 * s.params.waferTempC + 0.42 * s.params.windowTempC;
          maxVal = Math.max(minVal + 50, topT);
        }
      } else if (mode === 'pressure') {
        const span = Math.max(0.01, Math.max(Math.abs(m.minPPa), Math.abs(m.maxPPa)));
        minVal = -span;
        maxVal = span;
      } else if (mode === 'o2') {
        minVal = -1.0;
        const topPpm = Math.max(100, s.params.o2SetPpm, m.o2MaxPpm || 100);
        maxVal = Math.max(2.0, Math.log10(topPpm * 1.1));
        isLog = true;
      } else if (mode === 'vorticity') {
        const span = Math.max(3.0, m.maxVort * 0.65);
        minVal = -span;
        maxVal = span;
      } else if (mode === 'stagnation') {
        minVal = 0;
        maxVal = Math.max(0.12, Math.min(60, m.maxAge * 0.92));
      }

      const invSpan = 1 / Math.max(1e-9, maxVal - minVal);
      const rho = s.gasProps.rho;

      for (let j = 0; j < n; j++) {
        const canvasRow = n - 1 - j;
        for (let i = 0; i < n; i++) {
          const id = s.idx(i, j);
          const pIdx = (canvasRow * n + i) * 4;

          if (s.cellType[id] !== TF.TOP_FLUID) {
            data[pIdx + 0] = 241;
            data[pIdx + 1] = 245;
            data[pIdx + 2] = 249;
            data[pIdx + 3] = 255;
            continue;
          }

          let val = 0;
          if (mode === 'velocity') val = s.speed[id];
          else if (mode === 'temperature') val = s.T[id] - 273.15;
          else if (mode === 'pressure') val = s.p[id] * rho;
          else if (mode === 'o2') val = Math.log10(Math.max(0.1, s.O2[id]));
          else if (mode === 'vorticity') val = s.vort[id];
          else if (mode === 'stagnation') val = s.age[id];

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
     * Producer® Pyra® (v92): Trace a dual-circular-cavity outline joining Site A (left circle)
     * and Site B (right circle) across the narrow central Inter-Site Passage (half-height `halfH` in pixels).
     * Used for both CFD clip path and chamber housing walls.
     */
    tracePyraDualCavityPath(ctx, pA, pB, rad, halfH) {
      const dxHalf = Math.max(1, (pB.cx - pA.cx) * 0.5);
      const clampedHalfH = Math.max(4, Math.min(rad * 0.88, halfH));
      let alpha = Math.asin(clampedHalfH / rad);
      if (rad * Math.cos(alpha) > dxHalf * 0.96) {
        const cosMax = Math.max(0.05, Math.min(0.99, (dxHalf * 0.96) / rad));
        alpha = Math.acos(cosMax);
      }
      const bridgeX = rad * Math.cos(alpha);
      const bridgeH = rad * Math.sin(alpha);
      ctx.beginPath();
      ctx.arc(pA.cx, pA.cy, rad, alpha, Math.PI * 2 - alpha, false);
      ctx.lineTo(pB.cx - bridgeX, pB.cy - bridgeH);
      ctx.arc(pB.cx, pB.cy, rad, Math.PI + alpha, Math.PI * 3 - alpha, false);
      ctx.closePath();
    }

    render() {
      const canvas = this.canvas;
      const ctx = this.ctx;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const cw = Math.max(180, Math.round(rect.width));
      const ch = Math.max(180, Math.round(rect.height));

      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Pure-white publication backdrop
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);

      // Subtle architectural drafting graph grid
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.042)';
      ctx.lineWidth = 1;
      for (let x = 0; x < cw; x += 28) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ch); ctx.stroke();
      }
      for (let y = 0; y < ch; y += 28) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y); ctx.stroke();
      }

      // Compute balanced circle geometry inside 50/50 split pane (guaranteed clearance for Top View header & bottom caption)
      const isPyraTwinTop = !!(this.solver && this.solver.isPyraAnneal && this.solver.twinSites);
      this.lsaRightPanel = null;
      if (isPyraTwinTop) {
        const padL = 16;
        const padR = 16;
        const padT = 76;
        const padB = 48;
        const availW = Math.max(120, cw - padL - padR);
        const availH = Math.max(80, ch - padT - padB);
        const pitchRatio = (this.solver.twinSites.pitch || 0.508) / Math.max(0.05, this.solver.R);
        const totalWRatio = pitchRatio + 2.22;
        const siteRad = Math.max(30, Math.min(availW / totalWRatio, availH / 2.20));
        this.circle = {
          cx: Math.round(padL + availW * 0.5),
          cy: Math.round(padT + availH * 0.5),
          rad: Math.round(siteRad)
        };
      } else if (this.solver && this.solver.isVeecoLsa) {
        const padT = 42;
        const padB = 46;
        const availH = Math.max(120, ch - padT - padB);
        if (cw >= 460) {
          const rad = Math.max(56, Math.min(availH * 0.5, (cw - 36 - 24) * 0.245));
          const leftW = rad * 2;
          const leftH = rad * 2;
          const colGap = Math.max(18, Math.min(34, cw * 0.028));
          const rightW = Math.min(Math.max(leftW * 1.18, 230), cw - 28 - colGap - leftW);
          const startX = Math.round((cw - (leftW + colGap + rightW)) * 0.5);
          this.circle = {
            cx: Math.round(startX + rad),
            cy: Math.round(padT + availH * 0.5),
            rad: Math.round(rad)
          };
          this.lsaRightPanel = {
            x: Math.round(startX + leftW + colGap),
            y: Math.round(padT + availH * 0.5 - rad),
            w: Math.round(rightW),
            h: Math.round(leftH)
          };
        } else {
          const padL = Math.max(24, Math.min(48, cw * 0.09));
          const padR = padL;
          const rad = Math.max(56, Math.min((cw - padL - padR) * 0.5, availH * 0.5));
          this.circle = {
            cx: Math.round(padL + (cw - padL - padR) * 0.5),
            cy: Math.round(padT + availH * 0.5),
            rad: Math.round(rad)
          };
          this.lsaRightPanel = null;
        }
      } else {
        const isHeliosPad = !!(this.solver && this.solver.isMattsonHelios);
        const isDsaPad = !!(this.solver && (this.solver.isLaserDsa || this.solver.isPyraAnneal || this.solver.isMattsonHelios || this.solver.isScreenFla));
        const padL = isHeliosPad ? Math.max(92, Math.min(116, cw * 0.215))
          : (isDsaPad ? Math.max(82, Math.min(108, cw * 0.20)) : Math.max(92, Math.min(126, cw * 0.215)));
        const padR = isHeliosPad ? Math.max(92, Math.min(116, cw * 0.215))
          : (isDsaPad ? Math.max(82, Math.min(108, cw * 0.20)) : Math.max(52, Math.min(72, cw * 0.13)));
        const padT = isHeliosPad ? 36 : (this.solver && this.solver.isScreenFla ? 48 : 32);
        const padB = isHeliosPad ? 48 : (this.solver && this.solver.isScreenFla ? 46 : 34);
        const maxRadX = (cw - padL - padR) * 0.5;
        const maxRadY = (ch - padT - padB) * 0.5;
        const rad = Math.max(56, Math.min(maxRadX, maxRadY));

        this.circle = {
          cx: Math.round(padL + (cw - padL - padR) * 0.5),
          cy: Math.round(padT + (ch - padT - padB) * 0.5),
          rad: Math.round(rad)
        };
      }

      const c = this.circle;
      const s = this.solver;
      const pxPerM = c.rad / s.R;
      const fluidClipRad = c.rad * (s.rFluidMax / s.R);
      const svFluidLeftPx = this.physToCanvas(s.xSvFluidLeft || s.xSvDoor, s.cz).cx;
      const svHalfPx = s.svHalfW * pxPerM;

      // 1. Draw External Chamber Ring, Closed Slit Valve Tunnel Walls & Gas Insert Manifold Bar
      this.drawExternalManifolds(ctx);

      // 2. Render & Clip CFD Field Heatmap inside circular chamber (+ Slit Valve fluid recess on Vulcan / Radiance ONLY)
      this.renderFieldBuffer();
      ctx.save();
      ctx.beginPath();
      if (s.isVeecoLsa) {
        // Open Atmospheric Rectangular Scanning Platform (NO circular sealed chamber wall!)
        ctx.rect(c.cx - c.rad, c.cy - c.rad, c.rad * 2, c.rad * 2);
      } else if (s.isMattsonHelios) {
        // Mattson Helios® XP (WO2009109896A1 Fig. 2 & Fig. 3): Square / rectangular transparent quartz cavity
        const hHalfW = c.rad * ((s.heliosHalfW || s.rFluidMax) / s.R);
        const hHalfH = c.rad * ((s.heliosHalfH || s.rFluidMax) / s.R);
        const hCorner = c.rad * ((s.heliosCornerRad || 0.08 * s.R) / s.R);
        this.roundRect(ctx, c.cx - hHalfW, c.cy - hHalfH, hHalfW * 2, hHalfH * 2, hCorner);
      } else if (isPyraTwinTop) {
        // v92: Two distinct circular cavities (Site A & Site B) connected by a narrow central Inter-Site Passage
        const ts = s.twinSites;
        const pA = this.physToCanvas(ts.A.cx, ts.A.cz);
        const pB = this.physToCanvas(ts.B.cx, ts.B.cz);
        const bridgeHalfM = (ts.centerBridge && Number.isFinite(ts.centerBridge.halfZ))
          ? ts.centerBridge.halfZ
          : (s.rFluidMax || s.R) * 0.18;
        this.tracePyraDualCavityPath(ctx, pA, pB, fluidClipRad, bridgeHalfM * pxPerM);
      } else {
        ctx.arc(c.cx, c.cy, fluidClipRad, 0, Math.PI * 2);
        if (!s.isLaserDsa && !s.isPyraAnneal && !s.isMattsonHelios && !s.isScreenFla) {
          ctx.rect(svFluidLeftPx, c.cy - svHalfPx, c.cx - svFluidLeftPx, svHalfPx * 2);
        }
      }
      ctx.clip();

      const imgTopLeft = this.physToCanvas(0, s.Ldom);
      const imgSizePx = s.Ldom * pxPerM;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.fieldCanvas, imgTopLeft.cx, imgTopLeft.cy, imgSizePx, imgSizePx);

      // 3. Optional Isotherms inside chamber + Slit Valve pocket
      if (this.showIsotherms) {
        this.drawIsotherms(ctx);
      }

      // 4. Optional Unit-Normalized Vortex Streamlines (reveals Slit Valve corner eddies & wafer swirl)
      if (this.showStreamlines) {
        this.drawStreamlines(ctx);
      }

      // 5. Optional Adaptive Log-Scaled Velocity Vectors & Vortex Core Markers
      if (this.showVectors) {
        this.drawVectors(ctx);
      }

      // 6. Optional Tracer Particles
      if (this.showParticles) {
        this.drawParticles(ctx);
      }

      ctx.restore();

      // 6. Draw Concentric Hardware Overlays (Wafer, Edge Ring, Rotating Notch, Pyrometers, Inlet/Exhaust Arcs)
      this.drawInternalOverlays(ctx);

      // 6b. Veeco LSA101® (v89): Independent Right-Column 79-Scan Line-Arc-Line Trajectory Panel (US8314360B2)
      if (s.isVeecoLsa && this.lsaRightPanel) {
        this.drawLsaArcScanPanel(ctx);
      }

      // 7. Annotations & Title Badge
      if (this.showAnnotations) {
        this.drawAnnotations(ctx, cw, ch);
      }

      // 8. Hover Probe
      if (this.hover) {
        this.drawHoverProbe(ctx, cw, ch);
      }

      ctx.restore();
    }

    drawExternalManifolds(ctx) {
      const c = this.circle;
      const s = this.solver;
      const outerR = c.rad + 7;
      const pxPerM = c.rad / s.R;

      // VEECO LSA101® (v80): Open Atmospheric XY Scanning Platform (NO sealed wall, NO granite base, NO ducts, NO N2 curtain)
      if (s.isVeecoLsa) {
        const platL = c.cx - c.rad;
        const platT = c.cy - c.rad;
        const platW = c.rad * 2;
        const platH = c.rad * 2;

        // Inner open-ambient air field backdrop
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(platL, platT, platW, platH);

        // Clean dashed Open ATM Boundary framing the atmospheric scanning domain (~760 Torr)
        ctx.save();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(platL - 5, platT - 5, platW + 10, platH + 10);
        ctx.setLineDash([]);
        ctx.restore();

        this.insertBox = { x: platL - 28, y: c.cy - 40, w: 20, h: 80, svDoorPx: platL, svHalfPx: 40 };
        this.lsaPlatRect = { x: platL, y: platT, w: platW, h: platH };
        return;
      }

      // SCREEN LA-3000-U (v102 — fab-verified clock positions):
      //   - 9 o'clock (180°): Gate Valve + Gate-Valve-Side ATM Exhaust
      //   - 10 o'clock (-150° canvas) & Diagonal 4 o'clock (+30° canvas, 180° opposite): TWO Gas Entry Pipes into Annular Gas Ring!
      //   - 12 o'clock (-90° canvas, Top): Single-Side Lift Arm external actuator housing!
      if (s.isScreenFla) {
        const exArcDeg = s.exhaustArcDeg || 26;
        const exhHalfH = Math.max(14, c.rad * Math.sin((exArcDeg * Math.PI) / 180));
        const ductW = 25;
        const gateW = 8;
        const isArmUpTop = !!(s.liftArmRaised || (s.params && s.params.liftPinsRaised));

        // 1. Left 9 o'clock Gate-Valve-Side ATM Exhaust Duct + Sealed Gate Valve Flange
        const exhX = c.cx - outerR - ductW + 4;
        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = '#5b21b6';
        ctx.lineWidth = 1.4;
        ctx.fillRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        ctx.strokeRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        this.drawFlowArrow(ctx, c.cx - outerR - 1, c.cy, exhX + 5, c.cy, '#5b21b6', 1.45);

        const gateX = exhX - gateW;
        this.drawHatchedRect(ctx, gateX, c.cy - exhHalfH - 4, gateW, exhHalfH * 2 + 8, '#cbd5e1', 'rgba(30, 41, 59, 0.28)', '#1e293b', 4.5);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(exhX - 0.8, c.cy - exhHalfH - 1);
        ctx.lineTo(exhX - 0.8, c.cy + exhHalfH + 1);
        ctx.stroke();

        // 2. TWO Flush Chamber-Wall Gas Inlet Ports at 10 o'clock (-150° canvas) & diagonal 4 o'clock (+30° canvas)
        //    NO protruding external pipes! Just flush wall port coordinates; the flush ports & direct-blow arrows
        //    targeting the Gas Ring outside Bump Plate are drawn crisply above the chamber wall ring in drawChamberOverlay!
        const ang10Canvas = (-150.0 * Math.PI) / 180.0; // 10 o'clock (upper-left)
        const ang4Canvas = (30.0 * Math.PI) / 180.0;    // 4 o'clock (lower-right, diagonal 180°)
        const tip10 = {
          tipX: c.cx + Math.cos(ang10Canvas) * (outerR + 4),
          tipY: c.cy + Math.sin(ang10Canvas) * (outerR + 4)
        };
        const tip4 = {
          tipX: c.cx + Math.cos(ang4Canvas) * (outerR + 4),
          tipY: c.cy + Math.sin(ang4Canvas) * (outerR + 4)
        };

        // 3. 12 o'clock (Top, -90° canvas) Lift Arm Drive Base (13, US20230047855A1 FIG. 5) with twin pivot hinges!
        const actW = 24;
        const actH = 13;
        const actX = c.cx - actW * 0.5;
        const actY = c.cy - outerR - actH + 2;
        ctx.fillStyle = isArmUpTop ? '#fef3c7' : '#e2e8f0';
        ctx.strokeStyle = isArmUpTop ? '#b45309' : '#334155';
        ctx.lineWidth = 1.2;
        this.roundRect(ctx, actX, actY, actW, actH, 1.8);
        ctx.fill();
        ctx.stroke();
        // Twin pivot pins inside Drive Base (13) for the two symmetric curved Transfer Arms (11)
        for (const pvX of [c.cx - 4.8, c.cx + 4.8]) {
          ctx.fillStyle = isArmUpTop ? '#f59e0b' : '#475569';
          ctx.beginPath();
          ctx.arc(pvX, actY + actH * 0.52, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }

        this.insertBox = { x: gateX - 24, y: c.cy - exhHalfH, w: 20, h: exhHalfH * 2, svDoorPx: gateX, svHalfPx: exhHalfH };
        this.flaTopLeftEdgeX = gateX;
        this.flaTopExhHalfH = exhHalfH;
        this.flaTopGas10Tip = tip10;
        this.flaTopGas4Tip = tip4;
        this.flaTopLift12Box = { x: actX, y: actY, w: actW, h: actH };

        // Outer Chamber Ring (ice-blue upper quartz window rim inside stainless body)
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = '#dbeafe';
        ctx.fill();
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.9;
        ctx.stroke();

        // Inner cavity backdrop
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        return;
      }

      // Mattson Helios® XP (WO2009109896A1 Fig. 2 & Fig. 3): Square / Rectangular Transparent Quartz Chamber
      // + Right vertical multi-zone porous side inlet duct (26/60/61) + upper-right TGF stub (56) -> Left Door-side Exhaust (14)
      if (s.isMattsonHelios) {
        const sqHalfW = c.rad * ((s.heliosHalfW || s.rFluidMax) / s.R);
        const sqHalfH = c.rad * ((s.heliosHalfH || s.rFluidMax) / s.R);
        const sqCorner = c.rad * ((s.heliosCornerRad || 0.08 * s.R) / s.R);
        const wallThick = Math.max(6.5, Math.min(9.5, c.rad * 0.052));
        const sqOuterL = c.cx - sqHalfW - wallThick;
        const sqOuterR = c.cx + sqHalfW + wallThick;
        const sqOuterT = c.cy - sqHalfH - wallThick;
        const sqOuterB = c.cy + sqHalfH + wallThick;
        const sqOuterW = sqOuterR - sqOuterL;
        const sqOuterH = sqOuterB - sqOuterT;

        const exhHalfH = Math.max(13, (s.heliosExhHalfZ || (s.R * 0.41)) * pxPerM);
        const inDuctHalfH = Math.max(12, c.rad * 0.22);
        const ductW = 24;
        const doorW = 7;

        // Left wall centered Door-side ATM Back-Pressure Exhaust Manifold Duct (14) + Sealed Door flange
        const exhX = sqOuterL - ductW + 1;
        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = '#5b21b6';
        ctx.lineWidth = 1.4;
        ctx.fillRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        ctx.strokeRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        this.drawFlowArrow(ctx, sqOuterL - 2, c.cy, exhX + 5, c.cy, '#5b21b6', 1.55);

        const doorX = exhX - doorW;
        this.drawHatchedRect(ctx, doorX, c.cy - exhHalfH - 4, doorW, exhHalfH * 2 + 8, '#cbd5e1', 'rgba(30, 41, 59, 0.28)', '#1e293b', 4.5);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(exhX - 0.8, c.cy - exhHalfH - 1);
        ctx.lineTo(exhX - 0.8, c.cy + exhHalfH + 1);
        ctx.stroke();

        // Right wall central ATM Main Gas Inlet Supply Duct (feeding full-height porous side inlet plate 26/60/61)
        const inX = sqOuterR - 1;
        ctx.fillStyle = '#eff6ff';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.4;
        ctx.fillRect(inX, c.cy - inDuctHalfH, ductW, inDuctHalfH * 2);
        ctx.strokeRect(inX, c.cy - inDuctHalfH, ductW, inDuctHalfH * 2);
        this.drawFlowArrow(ctx, inX + ductW - 5, c.cy, sqOuterR + 3, c.cy, '#1d4ed8', 1.6);

        // Upper-right external TGF Tube supply stub (56, Fig. 2) penetrating the square right wall
        const tgfEntryY = c.cy - sqHalfH * 0.67;
        const tgfStubHalfH = Math.max(3.6, c.rad * 0.032);
        const tgfStubW = 13;
        ctx.fillStyle = '#e0f2fe';
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.3;
        ctx.fillRect(sqOuterR - 1, tgfEntryY - tgfStubHalfH, tgfStubW, tgfStubHalfH * 2);
        ctx.strokeRect(sqOuterR - 1, tgfEntryY - tgfStubHalfH, tgfStubW, tgfStubHalfH * 2);

        // Square / Rectangular Transparent Quartz Outer Chamber Wall (4, Fig. 2 hatched wall / Fig. 3 outline)
        ctx.save();
        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(sqOuterL, sqOuterT, sqOuterW, sqOuterH);
        ctx.beginPath();
        ctx.rect(sqOuterL, sqOuterT, sqOuterW, sqOuterH);
        ctx.clip();
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.24)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        for (let d = -sqOuterH; d < sqOuterW + sqOuterH; d += 6) {
          ctx.moveTo(sqOuterL + d, sqOuterT + sqOuterH);
          ctx.lineTo(sqOuterL + d + sqOuterH, sqOuterT);
        }
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.9;
        ctx.strokeRect(sqOuterL, sqOuterT, sqOuterW, sqOuterH);

        // Inner square cavity backdrop with subtle rounded inner corners (Fig. 3)
        this.roundRect(ctx, c.cx - sqHalfW, c.cy - sqHalfH, sqHalfW * 2, sqHalfH * 2, sqCorner);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 1.35;
        ctx.stroke();

        this.insertBox = { x: doorX - 24, y: c.cy - exhHalfH, w: 20, h: exhHalfH * 2, svDoorPx: doorX, svHalfPx: exhHalfH };
        this.heliosTopLeftEdgeX = doorX;
        this.heliosTopRightEdgeX = inX + ductW;
        this.heliosTopExhHalfH = exhHalfH;
        this.heliosTopInHalfH = inDuctHalfH;
        this.heliosTopGeom = {
          sqHalfW, sqHalfH, sqCorner, wallThick,
          sqOuterL, sqOuterR, sqOuterT, sqOuterB,
          exhHalfH, inDuctHalfH, tgfEntryY,
          doorX, inRightX: inX + ductW
        };
        return;
      }

      // Producer Pyra Anneal Twin Site (v92): Outer Twin Chamber® Module Frame + Two Distinct Circular Cavities
      // (Site A & Site B) separated by Upper & Lower Hatched Central Common Chamber Wall Segments + Narrow Central Inter-Site Passage
      // + Front Dual Slit Valves (6 o'clock)
      if (s.isPyraAnneal && s.twinSites && s.twinSites.A && s.twinSites.B) {
        const ts = s.twinSites;
        const pA = this.physToCanvas(ts.A.cx, ts.A.cz);
        const pB = this.physToCanvas(ts.B.cx, ts.B.cz);
        const siteOuterR = c.rad + 5;
        const bridgeHalfM = (ts.centerBridge && Number.isFinite(ts.centerBridge.halfZ))
          ? ts.centerBridge.halfZ
          : (s.rFluidMax || s.R) * 0.18;
        const bridgeHalfPx = Math.max(4, bridgeHalfM * pxPerM);
        const framePad = 8;
        const frameL = pA.cx - siteOuterR - framePad;
        const frameR = pB.cx + siteOuterR + framePad;
        const frameT = c.cy - siteOuterR - framePad;
        const frameB = c.cy + siteOuterR + framePad;

        // 1. Producer® Twin Chamber® outer module body frame enclosing both circular sites & central partition wall
        ctx.save();
        ctx.fillStyle = '#f1f5f9';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.6;
        this.roundRect(ctx, frameL, frameT, frameR - frameL, frameB - frameT, 10);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        // 2. Front Dual Slit Valves (6 o'clock of Site A & Site B facing mainframe transfer robot)
        const svHalfW = Math.max(18, c.rad * 0.56);
        const svDepth = 8;
        const svGateH = 6;
        for (const pSite of [pA, pB]) {
          this.drawHatchedRect(ctx, pSite.cx - svHalfW - 3, frameB - 2, svHalfW * 2 + 6, svDepth, '#e2e8f0', 'rgba(51, 65, 85, 0.22)', '#334155', 5);
          this.drawHatchedRect(ctx, pSite.cx - svHalfW - 2, frameB + svDepth - 2, svHalfW * 2 + 4, svGateH, '#cbd5e1', 'rgba(30, 41, 59, 0.28)', '#1e293b', 4.5);
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(pSite.cx - svHalfW, frameB + svDepth - 2);
          ctx.lineTo(pSite.cx + svHalfW, frameB + svDepth - 2);
          ctx.stroke();
        }

        // 3. Outer Housing Contour for Two Distinct Circular Cavities + Narrow Inter-Site Passage
        this.tracePyraDualCavityPath(ctx, pA, pB, siteOuterR, bridgeHalfPx + 4.5);
        ctx.fillStyle = '#dde3ec';
        ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // 4. Upper & Lower Hatched Solid Central Common Chamber Wall Segments (above & below the narrow central passage)
        const partHalfW = Math.max(7, (pB.cx - pA.cx) * 0.5 - c.rad * 0.88);
        const partL = c.cx - partHalfW;
        const partW = partHalfW * 2;
        const upperPartTop = frameT + 1.5;
        const upperPartH = Math.max(4, (c.cy - bridgeHalfPx) - upperPartTop);
        const lowerPartTop = c.cy + bridgeHalfPx;
        const lowerPartH = Math.max(4, (frameB - 1.5) - lowerPartTop);
        this.drawHatchedRect(ctx, partL, upperPartTop, partW, upperPartH, '#cbd5e1', 'rgba(30, 41, 59, 0.36)', '#334155', 5);
        this.drawHatchedRect(ctx, partL, lowerPartTop, partW, lowerPartH, '#cbd5e1', 'rgba(30, 41, 59, 0.36)', '#334155', 5);

        // 5. Dark Cavity Backdrop & Crisp Inner Wall Contour carving out Site A circle + Narrow Central Passage + Site B circle
        this.tracePyraDualCavityPath(ctx, pA, pB, c.rad, bridgeHalfPx);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.65;
        ctx.stroke();

        this.insertBox = { x: frameL - 20, y: frameT, w: 16, h: frameB - frameT, svDoorPx: frameL, svHalfPx: c.rad };
        this.pyraTopFrame = { L: frameL, R: frameR, T: frameT, B: frameB, svBotY: frameB + svDepth + svGateH - 2, bridgeHalfPx };
        this.pyraTopSiteA = pA;
        this.pyraTopSiteB = pB;
        return;
      }

      // Producer Pyra Anneal (Single-site fallback)
      if (s.isPyraAnneal) {
        const svHalfH = Math.max(16, c.rad * 0.44);
        const doorW = 8;
        const throatW = 14;
        const throatX = c.cx - outerR - throatW + 4;
        const doorX = throatX - doorW;

        // Left 9 o'clock Closed Slit Valve flange & gate bar + crimson O-ring seal
        this.drawHatchedRect(ctx, throatX, c.cy - svHalfH - 4, throatW, svHalfH * 2 + 8, '#e2e8f0', 'rgba(51, 65, 85, 0.22)', '#334155', 5);
        this.drawHatchedRect(ctx, doorX, c.cy - svHalfH - 4, doorW, svHalfH * 2 + 8, '#cbd5e1', 'rgba(30, 41, 59, 0.28)', '#1e293b', 4.5);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(throatX - 0.8, c.cy - svHalfH);
        ctx.lineTo(throatX - 0.8, c.cy + svHalfH);
        ctx.stroke();

        // Right Exhaust Manifold Duct tapping off 360° Perimeter Exhaust -> Pump + PCV
        const exhHalfH = Math.max(12, c.rad * 0.24);
        const ductW = 34;
        const exhX = c.cx + outerR - 4;
        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = '#5b21b6';
        ctx.lineWidth = 1.4;
        ctx.fillRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        ctx.strokeRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        this.drawFlowArrow(ctx, c.cx + outerR + 2, c.cy, exhX + ductW - 5, c.cy, '#5b21b6', 1.6);

        this.insertBox = { x: doorX - 24, y: c.cy - svHalfH, w: 20, h: svHalfH * 2, svDoorPx: doorX, svHalfPx: svHalfH };
        this.pyraTopLeftEdgeX = doorX;
        this.pyraTopRightEdgeX = exhX + ductW;
        this.pyraTopExhHalfH = exhHalfH;
        this.pyraTopSvHalfH = svHalfH;

        // Outer Chamber Housing Ring + subtle violet 360° Perimeter Exhaust manifold accent
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = '#dde3ec';
        ctx.fill();
        ctx.strokeStyle = '#5b21b6';
        ctx.lineWidth = 2.1;
        ctx.stroke();

        // Inner circular chamber cavity backdrop
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        return;
      }

      // Astra DSA: Right 3 o'clock Main Process Gas Inlet (opposite Door) -> Left 9 o'clock Door-side Exhaust
      //   - NO Shield Exhaust, NO 360° Perimeter Shield Exhaust
      if (s.isLaserDsa) {
        const exArcDeg = s.exhaustArcDeg || 20;
        const inArcDeg = s.dsaInletArcDeg || 26;
        const exhHalfH = Math.max(12, c.rad * Math.sin((exArcDeg * Math.PI) / 180));
        const inHalfH = Math.max(14, c.rad * Math.sin((inArcDeg * Math.PI) / 180));
        const ductW = 30;
        const doorW = 8;

        // Left 9 o'clock Door-side Exhaust Manifold Duct + Closed Transfer Door flange
        const exhX = c.cx - outerR - ductW + 4;
        ctx.fillStyle = '#f5f3ff';
        ctx.strokeStyle = '#5b21b6';
        ctx.lineWidth = 1.4;
        ctx.fillRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        ctx.strokeRect(exhX, c.cy - exhHalfH, ductW, exhHalfH * 2);
        this.drawFlowArrow(ctx, c.cx - outerR - 2, c.cy, exhX + 5, c.cy, '#5b21b6', 1.6);

        // Sealed Transfer Door bar backing the left 9 o'clock Door-side Exhaust flange + crimson O-ring seal line
        const doorX = exhX - doorW;
        this.drawHatchedRect(
          ctx,
          doorX,
          c.cy - exhHalfH - 4,
          doorW,
          exhHalfH * 2 + 8,
          '#cbd5e1',
          'rgba(30, 41, 59, 0.28)',
          '#1e293b',
          4.5
        );
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(exhX - 0.8, c.cy - exhHalfH - 1);
        ctx.lineTo(exhX - 0.8, c.cy + exhHalfH + 1);
        ctx.stroke();

        // Right 3 o'clock Main Process Gas Inlet Manifold Duct (opposite Door)
        const inX = c.cx + outerR - 4;
        ctx.fillStyle = '#eff6ff';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.4;
        ctx.fillRect(inX, c.cy - inHalfH, ductW, inHalfH * 2);
        ctx.strokeRect(inX, c.cy - inHalfH, ductW, inHalfH * 2);
        this.drawFlowArrow(ctx, inX + ductW - 5, c.cy, c.cx + outerR + 2, c.cy, '#1d4ed8', 1.65);

        this.insertBox = { x: doorX - 24, y: c.cy - exhHalfH, w: 20, h: exhHalfH * 2, svDoorPx: doorX, svHalfPx: exhHalfH };
        this.dsaTopLeftEdgeX = doorX;
        this.dsaTopRightEdgeX = inX + ductW;
        this.dsaTopExhHalfH = exhHalfH;
        this.dsaTopInHalfH = inHalfH;

        // Outer Chamber Housing Ring (clean stainless drafting steel, NO 360° Perimeter Exhaust!)
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, outerR, 0, Math.PI * 2);
        ctx.fillStyle = '#dde3ec';
        ctx.fill();
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Inner circular chamber cavity backdrop
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        return;
      }

      const svDoorPx = this.physToCanvas(s.xSvDoor, s.cz).cx;
      const svFlangePx = this.physToCanvas(s.xSvFlange || s.xSvDoor, s.cz).cx;
      const svFluidLeftPx = this.physToCanvas(s.xSvFluidLeft || s.xSvDoor, s.cz).cx;
      const svHalfPx = s.svHalfW * pxPerM;
      const svWallThick = 6;
      const svType = s.slitValveType || 'vulcan_lmotion';
      const isPlug = s.slitValveDoorFace === 'plug';

      // Left 9 o'clock CLOSED Slit Valve Transfer Tunnel Housing (Base Ring + SVB / Two-Piece Insert)
      this.drawHatchedRect(
        ctx,
        svDoorPx - svWallThick,
        c.cy - svHalfPx - svWallThick,
        c.cx - svDoorPx + svWallThick,
        (svHalfPx + svWallThick) * 2,
        '#e2e8f0',
        'rgba(51, 65, 85, 0.22)',
        '#334155',
        6
      );

      // Right Exhaust Manifold Duct on outer wall — crisp drafting CAD fill & border
      const exArcDeg = s.exhaustArcDeg || 16;
      const exhHalfH = Math.max(10, c.rad * Math.sin((exArcDeg * Math.PI) / 180));
      ctx.fillStyle = '#f1f5f9';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.4;
      ctx.fillRect(c.cx + outerR - 4, c.cy - exhHalfH, 38, exhHalfH * 2);
      ctx.strokeRect(c.cx + outerR - 4, c.cy - exhHalfH, 38, exhHalfH * 2);
      this.drawFlowArrow(ctx, c.cx + outerR + 4, c.cy, c.cx + outerR + 26, c.cy, '#475569', 1.6);

      // Stainless Steel Outer Chamber Housing Ring (light metallic drafting silver + crisp dark ink outline)
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, outerR, 0, Math.PI * 2);
      ctx.fillStyle = '#dde3ec';
      ctx.fill();
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Inner dark chamber cavity + active Slit Valve fluid cavity backdrop (holds CFD colormap cleanly)
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, c.rad, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.fillRect(svFluidLeftPx, c.cy - svHalfPx, c.cx - svFluidLeftPx, svHalfPx * 2);

      // Bolted flange seam between Base Ring & SVB / Two-Piece Insert (top & bottom tunnel walls)
      ctx.save();
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(svFlangePx, c.cy - svHalfPx - svWallThick);
      ctx.lineTo(svFlangePx, c.cy - svHalfPx);
      ctx.moveTo(svFlangePx, c.cy + svHalfPx);
      ctx.lineTo(svFlangePx, c.cy + svHalfPx + svWallThick);
      ctx.stroke();
      ctx.restore();

      // Optional Thermal Door Plug filling dead-zone cavity from svDoorPx -> svFluidLeftPx
      if (isPlug && svFluidLeftPx > svDoorPx + 2) {
        this.drawHatchedRect(
          ctx,
          svDoorPx,
          c.cy - svHalfPx + 1,
          svFluidLeftPx - svDoorPx,
          svHalfPx * 2 - 2,
          '#cbd5e1',
          'rgba(30, 41, 59, 0.30)',
          '#1e293b',
          5
        );
      }

      // Platform-specific CLOSED Slit Valve Gate Door (Plan View x-z)
      const gateW = svType === 'centura_45deg' ? 10 : 8;
      if (svType === 'centura_45deg') {
        // Centura 45° Inclined Door Plan Projection: angled bevel strip + dashed lower seat projection + crimson O-ring
        this.drawHatchedRect(
          ctx,
          svDoorPx - gateW,
          c.cy - svHalfPx - 4,
          gateW,
          svHalfPx * 2 + 8,
          '#cbd5e1',
          'rgba(30, 41, 59, 0.28)',
          '#1e293b',
          5
        );
        ctx.save();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(svDoorPx - gateW * 0.45, c.cy - svHalfPx - 3);
        ctx.lineTo(svDoorPx - gateW * 0.45, c.cy + svHalfPx + 3);
        ctx.stroke();
        ctx.restore();
      } else {
        // Vulcan (Vantage) L-Motion SVB Gate Plate + outer SVB housing bracket
        this.drawHatchedRect(
          ctx,
          svDoorPx - gateW - 4,
          c.cy - svHalfPx - svWallThick,
          gateW + 4,
          (svHalfPx + svWallThick) * 2,
          '#dde5ef',
          'rgba(51, 65, 85, 0.18)',
          '#1e293b',
          6
        );
        this.drawHatchedRect(
          ctx,
          svDoorPx - gateW,
          c.cy - svHalfPx - 3,
          gateW,
          svHalfPx * 2 + 6,
          '#cbd5e1',
          'rgba(30, 41, 59, 0.30)',
          '#1e293b',
          4.5
        );
      }
      // Molded-in-place Viton/FFKM O-ring seal line along closed gate seat
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(svDoorPx - 1, c.cy - svHalfPx + 2);
      ctx.lineTo(svDoorPx - 1, c.cy + svHalfPx - 2);
      ctx.stroke();

      // Compact Gas Insert Single-End Manifold + 30-Bar Live Velocity Profile aligned 1-to-1 with the straight Gas Insert bar!
      const insHalfPx = (s.insertHalfZ ? s.insertHalfZ * pxPerM : c.rad * 0.60) + 4;
      const insBarPx = this.physToCanvas(s.xInsert || (s.cx - s.R - s.D * 0.022), s.cz).cx;
      const hasInsert = s.params.insertType && s.params.insertType !== 'none';
      const feedMode = s.params.insertFeedMode || 'single_top';
      const boxW = 34;
      const boxX = Math.max(8, svDoorPx - gateW - (svType !== 'centura_45deg' ? 18 : 14) - boxW);
      const boxY = c.cy - insHalfPx;
      const boxH = insHalfPx * 2;
      this.insertBox = { x: boxX, y: boxY, w: boxW, h: boxH, svDoorPx, svHalfPx };

      // Subtle dashed supply conduit linking the Gas Insert manifold header horizontally to the straight Gas Insert bar
      ctx.save();
      ctx.strokeStyle = 'rgba(29, 78, 216, 0.42)';
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(boxX + boxW, c.cy - insHalfPx * 0.82);
      ctx.lineTo(insBarPx - 3, c.cy - insHalfPx * 0.82);
      ctx.moveTo(boxX + boxW, c.cy + insHalfPx * 0.82);
      ctx.lineTo(insBarPx - 3, c.cy + insHalfPx * 0.82);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.2;
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeRect(boxX, boxY, boxW, boxH);

      if (hasInsert && s.insertOrifices && s.insertOrifices.length > 0) {
        const pipeX = boxX + 4;
        const pipeW = 9;
        const pipeCx = pipeX + pipeW * 0.5;
        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(pipeX, boxY + 2, pipeW, boxH - 4);
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.1;

        if (feedMode === 'single_top') {
          ctx.fillStyle = '#dbeafe';
          ctx.fillRect(pipeX, boxY - 11, pipeW, 12);
          ctx.strokeRect(pipeX, boxY - 11, pipeW, 12);
          this.drawFlowArrow(ctx, pipeCx, boxY - 8, pipeCx, boxY + boxH * 0.44, '#1d4ed8', 1.4);
          this.drawFlowArrow(ctx, pipeCx, boxY + boxH * 0.50, pipeCx, boxY + boxH - 8, 'rgba(29, 78, 216, 0.55)', 1.2);
          ctx.fillStyle = '#475569';
          ctx.fillRect(boxX + 1, boxY + boxH - 4, pipeW + 7, 4);
        } else if (feedMode === 'single_bottom') {
          ctx.fillStyle = '#dbeafe';
          ctx.fillRect(pipeX, boxY + boxH - 1, pipeW, 12);
          ctx.strokeRect(pipeX, boxY + boxH - 1, pipeW, 12);
          this.drawFlowArrow(ctx, pipeCx, boxY + boxH + 8, pipeCx, boxY + boxH * 0.56, '#1d4ed8', 1.4);
          this.drawFlowArrow(ctx, pipeCx, boxY + boxH * 0.50, pipeCx, boxY + 8, 'rgba(29, 78, 216, 0.55)', 1.2);
          ctx.fillStyle = '#475569';
          ctx.fillRect(boxX + 1, boxY, pipeW + 7, 4);
        } else {
          ctx.fillStyle = '#dbeafe';
          ctx.fillRect(pipeX, boxY - 10, pipeW, 11);
          ctx.strokeRect(pipeX, boxY - 10, pipeW, 11);
          ctx.fillRect(pipeX, boxY + boxH - 1, pipeW, 11);
          ctx.strokeRect(pipeX, boxY + boxH - 1, pipeW, 11);
          this.drawFlowArrow(ctx, pipeCx, boxY - 7, pipeCx, c.cy - 6, '#1d4ed8', 1.3);
          this.drawFlowArrow(ctx, pipeCx, boxY + boxH + 7, pipeCx, c.cy + 6, '#1d4ed8', 1.3);
        }

        // Live 30-Bar Per-Hole Velocity Profile Histogram (scientific steel-blue -> ochre/crimson scale!)
        const barLeft = pipeX + pipeW + 2;
        const barMaxW = (boxX + boxW - 4) - barLeft;
        const man = s.insertManifold;
        const maxR = man ? Math.max(1.15, man.maxRatio) : 1.2;
        const barThick = Math.max(1.4, Math.min(3.0, (boxH / s.insertOrifices.length) * 0.62));
        for (const h of s.insertOrifices) {
          const hy = this.physToCanvas(h.x, h.z).cy;
          if (hy < boxY + 2 || hy > boxY + boxH - 2) continue;
          const r = h.ratio || 1.0;
          const frac = Math.max(0.14, Math.min(1.0, r / maxR));
          let barCol = '#2563eb';
          if (r > 1.12) barCol = '#c2410c';
          else if (r > 1.05) barCol = '#d97706';
          else if (r < 0.92) barCol = '#64748b';
          ctx.fillStyle = barCol;
          ctx.fillRect(barLeft, hy - barThick * 0.5, barMaxW * frac, barThick);
        }
      } else {
        this.drawFlowArrow(ctx, boxX + 6, c.cy, boxX + boxW - 5, c.cy, '#1d4ed8', 1.6);
      }
    }

    drawInternalOverlays(ctx) {
      const c = this.circle;
      const s = this.solver;
      const waferR = c.rad * (s.Rwafer / s.R);
      const ledgeInR = c.rad * ((s.RledgeIn || (s.Rwafer - 0.002)) / s.R);
      const cylInR = c.rad * ((s.RcylIn || (s.Redge - 0.008)) / s.R);
      const cylOutR = c.rad * ((s.RcylOut || (s.Redge - 0.003)) / s.R);
      const shldInR = c.rad * ((s.RshldIn || (s.Redge - 0.003)) / s.R);
      const shldOutR = c.rad * ((s.RshldOut || s.Redge) / s.R);
      const edgeR = c.rad * (s.Redge / s.R);
      const suppRingOutR = c.rad * ((s.RsuppRingOut || s.Redge) / s.R);
      const rotorInR = c.rad * ((s.RrotorIn || s.RcylIn) / s.R);
      const rotorOutR = c.rad * ((s.RrotorOut || s.RcylOut) / s.R);
      const baffleInR = c.rad * ((s.RbaffleIn || s.RrcIn || s.Redge) / s.R);
      const baffleOutR = c.rad; // Concentric Rotor Cover (Radiance) extends 360° to chamber wall!

      const chCfgIn = s.getChamber();
      const isVeecoLsaTop = chCfgIn.chamberArch === 'veeco_lsa';
      const isScreenFlaTop = chCfgIn.chamberArch === 'screen_fla';
      const isMattsonHeliosTop = chCfgIn.chamberArch === 'mattson_helios';
      const isPyraTop = chCfgIn.chamberArch === 'pyra_anneal';
      const isLaserDsaTop = chCfgIn.chamberArch === 'laser_dsa';
      const isNestedTop = chCfgIn.chamberArch === 'nested_backside';

      if (isVeecoLsaTop) {
        // =========================================================================
        // VEECO LSA101® TOP-DOWN OVERLAY (100% HARDWARE AUTHENTIC):
        //   - Open Atmospheric XY Scanning Platform (NO circular vacuum wall, NO N2 purge curtain!)
        //   - Moving Heated Wafer Chuck + 300 mm Wafer translating live at (stageOffsetXMm, stageOffsetZMm)
        //     with raster scan lanes, 0 RPM static orientation notch & crisp XY scan velocity arrow (v_x)
        //   - Pure Single-Beam Rofin CO2 10.6 µm Line Beam entering from left Optical Module at Brewster angle
        //   - Right-side Brewster 10 kHz Emission sightline aimed at fixed Line Image at world center (c.cx, c.cy)
        //   - Moving 300 mm Wafer + annular Water-Cooled Skirt (500) + 4-Layer Heated Chuck on XY Scanning Stage
        // =========================================================================
        const lsa = s.lsaThermalModel ? s.lsaThermalModel.getState() : null;
        const offXMm = lsa ? lsa.stageOffsetXMm : 0;
        const offZMm = lsa ? lsa.stageOffsetZMm : 0;
        const velDir = lsa ? (lsa.stageVelDir || 1) : 1;
        const scanSpeedMmS = lsa ? lsa.scanSpeedMmS : 150;
        const beamLenMm = lsa ? (lsa.beamLengthMm || 7.6) : 7.6;

        const pxPerM = c.rad / s.R;
        const pxPerMm = pxPerM * 1e-3;
        const gMm = s.geomMm || (global.RTPConstants ? global.RTPConstants.computeChamberGeometryMm(s.getChamber()) : null);
        const chuckEdgeR = c.rad * ((((gMm && gMm.waferRadMm) || 150.0) + 4.0) * 1e-3 / s.R);
        const liftPinRingR = c.rad * (160.0e-3 / s.R);
        // Dual-layer wide flat annular Water-Cooled Skirt (500) matching Side View (v84):
        //   - Inner Lower Skirt: immediately outside wafer (tiny micro-gap), flush flat wide ring (151.5 -> 184 mm)
        //   - Outer Upper Skirt: stepped outer upper ring (184 -> 212 mm), distinguished by deeper blue & crisp step boundary
        const lowerSkirtInR = waferR + Math.max(1.8, 1.5 * pxPerMm);
        const lowerSkirtOutR = c.rad * (184.0e-3 / s.R);
        const upperSkirtInR = lowerSkirtOutR;
        const upperSkirtOutR = c.rad * (212.0e-3 / s.R);
        const skirtInR = lowerSkirtInR;
        const skirtOutR = upperSkirtOutR;

        // Moving 4-Layer Chuck + Lift Pins (700) + Dual-Layer Water-Cooled Skirt (500) + 300 mm Wafer on XY Scanning Stage
        const movCx = c.cx + offXMm * pxPerMm;
        const movCy = c.cy - offZMm * pxPerMm; // +Z up -> -Y canvas

        ctx.save();
        ctx.beginPath();
        ctx.rect(c.cx - c.rad, c.cy - c.rad, c.rad * 2, c.rad * 2);
        ctx.clip();

        // 1. Subtle XY stage guide crossbars linked to moving chuck
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.30)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(c.cx - c.rad, movCy); ctx.lineTo(c.cx + c.rad, movCy);
        ctx.moveTo(movCx, c.cy - c.rad); ctx.lineTo(movCx, c.cy + c.rad);
        ctx.stroke();

        // 2. Retracted outer-edge Lift Pins (700) tucked underneath Lower Skirt at Chuck outer edge (subtle)
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(movCx, movCy, chuckEdgeR, 0, Math.PI * 2);
        ctx.stroke();
        for (const deg of [30, 150, 270]) {
          const rad = (deg * Math.PI) / 180;
          const px = movCx + Math.cos(rad) * liftPinRingR;
          const py = movCy - Math.sin(rad) * liftPinRingR;
          const lipX = movCx + Math.cos(rad) * (waferR + 1.2);
          const lipY = movCy - Math.sin(rad) * (waferR + 1.2);
          ctx.strokeStyle = 'rgba(94, 234, 212, 0.72)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(lipX, lipY);
          ctx.stroke();
          ctx.fillStyle = 'rgba(15, 118, 110, 0.85)';
          ctx.strokeStyle = 'rgba(204, 251, 241, 0.85)';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(px, py, 2.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // 2b. Dual-Layer Wide Flat Annular Water-Cooled Skirt (500) around 300 mm Wafer (v84):
        //     Inner ring: Lower Skirt (flush with wafer, lighter ice-blue translucent flat ring)
        ctx.beginPath();
        ctx.arc(movCx, movCy, lowerSkirtOutR, 0, Math.PI * 2);
        ctx.arc(movCx, movCy, lowerSkirtInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(96, 165, 250, 0.30)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(147, 197, 253, 0.82)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(movCx, movCy, lowerSkirtInR, 0, Math.PI * 2);
        ctx.stroke();
        // Dashed internal water-cooling loop inside Lower Skirt
        ctx.save();
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.56)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(movCx, movCy, 0.5 * (lowerSkirtInR + lowerSkirtOutR), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        //     Outer ring: Upper Skirt (stepped upper outer ring, deeper cobalt blue + crisp step boundary circle)
        ctx.beginPath();
        ctx.arc(movCx, movCy, upperSkirtOutR, 0, Math.PI * 2);
        ctx.arc(movCx, movCy, upperSkirtInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(37, 99, 235, 0.46)';
        ctx.fill('evenodd');
        // Bold bright step-boundary circle separating inner Lower Skirt from outer raised Upper Skirt
        ctx.strokeStyle = 'rgba(219, 234, 254, 0.94)';
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.arc(movCx, movCy, upperSkirtInR, 0, Math.PI * 2);
        ctx.stroke();
        // Outer perimeter of Upper Skirt
        ctx.strokeStyle = 'rgba(147, 197, 253, 0.96)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(movCx, movCy, upperSkirtOutR, 0, Math.PI * 2);
        ctx.stroke();
        // Dashed internal water-cooling loop inside outer Upper Skirt
        ctx.save();
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.72)';
        ctx.lineWidth = 1.0;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(movCx, movCy, 0.5 * (upperSkirtInR + upperSkirtOutR), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // 3. Moving 300 mm Silicon Wafer perimeter + faint serpentine raster lanes
        ctx.save();
        ctx.beginPath();
        ctx.arc(movCx, movCy, waferR, 0, Math.PI * 2);
        ctx.clip();
        const lanes = (lsa && lsa.rasterLanesZMm) || [-44, -22, 0, 22, 44];
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 0.85;
        ctx.setLineDash([4, 3]);
        for (const zLane of lanes) {
          const ly = movCy - zLane * pxPerMm;
          ctx.beginPath();
          ctx.moveTo(movCx - waferR, ly);
          ctx.lineTo(movCx + waferR, ly);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();

        ctx.strokeStyle = 'rgba(254, 240, 138, 0.94)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(movCx, movCy, waferR, 0, Math.PI * 2);
        ctx.stroke();

        // Static 0 RPM orientation notch at 6 o'clock on moving wafer
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(movCx, movCy + waferR - 3.5, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        // Water-Cooled Skirt (500), Line Beam, Stage Velocity & Emission callouts are drawn cleanly
        // in drawAnnotations() with opaque pills & leader lines so nothing overlaps the Line Beam or clips edges!

        // Crisp XY Stage scan velocity vector arrow on lower wafer (well below vertical Line Beam)
        const vArrowLen = Math.max(22, Math.min(36, waferR * 0.38));
        const vAy = movCy + waferR * 0.60;
        const vAx0 = movCx - velDir * (vArrowLen * 0.5);
        const vAx1 = movCx + velDir * (vArrowLen * 0.5);
        this.drawFlowArrow(ctx, vAx0, vAy, vAx1, vAy, '#38bdf8', 2.2);

        // 4. Trailing thermal cooling wake downstream (+velDir) from fixed CO2 Line Beam at center (c.cx, c.cy)
        //    Physical Line Beam length L = 7.6 mm (w = 60 µm), strictly perpendicular to scan velocity v_x (US8314360B2)
        const visualBeamLenMm = 7.6;
        const halfBeamPx = Math.max(6.5, 0.5 * visualBeamLenMm * pxPerMm);
        const wakeLenPx = Math.max(22, Math.min(48, 36.0 * pxPerMm));
        const wakeGrad = ctx.createLinearGradient(c.cx, c.cy, c.cx + velDir * wakeLenPx, c.cy);
        wakeGrad.addColorStop(0, 'rgba(239, 68, 68, 0.56)');
        wakeGrad.addColorStop(0.45, 'rgba(249, 115, 22, 0.28)');
        wakeGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = wakeGrad;
        const wakeX = velDir > 0 ? c.cx : (c.cx - wakeLenPx);
        ctx.fillRect(wakeX, c.cy - halfBeamPx, wakeLenPx, halfBeamPx * 2);

        // 5. Left incoming Rofin CO2 10.6 µm Brewster beam projection ray -> Center Line Beam (subtle so vertical Line Beam stands out!)
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.16)';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(c.cx - c.rad, c.cy);
        ctx.lineTo(c.cx - 4, c.cy);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(c.cx - c.rad, c.cy);
        ctx.lineTo(c.cx - 4, c.cy);
        ctx.stroke();
        ctx.setLineDash([]);

        // 6. Right-side Brewster 10 kHz Thermal Emission collection sightline -> Right Detector (NO misleading cyan circle!)
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 2.5]);
        ctx.beginPath();
        ctx.moveTo(c.cx + 5, c.cy);
        ctx.lineTo(c.cx + c.rad, c.cy);
        ctx.stroke();
        ctx.setLineDash([]);

        // 7. FIXED Rofin CO2 10.6 µm Slender Line Beam at center (c.cx, c.cy) — strictly vertical (⊥ horizontal v_x)
        //    Enhanced bright white core + bold red-orange outer halo for crisp legibility on deep-red heated wafer
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.45)';
        ctx.lineWidth = 8.0;
        ctx.beginPath();
        ctx.moveTo(c.cx, c.cy - halfBeamPx);
        ctx.lineTo(c.cx, c.cy + halfBeamPx);
        ctx.stroke();

        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 4.8;
        ctx.beginPath();
        ctx.moveTo(c.cx, c.cy - halfBeamPx);
        ctx.lineTo(c.cx, c.cy + halfBeamPx);
        ctx.stroke();

        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(c.cx, c.cy - halfBeamPx);
        ctx.lineTo(c.cx, c.cy + halfBeamPx);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(c.cx, c.cy - halfBeamPx + 0.6);
        ctx.lineTo(c.cx, c.cy + halfBeamPx - 0.6);
        ctx.stroke();
        ctx.restore();

        this.lsaTopGeom = {
          movCx,
          movCy,
          waferR,
          skirtInR,
          skirtOutR,
          lowerSkirtInR,
          lowerSkirtOutR,
          upperSkirtInR,
          upperSkirtOutR,
          halfBeamPx,
          velDir,
          scanSpeedMmS
        };

        ctx.restore();
        return;
      }

      if (isScreenFlaTop) {
        // =========================================================================
        // SCREEN LA-3000-U TOP-DOWN OVERLAY (v102 — 100% CONSISTENT WITH SIDE VIEW!):
        //   - Parallel VERTICAL tubular Xenon Flash Lamp Array (interlocked cool standby when Lift Arm raised!)
        //   - 360° Upper Annular Gas Ring (r = c.rad - 6..c.rad) with uniform perimeter nozzles fed 180° from 9 & 3 o'clock
        //   - Left 9 o'clock Gate-Valve-Side ATM Exhaust arc (purple)
        //   - Transparent Quartz Bump Plate (石英凸點板) with concentric Quartz Bump dots supporting 780 µm wafer (0 RPM)
        //   - Right-side Single-Side Lift Arm (3 o'clock fork reaching under wafer; glowing amber when lifted + emerald Robot arrows!)
        // =========================================================================
        const isArmUpTop = !!(s.liftArmRaised || (s.params && s.params.liftPinsRaised));
        const fla = s.flaThermalModel ? s.flaThermalModel.getState() : null;
        const flashI = isArmUpTop ? 0 : (fla ? Math.max(0, Math.min(1, fla.flashIntensity || 0)) : 0);
        const suscR = c.rad * ((s.Rsusceptor || 0.159) / s.R);
        // Gas Ring sits cleanly OUTSIDE the Quartz Bump Plate (suscR), leaving a clear outer annular gap
        // between the chamber wall (c.rad) and the Gas Ring so the 10 & 4 o'clock flush wall inlet ports blow directly onto it!
        const availOutGap = Math.max(12, c.rad - suscR);
        const gasRingInR = suscR + Math.max(3.2, availOutGap * 0.14);
        const gasRingOutR = Math.min(c.rad - Math.max(7.5, availOutGap * 0.36), gasRingInR + Math.max(6.2, availOutGap * 0.34));
        const ringMidR = 0.5 * (gasRingInR + gasRingOutR);
        this.flaTopGasRingMidR = ringMidR;

        ctx.save();

        // 1. Parallel VERTICAL Tubular Xenon Flash Lamp Array clipped inside chamber
        ctx.save();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad - 1.5, 0, Math.PI * 2);
        ctx.clip();

        if (flashI > 0.04) {
          const wGrad = ctx.createRadialGradient(c.cx, c.cy, waferR * 0.1, c.cx, c.cy, c.rad);
          wGrad.addColorStop(0, `rgba(224, 242, 254, ${(0.36 * flashI).toFixed(3)})`);
          wGrad.addColorStop(0.7, `rgba(56, 189, 248, ${(0.22 * flashI).toFixed(3)})`);
          wGrad.addColorStop(1, `rgba(14, 165, 233, ${(0.08 * flashI).toFixed(3)})`);
          ctx.fillStyle = wGrad;
          ctx.fillRect(c.cx - c.rad, c.cy - c.rad, c.rad * 2, c.rad * 2);
        }

        const nXeTubesTop = 11;
        const spanX = c.rad * 0.88;
        for (let k = 0; k < nXeTubesTop; k++) {
          const frac = (k / (nXeTubesTop - 1)) * 2 - 1;
          const lx = c.cx + frac * spanX;
          if (flashI > 0.04) {
            ctx.strokeStyle = `rgba(56, 189, 248, ${(0.45 * flashI).toFixed(3)})`;
            ctx.lineWidth = Math.max(4.0, c.rad * 0.046);
            ctx.beginPath();
            ctx.moveTo(lx, c.cy - c.rad);
            ctx.lineTo(lx, c.cy + c.rad);
            ctx.stroke();
          }
          ctx.strokeStyle = flashI > 0.04
            ? `rgba(224, 242, 254, ${(0.48 + 0.48 * flashI).toFixed(3)})`
            : 'rgba(186, 230, 253, 0.24)';
          ctx.lineWidth = Math.max(1.9, c.rad * 0.022);
          ctx.beginPath();
          ctx.moveTo(lx, c.cy - c.rad);
          ctx.lineTo(lx, c.cy + c.rad);
          ctx.stroke();
          if (flashI > 0.06) {
            ctx.strokeStyle = `rgba(255, 255, 255, ${(0.75 * flashI).toFixed(3)})`;
            ctx.lineWidth = Math.max(1.0, c.rad * 0.010);
            ctx.beginPath();
            ctx.moveTo(lx, c.cy - c.rad);
            ctx.lineTo(lx, c.cy + c.rad);
            ctx.stroke();
          }
        }
        ctx.restore();

        // 2. 360° CLOSED METALLIC POROUS GAS RING placed OUTSIDE the Quartz Bump Plate (gasRingInR .. gasRingOutR)
        //    - Material: Brushed metallic stainless/steel silver-gray (NOT transparent quartz!)
        //    - Structure (Type B): 360° closed ring with 24 uniform radial porous holes; flush with wafer top!
        //    - TWO flush chamber-wall inlet ports (10 o'clock & 4 o'clock, NO protruding pipes) blow directly onto its outer face!
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, gasRingOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, gasRingInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(203, 213, 225, 0.92)';
        ctx.fill('evenodd');
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, gasRingOutR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, gasRingInR, 0, Math.PI * 2);
        ctx.stroke();

        // 24 uniform radial porous holes passing through the 360° metallic Gas Ring + inward rectified gas jets
        const nRingNoz = 24;
        for (let nk = 0; nk < nRingNoz; nk++) {
          const ang = (nk / nRingNoz) * Math.PI * 2;
          // Radial through-hole slot across the metallic ring wall
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.35;
          ctx.beginPath();
          ctx.moveTo(c.cx + Math.cos(ang) * (gasRingOutR - 0.6), c.cy + Math.sin(ang) * (gasRingOutR - 0.6));
          ctx.lineTo(c.cx + Math.cos(ang) * (gasRingInR + 0.6), c.cy + Math.sin(ang) * (gasRingInR + 0.6));
          ctx.stroke();
          // Short inward rectified jet tick every 2nd hole
          if (nk % 2 === 0) {
            ctx.strokeStyle = 'rgba(14, 165, 233, 0.88)';
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.moveTo(c.cx + Math.cos(ang) * (gasRingInR - 0.5), c.cy + Math.sin(ang) * (gasRingInR - 0.5));
            ctx.lineTo(c.cx + Math.cos(ang) * (gasRingInR - 4.4), c.cy + Math.sin(ang) * (gasRingInR - 4.4));
            ctx.stroke();
          }
        }

        // TWO flush chamber-wall inlet ports at 10 o'clock (-150° canvas) & 4 o'clock (+30° canvas) — NO protruding pipes!
        // Gas jets blow straight inward from the flush wall ports directly onto the Gas Ring!
        for (const eAng of [(-150.0 * Math.PI) / 180.0, (30.0 * Math.PI) / 180.0]) {
          const wallPortX = c.cx + Math.cos(eAng) * (c.rad + 1.5);
          const wallPortY = c.cy + Math.sin(eAng) * (c.rad + 1.5);
          const ringHitX = c.cx + Math.cos(eAng) * (gasRingOutR + 1.2);
          const ringHitY = c.cy + Math.sin(eAng) * (gasRingOutR + 1.2);
          // Flush circular port opening embedded in the chamber wall rim
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(wallPortX, wallPortY, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0284c7';
          ctx.beginPath();
          ctx.arc(wallPortX, wallPortY, 1.8, 0, Math.PI * 2);
          ctx.fill();
          // High-contrast direct-blow arrow from flush wall inlet port straight onto the Gas Ring!
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(c.cx + Math.cos(eAng) * (c.rad - 1.5), c.cy + Math.sin(eAng) * (c.rad - 1.5));
          ctx.lineTo(ringHitX, ringHitY);
          ctx.stroke();
          this.drawFlowArrow(
            ctx,
            c.cx + Math.cos(eAng) * (c.rad - 1.5),
            c.cy + Math.sin(eAng) * (c.rad - 1.5),
            ringHitX,
            ringHitY,
            '#0284c7',
            1.65
          );
        }

        // 3. Transparent Quartz Bump Plate (74, US9390947B2 FIG. 4):
        //    - Outer Base Ring (71) + 4× Radial Coupling Portions (72) supporting Bump Plate (74)
        //    - 8× Support Bumps (77) at 45° intervals (center completely smooth!) + 6× Outer Guide Pins (76) + 4× Through-Holes (79)
        //    - Radial viewing slot (78) at ~11 o'clock for Pyro 1 (220) & viewing slot (73) at ~5 o'clock for Pyro 2 (230)!
        // Lower-tier wider annular Quartz Base Ring (71) visible concentrically outside Upper Bump Plate (74)!
        const baseRingR = Math.min(gasRingInR - 1.0, suscR + 3.8);
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, baseRingR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, suscR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.45)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.92)';
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, baseRingR, 0, Math.PI * 2);
        ctx.stroke();
        // 4× Radial Coupling Portions (72) at 12, 3, 6, 9 o'clock connecting Upper Bump Plate (74) to Lower Base Ring (71)
        for (const cAng of [-Math.PI * 0.5, 0, Math.PI * 0.5, Math.PI]) {
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 3.0;
          ctx.beginPath();
          ctx.moveTo(c.cx + Math.cos(cAng) * (suscR - 0.5), c.cy + Math.sin(cAng) * (suscR - 0.5));
          ctx.lineTo(c.cx + Math.cos(cAng) * (baseRingR + 0.4), c.cy + Math.sin(cAng) * (baseRingR + 0.4));
          ctx.stroke();
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, suscR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.24)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.90)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, suscR, 0, Math.PI * 2);
        ctx.stroke();

        // 8× Quartz Support Bumps (77) at 45° intervals on Bump Plate (74) per US9390947B2 FIG. 4 (center smooth!)
        const bR77 = waferR * 0.72;
        for (let bk = 0; bk < 8; bk++) {
          const ang = (bk / 8) * Math.PI * 2;
          const bx = c.cx + Math.cos(ang) * bR77;
          const by = c.cy + Math.sin(ang) * bR77;
          ctx.fillStyle = 'rgba(224, 242, 254, 0.75)';
          ctx.strokeStyle = 'rgba(3, 105, 161, 0.75)';
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.arc(bx, by, 1.65, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        // 6× Outer Wafer-Edge Guide Pins (76) just outside waferR on Bump Plate (74) rim
        const gpR76 = waferR + Math.max(1.8, (suscR - waferR) * 0.45);
        for (let gk = 0; gk < 6; gk++) {
          const ang = ((gk * 60 + 22) * Math.PI) / 180.0;
          const gx = c.cx + Math.cos(ang) * gpR76;
          const gy = c.cy + Math.sin(ang) * gpR76;
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(gx, gy, 1.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Radial Pyrometer viewing slots on Bump Plate (74): Slot 78 (~11 o'clock) for Pyro 1 (220) & Slot 73 (~5 o'clock) for Pyro 2 (230)!
        const angPyro1 = (-116.0 * Math.PI) / 180.0; // ~11 o'clock (clear of 10 o'clock inlet & 12 o'clock Lift Arm!)
        const angPyro2 = (64.0 * Math.PI) / 180.0;   // ~5 o'clock (180° opposite Pyro 1, clear of 4 o'clock inlet!)
        const drawBumpPlatePyroSlotAndProbe = (angRad, rSlotInFrac, rSlotOutFrac) => {
          const rIn = waferR * rSlotInFrac;
          const rOut = suscR * rSlotOutFrac;
          const xIn = c.cx + Math.cos(angRad) * rIn;
          const yIn = c.cy + Math.sin(angRad) * rIn;
          const xOut = c.cx + Math.cos(angRad) * rOut;
          const yOut = c.cy + Math.sin(angRad) * rOut;
          const xProbe0 = c.cx + Math.cos(angRad) * (c.rad + 12.0);
          const yProbe0 = c.cy + Math.sin(angRad) * (c.rad + 12.0);
          const xProbe1 = c.cx + Math.cos(angRad) * (c.rad + 1.0);
          const yProbe1 = c.cy + Math.sin(angRad) * (c.rad + 1.0);

          ctx.save();
          // Radial viewing slot (78 / 73) cut into Quartz Bump Plate (74)
          ctx.strokeStyle = '#1e3a8a';
          ctx.lineWidth = 4.2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(xIn, yIn);
          ctx.lineTo(xOut, yOut);
          ctx.stroke();
          ctx.strokeStyle = '#bae6fd';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(xIn, yIn);
          ctx.lineTo(xOut, yOut);
          ctx.stroke();

          // Dashed blue optical sightline from probe (220 / 230) straight into viewing slot (78 / 73)
          ctx.setLineDash([2.6, 2.0]);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(xProbe1, yProbe1);
          ctx.lineTo(xIn, yIn);
          ctx.stroke();
          ctx.setLineDash([]);

          // External optical probe barrel (220 / 230) outside chamber wall
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 4.2;
          ctx.lineCap = 'butt';
          ctx.beginPath();
          ctx.moveTo(xProbe0, yProbe0);
          ctx.lineTo(xProbe1, yProbe1);
          ctx.stroke();
          ctx.strokeStyle = '#dbeafe';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(xProbe0, yProbe0);
          ctx.lineTo(xProbe1, yProbe1);
          ctx.stroke();
          ctx.restore();
          return {
            tipX: c.cx + Math.cos(angRad) * (c.rad + 15.0),
            tipY: c.cy + Math.sin(angRad) * (c.rad + 15.0)
          };
        };
        this.flaTopPyro1Tip = drawBumpPlatePyroSlotAndProbe(angPyro1, 0.72, 0.96);
        this.flaTopPyro2Tip = drawBumpPlatePyroSlotAndProbe(angPyro2, 0.72, 1.00);

        // 4. 12 o'clock (Top) Twin Pivoting Curved Lift Arms (11) + 4× Support Pins (12) + Drive Base (13) per US20230047855A1 FIG. 5!
        //    - Two symmetric swan-neck curved arms hinged at 12 o'clock Drive Base (13)
        //    - Process (isArmUpTop === false): Arms pivot OUTWARD (退避) clear of wafer heating zone!
        //    - Transfer (isArmUpTop === true): Arms pivot INWARD beneath wafer (solid amber) with 4× Support Pins (12)
        //      lifting the 780 µm wafer off the stationary Bump Plate, with faint dashed ghost showing retracted park position!
        const pivotY = c.cy - c.rad - 2.0;
        const drawFig5CurvedArm = (sideSign, swingDeg, isGhost, isActive) => {
          const pvX = c.cx + sideSign * 4.8;
          const rotRad = (sideSign * -swingDeg * Math.PI) / 180.0; // Positive swingDeg opens OUTWARD!
          // Local coordinates relative to (pvX, pivotY), extending downward (+y) across the wafer per FIG. 5
          const L = c.rad * 1.56;
          const wR = waferR;
          const pts = [
            [0, 0],
            [sideSign * (wR * 0.14), L * 0.28],
            [sideSign * (wR * 0.66), L * 0.44],
            [sideSign * (wR * 0.72), L * 0.68],
            [sideSign * (wR * 0.52), L * 0.88],
            [sideSign * (wR * 0.34), L * 0.99]
          ];
          // Two Support Pins (12) on each curved arm: waist pin (~64% length) + tip pin (~97% length)
          const pinLocals = [
            [sideSign * (wR * 0.68), L * 0.65],
            [sideSign * (wR * 0.36), L * 0.97]
          ];
          ctx.save();
          ctx.translate(pvX, pivotY);
          ctx.rotate(rotRad);
          if (isGhost) {
            ctx.setLineDash([3.0, 2.6]);
            ctx.strokeStyle = 'rgba(203, 213, 225, 0.34)';
            ctx.lineWidth = 1.6;
          } else {
            ctx.strokeStyle = isActive ? '#fbbf24' : 'rgba(203, 213, 225, 0.78)';
            ctx.lineWidth = isActive ? 3.2 : 2.3;
          }
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          ctx.bezierCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
          ctx.bezierCurveTo(pts[3][0], L * 0.80, pts[4][0], pts[4][1], pts[5][0], pts[5][1]);
          ctx.stroke();
          ctx.setLineDash([]);
          for (const [px, py] of pinLocals) {
            if (isGhost) {
              ctx.strokeStyle = 'rgba(203, 213, 225, 0.38)';
              ctx.lineWidth = 0.8;
              ctx.beginPath();
              ctx.arc(px, py, 1.9, 0, Math.PI * 2);
              ctx.stroke();
            } else {
              ctx.fillStyle = isActive ? '#fef08a' : '#e2e8f0';
              ctx.strokeStyle = isActive ? '#b45309' : '#334155';
              ctx.lineWidth = isActive ? 1.15 : 0.9;
              ctx.beginPath();
              ctx.arc(px, py, isActive ? 2.6 : 1.9, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }
          ctx.restore();
        };

        ctx.save();
        // Clip arms cleanly inside outer chamber circle
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad + 1.0, 0, Math.PI * 2);
        ctx.clip();
        if (isArmUpTop) {
          // Faint dashed retracted park position (swung outward 14°) + bright solid active inward position (0°)
          drawFig5CurvedArm(-1, 14.0, true, false);
          drawFig5CurvedArm(1, 14.0, true, false);
          drawFig5CurvedArm(-1, 0.0, false, true);
          drawFig5CurvedArm(1, 0.0, false, true);
        } else {
          // Process state: arms swung OUTWARD (14°) parked away from wafer center!
          drawFig5CurvedArm(-1, 14.0, false, false);
          drawFig5CurvedArm(1, 14.0, false, false);
        }
        ctx.restore();

        // 5. Stationary 300 mm Silicon Wafer Perimeter (amber highlight when lifted by Single-Side Lift Arm; 0 RPM)
        if (isArmUpTop) {
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.50)';
          ctx.lineWidth = 4.2;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, waferR + 1.0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.strokeStyle = isArmUpTop ? '#fde047' : (flashI > 0.08 ? 'rgba(255, 255, 255, 0.96)' : 'rgba(254, 240, 138, 0.90)');
        ctx.lineWidth = isArmUpTop ? 2.1 : 1.8;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2);
        ctx.stroke();

        // Static orientation notch at 6 o'clock (0 RPM)
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(c.cx, c.cy + waferR - 3.5, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        // When Single-Side Lift Arm is raised: emerald Robot Transfer arrows entering from Left 9 o'clock Gate Valve
        if (isArmUpTop) {
          const rX0 = c.cx - c.rad * 1.04;
          const rX1 = c.cx - c.rad * 0.34;
          for (const dyOff of [-10, 10]) {
            const ay = c.cy + dyOff;
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.lineWidth = 3.2;
            ctx.beginPath(); ctx.moveTo(rX0 + 4, ay); ctx.lineTo(rX1 - 4, ay); ctx.stroke();
            ctx.strokeStyle = '#34d399';
            ctx.lineWidth = 1.65;
            ctx.beginPath(); ctx.moveTo(rX0 + 4, ay); ctx.lineTo(rX1 - 4, ay); ctx.stroke();
            ctx.fillStyle = '#34d399';
            ctx.beginPath(); ctx.moveTo(rX1, ay); ctx.lineTo(rX1 - 5.5, ay - 3.0); ctx.lineTo(rX1 - 5.5, ay + 3.0); ctx.closePath(); ctx.fill();
            ctx.beginPath(); ctx.moveTo(rX0, ay); ctx.lineTo(rX0 + 5.5, ay - 3.0); ctx.lineTo(rX0 + 5.5, ay + 3.0); ctx.closePath(); ctx.fill();
          }
        }

        // 6. Stationary status badge inside wafer center (0 RPM)
        ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.lineWidth = 2.6;
        const statTxt = isArmUpTop ? '▲ Lift Arm 抬起' : '0 RPM · 靜止';
        ctx.strokeText(statTxt, c.cx, c.cy);
        ctx.fillStyle = isArmUpTop ? '#fde047' : (flashI > 0.08 ? '#e0f2fe' : '#fef08a');
        ctx.fillText(statTxt, c.cx, c.cy);

        // 7. Left 9 o'clock Gate-Valve-Side ATM Exhaust Arc (purple)
        const exArcRad = (s.exhaustArcDeg || 26) * (Math.PI / 180);
        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = 4.0;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, Math.PI - exArcRad, Math.PI + exArcRad);
        ctx.stroke();

        ctx.restore();
        return;
      }

      if (isMattsonHeliosTop) {
        // =========================================================================
        // MATTSON HELIOS® XP TOP-DOWN OVERLAY (100% ALIGNED WITH WO2009109896A1 FIG. 1–6 SIDE VIEW):
        //   - Translucent Single-Layer Same-Direction Parallel Upper (18) & Lower (19) Linear Halogen Lamp Banks
        //     (confirmed per physical tool & WO2009109896A1 Fig. 1; vertical parallel lines matching Side View tube end-faces)
        //   - Right 3 o'clock Multi-Zone Porous Quartz Side Inlet Plate (26/60/61)
        //   - Lower Central Bearing Assembly: Concentric Wafer Tray (22) + Ø~10 mm Central Shaft (32) + Central Cage/Ball Bearing at r=0 (NO outer ball ring!)
        //   - 300 mm Rotating Silicon Wafer (2) + Short Pins (29/30) underneath overhanging Guide Ring / HotShield™ inner upper lip (R_lip_in < 150 mm)
        //   - Upper Semi-Transparent Porous Quartz Distribution Plate / Liner Plate (36): central porous dot array (42/44) + outer solid rim (46)
        //   - Open-Ring Collar Ring (38) with Notch (48) at upper-right (1–2 o'clock)
        //   - 145° Bent & Flattened Rectangular-Outlet TGF Tube (40/50/52/54) entering eccentrically/tangentially into Notch (48)
        // =========================================================================
        const hel = s.heliosThermalModel ? s.heliosThermalModel.getState() : null;
        const dtecTop = hel ? hel.dtecTopRatio : (s.params.dtecTopRatio !== undefined ? s.params.dtecTopRatio : 0.50);
        const dtecBot = 1.0 - dtecTop;
        const hsInR = c.rad * ((s.RhsIn || 0.143) / s.R);
        const hsOutR = c.rad * ((s.RhsOut || 0.174) / s.R);
        const pinR = c.rad * ((s.RsharpPin || 0.105) / s.R);
        const trayR = c.rad * ((s.Rtray || 0.162) / s.R);
        const linerR = c.rad * ((s.Rliner || 0.178) / s.R);
        const porousR = c.rad * ((s.RlinerPorous || 0.146) / s.R);
        const collarInR = c.rad * ((s.RcollarIn || 0.166) / s.R);
        const collarOutR = c.rad * ((s.RcollarOut || 0.174) / s.R);
        const shaftR = Math.max(4.6, c.rad * ((s.Rshaft || 0.005) / s.R));
        const bearingOutR = Math.max(shaftR + 5.8, c.rad * ((s.RbearingOut || 0.014) / s.R));
        const nCenterBalls = s.heliosBearingBallCount || 10;
        const pxPerMH = c.rad / s.R;
        const hGeom = this.heliosTopGeom || {
          sqHalfW: c.rad * ((s.heliosHalfW || s.rFluidMax) / s.R),
          sqHalfH: c.rad * ((s.heliosHalfH || s.rFluidMax) / s.R),
          sqCorner: c.rad * ((s.heliosCornerRad || 0.08 * s.R) / s.R),
          wallThick: Math.max(6.5, Math.min(9.5, c.rad * 0.052)),
          sqOuterL: c.cx - c.rad - 7,
          sqOuterR: c.cx + c.rad + 7,
          sqOuterT: c.cy - c.rad - 7,
          sqOuterB: c.cy + c.rad + 7,
          exhHalfH: Math.max(13, (s.heliosExhHalfZ || (s.R * 0.41)) * pxPerMH),
          inDuctHalfH: Math.max(12, c.rad * 0.22),
          tgfEntryY: c.cy - c.rad * 0.65
        };
        const sqHalfW = hGeom.sqHalfW;
        const sqHalfH = hGeom.sqHalfH;
        const sqCorner = hGeom.sqCorner;
        const inPlateHalfH = Math.min(sqHalfH - sqCorner - 1, (s.heliosInletHalfZ || (s.R * 0.84)) * pxPerMH);

        ctx.save();

        // 1. Translucent Single-Layer Same-Direction Parallel Linear Halogen Lamp Banks (18 upper solid yellow, 19 lower dashed orange)
        //    Both banks run vertically (along z-axis) in exact 3D correspondence with Side View circular tube end-faces (WO2009109896A1 Fig. 1)
        ctx.save();
        this.roundRect(ctx, c.cx - sqHalfW + 1, c.cy - sqHalfH + 1, (sqHalfW - 1) * 2, (sqHalfH - 1) * 2, Math.max(2, sqCorner - 1));
        ctx.clip();

        const nLampsParallel = 11;
        const spanX = sqHalfW * 0.88;
        const stepXTop = nLampsParallel > 1 ? ((2 * spanX) / (nLampsParallel - 1)) : 0;
        const lowerOffsetX = Math.max(2.0, Math.min(3.5, stepXTop * 0.14));

        // Upper Linear Halogen Lamps (18): solid translucent warm yellow vertical lines
        const alphaTop = 0.14 + 0.22 * dtecTop;
        ctx.strokeStyle = `rgba(253, 224, 71, ${alphaTop.toFixed(2)})`;
        ctx.setLineDash([]);
        ctx.lineWidth = Math.max(2.0, c.rad * 0.020);
        for (let k = 0; k < nLampsParallel; k++) {
          const frac = (k / (nLampsParallel - 1)) * 2 - 1;
          const lx = c.cx + frac * spanX;
          ctx.beginPath();
          ctx.moveTo(lx, c.cy - sqHalfH);
          ctx.lineTo(lx, c.cy + sqHalfH);
          ctx.stroke();
        }

        // Lower Linear Halogen Lamps (19): dashed warm orange vertical lines (parallel, slight offset for clear upper/lower legibility)
        const alphaBot = 0.14 + 0.22 * dtecBot;
        ctx.strokeStyle = `rgba(251, 146, 60, ${alphaBot.toFixed(2)})`;
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = Math.max(1.8, c.rad * 0.018);
        for (let k = 0; k < nLampsParallel; k++) {
          const frac = (k / (nLampsParallel - 1)) * 2 - 1;
          const lxBot = c.cx + frac * spanX + lowerOffsetX;
          ctx.beginPath();
          ctx.moveTo(lxBot, c.cy - sqHalfH);
          ctx.lineTo(lxBot, c.cy + sqHalfH);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();

        // 2. Right Square Wall Multi-Layer Vertical Porous Quartz Side Inlet Plate (26/60/61, Fig. 2 & Fig. 3)
        const xRightWall = c.cx + sqHalfW - 0.8;
        const plateW = Math.max(7.5, Math.min(11.5, c.rad * 0.062));
        const plateX = xRightWall - plateW;
        const plateTop = c.cy - inPlateHalfH;
        const plateH = inPlateHalfH * 2;
        ctx.save();
        // Outer backing porous layer (60/61) flush against square right wall
        ctx.fillStyle = 'rgba(186, 230, 253, 0.44)';
        ctx.fillRect(plateX, plateTop, plateW, plateH);
        // Inner vertical porous plate strip (26) + separator seam showing multi-layer structure (26/60/61)
        ctx.fillStyle = 'rgba(224, 242, 254, 0.56)';
        ctx.fillRect(plateX, plateTop, plateW * 0.42, plateH);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.94)';
        ctx.lineWidth = 1.15;
        ctx.strokeRect(plateX, plateTop, plateW, plateH);
        ctx.strokeStyle = 'rgba(3, 105, 161, 0.78)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(plateX + plateW * 0.48, plateTop + 1);
        ctx.lineTo(plateX + plateW * 0.48, plateTop + plateH - 1);
        ctx.stroke();
        // Multi-zone partition ticks (zones 66/67/68) & porous hole dots along full plate height
        for (const divFrac of [-0.33, 0.33]) {
          const dy = c.cy + divFrac * inPlateHalfH;
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(plateX, dy);
          ctx.lineTo(xRightWall, dy);
          ctx.stroke();
        }
        ctx.fillStyle = '#e0f2fe';
        const nPlateDots = 15;
        const dotX = plateX + plateW * 0.24;
        for (let dk = 0; dk < nPlateDots; dk++) {
          const dy = plateTop + ((dk + 0.5) / nPlateDots) * plateH;
          ctx.beginPath();
          ctx.arc(dotX, dy, 1.05, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // 3. Concentric Translucent Quartz Wafer Tray (22)
        ctx.save();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, trayR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.06)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
        ctx.lineWidth = 1.15;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // 4. 300 mm Rotating Silicon Wafer (2) drawn FIRST underneath the overhanging Guide Ring / HotShield™ inner lip
        ctx.save();
        ctx.translate(c.cx, c.cy);
        ctx.rotate(-this.rotPhase);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(-waferR + 2, 0); ctx.lineTo(waferR - 2, 0);
        ctx.moveTo(0, -waferR + 2); ctx.lineTo(0, waferR - 2);
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(0, Math.min(waferR - 3.5, hsInR - 3.5), 3.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.restore();

        // 4b. Tilting Transparent Quartz Ring-Tilt Tray / Ring Basement (PN 58600071 / US6752625B1 part 30, r = 166..179 mm)
        //     Right side (3 o'clock) rests on Fulcrum Pivot Axis (58500059/58500029); Left side (9 o'clock Door) lifts up/down!
        const isRingTiltedTop = !!(s.ringTiltRaised || (s.params && s.params.liftPinsRaised));
        const rbInR = c.rad * ((s.RringBaseIn || 0.166) / s.R);
        const rbOutR = c.rad * ((s.RringBaseOut || 0.179) / s.R);
        const segNailR = c.rad * ((s.RsegNail || 0.1725) / s.R);
        ctx.save();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, rbOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, rbInR, 0, Math.PI * 2, true);
        ctx.fillStyle = isRingTiltedTop ? 'rgba(253, 224, 71, 0.22)' : 'rgba(186, 230, 253, 0.22)';
        ctx.fill('evenodd');
        ctx.strokeStyle = isRingTiltedTop ? 'rgba(245, 158, 11, 0.82)' : 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 1.05;
        ctx.setLineDash([4, 2.5]);
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, rbOutR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // 5. 6-Segment Thin SiC Guide Ring / HotShield™ (6×60° annular segments per US6752625B1 Fig. 1)
        //    Drawn ABOVE 300 mm wafer; when Ring-Tilt is raised, Door-side (Left) half lifts upward around Right Fulcrum Axis!
        ctx.save();
        const segCount = 6;
        const segStepRad = (Math.PI * 2) / segCount;
        for (let sk = 0; sk < segCount; sk++) {
          const a0 = sk * segStepRad;
          const a1 = (sk + 1) * segStepRad;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, hsOutR, a0, a1, false);
          ctx.arc(c.cx, c.cy, hsInR, a1, a0, true);
          ctx.closePath();
          const isDoorSideSeg = (sk === 2 || sk === 3);
          if (isRingTiltedTop && isDoorSideSeg) {
            ctx.fillStyle = 'rgba(251, 191, 36, 0.68)';
          } else {
            ctx.fillStyle = (sk % 2 === 0) ? 'rgba(234, 88, 12, 0.56)' : 'rgba(249, 115, 22, 0.52)';
          }
          ctx.fill();
        }
        // Faint dashed hidden-edge circle showing the 300 mm wafer outer perimeter (R=150 mm) tucked beneath the thin SiC ring
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.36)';
        ctx.lineWidth = 0.95;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        // Crisp inner rim & outer rim of 6-Segment Thin SiC Guide Ring / HotShield™
        ctx.strokeStyle = 'rgba(254, 215, 170, 0.96)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, hsInR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(253, 186, 116, 0.92)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, hsOutR, 0, Math.PI * 2);
        ctx.stroke();
        // Luminous amber arc highlighting the lifted Door-side half (9 o'clock) when Ring-Tilt is active
        if (isRingTiltedTop) {
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, hsInR, Math.PI * 0.60, Math.PI * 1.40);
          ctx.stroke();
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, hsOutR, Math.PI * 0.60, Math.PI * 1.40);
          ctx.stroke();
        }
        // 6 crisp radial segment seam lines at 0° / 60° / 120° / 180° / 240° / 300° (US6752625B1 Fig. 1)
        for (let sk = 0; sk < segCount; sk++) {
          const ang = sk * segStepRad;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          const xIn = c.cx + cosA * hsInR;
          const yIn = c.cy + sinA * hsInR;
          const xOut = c.cx + cosA * hsOutR;
          const yOut = c.cy + sinA * hsOutR;
          ctx.strokeStyle = 'rgba(67, 20, 7, 0.94)';
          ctx.lineWidth = 1.45;
          ctx.beginPath();
          ctx.moveTo(xIn, yIn);
          ctx.lineTo(xOut, yOut);
          ctx.stroke();
          // Subtle bright bevel edge right alongside each 60° radial seam
          ctx.strokeStyle = 'rgba(255, 237, 213, 0.55)';
          ctx.lineWidth = 0.55;
          ctx.beginPath();
          ctx.moveTo(xIn - sinA * 0.9, yIn + cosA * 0.9);
          ctx.lineTo(xOut - sinA * 0.9, yOut + cosA * 0.9);
          ctx.stroke();
        }
        // 5b. 12× Quartz Segment Rest Nails (PN 58500023 / 32 — 2 per 60° segment at r = 172.5 mm)
        //     + Asymmetric Single-Side Ring-Tilt Hardware:
        //       * RIGHT (3 o'clock): Vertical Fulcrum Pivot Axis + twin Bearing Si Pivot Hinges (58500059 / 58500029)
        //       * LEFT (9 o'clock, Door side): Single-Side Door Tilt Lifter Actuator (22/27)
        for (let sk = 0; sk < segCount; sk++) {
          for (const subDeg of [15, 45]) {
            const angN = ((sk * 60 + subDeg) * Math.PI) / 180;
            const nxP = c.cx + Math.cos(angN) * segNailR;
            const nyP = c.cy - Math.sin(angN) * segNailR;
            ctx.fillStyle = isRingTiltedTop && Math.cos(angN) < 0 ? '#fef08a' : '#e0f2fe';
            ctx.strokeStyle = isRingTiltedTop && Math.cos(angN) < 0 ? '#b45309' : '#0369a1';
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.arc(nxP, nyP, 1.85, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }

        // Right-side Fulcrum Pivot Axis (dashed vertical hinge axis tangent to 3 o'clock Ring-Tilt Tray rim) + twin hinge pads ◎
        const pivAxisX = c.cx + rbOutR + 1.2;
        const pivHalfSpan = rbOutR * 0.44;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([3.5, 2.5]);
        ctx.beginPath();
        ctx.moveTo(pivAxisX, c.cy - pivHalfSpan);
        ctx.lineTo(pivAxisX, c.cy + pivHalfSpan);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const fDeg of [-20, 20]) {
          const angF = (fDeg * Math.PI) / 180;
          const fxP = c.cx + Math.cos(angF) * rbOutR;
          const fyP = c.cy - Math.sin(angF) * rbOutR;
          ctx.fillStyle = '#0c4a6e';
          ctx.beginPath();
          ctx.arc(fxP, fyP, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = isRingTiltedTop ? '#fef08a' : '#bae6fd';
          ctx.beginPath();
          ctx.arc(fxP, fyP, 1.65, 0, Math.PI * 2);
          ctx.fill();
        }
        this.heliosTopPivAxisX = pivAxisX;

        // Left-side (9 o'clock Door) Single-Side Tilt Lifter Actuator bracket (22/27)
        const liftX = c.cx - rbOutR - 1.0;
        const liftY = c.cy;
        if (isRingTiltedTop) {
          const lHalo = ctx.createRadialGradient(liftX, liftY, 1.5, liftX, liftY, 11.0);
          lHalo.addColorStop(0, 'rgba(253, 224, 71, 0.78)');
          lHalo.addColorStop(0.55, 'rgba(245, 158, 11, 0.30)');
          lHalo.addColorStop(1, 'rgba(245, 158, 11, 0)');
          ctx.fillStyle = lHalo;
          ctx.beginPath();
          ctx.arc(liftX, liftY, 11.0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = isRingTiltedTop ? '#f59e0b' : '#bae6fd';
        ctx.strokeStyle = isRingTiltedTop ? '#78350f' : '#0369a1';
        ctx.lineWidth = 1.15;
        ctx.fillRect(liftX - 3.6, liftY - 6.2, 6.2, 12.4);
        ctx.strokeRect(liftX - 3.6, liftY - 6.2, 6.2, 12.4);
        ctx.fillStyle = isRingTiltedTop ? '#fef08a' : '#0284c7';
        ctx.beginPath();
        ctx.arc(liftX - 0.5, liftY, 1.85, 0, Math.PI * 2);
        ctx.fill();
        this.heliosTopLiftX = liftX;
        this.heliosTopLiftY = liftY;

        // When Single-Side Tilted: crisp horizontal emerald Robot Wafer Transfer arrows entering from Left Door (14)
        if (isRingTiltedTop) {
          const arrX0 = c.cx - c.rad * 1.02;
          const arrX1 = c.cx - c.rad * 0.38;
          for (const dyOff of [-10, 10]) {
            const ay = c.cy + dyOff;
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.lineWidth = 3.2;
            ctx.beginPath();
            ctx.moveTo(arrX0 + 4, ay);
            ctx.lineTo(arrX1 - 4, ay);
            ctx.stroke();
            ctx.strokeStyle = '#34d399';
            ctx.lineWidth = 1.65;
            ctx.beginPath();
            ctx.moveTo(arrX0 + 4, ay);
            ctx.lineTo(arrX1 - 4, ay);
            ctx.stroke();
            ctx.fillStyle = '#34d399';
            ctx.beginPath();
            ctx.moveTo(arrX1, ay);
            ctx.lineTo(arrX1 - 5.5, ay - 3.0);
            ctx.lineTo(arrX1 - 5.5, ay + 3.0);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(arrX0, ay);
            ctx.lineTo(arrX0 + 5.5, ay - 3.0);
            ctx.lineTo(arrX0 + 5.5, ay + 3.0);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();

        // 6. Short Support Pins / Pads (29/30) fixed on rotating Wafer Tray (rotating synchronously with wafer)
        const sharpAnglesDeg = [30, 150, 270];
        for (const deg of sharpAnglesDeg) {
          const rad = (deg * Math.PI) / 180 + this.rotPhase;
          const px = c.cx + Math.cos(rad) * pinR;
          const py = c.cy - Math.sin(rad) * pinR;
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#0369a1';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(px, py - 3.0);
          ctx.lineTo(px + 2.6, py);
          ctx.lineTo(px, py + 3.0);
          ctx.lineTo(px - 2.6, py);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }

        // 7. Central Bearing & Ø~10 mm Rotating Wafer Tray Shaft (32) at EXACT center (r = 0)
        //    (Outer-radius big Ball Cage ring completely removed per WO2009109896A1 Fig. 1!)
        ctx.save();
        // Central Cage / Ball Bearing outer retainer ring around center shaft
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, bearingOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, shaftR + 0.8, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(203, 213, 225, 0.34)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.85)';
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, bearingOutR, 0, Math.PI * 2);
        ctx.stroke();

        // Central Bearing Balls orbiting inside central Cage at planetary speed (-0.5 * omega)
        const ballOrbitR = 0.5 * (shaftR + bearingOutR);
        const cBallDotR = Math.max(1.5, Math.min(2.4, (bearingOutR - shaftR) * 0.34));
        const cagePhase = -0.5 * this.rotPhase;
        for (let bk = 0; bk < nCenterBalls; bk++) {
          const bang = cagePhase + (bk * Math.PI * 2) / nCenterBalls;
          const bx = c.cx + Math.cos(bang) * ballOrbitR;
          const by = c.cy + Math.sin(bang) * ballOrbitR;
          ctx.fillStyle = '#e0f2fe';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.65;
          ctx.beginPath();
          ctx.arc(bx, by, cBallDotR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Central ~1 cm Wafer Tray Shaft (32) right at center (r = 0)
        const shGrad = ctx.createRadialGradient(c.cx - shaftR * 0.3, c.cy - shaftR * 0.3, shaftR * 0.1, c.cx, c.cy, shaftR);
        shGrad.addColorStop(0.0, '#ffffff');
        shGrad.addColorStop(0.5, '#bae6fd');
        shGrad.addColorStop(1.0, '#0284c7');
        ctx.fillStyle = shGrad;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, shaftR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Rotating index cross on Central Shaft (32)
        ctx.save();
        ctx.translate(c.cx, c.cy);
        ctx.rotate(-this.rotPhase);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(-shaftR * 0.68, 0); ctx.lineTo(shaftR * 0.68, 0);
        ctx.moveTo(0, -shaftR * 0.68); ctx.lineTo(0, shaftR * 0.68);
        ctx.stroke();
        ctx.restore();
        ctx.restore();

        // 8. Upper Semi-Transparent Porous Quartz Distribution Plate / Liner Plate (36, Fig. 2 / Fig. 3):
        //    - Outer solid rim (46): porousR .. linerR (light translucent quartz tint so HotShield™ remains clearly visible!)
        //    - Central porous array (42/44): regular circular hole dot matrix inside porousR
        ctx.save();
        // Outer solid rim (46) ring
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, linerR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, porousR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(196, 181, 253, 0.28)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(91, 33, 182, 0.92)';
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, linerR, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle boundary between central porous array (42/44) and solid rim (46)
        ctx.strokeStyle = 'rgba(221, 214, 254, 0.45)';
        ctx.lineWidth = 0.85;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, porousR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Regular circular hole dot matrix (42/44) across central porous region (translucent so wafer stays clear!)
        const holeStep = Math.max(10.5, porousR * 0.21);
        const maxHoleR = porousR - holeStep * 0.35;
        const minHoleClearR = bearingOutR + 5.5;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.strokeStyle = 'rgba(3, 105, 161, 0.92)';
        ctx.lineWidth = 0.9;
        for (let gy = -maxHoleR; gy <= maxHoleR; gy += holeStep) {
          for (let gx = -maxHoleR; gx <= maxHoleR; gx += holeStep) {
            const rH = Math.hypot(gx, gy);
            if (rH > maxHoleR || rH < minHoleClearR) continue;
            ctx.beginPath();
            ctx.arc(c.cx + gx, c.cy + gy, 2.35, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        ctx.restore();

        // 9. Open-Ring Collar Ring (38) inside Liner Plate outer rim with Notch (48) at upper-right (1–2 o'clock)
        //    Canvas angle 0 = 3 o'clock, negative = CCW upward -> notch spans -54° to -22° (1–2 o'clock!)
        const notchDegStart = s.heliosCollarNotchDegStart !== undefined ? s.heliosCollarNotchDegStart : 22;
        const notchDegEnd = s.heliosCollarNotchDegEnd !== undefined ? s.heliosCollarNotchDegEnd : 54;
        const aNotchLow = -(notchDegStart * Math.PI) / 180;  // ~ -22° (lower lip of notch, closer to 2-3 o'clock)
        const aNotchHigh = -(notchDegEnd * Math.PI) / 180;   // ~ -54° (upper lip of notch, closer to 1 o'clock)
        ctx.save();
        ctx.beginPath();
        // Trace closed ~328° arc clockwise from aNotchLow around bottom/left/top to aNotchHigh
        ctx.arc(c.cx, c.cy, collarOutR, aNotchLow, aNotchHigh + Math.PI * 2, false);
        ctx.arc(c.cx, c.cy, collarInR, aNotchHigh + Math.PI * 2, aNotchLow, true);
        ctx.closePath();
        ctx.fillStyle = 'rgba(125, 211, 252, 0.55)';
        ctx.fill();
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        // Emphasize the two lips of Notch (48) so the opening is unmistakable
        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 2.2;
        for (const aN of [aNotchLow, aNotchHigh]) {
          ctx.beginPath();
          ctx.moveTo(c.cx + Math.cos(aN) * collarInR, c.cy + Math.sin(aN) * collarInR);
          ctx.lineTo(c.cx + Math.cos(aN) * collarOutR, c.cy + Math.sin(aN) * collarOutR);
          ctx.stroke();
        }
        ctx.restore();

        // 10. 145° Bent & Flattened Rectangular-Outlet TGF Tube (40 / 50 / 52 / 54, WO2009109896A1 Fig. 2 & Fig. 3)
        //     Enters horizontally from upper-right of square right wall (50) -> clear ~145° bend (52) in corner space
        //     -> flattens to wide rectangular outlet (54) inserted eccentrically/obliquely into Collar Ring Notch (48).
        const aNotchMid = 0.5 * (aNotchLow + aNotchHigh);
        const wRound = Math.max(4.0, c.rad * 0.032);
        const wFlat = Math.max(10.8, c.rad * 0.088);

        const p0x = c.cx + sqHalfW - 0.5;
        const p0y = hGeom.tgfEntryY;
        const p1x = c.cx + sqHalfW * 0.84;
        const p1y = p0y;
        const p2x = c.cx + (collarOutR + 1.5) * Math.cos(aNotchMid);
        const p2y = c.cy + (collarOutR + 1.5) * Math.sin(aNotchMid);
        // Outlet runs obliquely/eccentrically through the notch (offset slightly above-left of wafer center per Fig. 2)
        const dirInAng = Math.atan2(p2y - p1y, p2x - p1x) + 0.14;
        const nozLen = Math.max(20, c.rad * 0.17);
        const p3x = p2x + Math.cos(dirInAng) * nozLen;
        const p3y = p2y + Math.sin(dirInAng) * nozLen;

        const unitPerp = (ax, ay, bx, by) => {
          const dx = bx - ax;
          const dy = by - ay;
          const len = Math.hypot(dx, dy) || 1;
          return [-dy / len, dx / len];
        };
        const [n01x, n01y] = unitPerp(p0x, p0y, p1x, p1y);
        const [n12x, n12y] = unitPerp(p1x, p1y, p2x, p2y);
        const [n23x, n23y] = unitPerp(p2x, p2y, p3x, p3y);
        const nBx = 0.5 * (n01x + n12x);
        const nBy = 0.5 * (n01y + n12y);
        const nBlen = Math.hypot(nBx, nBy) || 1;
        const nbux = nBx / nBlen;
        const nbuy = nBy / nBlen;

        ctx.save();
        this.roundRect(ctx, c.cx - sqHalfW + 0.5, c.cy - sqHalfH + 0.5, (sqHalfW - 0.5) * 2, (sqHalfH - 0.5) * 2, Math.max(2, sqCorner - 0.5));
        ctx.clip();

        const tgfGradTop = ctx.createLinearGradient(p0x, p0y, p3x, p3y);
        tgfGradTop.addColorStop(0.0, 'rgba(224, 242, 254, 0.94)');
        tgfGradTop.addColorStop(0.55, 'rgba(186, 230, 253, 0.92)');
        tgfGradTop.addColorStop(1.0, 'rgba(125, 211, 252, 0.90)');

        ctx.beginPath();
        ctx.moveTo(p0x + n01x * wRound, p0y + n01y * wRound);
        ctx.lineTo(p1x + nbux * wRound, p1y + nbuy * wRound);
        ctx.lineTo(p2x + n12x * wRound * 1.05, p2y + n12y * wRound * 1.05);
        ctx.lineTo(p3x + n23x * wFlat, p3y + n23y * wFlat);
        ctx.lineTo(p3x - n23x * wFlat, p3y - n23y * wFlat);
        ctx.lineTo(p2x - n12x * wRound * 1.05, p2y - n12y * wRound * 1.05);
        ctx.lineTo(p1x - nbux * wRound, p1y - nbuy * wRound);
        ctx.lineTo(p0x - n01x * wRound, p0y - n01y * wRound);
        ctx.closePath();
        ctx.fillStyle = tgfGradTop;
        ctx.fill();
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.9;
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Specular highlight along the tube centerline
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(p0x, p0y);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.lineTo(p3x, p3y);
        ctx.stroke();

        // Round inlet end (50) at square right wall upper area
        ctx.fillStyle = 'rgba(240, 249, 255, 0.96)';
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(p0x - 1, p0y, wRound * 0.42, wRound, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 145° bend knuckle (52)
        ctx.beginPath();
        ctx.arc(p1x, p1y, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = '#f0f9ff';
        ctx.fill();
        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Wide rectangular outlet lip (54)
        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(p3x + n23x * wFlat, p3y + n23y * wFlat);
        ctx.lineTo(p3x - n23x * wFlat, p3y - n23y * wFlat);
        ctx.stroke();

        this.drawFlowArrow(
          ctx,
          p3x + Math.cos(dirInAng) * 2,
          p3y + Math.sin(dirInAng) * 2,
          p3x + Math.cos(dirInAng) * 12,
          p3y + Math.sin(dirInAng) * 12,
          '#0369a1',
          1.4
        );
        ctx.restore();

        this.heliosTopTgfBendX = p1x;
        this.heliosTopTgfBendY = p1y;
        this.heliosTopTgfEntryX = p0x;
        this.heliosTopTgfEntryY = p0y;
        this.heliosTopNotchX = c.cx + Math.cos(aNotchMid) * (0.5 * (collarInR + collarOutR));
        this.heliosTopNotchY = c.cy + Math.sin(aNotchMid) * (0.5 * (collarInR + collarOutR));
        this.heliosTopCollarR = 0.5 * (collarInR + collarOutR);
        this.heliosTopLinerR = linerR;
        this.heliosTopBearingR = bearingOutR;

        // 11. CCW Rotation Direction Arrow + RPM indicator (pauses cleanly to 0 RPM when Ring-Tilt Transfer is active!)
        if (!isRingTiltedTop && s.params.rpm > 0.5) {
          const indR = Math.max(bearingOutR + 8, waferR * 0.28);
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
          ctx.lineWidth = 1.45;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, indR, -0.45, -1.65, true);
          ctx.stroke();
          const ax = c.cx + Math.cos(-1.65) * indR;
          const ay = c.cy + Math.sin(-1.65) * indR;
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(ax, ay, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.lineWidth = 2.6;
        const rpmTxt = isRingTiltedTop ? '0 RPM (傳片停止)' : `↺ ${Math.round(s.params.rpm)} RPM`;
        const rpmLblY = c.cy - bearingOutR - 11;
        ctx.strokeText(rpmTxt, c.cx, rpmLblY);
        ctx.fillStyle = isRingTiltedTop ? '#fde047' : '#fef08a';
        ctx.fillText(rpmTxt, c.cx, rpmLblY);

        // 12. Square Wall Straight Port Highlight Bars: Right Vertical Side Inlet & Left Door-side Exhaust
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(c.cx + sqHalfW - 0.5, c.cy - inPlateHalfH);
        ctx.lineTo(c.cx + sqHalfW - 0.5, c.cy + inPlateHalfH);
        ctx.stroke();

        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(c.cx - sqHalfW + 0.5, c.cy - hGeom.exhHalfH);
        ctx.lineTo(c.cx - sqHalfW + 0.5, c.cy + hGeom.exhHalfH);
        ctx.stroke();

        ctx.restore();
        return;
      }

      if (isPyraTop) {
        // =========================================================================
        // AMAT PRODUCER® PYRA® ANNEAL TWIN SITE TOP-DOWN OVERLAY (v92):
        //   - Site A (Left circular cavity) + Central Common Chamber Wall & Narrow Inter-Site Passage + Site B (Right circular cavity)
        //   - Site A (3 o'clock inner side) & Site B (9 o'clock inner side) Inner-Bottom Exhaust floor ports
        //     (both drop-legs converge beneath floor to ONE shared PCV -> Dry Pump)
        //   - Each site displays: 300 mm Wafer (0 RPM), Dual-Zone Heater boundary (r=95mm dashed),
        //     Matte Showerhead hole-array projection, and synchronized 3×120° Lift Pins (PIN1/PIN2/PIN3)
        // =========================================================================
        const pedR = c.rad * ((s.Rpedestal || 0.155) / s.R);
        const inZoneR = c.rad * ((s.RinnerZone || 0.095) / s.R);
        const shR = c.rad * ((s.Rshowerhead || 0.158) / s.R);
        const topLpP = this.getTopLiftPinSpec();
        const topPinsRaisedP = !!(topLpP && topLpP.raised);
        const pxPerM = c.rad / s.R;

        const siteCenters = (s.twinSites && s.twinSites.A && s.twinSites.B)
          ? [
            Object.assign(
              { id: 'A', label: 'SITE A', exhX: s.twinSites.A.exhX, exhZ: s.twinSites.A.exhZ, exhRad: s.twinSites.A.exhRad },
              this.physToCanvas(s.twinSites.A.cx, s.twinSites.A.cz)
            ),
            Object.assign(
              { id: 'B', label: 'SITE B', exhX: s.twinSites.B.exhX, exhZ: s.twinSites.B.exhZ, exhRad: s.twinSites.B.exhRad },
              this.physToCanvas(s.twinSites.B.cx, s.twinSites.B.cz)
            )
          ]
          : [{ id: 'A', label: 'SITE A', cx: c.cx, cy: c.cy, exhX: s.cx + 0.182, exhZ: s.cz, exhRad: 0.038 }];

        ctx.save();
        this.pyraTopExhA = null;
        this.pyraTopExhB = null;

        // 1. Render both communicating chambers (Site A left, Site B right) + each site's Inner-Bottom Exhaust port symbol
        for (const sc of siteCenters) {
          // Ceramic Heater Pedestal collar ring outside 300 mm wafer (waferR -> pedR)
          ctx.beginPath();
          ctx.arc(sc.cx, sc.cy, pedR, 0, Math.PI * 2);
          ctx.arc(sc.cx, sc.cy, waferR, 0, Math.PI * 2, true);
          ctx.fillStyle = 'rgba(180, 83, 9, 0.26)';
          ctx.fill('evenodd');
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.85)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(sc.cx, sc.cy, pedR, 0, Math.PI * 2);
          ctx.stroke();

          // Inner-Bottom Exhaust Port symbol (Site A 3 o'clock inner side, Site B 9 o'clock inner side, outside pedestal)
          if (Number.isFinite(sc.exhX) && Number.isFinite(sc.exhZ)) {
            const pExh = this.physToCanvas(sc.exhX, sc.exhZ);
            const portR = Math.max(5.5, Math.min(9.5, (sc.exhRad || 0.038) * pxPerM * 0.56));
            // Outer dashed suction capture ring
            ctx.save();
            ctx.fillStyle = 'rgba(124, 58, 237, 0.22)';
            ctx.beginPath();
            ctx.arc(pExh.cx, pExh.cy, portR * 1.48, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(196, 181, 253, 0.88)';
            ctx.setLineDash([2.5, 2]);
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.arc(pExh.cx, pExh.cy, portR * 1.48, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);

            // Downward exhaust port core (⊗ downward-into-floor symbol)
            ctx.fillStyle = 'rgba(76, 29, 149, 0.84)';
            ctx.strokeStyle = '#ddd6fe';
            ctx.lineWidth = 1.35;
            ctx.beginPath();
            ctx.arc(pExh.cx, pExh.cy, portR, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            const cr = portR * 0.48;
            ctx.strokeStyle = '#f5f3ff';
            ctx.lineWidth = 1.05;
            ctx.beginPath();
            ctx.moveTo(pExh.cx - cr, pExh.cy - cr); ctx.lineTo(pExh.cx + cr, pExh.cy + cr);
            ctx.moveTo(pExh.cx + cr, pExh.cy - cr); ctx.lineTo(pExh.cx - cr, pExh.cy + cr);
            ctx.stroke();

            // Subtle converging suction arrows from upper/lower outer annulus into the inner-bottom exhaust port
            this.drawFlowArrow(ctx, pExh.cx, pExh.cy - portR * 2.5, pExh.cx, pExh.cy - portR - 2, '#ddd6fe', 1.15);
            this.drawFlowArrow(ctx, pExh.cx, pExh.cy + portR * 2.5, pExh.cx, pExh.cy + portR + 2, '#ddd6fe', 1.15);
            ctx.restore();

            if (sc.id === 'A') this.pyraTopExhA = { cx: pExh.cx, cy: pExh.cy, r: portR };
            else if (sc.id === 'B') this.pyraTopExhB = { cx: pExh.cx, cy: pExh.cy, r: portR };
          }

          // Overhead Matte Showerhead hole-array projection (r <= shR)
          ctx.fillStyle = 'rgba(224, 242, 254, 0.28)';
          const holeRings = [0, 0.25, 0.50, 0.74, 0.92];
          const holeCounts = [1, 6, 12, 18, 24];
          for (let rk = 0; rk < holeRings.length; rk++) {
            const rr = holeRings[rk] * shR;
            const cnt = holeCounts[rk];
            for (let hk = 0; hk < cnt; hk++) {
              const a = (hk / cnt) * Math.PI * 2 + rk * 0.22;
              const hx = sc.cx + Math.cos(a) * rr;
              const hy = sc.cy + Math.sin(a) * rr;
              ctx.beginPath();
              ctx.arc(hx, hy, 1.0, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.arc(sc.cx, sc.cy, shR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Dual-Zone Resistive Heater Inner/Outer Boundary Circle (r = 95 mm dashed circle)
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.82)';
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(sc.cx, sc.cy, inZoneR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Stationary 300 mm Silicon Wafer Perimeter (amber highlight when Lift Pins raised; 0 RPM)
          if (topPinsRaisedP) {
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.48)';
            ctx.lineWidth = 4.0;
            ctx.beginPath();
            ctx.arc(sc.cx, sc.cy, waferR + 1.0, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.strokeStyle = topPinsRaisedP ? '#fde047' : 'rgba(253, 230, 138, 0.92)';
          ctx.lineWidth = topPinsRaisedP ? 2.0 : 1.65;
          ctx.beginPath();
          ctx.arc(sc.cx, sc.cy, waferR, 0, Math.PI * 2);
          ctx.stroke();

          // Static orientation notch at 6 o'clock (0 RPM)
          ctx.fillStyle = '#fde68a';
          ctx.beginPath();
          ctx.arc(sc.cx, sc.cy + waferR - 3.5, 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.9;
          ctx.stroke();

          // Crisp SITE A / SITE B pill centered inside each wafer (clear of PIN1/PIN2/PIN3)
          ctx.font = '700 8.4px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.lineWidth = 2.6;
          ctx.strokeText(sc.label, sc.cx, sc.cy - 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(sc.label, sc.cx, sc.cy - 2);
          if (c.rad >= 52) {
            ctx.font = '600 6.8px "SF Mono", "JetBrains Mono", monospace';
            ctx.strokeText('Ø300mm · r95', sc.cx, sc.cy + 9);
            ctx.fillStyle = '#fef08a';
            ctx.fillText('Ø300mm · r95', sc.cx, sc.cy + 9);
          }
        }

        // 3. Synchronized 3×120° Lift Pins (PIN1 / PIN2 / PIN3 at r = 95 mm) on BOTH Site A & Site B
        if (topLpP && topLpP.supported && Array.isArray(topLpP.pins) && topLpP.pins.length > 0) {
          const sleeveOutR = Math.max(4.6, Math.min(6.6, c.rad * 0.068));
          const sleeveInR = sleeveOutR * 0.54;
          const tickLen = 1.6;
          ctx.font = '700 7.2px "SF Mono", "JetBrains Mono", monospace';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';

          for (const pin of topLpP.pins) {
            if (!pin || !Number.isFinite(pin.x) || !Number.isFinite(pin.y)) continue;
            if (topPinsRaisedP) {
              const haloR = sleeveOutR * 2.0;
              const halo = ctx.createRadialGradient(pin.x, pin.y, sleeveInR * 0.4, pin.x, pin.y, haloR);
              halo.addColorStop(0, 'rgba(253, 224, 71, 0.72)');
              halo.addColorStop(0.50, 'rgba(245, 158, 11, 0.30)');
              halo.addColorStop(1, 'rgba(245, 158, 11, 0)');
              ctx.fillStyle = halo;
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, haloR, 0, Math.PI * 2);
              ctx.fill();

              ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveOutR + 1.0, 0, Math.PI * 2);
              ctx.fill();

              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
              ctx.arc(pin.x, pin.y, sleeveInR + 0.8, 0, Math.PI * 2, true);
              ctx.fillStyle = '#f59e0b';
              ctx.fill('evenodd');
              ctx.strokeStyle = '#fef08a';
              ctx.lineWidth = 1.05;
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
              ctx.stroke();

              ctx.fillStyle = '#fef08a';
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveInR * 0.92, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#b45309';
              ctx.lineWidth = 0.95;
              ctx.stroke();
            } else {
              ctx.strokeStyle = 'rgba(15, 23, 42, 0.82)';
              ctx.lineWidth = 2.2;
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
              ctx.stroke();

              ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveInR, 0, Math.PI * 2);
              ctx.fill();

              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
              ctx.arc(pin.x, pin.y, sleeveInR, 0, Math.PI * 2, true);
              ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
              ctx.fill('evenodd');

              ctx.strokeStyle = '#f8fafc';
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
              ctx.stroke();

              ctx.strokeStyle = '#334155';
              ctx.lineWidth = 1.0;
              ctx.beginPath();
              ctx.arc(pin.x, pin.y, sleeveInR, 0, Math.PI * 2);
              ctx.stroke();

              ctx.strokeStyle = 'rgba(226, 232, 240, 0.78)';
              ctx.lineWidth = 0.85;
              ctx.beginPath();
              ctx.moveTo(pin.x - sleeveOutR - tickLen, pin.y); ctx.lineTo(pin.x - sleeveOutR + 0.3, pin.y);
              ctx.moveTo(pin.x + sleeveOutR - 0.3, pin.y); ctx.lineTo(pin.x + sleeveOutR + tickLen, pin.y);
              ctx.moveTo(pin.x, pin.y - sleeveOutR - tickLen); ctx.lineTo(pin.x, pin.y - sleeveOutR + 0.3);
              ctx.moveTo(pin.x, pin.y + sleeveOutR - 0.3); ctx.lineTo(pin.x, pin.y + sleeveOutR + tickLen);
              ctx.stroke();
            }

            if (c.rad >= 44) {
              const normDeg = ((Number(pin.deg) % 360) + 360) % 360;
              const lblTxt = topPinsRaisedP ? `PIN${pin.index + 1}▲` : `PIN${pin.index + 1}`;
              let lx, ly;
              if (normDeg >= 45 && normDeg <= 135) {
                ctx.textAlign = 'left';
                lx = pin.x + sleeveOutR + 3.0;
                ly = pin.y - 0.5;
              } else {
                // Lower pins (PIN2 at 210°, PIN3 at 330°): center label cleanly below each pin
                // so Site A PIN3 & Site B PIN2 stay strictly inside their wafers and clear of Center Common Exhaust!
                ctx.textAlign = 'center';
                lx = pin.x;
                ly = pin.y + sleeveOutR + 6.0;
              }
              ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
              ctx.lineWidth = 2.4;
              ctx.strokeText(lblTxt, lx, ly);
              ctx.fillStyle = topPinsRaisedP ? '#fef08a' : '#f1f5f9';
              ctx.fillText(lblTxt, lx, ly);
            }
          }
        }

        ctx.restore();
        return;
      }

      if (isLaserDsaTop) {
        // =========================================================================
        // AMAT VANTAGE® ASTRA™ DSA TOP-DOWN OVERLAY (Right Inlet -> Left Door-side Exhaust):
        //   - Right 3 o'clock Main Process Gas Inlet arc (opposite Door)
        //   - Left 9 o'clock Open-Top Quartz Riverbed Flow-Guide -> Door-side Exhaust arc (NO flat baffle plate)
        //   - Heated Vacuum Chuck outer ring supporting stationary 300 mm wafer (0 RPM)
        //   - v99: SiC Shadow Ring (226) overlapping outermost 3 mm of 300 mm wafer + 3× Shadow Pins (SP1–SP3, r=158 mm)
        //     + 3× Wafer Lift Pins (LP1–LP3, r=95 mm) with Process / Two-Stage Transfer highlighting
        //   - Wide Continuous Top Quartz Window (Ø316 mm, covering full 300 mm wafer scan width; NO Window Purge)
        //   - External Moving Gantry optical head track + multi-pass Raster Scan lanes + 90° vertical Laser Line Beam
        // =========================================================================
        const chCfgDsaTop = s.getChamber();
        const dsaPinsRaised = !!(s.liftPinsRaised || (s.params && s.params.liftPinsRaised));
        const chuckR = c.rad * ((s.Rchuck || (s.Rwafer + 0.012)) / s.R);
        const winR = c.rad * ((s.Rwin || 0.158) / s.R);
        const pxPerM = c.rad / s.R;
        const dsa = s.dsaThermalModel ? s.dsaThermalModel.getState() : null;

        ctx.save();
        // Heated Vacuum Chuck collar ring outside 300 mm wafer
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, chuckR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(180, 83, 9, 0.28)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.84)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, chuckR, 0, Math.PI * 2);
        ctx.stroke();

        // Clip raster lanes, glowing thermal wake & line beam cleanly inside 300 mm wafer disk
        ctx.save();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, waferR - 0.5, 0, Math.PI * 2);
        ctx.clip();

        if (dsa) {
          // Faint dashed multi-pass Raster Scan guide tracks
          const lanes = dsa.rasterLanesZMm || [];
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
          ctx.setLineDash([3, 4]);
          ctx.lineWidth = 0.85;
          for (const zLaneMm of lanes) {
            const ly = c.cy - (zLaneMm * 1e-3) * pxPerM;
            ctx.beginPath();
            ctx.moveTo(c.cx - waferR, ly);
            ctx.lineTo(c.cx + waferR, ly);
            ctx.stroke();
          }
          ctx.setLineDash([]);

          if (!dsaPinsRaised) {
            // Active line-beam geometry (visual display strip width ~12 mm; physical dwell still uses beamWidthUm!)
            const beamVisWidthPx = Math.max(5.5, 0.012 * pxPerM); // ~12 mm display strip width
            const beamLenPx = Math.max(14, (dsa.beamLengthMm * 1e-3) * pxPerM);
            const bx = c.cx + (dsa.scanXMm * 1e-3) * pxPerM;
            const by = c.cy - (dsa.scanZMm * 1e-3) * pxPerM;
            const dir = dsa.scanDirection || 1; // +1: moving right, -1: moving left

            // Trailing decaying high-temperature wake behind the moving laser line beam
            const wakeLenPx = Math.max(36, 0.095 * pxPerM);
            const wakeX0 = bx;
            const wakeX1 = bx - dir * wakeLenPx;
            const wakeGrad = ctx.createLinearGradient(wakeX0, by, wakeX1, by);
            wakeGrad.addColorStop(0.0, 'rgba(254, 215, 170, 0.72)');
            wakeGrad.addColorStop(0.22, 'rgba(249, 115, 22, 0.54)');
            wakeGrad.addColorStop(0.58, 'rgba(220, 38, 38, 0.26)');
            wakeGrad.addColorStop(1.0, 'rgba(185, 28, 28, 0.0)');
            ctx.fillStyle = wakeGrad;
            const rectLeft = Math.min(wakeX0, wakeX1);
            ctx.fillRect(rectLeft, by - beamLenPx * 0.5, Math.abs(wakeX1 - wakeX0), beamLenPx);

            // Outer crimson-orange optical glow halo around the line beam
            const haloGrad = ctx.createLinearGradient(bx - beamVisWidthPx * 1.4, by, bx + beamVisWidthPx * 1.4, by);
            haloGrad.addColorStop(0.0, 'rgba(239, 68, 68, 0)');
            haloGrad.addColorStop(0.28, 'rgba(249, 115, 22, 0.65)');
            haloGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
            haloGrad.addColorStop(0.72, 'rgba(249, 115, 22, 0.65)');
            haloGrad.addColorStop(1.0, 'rgba(239, 68, 68, 0)');
            ctx.fillStyle = haloGrad;
            ctx.fillRect(bx - beamVisWidthPx * 1.4, by - beamLenPx * 0.54, beamVisWidthPx * 2.8, beamLenPx * 1.08);

            // Crisp bright incandescent white-gold line-beam core
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(bx - beamVisWidthPx * 0.26, by - beamLenPx * 0.5, beamVisWidthPx * 0.52, beamLenPx);
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.1;
            ctx.strokeRect(bx - beamVisWidthPx * 0.5, by - beamLenPx * 0.5, beamVisWidthPx, beamLenPx);

            // Directional scan vector cue beside active line beam
            this.drawFlowArrow(ctx, bx + dir * (beamVisWidthPx * 0.65), by, bx + dir * (beamVisWidthPx * 0.65 + 13), by, '#fef08a', 1.6);
          }
        }
        ctx.restore();

        // Stationary 300 mm Silicon Wafer perimeter (faint dashed under SiC Shadow Ring 3 mm overlap) & static orientation notch (0 RPM)
        ctx.strokeStyle = s.hasShadowRing ? 'rgba(253, 230, 138, 0.68)' : 'rgba(253, 230, 138, 0.92)';
        ctx.lineWidth = 1.5;
        if (s.hasShadowRing) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#fde68a';
        ctx.beginPath();
        ctx.arc(c.cx, c.cy + waferR - 4, 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.stroke();

        // v99: SiC Shadow Ring (226/300, US7923280B2) overlapping outermost 3 mm of 300 mm wafer + 3× Shadow Pins (SP1–SP3) + 3× Wafer Lift Pins (LP1–LP3)
        if (s.hasShadowRing) {
          const rShInPx = Math.min(waferR - 2.2, c.rad * ((s.RshadowIn || 0.147) / s.R));
          const rShOutPx = Math.max(chuckR + 1.0, c.rad * ((s.RshadowOut || 0.164) / s.R));
          const spAngles = Array.isArray(chCfgDsaTop.shadowPinAnglesDeg) ? chCfgDsaTop.shadowPinAnglesDeg : [30, 150, 270];
          const lpAngles = Array.isArray(chCfgDsaTop.liftPinAnglesDeg) ? chCfgDsaTop.liftPinAnglesDeg : [90, 210, 330];
          const rSpPx = c.rad * (((chCfgDsaTop.shadowPinPcrMm || 158.0) * 1e-3) / s.R);
          const rLpPx = c.rad * (((chCfgDsaTop.liftPinPcrMm || 95.0) * 1e-3) / s.R);

          // 1. Sintered SiC Shadow Ring dark metallic charcoal-graphite annulus (overlaps 3 mm wafer rim)
          ctx.save();
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, rShOutPx, 0, Math.PI * 2);
          ctx.arc(c.cx, c.cy, rShInPx, 0, Math.PI * 2, true);
          ctx.fillStyle = dsaPinsRaised ? 'rgba(71, 85, 105, 0.72)' : 'rgba(30, 41, 59, 0.80)';
          ctx.fill('evenodd');

          // Crisp outer SiC rim + beveled inner cutaway lip highlight
          ctx.strokeStyle = dsaPinsRaised ? '#f59e0b' : '#0f172a';
          ctx.lineWidth = dsaPinsRaised ? 1.6 : 1.35;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, rShOutPx, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = dsaPinsRaised ? '#fcd34d' : 'rgba(203, 213, 225, 0.88)';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, rShInPx, 0, Math.PI * 2);
          ctx.stroke();

          // 3× Outer Alignment / Pin-Mating Tabs (304) + Shadow Pins (SP1–SP3, 232) at r = 158 mm (30°, 150°, 270°)
          for (let k = 0; k < spAngles.length; k++) {
            const ang = (spAngles[k] * Math.PI) / 180;
            const px = c.cx + Math.cos(ang) * rSpPx;
            const py = c.cy - Math.sin(ang) * rSpPx;

            // Subtle outer tab boss (304) on SiC Shadow Ring rim
            const tabAngHalf = 0.085;
            ctx.beginPath();
            ctx.arc(c.cx, c.cy, rShOutPx + 2.4, -ang - tabAngHalf, -ang + tabAngHalf, false);
            ctx.arc(c.cx, c.cy, rShOutPx - 0.5, -ang + tabAngHalf, -ang - tabAngHalf, true);
            ctx.closePath();
            ctx.fillStyle = dsaPinsRaised ? '#92400e' : '#334155';
            ctx.fill();
            ctx.strokeStyle = dsaPinsRaised ? '#f59e0b' : '#0f172a';
            ctx.lineWidth = 0.9;
            ctx.stroke();

            // Shadow Pin (232) marker dot
            if (dsaPinsRaised) {
              ctx.fillStyle = 'rgba(245, 158, 11, 0.34)';
              ctx.beginPath();
              ctx.arc(px, py, 5.4, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = dsaPinsRaised ? '#fef3c7' : '#e2e8f0';
            ctx.strokeStyle = dsaPinsRaised ? '#d97706' : '#0f172a';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(px, py, 2.7, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            // Compact SP1–SP3 tag cleanly offset clear of other labels
            ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.90)';
            ctx.lineWidth = 2.1;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const lblOffX = spAngles[k] === 270 ? 14.5 : (Math.cos(ang) >= 0 ? -12.5 : 12.5);
            const lblOffY = spAngles[k] === 270 ? -5.5 : (Math.sin(ang) >= 0 ? 7.0 : -7.0);
            const spTag = `SP${k + 1}`;
            ctx.strokeText(spTag, px + lblOffX, py + lblOffY);
            ctx.fillStyle = dsaPinsRaised ? '#fde68a' : '#cbd5e1';
            ctx.fillText(spTag, px + lblOffX, py + lblOffY);
          }

          // 2. 3× Inner Wafer Lift Pins (LP1–LP3, 230) at r = 95 mm (90°, 210°, 330°) + faint dashed PCD reference circle
          ctx.strokeStyle = dsaPinsRaised ? 'rgba(251, 191, 36, 0.45)' : 'rgba(148, 163, 184, 0.25)';
          ctx.setLineDash([3, 4]);
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, rLpPx, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          for (let k = 0; k < lpAngles.length; k++) {
            const ang = (lpAngles[k] * Math.PI) / 180;
            const px = c.cx + Math.cos(ang) * rLpPx;
            const py = c.cy - Math.sin(ang) * rLpPx;

            if (dsaPinsRaised) {
              ctx.fillStyle = 'rgba(245, 158, 11, 0.36)';
              ctx.beginPath();
              ctx.arc(px, py, 5.5, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = dsaPinsRaised ? '#fffbeb' : 'rgba(226, 232, 240, 0.72)';
            ctx.strokeStyle = dsaPinsRaised ? '#d97706' : '#334155';
            ctx.lineWidth = dsaPinsRaised ? 1.3 : 1.0;
            ctx.beginPath();
            ctx.arc(px, py, dsaPinsRaised ? 2.9 : 2.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.90)';
            ctx.lineWidth = 2.1;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const lpOffX = lpAngles[k] === 90 ? 11.5 : (Math.cos(ang) >= 0 ? -11.5 : 11.5);
            const lpOffY = lpAngles[k] === 90 ? 2.5 : -7.5;
            const lpTag = `LP${k + 1}`;
            ctx.strokeText(lpTag, px + lpOffX, py + lpOffY);
            ctx.fillStyle = dsaPinsRaised ? '#fef08a' : '#e2e8f0';
            ctx.fillText(lpTag, px + lpOffX, py + lpOffY);
          }
          ctx.restore();

          this.dsaTopShadowRIn = rShInPx;
          this.dsaTopShadowROut = rShOutPx;
        } else {
          this.dsaTopShadowRIn = null;
          this.dsaTopShadowROut = null;
        }

        // Wide Continuous Top Quartz Window spanning entire 300 mm wafer scan width (Ø316 mm, NO Window Purge!)
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.90)';
        ctx.setLineDash([6, 3]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, winR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Subtle external horizontal Gantry bridge rails & moving optical head footprint synced to scanXMm
        if (dsa) {
          const bxG = c.cx + ((dsaPinsRaised ? 0 : dsa.scanXMm) * 1e-3) * pxPerM;
          const byG = c.cy - ((dsaPinsRaised ? 0 : dsa.scanZMm) * 1e-3) * pxPerM;
          const gRailSpan = Math.min(c.rad * 0.86, winR + 8);
          const gRailYTop = c.cy - Math.min(c.rad * 0.88, winR + 4);
          const gRailYBot = c.cy + Math.min(c.rad * 0.88, winR + 4);
          ctx.save();
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.36)';
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(c.cx - gRailSpan, gRailYTop);
          ctx.lineTo(c.cx + gRailSpan, gRailYTop);
          ctx.moveTo(c.cx - gRailSpan, gRailYBot);
          ctx.lineTo(c.cx + gRailSpan, gRailYBot);
          ctx.stroke();
          // Vertical Gantry cross-beam tracking scanXMm across continuous Quartz Window
          ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(bxG, gRailYTop);
          ctx.lineTo(bxG, gRailYBot);
          ctx.stroke();
          ctx.setLineDash([]);
          // Compact external optics head carriage box centered over active laser beam
          const boxW = 14;
          const boxH = Math.max(18, (dsa.beamLengthMm * 1e-3) * pxPerM + 6);
          ctx.strokeStyle = dsaPinsRaised ? 'rgba(148, 163, 184, 0.72)' : 'rgba(125, 211, 252, 0.82)';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(bxG - boxW * 0.5, byG - boxH * 0.5, boxW, boxH);
          ctx.restore();
        }

        // Right 3 o'clock Main Process Gas Inlet Arc (opposite Door) + subtle leftward entry ticks
        const inArcRad = (s.dsaInletArcDeg || 26) * (Math.PI / 180);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4.0;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, -inArcRad, inArcRad);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 1.25;
        for (let k = -3; k <= 3; k++) {
          const a = (k / 3.4) * inArcRad;
          const x0 = c.cx + Math.cos(a) * (c.rad - 1);
          const y0 = c.cy + Math.sin(a) * (c.rad - 1);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 - 8, y0);
          ctx.stroke();
        }

        // Left 9 o'clock Open-Top Quartz Riverbed Flow-Guide Block (v98, 塊狀透明石英河道導流槽):
        //   - Outer arc hugs left chamber wall (rOuter); inner arc clears Heated Vacuum Chuck (rInner).
        //   - Two curved solid quartz embankments flank an OPEN converging central riverbed channel
        //     leading straight into the 100% unobstructed Door-side Exhaust arc (NO flat perforated plate!).
        const exArcRad = (s.exhaustArcDeg || 20) * (Math.PI / 180);
        if (s.hasQuartzFlowGuide && s.quartzFlowGuide) {
          const qg = s.quartzFlowGuide;
          const rInPx = c.rad * (qg.rInner / s.R);
          const rOutPx = c.rad - 0.5;
          const bankOutRad = qg.bankOuterRad || (58 * Math.PI / 180);
          const mouthRad = qg.mouthHalfRad || (42 * Math.PI / 180);
          const wMouthPx = qg.wMouthHalf * pxPerM;
          const wExitPx = qg.wExitHalf * pxPerM;
          const nPts = 18;

          const buildBankPoints = (signY) => {
            // signY = -1 (upper bank, ~9:40–10:55) or +1 (lower bank, ~7:05–8:20)
            // Inner bell-mouth riverbed curve from rInPx -> rOutPx
            const innerCurve = [];
            for (let k = 0; k <= nPts; k++) {
              const t = k / nPts;
              const rCur = rInPx + t * (rOutPx - rInPx);
              const sCurve = 0.5 - 0.5 * Math.cos(Math.PI * t);
              const halfZ = wMouthPx * (1 - sCurve) + wExitPx * sCurve;
              const sinA = Math.min(0.98, halfZ / Math.max(1, rCur));
              const cosA = Math.sqrt(Math.max(0, 1 - sinA * sinA));
              innerCurve.push([c.cx - rCur * cosA, c.cy + signY * rCur * sinA]);
            }
            return innerCurve;
          };

          // 1. Subtle translucent quartz riverbed floor across the open central converging channel
          const upCurve = buildBankPoints(-1);
          const dnCurve = buildBankPoints(1);
          ctx.save();
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, rInPx, Math.PI - mouthRad, Math.PI + mouthRad, false);
          for (let k = 0; k < upCurve.length; k++) ctx.lineTo(upCurve[k][0], upCurve[k][1]);
          ctx.arc(c.cx, c.cy, rOutPx, Math.PI + exArcRad, Math.PI - exArcRad, true);
          for (let k = dnCurve.length - 1; k >= 0; k--) ctx.lineTo(dnCurve[k][0], dnCurve[k][1]);
          ctx.closePath();
          ctx.fillStyle = 'rgba(186, 230, 253, 0.14)';
          ctx.fill();
          // Faint curved upstream lip showing the sculpted quartz trough floor entrance facing wafer/chuck
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.arc(c.cx, c.cy, rInPx, Math.PI - mouthRad, Math.PI + mouthRad, false);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();

          // 2. Sculpted Solid Transparent Quartz Riverbanks (upper & lower flanking blocks)
          for (const signY of [-1, 1]) {
            const curve = buildBankPoints(signY);
            ctx.save();
            ctx.beginPath();
            if (signY < 0) {
              // Upper bank: outer wall arc from (PI + exArcRad) -> (PI + bankOutRad), inner chuck-side arc back to mouthRad, then inner bell-mouth curve back to wall
              ctx.arc(c.cx, c.cy, rOutPx, Math.PI + exArcRad, Math.PI + bankOutRad, false);
              ctx.arc(c.cx, c.cy, rInPx, Math.PI + bankOutRad, Math.PI + mouthRad, true);
              for (let k = 0; k < curve.length; k++) ctx.lineTo(curve[k][0], curve[k][1]);
            } else {
              // Lower bank: outer wall arc from (PI - bankOutRad) -> (PI - exArcRad), then inner bell-mouth curve back to rInPx, then inner chuck-side arc back to bankOutRad
              ctx.arc(c.cx, c.cy, rOutPx, Math.PI - bankOutRad, Math.PI - exArcRad, false);
              for (let k = curve.length - 1; k >= 0; k--) ctx.lineTo(curve[k][0], curve[k][1]);
              ctx.arc(c.cx, c.cy, rInPx, Math.PI - mouthRad, Math.PI - bankOutRad, true);
            }
            ctx.closePath();

            const qBankGrad = ctx.createLinearGradient(c.cx - rOutPx, c.cy, c.cx - rInPx * 0.5, c.cy);
            qBankGrad.addColorStop(0.0, 'rgba(125, 211, 252, 0.88)');
            qBankGrad.addColorStop(0.45, 'rgba(224, 242, 254, 0.90)');
            qBankGrad.addColorStop(1.0, 'rgba(186, 230, 253, 0.85)');
            ctx.fillStyle = qBankGrad;
            ctx.fill();

            // Subtle optical quartz glass specular diagonal hatching inside each solid bank
            ctx.save();
            ctx.clip();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
            ctx.lineWidth = 0.9;
            for (let d = -c.rad; d < c.rad; d += 9) {
              ctx.beginPath();
              ctx.moveTo(c.cx - rOutPx - 4, c.cy + d);
              ctx.lineTo(c.cx - rInPx * 0.3, c.cy + d - 28);
              ctx.stroke();
            }
            ctx.restore();

            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 1.3;
            ctx.stroke();

            // Crisp bright inner riverbank highlight guiding the eye along the converging channel
            ctx.strokeStyle = '#e0f2fe';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            for (let k = 0; k < curve.length; k++) {
              if (k === 0) ctx.moveTo(curve[k][0], curve[k][1]);
              else ctx.lineTo(curve[k][0], curve[k][1]);
            }
            ctx.stroke();
            ctx.restore();
          }

          this.dsaTopQuartzRIn = rInPx;
          this.dsaTopQuartzROut = rOutPx;
          this.dsaTopQuartzBankRad = bankOutRad;
          this.dsaTopExhInsRIn = null;
        } else {
          this.dsaTopQuartzRIn = null;
          this.dsaTopExhInsRIn = null;
        }

        // Left 9 o'clock Door-side Exhaust Arc (Door side)
        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = 4.0;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, Math.PI - exArcRad, Math.PI + exArcRad);
        ctx.stroke();

        ctx.restore();
        return;
      }

      if (isNestedTop) {
        // Vulcan Architecture B (4-layer stack: Enlarged Rotor -> Support Cylinder -> Extended stepped Support Ring -> Uni Ring; NO stationary outer baffle):
        //   1. Rotating 3.0 mm clearance gap between Support Ring OD and chamber wall (suppRingOutR -> c.rad)
        //   2. Extended stepped Support Ring covering the entire outer annulus (edgeR -> suppRingOutR, teal tint)
        //   3. Enlarged wide-ring Maglev Rotor footprint underneath (rotorInR -> rotorOutR, dashed amber outline)
        //   4. Rotating Quartz Support Cylinder footprint underneath (cylInR -> cylOutR, ice-blue quartz ring)
        //   5. Support Ring downward light-seal shoulder sleeving outside Support Cylinder (shldInR -> shldOutR, deeper teal ring)
        //   6. Uni Ring flanking wafer (waferR -> edgeR, subtle graphite tint)
        ctx.save();
        // 3.0 mm rotating clearance gap against chamber wall (suppRingOutR -> c.rad)
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.rad, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, suppRingOutR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.30)';
        ctx.fill('evenodd');

        // Extended Stepped Support Ring outer cover annulus (edgeR -> suppRingOutR)
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, suppRingOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, edgeR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(13, 148, 136, 0.22)';
        ctx.fill('evenodd');

        // Crisp outer perimeter of rotating Support Ring (delineating 3.0 mm wall gap)
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.88)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, suppRingOutR, 0, Math.PI * 2);
        ctx.stroke();

        // Enlarged Wide-Ring Maglev Rotor footprint beneath Support Ring (rotorInR -> rotorOutR)
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, rotorOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, rotorInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(217, 119, 6, 0.12)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.62)';
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, rotorInR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, rotorOutR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Support Ring downward light-seal shoulder band (shldInR -> shldOutR) sleeving outside Support Cylinder
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, shldOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, shldInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(13, 148, 136, 0.30)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.82)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, shldInR, 0, Math.PI * 2);
        ctx.stroke();

        // Rotating Quartz Support Cylinder (cylInR -> cylOutR) coaxially atop Rotor & strictly inside Support Ring shoulder
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, cylOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, cylInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(125, 211, 252, 0.22)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, cylOutR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.58)';
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, cylInR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Uni Ring outer annulus (waferR -> edgeR) seated atop Support Ring inner shelf
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, edgeR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(71, 85, 105, 0.18)';
        ctx.fill('evenodd');
        ctx.restore();
      } else {
        // Radiance Top-Heated: Concentric 360° Symmetric Rotor Cover Ring (baffleInR -> baffleOutR) + Inlet Preheating Fins
        ctx.save();
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, baffleOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, baffleInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.fill('evenodd');

        ctx.strokeStyle = 'rgba(203, 213, 225, 0.72)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, baffleInR, 0, Math.PI * 2);
        ctx.stroke();

        // Narrow Rotor Cover clearance gap shading (edgeR -> baffleInR)
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, baffleInR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, edgeR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
        ctx.fill('evenodd');

        // Rotating Quartz Support Cylinder footprint — strictly INSIDE Edge Ring outer shoulder!
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, cylOutR, 0, Math.PI * 2);
        ctx.arc(c.cx, c.cy, cylInR, 0, Math.PI * 2, true);
        ctx.fillStyle = 'rgba(125, 211, 252, 0.14)';
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.62)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, cylOutR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(253, 230, 138, 0.48)';
        ctx.lineWidth = 1.1;
        const maxFinY = baffleInR * Math.sin(36 * Math.PI / 180);
        for (let k = -3; k <= 3; k++) {
          const dy = (k / 3.2) * maxFinY;
          const xOuter = c.cx - Math.sqrt(Math.max(0, baffleOutR * baffleOutR - dy * dy)) + 2;
          const xInner = c.cx - Math.sqrt(Math.max(0, baffleInR * baffleInR - dy * dy)) - 2;
          if (xInner > xOuter + 3) {
            ctx.beginPath();
            ctx.moveTo(xOuter, c.cy + dy);
            ctx.lineTo(xInner, c.cy + dy);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // SiC Edge Ring Outer Perimeter (includes outer light-seal shoulder outer OD)
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, edgeR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Edge Ring Inner Bearing Ledge footprint (<=2 mm inside wafer perimeter)
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.34)';
      ctx.lineWidth = 0.85;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, ledgeInR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      const topLp = this.getTopLiftPinSpec();
      const topPinsRaised = !!(topLp && topLp.raised);

      // Silicon Wafer Perimeter (amber-elevated highlight when lifted onto Lift Pins for Transfer)
      if (topPinsRaised) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
        ctx.lineWidth = 4.6;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, waferR + 1.0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = topPinsRaised ? '#fde047' : 'rgba(253, 230, 138, 0.9)';
      ctx.lineWidth = topPinsRaised ? 2.2 : 1.8;
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, waferR, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating Wafer Reference Cross + Orientation Notch (CCW; frozen when Lift Pins are raised)
      ctx.save();
      ctx.translate(c.cx, c.cy);
      ctx.rotate(-this.rotPhase); // canvas Y is down, so -rotPhase is CCW in physical (x,z)
      ctx.strokeStyle = topPinsRaised ? 'rgba(253, 224, 71, 0.22)' : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-waferR, 0); ctx.lineTo(waferR, 0);
      ctx.moveTo(0, -waferR); ctx.lineTo(0, waferR);
      ctx.stroke();

      // Orientation Notch Marker on wafer perimeter
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(waferR - 4, 0, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      // Unified 3×120° Quartz/Ceramic Lift Pins at Pitch Circle Radius r = 95 mm (Radiance & Vulcan ONLY)
      // Visually distinct from P1–P7 optical pyrometer dots (small solid cyan dots):
      //   - Retracted (Process): larger hollow mechanical guide-sleeve double ring (bore hole) + 4 alignment ticks
      //   - Raised (Load/Unload): engaged bright solid lift pin head inside golden sleeve collar + radial halo
      if (topLp && topLp.supported && Array.isArray(topLp.pins) && topLp.pins.length > 0) {
        ctx.save();
        // Faint dashed Pitch Circle Radius (r = 95 mm) guide
        ctx.strokeStyle = topPinsRaised ? 'rgba(253, 224, 71, 0.56)' : 'rgba(226, 232, 240, 0.30)';
        ctx.setLineDash(topPinsRaised ? [4, 3] : [4, 4]);
        ctx.lineWidth = topPinsRaised ? 1.15 : 0.95;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, topLp.pinRadPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const sleeveOutR = Math.max(6.2, Math.min(8.4, c.rad * 0.052));
        const sleeveInR = sleeveOutR * 0.55;
        const tickLen = 1.9;

        ctx.font = '700 8.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';

        for (const pin of topLp.pins) {
          if (!pin || !Number.isFinite(pin.x) || !Number.isFinite(pin.y)) continue;

          if (topPinsRaised) {
            // Warm engagement halo around raised Lift Pin
            const haloR = sleeveOutR * 2.05;
            const halo = ctx.createRadialGradient(pin.x, pin.y, sleeveInR * 0.4, pin.x, pin.y, haloR);
            halo.addColorStop(0, 'rgba(253, 224, 71, 0.72)');
            halo.addColorStop(0.50, 'rgba(245, 158, 11, 0.30)');
            halo.addColorStop(1, 'rgba(245, 158, 11, 0)');
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, haloR, 0, Math.PI * 2);
            ctx.fill();

            // Outer dark contrast casing
            ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveOutR + 1.2, 0, Math.PI * 2);
            ctx.fill();

            // Golden guide-sleeve collar ring (annulus)
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
            ctx.arc(pin.x, pin.y, sleeveInR + 0.9, 0, Math.PI * 2, true);
            ctx.fillStyle = '#f59e0b';
            ctx.fill('evenodd');
            ctx.strokeStyle = '#fef08a';
            ctx.lineWidth = 1.15;
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
            ctx.stroke();

            // 4 cardinal collar lugs emphasizing engaged mechanical pin
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(pin.x - sleeveOutR - tickLen, pin.y); ctx.lineTo(pin.x - sleeveOutR + 0.4, pin.y);
            ctx.moveTo(pin.x + sleeveOutR - 0.4, pin.y); ctx.lineTo(pin.x + sleeveOutR + tickLen, pin.y);
            ctx.moveTo(pin.x, pin.y - sleeveOutR - tickLen); ctx.lineTo(pin.x, pin.y - sleeveOutR + 0.4);
            ctx.moveTo(pin.x, pin.y + sleeveOutR - 0.4); ctx.lineTo(pin.x, pin.y + sleeveOutR + tickLen);
            ctx.stroke();

            // High-visibility solid raised Lift Pin contact head
            ctx.fillStyle = '#fef08a';
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveInR * 0.92, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#b45309';
            ctx.lineWidth = 1.05;
            ctx.stroke();

            // Crisp white specular core on engaged pin tip
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(pin.x - 0.8, pin.y - 0.8, Math.max(1.1, sleeveInR * 0.34), 0, Math.PI * 2);
            ctx.fill();
          } else {
            // Retracted (Process): distinct HOLLOW mechanical guide-sleeve double ring (bore hole)
            // Outer dark contrast rim so hollow sleeve reads clearly on any colormap
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.82)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
            ctx.stroke();

            // Hollow recessed dark bore center (no bright solid center dot)
            ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveInR, 0, Math.PI * 2);
            ctx.fill();

            // Metallic/ceramic sleeve collar annulus (hollow ring between sleeveOutR and sleeveInR)
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
            ctx.arc(pin.x, pin.y, sleeveInR, 0, Math.PI * 2, true);
            ctx.fillStyle = 'rgba(226, 232, 240, 0.90)';
            ctx.fill('evenodd');

            // Crisp outer sleeve rim & inner bore lip (double-ring look)
            ctx.strokeStyle = '#f8fafc';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveOutR, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = '#334155';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(pin.x, pin.y, sleeveInR, 0, Math.PI * 2);
            ctx.stroke();

            // 4 tiny cardinal bushing alignment ticks (distinguishes guide bore from round sensor dots)
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.78)';
            ctx.lineWidth = 0.95;
            ctx.beginPath();
            ctx.moveTo(pin.x - sleeveOutR - tickLen, pin.y); ctx.lineTo(pin.x - sleeveOutR + 0.3, pin.y);
            ctx.moveTo(pin.x + sleeveOutR - 0.3, pin.y); ctx.lineTo(pin.x + sleeveOutR + tickLen, pin.y);
            ctx.moveTo(pin.x, pin.y - sleeveOutR - tickLen); ctx.lineTo(pin.x, pin.y - sleeveOutR + 0.3);
            ctx.moveTo(pin.x, pin.y + sleeveOutR - 0.3); ctx.lineTo(pin.x, pin.y + sleeveOutR + tickLen);
            ctx.stroke();
          }

          // Compact PIN1 / PIN2 / PIN3 labels positioned strictly clear of P1–P7 & He1/He2
          if (c.rad >= 65) {
            const normDeg = ((Number(pin.deg) % 360) + 360) % 360;
            const lblTxt = topPinsRaised ? `PIN${pin.index + 1}▲` : `PIN${pin.index + 1}`;
            let lx, ly;
            if (normDeg >= 45 && normDeg <= 135) {
              // PIN1 (90°, top): right of sleeve, clear of vertical centerline & top badge
              ctx.textAlign = 'left';
              lx = pin.x + sleeveOutR + 4.0;
              ly = pin.y - 1;
            } else if (normDeg > 135 && normDeg < 270) {
              // PIN2 (210°, lower-left): left of sleeve, open left half (no P1–P7 here)
              ctx.textAlign = 'right';
              lx = pin.x - sleeveOutR - 3.5;
              ly = pin.y + 2;
            } else {
              // PIN3 (330°, lower-right): upper-right of sleeve, steered away from P4–P6 arm below-left
              ctx.textAlign = 'left';
              lx = pin.x + sleeveOutR + 4.0;
              ly = pin.y - 5;
            }
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.86)';
            ctx.lineWidth = 2.6;
            ctx.strokeText(lblTxt, lx, ly);
            ctx.fillStyle = topPinsRaised ? '#fef08a' : '#f1f5f9';
            ctx.fillText(lblTxt, lx, ly);
          }
        }
        ctx.restore();
      }

      // Authentic 2-Hole Vulcan Upper Reflector Micro-He Quench Ports (US8980767B2, symmetric ±63.3 mm on x-axis)
      if (s.heNozzles && s.heNozzles.length > 0) {
        const heSccm = s.heQuenchSccm || 0;
        const heOn = heSccm > 0.5;
        const flowFrac = Math.min(1, heSccm / 500);
        ctx.save();
        ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (const nz of s.heNozzles) {
          const pN = this.physToCanvas(nz.x, nz.z);
          if (heOn) {
            const haloR = 6.5 + 3.5 * flowFrac;
            const gHe = ctx.createRadialGradient(pN.cx, pN.cy, 1.5, pN.cx, pN.cy, haloR);
            gHe.addColorStop(0, 'rgba(34, 211, 238, 0.52)');
            gHe.addColorStop(1, 'rgba(34, 211, 238, 0)');
            ctx.fillStyle = gHe;
            ctx.beginPath();
            ctx.arc(pN.cx, pN.cy, haloR, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#083344';
            ctx.beginPath();
            ctx.arc(pN.cx, pN.cy, 4.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#22d3ee';
            ctx.beginPath();
            ctx.arc(pN.cx, pN.cy, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(103, 232, 249, 0.85)';
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.arc(pN.cx, pN.cy, 6.2, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
            ctx.beginPath();
            ctx.arc(pN.cx, pN.cy, 3.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#2dd4bf';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(pN.cx, pN.cy, 2.4, 0, Math.PI * 2);
            ctx.stroke();
          }
          // Crisp tiny He1/He2 port label directly above each of the 2 holes (clear of P1–P7!)
          ctx.fillStyle = heOn ? '#a5f3fc' : 'rgba(153, 246, 228, 0.88)';
          ctx.fillText(nz.id || 'He', pN.cx, pN.cy - 6.5);
        }
        ctx.restore();
      }

      // 7 Sapphire Pyrometer Probes (P1-P7) at exact AMAT Radiance Plus (r, theta) positions
      // per US20080025368A1 Table 2 & FIG. 3 (transformed to Top-Down view with Slitvalve at Left)
      const probes = (global.RTPConstants && global.RTPConstants.PYROMETER_PROBES) || [];
      const probePts = probes.map((pr) => {
        const angRad = (pr.topAngleDeg * Math.PI) / 180;
        const prRad = pr.rFrac * waferR;
        return {
          id: pr.id,
          rPx: prRad,
          x: c.cx + Math.cos(angRad) * prRad,
          y: c.cy - Math.sin(angRad) * prRad // +z up -> -y canvas
        };
      });

      // Faint concentric dashed measurement circles swept by rotating wafer over P1..P7
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 0.9;
      for (const pt of probePts) {
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, pt.rPx, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Subtle curved connector tracing the P2..P6 radial probe arm (matching FIG. 3 manifold arm)
      if (probePts.length >= 6) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(probePts[1].x, probePts[1].y);
        for (let k = 2; k <= 5; k++) ctx.lineTo(probePts[k].x, probePts[k].y);
        ctx.stroke();
      }

      // Draw each pyrometer optical port + crisp index number (1..7)
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';
      for (let k = 0; k < probePts.length; k++) {
        const pt = probePts[k];
        // Outer white/dark halo for high contrast on both bright Inferno and dark Turbo fields
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Compact numeric label next to key probes (1, 3, 5, 6, 7 or all if large canvas)
        const showLabel = c.rad >= 115 || k === 0 || k === 2 || k === 5 || k === 6;
        if (showLabel) {
          ctx.fillStyle = '#e0f2fe';
          ctx.textAlign = 'left';
          const ox = k === 6 ? 5 : (k === 0 ? 5 : 5);
          const oy = k === 0 ? -5 : (k === 6 ? 1 : -4);
          ctx.fillText(pt.id, pt.x + ox, pt.y + oy);
        }
      }
      ctx.restore();

      // STRAIGHT Linear Gas Insert Cartridge Bar + Discrete Drilled Orifices inside the 9 o'clock Slit Valve Throat (US8888916B2)
      const hasInsert = s.params.insertType && s.params.insertType !== 'none';
      const insX = this.physToCanvas(s.xInsert || (s.cx - s.R - s.D * 0.022), s.cz).cx;
      const insTopY = this.physToCanvas(s.xInsert || 0, s.cz + (s.insertHalfZ || s.R * 0.6)).cy;
      const insBotY = this.physToCanvas(s.xInsert || 0, s.cz - (s.insertHalfZ || s.R * 0.6)).cy;
      const barW = 6.2;

      if (hasInsert && s.insertOrifices && s.insertOrifices.length > 0) {
        // Straight machined Gas Injection Cartridge bar running vertically across Slit Valve throat
        ctx.fillStyle = '#0c4a6e';
        ctx.strokeStyle = '#bae6fd';
        ctx.lineWidth = 1.25;
        ctx.fillRect(insX - barW * 0.5, insTopY - 4, barW, (insBotY - insTopY) + 8);
        ctx.strokeRect(insX - barW * 0.5, insTopY - 4, barW, (insBotY - insTopY) + 8);

        // Draw each discrete drilled orifice along the EXACT straight vertical line, color-coded & jet-scaled by 1D manifold ratio!
        const nH = s.insertOrifices.length;
        const baseScale = nH >= 25 ? 1.25 : (nH >= 16 ? 1.55 : (nH >= 11 ? 1.85 : 2.15));
        for (const h of s.insertOrifices) {
          const pH = this.physToCanvas(h.x, h.z);
          const nx = pH.cx;
          const ny = pH.cy;
          const r = h.ratio || 1.0;
          const dotR = Math.max(0.95, Math.min(2.8, (h.dMm / 1.5) * baseScale * (0.78 + 0.25 * r)));

          let ringCol = '#38bdf8';
          let coreCol = '#f0f9ff';
          if (r > 1.12) { ringCol = '#fb923c'; coreCol = '#fff7ed'; }
          else if (r > 1.05) { ringCol = '#fbbf24'; coreCol = '#fefce8'; }
          else if (r < 0.92) { ringCol = '#0284c7'; coreCol = '#bae6fd'; }

          // Subtle proportional micro-jet streak entering chamber horizontally (+x)
          const jetLen = Math.max(3, Math.min(14, 7.5 * r));
          ctx.strokeStyle = r > 1.06 ? 'rgba(251, 191, 36, 0.58)' : 'rgba(56, 189, 248, 0.44)';
          ctx.lineWidth = Math.max(0.9, dotR * 0.75);
          ctx.beginPath();
          ctx.moveTo(nx + barW * 0.45, ny);
          ctx.lineTo(nx + barW * 0.45 + jetLen, ny);
          ctx.stroke();

          ctx.fillStyle = ringCol;
          ctx.beginPath();
          ctx.arc(nx, ny, dotR + 0.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = coreCol;
          ctx.beginPath();
          ctx.arc(nx, ny, dotR * 0.62, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Open unobstructed straight Slit-Valve throat line without Gas Insert
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(insX, insTopY);
        ctx.lineTo(insX, insBotY);
        ctx.stroke();
      }

      // Exhaust Arc on Right Chamber Wall (above symmetric concentric Rotor Cover)
      const exArc = (s.exhaustArcDeg || 16) * (Math.PI / 180);
      ctx.strokeStyle = '#a78bfa';
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, c.rad, -exArc, exArc);
      ctx.stroke();

      // AMAT MWBC Kit (US9449858B2) Top-Down Overlay:
      //   Transparent Quartz Reflector Cover perimeter ring + 4 Ceramic Standoff Pins (33) clear of P1-P7, He1/He2 & lift pins (no exhaust liner)
      if (s.hasMwbc && !(s.params && s.params.chamberId === 'radiance_300')) {
        ctx.save();
        // Flush Full-Width Quartz Reflector Cover perimeter + 4 standoff pins (angles 30°, 135°, 225°, 340° — 100% clear of all sensors/pins!)
        const covR = isNestedTop ? (c.rad - 3.5) : (edgeR * 0.99);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.setLineDash([5, 3]);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, covR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const standoffDegs = [30, 135, 225, 340];
        for (const deg of standoffDegs) {
          const a = (deg * Math.PI) / 180;
          const sx = c.cx + Math.cos(a) * (covR - 3);
          const sy = c.cy - Math.sin(a) * (covR - 3);
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#7dd3fc';
          ctx.beginPath();
          ctx.arc(sx, sy, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Direction-of-rotation curved indicator arrow if RPM > 0 (hidden when Lift Pins are raised!)
      if (s.params.rpm > 0.5 && !topPinsRaised) {
        const indR = waferR * 0.34;
        ctx.strokeStyle = 'rgba(253, 230, 138, 0.65)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, indR, -0.35, -1.35, true);
        ctx.stroke();
        // Tiny arrowhead at -1.35 rad CCW
        const ax = c.cx + Math.cos(-1.35) * indR;
        const ay = c.cy + Math.sin(-1.35) * indR;
        ctx.fillStyle = 'rgba(253, 230, 138, 0.8)';
        ctx.beginPath();
        ctx.arc(ax, ay, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    drawParticles(ctx) {
      const mode = this.viewMode;
      ctx.save();
      ctx.lineCap = 'round';
      for (let k = 0; k < this.particles.length; k++) {
        const pt = this.particles[k];
        const p0 = this.physToCanvas(pt.px, pt.pz);
        const p1 = this.physToCanvas(pt.x, pt.z);
        if (Math.hypot(p1.cx - p0.cx, p1.cy - p0.cy) > 28) continue;

        const fadeIn = Math.min(1, pt.age * 4);
        const fadeOut = Math.min(1, (pt.maxAge - pt.age) * 2);
        const densityDim = (this.showVectors || this.showStreamlines) ? 0.56 : 0.84;
        const alpha = densityDim * Math.min(fadeIn, fadeOut);

        ctx.strokeStyle = pt.isHe
          ? `rgba(103, 232, 249, ${Math.min(1, alpha * 1.45)})`
          : (mode === 'temperature'
            ? `rgba(224, 242, 254, ${alpha})`
            : `rgba(248, 250, 252, ${alpha})`);
        ctx.lineWidth = pt.isHe ? 1.7 : 1.5;
        ctx.beginPath();
        ctx.moveTo(p0.cx, p0.cy);
        ctx.lineTo(p1.cx, p1.cy);
        ctx.stroke();

        ctx.fillStyle = pt.isHe ? `rgba(165, 243, 252, ${Math.min(1, alpha * 1.5)})` : `rgba(255, 255, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p1.cx, p1.cy, pt.isHe ? 1.4 : 1.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * Detect genuine swirling vortex cores in the Top-Down (x-z) horizontal plane
     * using the 2D Q-criterion (detects Slit Valve corner eddies & chamber recirculation cells).
     */
    detectVortexCores() {
      const s = this.solver;
      const n = s.n;
      const inv2Dx = 0.5 / s.dx;
      const Q = new Float32Array(n * n);
      const W = new Float32Array(n * n);
      let maxQMain = 0;
      let maxQSv = 0;

      for (let j = 2; j < n - 2; j++) {
        for (let i = 2; i < n - 2; i++) {
          const id = s.idx(i, j);
          if (s.cellType[id] !== TF.TOP_FLUID) continue;
          if (s.cellType[id - 1] !== TF.TOP_FLUID || s.cellType[id + 1] !== TF.TOP_FLUID ||
              s.cellType[id - n] !== TF.TOP_FLUID || s.cellType[id + n] !== TF.TOP_FLUID) continue;

          const uL = 0.5 * (s.u[s.uIdx(i - 1, j)] + s.u[s.uIdx(i, j)]);
          const uR = 0.5 * (s.u[s.uIdx(i + 1, j)] + s.u[s.uIdx(i + 2, j)]);
          const uD = 0.5 * (s.u[s.uIdx(i, j - 1)] + s.u[s.uIdx(i + 1, j - 1)]);
          const uU = 0.5 * (s.u[s.uIdx(i, j + 1)] + s.u[s.uIdx(i + 1, j + 1)]);
          const vL = 0.5 * (s.v[s.vIdx(i - 1, j)] + s.v[s.vIdx(i - 1, j + 1)]);
          const vR = 0.5 * (s.v[s.vIdx(i + 1, j)] + s.v[s.vIdx(i + 1, j + 1)]);
          const vD = 0.5 * (s.v[s.vIdx(i, j - 1)] + s.v[s.vIdx(i, j)]);
          const vU = 0.5 * (s.v[s.vIdx(i, j + 1)] + s.v[s.vIdx(i, j + 2)]);

          const dudx = (uR - uL) * inv2Dx;
          const dudz = (uU - uD) * inv2Dx;
          const dvdx = (vR - vL) * inv2Dx;
          const dvdz = (vU - vD) * inv2Dx;

          const qVal = -dudz * dvdx - 0.25 * (dudx - dvdz) * (dudx - dvdz);
          if (qVal > 0) {
            Q[id] = qVal;
            W[id] = dvdx - dudz;
            if (s.regionType[id] === TF.REG_SLIT_VALVE) {
              if (qVal > maxQSv) maxQSv = qVal;
            } else {
              if (qVal > maxQMain) maxQMain = qVal;
            }
          }
        }
      }

      const candidates = [];
      const minQMain = Math.max(3.0, maxQMain * 0.14);
      const minQSv = Math.max(0.2, maxQSv * 0.16);

      for (let j = 2; j < n - 2; j++) {
        for (let i = 2; i < n - 2; i++) {
          const id = s.idx(i, j);
          const qVal = Q[id];
          if (qVal <= 0) continue;
          const inSv = s.regionType[id] === TF.REG_SLIT_VALVE;
          if (qVal < (inSv ? minQSv : minQMain)) continue;

          let isPeak = true;
          for (let dj = -2; dj <= 2 && isPeak; dj++) {
            for (let di = -2; di <= 2; di++) {
              if (di === 0 && dj === 0) continue;
              if (Q[s.idx(i + di, j + dj)] > qVal) { isPeak = false; break; }
            }
          }
          if (!isPeak) continue;

          const x = (i + 0.5) * s.dx;
          const z = (j + 0.5) * s.dx;
          const p = this.physToCanvas(x, z);
          candidates.push({
            x, z,
            cx: p.cx,
            cy: p.cy,
            q: qVal,
            omega: W[id],
            inSv,
            score: inSv ? (qVal / Math.max(1e-6, maxQSv)) * 1.2 : (qVal / Math.max(1e-6, maxQMain))
          });
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      const picked = [];
      for (const c of candidates) {
        if (picked.length >= 6) break;
        const tooClose = picked.some((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) < 24);
        if (!tooClose) picked.push(c);
      }
      return picked;
    }

    drawVortexCoreMarkers(ctx, cores) {
      if (!cores || cores.length === 0) return;
      ctx.save();
      for (const core of cores) {
        const rad = 5.8;
        const ccw = core.omega > 0;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
        ctx.beginPath();
        ctx.arc(core.cx, core.cy, rad + 1.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#fde047';
        ctx.fillStyle = '#fde047';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        if (ccw) {
          ctx.arc(core.cx, core.cy, rad - 0.8, 0.2, Math.PI * 1.65, true);
        } else {
          ctx.arc(core.cx, core.cy, rad - 0.8, -0.2, Math.PI * 1.35, false);
        }
        ctx.stroke();

        const endAng = ccw ? (Math.PI * 1.65) : (Math.PI * 1.35);
        const ax = core.cx + (rad - 0.8) * Math.cos(endAng);
        const ay = core.cy + (rad - 0.8) * Math.sin(endAng);
        const tanAng = endAng + (ccw ? -Math.PI * 0.5 : Math.PI * 0.5);
        const hl = 3.4;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - hl * Math.cos(tanAng - 0.6), ay - hl * Math.sin(tanAng - 0.6));
        ctx.lineTo(ax - hl * Math.cos(tanAng + 0.6), ay - hl * Math.sin(tanAng + 0.6));
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(core.cx, core.cy, 1.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * Unit-normalized bidirectional RK2 streamlines in the Top-Down (x-z) plane:
     * Clearly visualizes closed corner eddies inside the closed Slit Valve pocket,
     * Gas Insert shear separation, and rotating-wafer Couette swirl paths.
     */
    drawStreamlines(ctx) {
      const s = this.solver;
      const n = s.n;
      const maxSp = Math.max(0.02, s.metrics.maxSpeed || 0.1);
      const minSp = Math.max(1e-5, maxSp * 0.0004);
      const ds = 0.65 * s.dx;

      const cores = this.detectVortexCores();
      this._cachedVortexCores = cores;

      const occN = 32;
      const occ = new Uint8Array(occN * occN);
      const markOcc = (x, z) => {
        const oi = Math.min(occN - 1, Math.max(0, Math.floor((x / s.Ldom) * occN)));
        const oj = Math.min(occN - 1, Math.max(0, Math.floor((z / s.Ldom) * occN)));
        occ[oj * occN + oi] = 1;
      };
      const isOcc = (x, z) => {
        const oi = Math.min(occN - 1, Math.max(0, Math.floor((x / s.Ldom) * occN)));
        const oj = Math.min(occN - 1, Math.max(0, Math.floor((z / s.Ldom) * occN)));
        return occ[oj * occN + oi] !== 0;
      };

      const seeds = [];
      // 1. Vortex core seeds & Slit Valve pocket seeds
      for (const c of cores) {
        seeds.push([c.x, c.z + 1.5 * s.dx, true]);
        seeds.push([c.x + 1.5 * s.dx, c.z, true]);
      }
      for (let j = 4; j < n - 4; j += 5) {
        for (let i = 2; i < n - 4; i += 4) {
          const id = s.idx(i, j);
          if (s.cellType[id] === TF.TOP_FLUID && s.regionType[id] === TF.REG_SLIT_VALVE) {
            seeds.push([(i + 0.5) * s.dx, (j + 0.5) * s.dx, true]);
          }
        }
      }
      // 2. Clean stratified seeds across main circular chamber
      for (let j = 6; j < n - 6; j += 8) {
        for (let i = 8; i < n - 6; i += 8) {
          const id = s.idx(i, j);
          if (s.cellType[id] === TF.TOP_FLUID && s.regionType[id] !== TF.REG_SLIT_VALVE) {
            seeds.push([(i + 0.5) * s.dx, (j + 0.5) * s.dx, false]);
          }
        }
      }
      // 2b. Producer Pyra (v92): Priority streamline seeds inside the narrow central Inter-Site Passage
      if (s.isPyraAnneal && s.twinSites && s.twinSites.centerBridge) {
        const cb = s.twinSites.centerBridge;
        const hz = cb.halfZ || 0.036;
        for (const fracZ of [-0.45, 0, 0.45]) {
          const sx = cb.cx;
          const sz = cb.cz + fracZ * hz;
          const ci = Math.floor(sx / s.dx);
          const cj = Math.floor(sz / s.dx);
          if (ci >= 0 && ci < n && cj >= 0 && cj < n && s.cellType[s.idx(ci, cj)] === TF.TOP_FLUID) {
            seeds.push([sx, sz, true]);
          }
        }
      }

      const traceDir = (x0, z0, dirSign, maxSteps) => {
        const pts = [];
        let x = x0;
        let z = z0;
        let closed = false;
        let inSvLoop = false;

        for (let k = 0; k < maxSteps; k++) {
          const u0 = s.sampleU(x, z);
          const v0 = s.sampleV(x, z);
          const sp0 = Math.hypot(u0, v0);
          if (sp0 < minSp) break;

          const ux0 = (u0 / sp0) * dirSign;
          const vz0 = (v0 / sp0) * dirSign;
          const xm = x + 0.5 * ds * ux0;
          const zm = z + 0.5 * ds * vz0;
          const ciM = Math.floor(xm / s.dx);
          const cjM = Math.floor(zm / s.dx);
          if (ciM < 0 || ciM >= n || cjM < 0 || cjM >= n || s.cellType[s.idx(ciM, cjM)] !== TF.TOP_FLUID) break;

          const um = s.sampleU(xm, zm);
          const vm = s.sampleV(xm, zm);
          const spm = Math.hypot(um, vm);
          if (spm < minSp) break;

          x += ds * (um / spm) * dirSign;
          z += ds * (vm / spm) * dirSign;
          const ci = Math.floor(x / s.dx);
          const cj = Math.floor(z / s.dx);
          if (ci < 0 || ci >= n || cj < 0 || cj >= n) break;
          const id = s.idx(ci, cj);
          if (s.cellType[id] !== TF.TOP_FLUID) break;
          if (s.regionType[id] === TF.REG_SLIT_VALVE && u0 < -0.002 * maxSp) inSvLoop = true;

          pts.push([x, z]);
          if (k >= 7 && Math.hypot(x - x0, z - z0) < 1.35 * ds) {
            closed = true;
            pts.push([x0, z0]);
            break;
          }
        }
        return { pts, closed, inSvLoop };
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const [sx, sz, priority] of seeds) {
        if (!priority && isOcc(sx, sz)) continue;
        const fwd = traceDir(sx, sz, +1, priority ? 42 : 34);
        const bwd = fwd.closed ? { pts: [], closed: false, inSvLoop: false } : traceDir(sx, sz, -1, priority ? 26 : 22);
        const full = bwd.pts.reverse().concat([[sx, sz]], fwd.pts);
        if (full.length < 5) continue;

        for (let k = 0; k < full.length; k += 2) markOcc(full[k][0], full[k][1]);

        const isEddy = fwd.closed || fwd.inSvLoop || bwd.inSvLoop;
        const canvasPts = full.map(([px, pz]) => this.physToCanvas(px, pz));

        ctx.strokeStyle = isEddy ? 'rgba(15, 23, 42, 0.48)' : 'rgba(15, 23, 42, 0.28)';
        ctx.lineWidth = isEddy ? 2.3 : 1.65;
        ctx.beginPath();
        ctx.moveTo(canvasPts[0].cx, canvasPts[0].cy);
        for (let k = 1; k < canvasPts.length; k++) ctx.lineTo(canvasPts[k].cx, canvasPts[k].cy);
        ctx.stroke();

        ctx.strokeStyle = isEddy ? 'rgba(253, 224, 71, 0.90)' : 'rgba(248, 250, 252, 0.56)';
        ctx.lineWidth = isEddy ? 1.3 : 0.9;
        ctx.beginPath();
        ctx.moveTo(canvasPts[0].cx, canvasPts[0].cy);
        for (let k = 1; k < canvasPts.length; k++) ctx.lineTo(canvasPts[k].cx, canvasPts[k].cy);
        ctx.stroke();

        const ai = Math.floor(canvasPts.length * 0.55);
        if (ai >= 1 && ai < canvasPts.length) {
          const pA = canvasPts[ai - 1];
          const pB = canvasPts[ai];
          if (Math.hypot(pB.cx - pA.cx, pB.cy - pA.cy) > 0.4) {
            const ang = Math.atan2(pB.cy - pA.cy, pB.cx - pA.cx);
            const hl = isEddy ? 4.2 : 3.5;
            ctx.fillStyle = isEddy ? '#fde047' : 'rgba(248, 250, 252, 0.75)';
            ctx.beginPath();
            ctx.moveTo(pB.cx, pB.cy);
            ctx.lineTo(pB.cx - hl * Math.cos(ang - 0.55), pB.cy - hl * Math.sin(ang - 0.55));
            ctx.lineTo(pB.cx - hl * Math.cos(ang + 0.55), pB.cy - hl * Math.sin(ang + 0.55));
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      if (!this.showVectors) {
        this.drawVortexCoreMarkers(ctx, cores);
      }
      ctx.restore();
    }

    /**
     * Adaptive Multi-Scale Horizontal Velocity Vectors:
     *   - Log-compressed arrow lengths reveal low-speed dead-zone vortices in the Slit Valve pocket
     *   - Higher sampling density inside the Slit Valve pocket
     *   - Dual-stroke casing + amber-gold highlight for Slit Valve backflow recirculation
     *   - Overlaid with Q-criterion vortex core rotation markers (↺ / ↻)
     */
    drawVectors(ctx) {
      const s = this.solver;
      const n = s.n;
      const maxSp = Math.max(0.02, s.metrics.maxSpeed || 0.1);
      const minSp = Math.max(1e-5, maxSp * 0.0005);

      const drawArrowAt = (i, j, minLen, maxLen) => {
        const id = s.idx(i, j);
        if (s.cellType[id] !== TF.TOP_FLUID) return;
        const u = 0.5 * (s.u[s.uIdx(i, j)] + s.u[s.uIdx(i + 1, j)]);
        const v = 0.5 * (s.v[s.vIdx(i, j)] + s.v[s.vIdx(i, j + 1)]);
        const sp = Math.hypot(u, v);
        if (sp < minSp) return;

        const p0 = this.physToCanvas((i + 0.5) * s.dx, (j + 0.5) * s.dx);
        const logNorm = Math.log10(1 + 99 * Math.min(1, sp / maxSp)) * 0.5;
        const len = minLen + logNorm * (maxLen - minLen);
        const vx = (u / sp) * len;
        const vy = -(v / sp) * len; // +z up -> -y on canvas
        const sx = p0.cx - vx * 0.35;
        const sy = p0.cy - vy * 0.35;
        const ex = p0.cx + vx * 0.65;
        const ey = p0.cy + vy * 0.65;
        const ang = Math.atan2(vy, vx);
        const hl = Math.max(3.4, Math.min(4.8, len * 0.38));

        const inSv = s.regionType[id] === TF.REG_SLIT_VALVE;
        const isRecirc = inSv && u < -0.0015 * maxSp;

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.56)';
        ctx.lineWidth = isRecirc ? 2.4 : 2.0;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        ctx.strokeStyle = isRecirc ? '#fde047' : 'rgba(255, 255, 255, 0.88)';
        ctx.fillStyle = isRecirc ? '#fde047' : 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = isRecirc ? 1.3 : 1.0;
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

      // 1. Dense sampling inside closed Slit Valve pocket to clearly resolve trapped corner vortices
      for (let j = 2; j < n - 2; j += 3) {
        for (let i = 1; i < n - 2; i += 3) {
          const id = s.idx(i, j);
          if (s.cellType[id] === TF.TOP_FLUID && s.regionType[id] === TF.REG_SLIT_VALVE) {
            drawArrowAt(i, j, 5.8, 10.2);
          }
        }
      }

      // 2. Clean uniform sampling across circular main chamber
      for (let j = 3; j < n - 3; j += 5) {
        for (let i = 3; i < n - 3; i += 5) {
          const id = s.idx(i, j);
          if (s.cellType[id] === TF.TOP_FLUID && s.regionType[id] !== TF.REG_SLIT_VALVE) {
            drawArrowAt(i, j, 6.5, 12.2);
          }
        }
      }

      const cores = this.showStreamlines && this._cachedVortexCores ? this._cachedVortexCores : this.detectVortexCores();
      this.drawVortexCoreMarkers(ctx, cores);
      ctx.restore();
    }

    drawIsotherms(ctx) {
      const s = this.solver;
      const n = s.n;
      const c = this.circle;
      const tMin = Math.max(25, s.params.windowTempC);
      const tMax = 0.55 * s.params.waferTempC + 0.45 * s.params.windowTempC;
      if (tMax - tMin < 40) return;

      const levels = [];
      for (let k = 1; k <= 4; k++) {
        levels.push(tMin + (k / 5) * (tMax - tMin) + 273.15);
      }

      const pxPerM = c.rad / s.R;
      const cellPx = s.dx * pxPerM;
      const imgTL = this.physToCanvas(0, s.Ldom);
      ctx.save();
      ctx.strokeStyle = this.viewMode === 'temperature'
        ? 'rgba(255, 255, 255, 0.34)'
        : 'rgba(251, 191, 36, 0.30)';
      ctx.lineWidth = 1;

      for (const lev of levels) {
        ctx.beginPath();
        for (let j = 0; j < n - 1; j++) {
          for (let i = 0; i < n - 1; i++) {
            const id00 = s.idx(i, j);
            const id10 = id00 + 1;
            const id01 = id00 + n;
            const id11 = id01 + 1;
            if (s.cellType[id00] !== TF.TOP_FLUID || s.cellType[id10] !== TF.TOP_FLUID ||
                s.cellType[id01] !== TF.TOP_FLUID || s.cellType[id11] !== TF.TOP_FLUID) continue;

            const t00 = s.T[id00], t10 = s.T[id10], t01 = s.T[id01], t11 = s.T[id11];
            const b0 = t00 > lev ? 1 : 0;
            const b1 = t10 > lev ? 2 : 0;
            const b2 = t11 > lev ? 4 : 0;
            const b3 = t01 > lev ? 8 : 0;
            const mask = b0 | b1 | b2 | b3;
            if (mask === 0 || mask === 15) continue;

            const pts = [];
            const x0 = imgTL.cx + (i + 0.5) * cellPx;
            const y0 = imgTL.cy + (n - 1 - j - 0.5) * cellPx;

            if (b0 !== (b1 >> 1)) pts.push([x0 + ((lev - t00) / (t10 - t00)) * cellPx, y0]);
            if ((b1 >> 1) !== (b2 >> 2)) pts.push([x0 + cellPx, y0 - ((lev - t10) / (t11 - t10)) * cellPx]);
            if ((b3 >> 3) !== (b2 >> 2)) pts.push([x0 + ((lev - t01) / (t11 - t01)) * cellPx, y0 - cellPx]);
            if (b0 !== (b3 >> 3)) pts.push([x0, y0 - ((lev - t00) / (t01 - t00)) * cellPx]);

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

    drawAnnotations(ctx, cw, ch) {
      const c = this.circle;
      const s = this.solver;
      const chCfg = s.getChamber();

      ctx.save();
      ctx.textBaseline = 'middle';

      // Left Gas Insert + Closed Slit Valve Labels (high-contrast publication ink on pure white!)
      const ib = this.insertBox || { x: c.cx - c.rad - 68, y: c.cy - 60, w: 36, h: 120, svDoorPx: c.cx - c.rad - 24, svHalfPx: c.rad * 0.72 };
      const hasInsert = s.params.insertType && s.params.insertType !== 'none';
      const feedMode = s.params.insertFeedMode || 'single_top';
      const man = s.insertManifold;
      const topStubPad = hasInsert && (feedMode === 'single_top' || feedMode === 'dual') ? 19 : 4;
      const botStubPad = hasInsert && (feedMode === 'single_bottom' || feedMode === 'dual') ? 16 : 3;
      const labelX = Math.max(25, ib.x + ib.w * 0.5 - 2);
      const feedShort = feedMode === 'single_top' ? '↓' : (feedMode === 'single_bottom' ? '↑' : '↕');

      // Academic Figure Caption (Fig. 1(b)) — concise focus title ("Top View")
      const isVeecoLsaAnn = chCfg.chamberArch === 'veeco_lsa';
      const isScreenFlaAnn = chCfg.chamberArch === 'screen_fla';
      const isMattsonHeliosAnn = chCfg.chamberArch === 'mattson_helios';
      const isPyraAnn = chCfg.chamberArch === 'pyra_anneal';
      ctx.font = '700 11.2px "Georgia", "Times New Roman", "Noto Serif TC", serif';
      ctx.fillStyle = '#111827';
      if (isPyraAnn || isMattsonHeliosAnn || isScreenFlaAnn || isVeecoLsaAnn) {
        ctx.textAlign = 'left';
        ctx.fillText('Fig. 1(b)  Top View', 10, 14);
      } else {
        ctx.textAlign = 'center';
        const titleX = Math.max(ib.x + ib.w + 70, Math.min(cw - 68, c.cx));
        ctx.fillText('Fig. 1(b)  Top View', titleX, 14);
      }

      // VEECO LSA101® (v89) Pure Single-Beam Top-Down Annotations (2-column synchronized headers + non-overlapping left pills + full-width bottom caption)
      if (isVeecoLsaAnn) {
        const lsa = s.lsaThermalModel ? s.lsaThermalModel.getState() : null;
        const peakC = Math.round(lsa ? lsa.T_peak_surface : 1300);
        const chuckC = Math.round(lsa ? lsa.T_chuck : 400);
        const dwellMs = lsa ? lsa.dwellTimeMs : 0.4;
        const speedMmS = Math.round(lsa ? lsa.scanSpeedMmS : 150);
        const fluJ = lsa && Number.isFinite(lsa.absorbedFluenceJCm2) ? lsa.absorbedFluenceJCm2.toFixed(1) : '15.4';
        const tg = this.lsaTopGeom || {
          movCx: c.cx,
          movCy: c.cy,
          waferR: c.rad * 0.58,
          skirtInR: c.rad * 0.59,
          skirtOutR: c.rad * 0.67,
          halfBeamPx: 8,
          velDir: lsa ? (lsa.stageVelDir || 1) : 1,
          scanSpeedMmS: speedMmS
        };

        const lsaPillTxt = `Single Beam · ${chuckC}→${peakC}°C · ${fluJ} J/cm² abs · ${dwellMs >= 1 ? dwellMs.toFixed(1) : dwellMs.toFixed(2)}ms`;
        ctx.font = '700 7.7px "SF Mono", "JetBrains Mono", monospace';
        const lpw = ctx.measureText(lsaPillTxt).width + 10;
        ctx.fillStyle = '#fef2f2';
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.0;
        this.roundRect(ctx, cw - lpw - 8, 5, lpw, 17, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#b91c1c';
        ctx.textAlign = 'center';
        ctx.fillText(lsaPillTxt, cw - lpw * 0.5 - 8, 13.8);

        // Helper: draw crisp opaque corner pill & thin leader line cleanly inside the left open platform
        const platL = c.cx - c.rad;
        const platR = c.cx + c.rad;
        const platT = c.cy - c.rad;
        const platB = c.cy + c.rad;
        const platW = platR - platL;
        const headerY = Math.max(31, platT - 10);

        // Left & right column top titles positioned cleanly above dashed Open ATM border (platT - 5) & right panel top
        ctx.save();
        ctx.textBaseline = 'bottom';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#334155';
        ctx.font = `600 ${platW >= 290 ? 7.7 : 7.1}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
        const leftTopTitle = platW >= 280
          ? `Open ATM (~760 Torr) · XY Stage (0 RPM · vₓ=${speedMmS} mm/s)`
          : `Open ATM (~760T) · XY Stage (vₓ=${speedMmS} mm/s)`;
        ctx.fillText(leftTopTitle, c.cx, headerY, Math.max(120, platW + 8));

        // Right column top title centered on lsaRightPanel at exact same height (platT - 10)
        if (this.lsaRightPanel) {
          const rp = this.lsaRightPanel;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#0f172a';
          ctx.font = `700 ${rp.w >= 330 ? 7.7 : 7.0}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
          ctx.fillText(
            '79-Scan Line-Arc-Line 弧形掃描軌跡（US8314360B2 · Step 3.8 mm · 50% Overlap / 2X）',
            rp.x + rp.w * 0.5,
            headerY,
            Math.max(140, rp.w + 6)
          );
        }
        ctx.restore();

        const topLblFont = platW >= 320 ? 7.8 : (platW >= 245 ? 7.0 : 6.2);

        const drawTopPill = (txt, bx, by, fg, bg, bdr) => {
          ctx.font = `700 ${topLblFont}px "SF Mono", "JetBrains Mono", monospace`;
          const w = ctx.measureText(txt).width + 7.5;
          const h = topLblFont + 4.8;
          ctx.fillStyle = bg;
          ctx.strokeStyle = bdr;
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, bx, by - h * 0.5, w, h, 2.2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(txt, bx + w * 0.5, by + 0.3);
          return { x: bx, y: by - h * 0.5, w, h, cy: by };
        };

        const drawTopLeader = (x1, y1, x2, y2, col) => {
          ctx.save();
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.lineWidth = 2.4;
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

        const pillHStd = topLblFont + 4.8;

        // 1. Upper-Left corner: Line Beam callout with leader directly to vertical Line Beam top tip (completely unobstructed!)
        const lbTxt = platW >= 255 ? 'Line Beam 7.6 mm × 60 µm ⊥ vₓ' : 'Line Beam 7.6 mm ⊥ vₓ';
        ctx.font = `700 ${topLblFont}px "SF Mono", "JetBrains Mono", monospace`;
        const lbW = ctx.measureText(lbTxt).width + 7.5;
        const lbBx = platL + 5;
        const lbBy = platT + pillHStd * 0.5 + 4.5;
        drawTopLeader(Math.min(c.cx - 8, lbBx + lbW * 0.72), lbBy + pillHStd * 0.5, c.cx - 1.5, c.cy - tg.halfBeamPx, '#f87171');
        drawTopPill(lbTxt, lbBx, lbBy, '#991b1b', 'rgba(254, 242, 242, 0.96)', '#dc2626');

        // 2. Upper-Right corner: Dual-layer Skirt callouts distinguishing outer Upper Skirt & inner Lower Skirt (never truncated!)
        const upSkTxt = platW >= 285 ? 'Upper Skirt (500 · 外階)' : 'Upper Skirt';
        ctx.font = `700 ${topLblFont}px "SF Mono", "JetBrains Mono", monospace`;
        const upSkFullW = ctx.measureText(upSkTxt).width + 7.5;
        const upSkFinalTxt = (lbBx + lbW + 5 + upSkFullW <= platR - 5) ? upSkTxt : 'Upper Skirt';
        const upSkW = ctx.measureText(upSkFinalTxt).width + 7.5;
        const upSkBx = platR - upSkW - 5;
        const upSkBy = platT + pillHStd * 0.5 + 4.5;
        const upMidR = 0.5 * ((tg.upperSkirtInR || (tg.skirtInR + 6)) + (tg.upperSkirtOutR || tg.skirtOutR));
        const upTgtX = Math.max(platL + 8, Math.min(platR - 6, tg.movCx + upMidR * 0.62));
        const upTgtY = Math.max(platT + 22, Math.min(platB - 18, tg.movCy - upMidR * 0.78));
        drawTopLeader(upSkBx + upSkW * 0.45, upSkBy + pillHStd * 0.5, upTgtX, upTgtY, '#3b82f6');
        drawTopPill(upSkFinalTxt, upSkBx, upSkBy, '#1e3a8a', 'rgba(219, 234, 254, 0.96)', '#1d4ed8');

        const lowSkTxt = platW >= 285 ? 'Lower Skirt (齊平)' : 'Lower Skirt';
        ctx.font = `700 ${topLblFont}px "SF Mono", "JetBrains Mono", monospace`;
        const lowSkW = ctx.measureText(lowSkTxt).width + 7.5;
        const lowSkBx = platR - lowSkW - 5;
        const lowSkBy = upSkBy + pillHStd + 3.5;
        const lowMidR = 0.5 * ((tg.lowerSkirtInR || tg.skirtInR) + (tg.lowerSkirtOutR || (tg.skirtInR + 8)));
        const lowTgtX = Math.max(platL + 8, Math.min(platR - 6, tg.movCx + lowMidR * 0.78));
        const lowTgtY = Math.max(platT + 24, Math.min(platB - 18, tg.movCy - lowMidR * 0.62));
        drawTopLeader(lowSkBx + lowSkW * 0.35, lowSkBy + pillHStd * 0.5, lowTgtX, lowTgtY, '#60a5fa');
        drawTopPill(lowSkTxt, lowSkBx, lowSkBy, '#1d4ed8', 'rgba(239, 246, 255, 0.96)', '#3b82f6');

        // 3. Lower-Left corner: Moving Wafer/Chuck scan speed pill (clear of Line Beam & wafer center!)
        const stgTxt = platW >= 245
          ? `晶圓/Chuck ${tg.velDir > 0 ? '→' : '←'} vₓ=${Math.round(tg.scanSpeedMmS)} mm/s`
          : `Chuck ${tg.velDir > 0 ? '→' : '←'} ${Math.round(tg.scanSpeedMmS)} mm/s`;
        const stgBx = platL + 5;
        const stgBy = platB - pillHStd * 0.5 - 4.5;
        const stgPill = drawTopPill(stgTxt, stgBx, stgBy, '#0c4a6e', 'rgba(240, 249, 255, 0.96)', '#0284c7');

        // 4. Lower-Right corner: Right-side Brewster 10 kHz Emission pill + leader to cyan sightline (zero overlap!)
        const emCands = ['Brewster 10 kHz Emission →', '10 kHz Emission →', '10 kHz L2 →'];
        ctx.font = `700 ${topLblFont}px "SF Mono", "JetBrains Mono", monospace`;
        let emTxt = emCands[emCands.length - 1];
        for (const cand of emCands) {
          const cwCand = ctx.measureText(cand).width + 7.5;
          if (stgPill.x + stgPill.w + 5 + cwCand <= platR - 5) {
            emTxt = cand;
            break;
          }
        }
        const emW = ctx.measureText(emTxt).width + 7.5;
        const emBx = platR - emW - 5;
        const emBy = platB - pillHStd * 0.5 - 4.5;
        const emTgtX = Math.min(platR - 14, c.cx + c.rad * 0.68);
        drawTopLeader(emBx + emW * 0.55, emBy - pillHStd * 0.5, emTgtX, c.cy + 1.5, '#38bdf8');
        drawTopPill(emTxt, emBx, emBy, '#0369a1', 'rgba(240, 249, 255, 0.96)', '#0284c7');

        // Left / Right beam & L2 badges placed cleanly INSIDE the open ATM boundary with light opaque pills (never clipped!)
        const drawTopTwoLinePill = (line1, line2, bx, cy, fg, bg, bdr) => {
          const f2 = Math.max(6.0, topLblFont - 0.25);
          ctx.font = `700 ${f2}px "SF Mono", "JetBrains Mono", monospace`;
          const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 8;
          const lineStep = f2 + 2.2;
          const h = lineStep * 2 + 4.0;
          ctx.fillStyle = bg;
          ctx.strokeStyle = bdr;
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, bx, cy - h * 0.5, w, h, 2.2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(line1, bx + w * 0.5, cy - lineStep * 0.5 + 0.2);
          ctx.fillText(line2, bx + w * 0.5, cy + lineStep * 0.5 + 0.2);
          return { x: bx, y: cy - h * 0.5, w, h };
        };

        const sideFont2 = Math.max(6.0, topLblFont - 0.25);
        const sidePillH = (sideFont2 + 2.2) * 2 + 4.0;
        ctx.font = `700 ${sideFont2}px "SF Mono", "JetBrains Mono", monospace`;
        const l2RightW = Math.max(ctx.measureText('Brewster').width, ctx.measureText('10 kHz L2').width) + 8;

        // Left: Rofin CO₂ / 10.6 µm → strictly inside left boundary, cleanly below red incoming ray & clear of corner pills
        const co2PillCy = Math.min(stgPill.y - 4 - sidePillH * 0.5, c.cy + 6 + sidePillH * 0.5);
        if (co2PillCy - sidePillH * 0.5 >= c.cy + 3) {
          drawTopTwoLinePill('Rofin CO₂', '10.6 µm →', platL + 5, co2PillCy, '#991b1b', 'rgba(254, 242, 242, 0.96)', '#dc2626');
        }

        // Right: Brewster / 10 kHz L2 strictly inside right boundary, cleanly above cyan outgoing sightline & clear of Skirt pills
        const lowSkBot = lowSkBy + pillHStd * 0.5;
        const l2PillCy = Math.max(lowSkBot + 4 + sidePillH * 0.5, c.cy - 6 - sidePillH * 0.5);
        if (l2PillCy + sidePillH * 0.5 <= c.cy - 3) {
          drawTopTwoLinePill('Brewster', '10 kHz L2', platR - l2RightW - 5, l2PillCy, '#0369a1', 'rgba(240, 249, 255, 0.96)', '#0284c7');
        }

        // Bottom 2-line full-width engineering captions (strictly centered on cw * 0.5, never overflows!)
        const botY1 = Math.min(ch - 18, platB + 16);
        const botY2 = Math.min(ch - 7, botY1 + 11);
        const fullTopCx = cw * 0.5;
        const maxTopCapW = Math.max(180, cw - 16);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#334155';
        ctx.font = '600 7.6px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        ctx.fillText(
          '純單光束 Rofin CO₂ 10.6 µm Line Beam (7.6 mm × 60 µm ⊥ vₓ) · 79-Scan Line-Arc-Line (Step 3.8 mm, 50% Overlap / 2X, US8314360B2) · 雙層水冷 Skirt (500)',
          fullTopCx,
          botY1,
          maxTopCapW
        );
        ctx.fillStyle = '#64748b';
        ctx.font = '500 7.3px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        ctx.fillText(
          '開放式常壓周圍氣氛（Open ATM Boundary, ~760 Torr），無真空腔與無 LSA201 微腔 · 切線進出 θ_C 防迎光側 Edge Burn',
          fullTopCx,
          botY2,
          maxTopCapW
        );
        ctx.restore();
        return;
      }

      // SCREEN LA-3000-U (v102) Top-Down Annotations
      if (isScreenFlaAnn) {
        const isArmUpAnnT = !!(s.liftArmRaised || (s.params && s.params.liftPinsRaised));
        const fla = s.flaThermalModel ? s.flaThermalModel.getState() : null;
        const phaseId = isArmUpAnnT ? 'transfer' : (fla ? fla.phaseId : 'preheat');
        const flaPillTxt = isArmUpAnnT
          ? (cw >= 560 ? '▲ 12點 Lift Arm 頂起晶圓 · Bump Plate 固定' : '▲ Lift Arm 頂起晶圓')
          : (phaseId === 'flash'
            ? `⚡ Flash ${fla.pulseWidthMs.toFixed(1)}ms · ${Math.round(fla.T_peak_surface)}°C`
            : `Preheat ${Math.round(fla ? fla.T_preheat : 450)}°C → Peak ${Math.round(fla ? fla.T_peak_surface : 1150)}°C`);
        ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
        const fpw = ctx.measureText(flaPillTxt).width + 10;
        ctx.fillStyle = isArmUpAnnT ? '#fffbeb' : (phaseId === 'flash' ? '#e0f2fe' : '#fff7ed');
        ctx.strokeStyle = isArmUpAnnT ? '#d97706' : (phaseId === 'flash' ? '#0284c7' : '#d97706');
        ctx.lineWidth = isArmUpAnnT ? 1.2 : 1;
        this.roundRect(ctx, cw - fpw - 6, 5, fpw, 17, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isArmUpAnnT ? '#b45309' : (phaseId === 'flash' ? '#0369a1' : '#b45309');
        ctx.textAlign = 'right';
        ctx.fillText(flaPillTxt, cw - 11, 14);

        const halfSlm = (s.params.carrierFlowSlm * 0.5).toFixed(1);

        // 1. 10 o'clock (Upper-Left) Flush Chamber-Wall Gas Inlet Port #1 (NO protruding pipe, blows straight onto Gas Ring!)
        const tip10 = this.flaTopGas10Tip || { tipX: c.cx - c.rad * 0.96, tipY: c.cy - c.rad * 0.54 };
        ctx.textAlign = 'right';
        ctx.fillStyle = '#0369a1';
        ctx.font = '700 7.7px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('進氣孔 1 (10點 · 直吹)', Math.max(84, tip10.tipX - 5), Math.max(30, tip10.tipY - 6));
        ctx.font = '600 7.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#111827';
        ctx.fillText(`50% · ${halfSlm} SLM`, Math.max(84, tip10.tipX - 5), Math.max(40, tip10.tipY + 4));

        // 2. Diagonal 4 o'clock (Lower-Right, 180° opposite) Flush Chamber-Wall Gas Inlet Port #2
        const tip4 = this.flaTopGas4Tip || { tipX: c.cx + c.rad * 0.96, tipY: c.cy + c.rad * 0.54 };
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0369a1';
        ctx.font = '700 7.7px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('進氣孔 2 (4點對角 · 直吹)', Math.min(cw - 92, tip4.tipX + 5), tip4.tipY - 4);
        ctx.font = '600 7.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#111827';
        ctx.fillText(`180° · ${halfSlm} SLM`, Math.min(cw - 92, tip4.tipX + 5), tip4.tipY + 6);

        // 3. 12 o'clock (Top) Single-Side Lift Arm label placed cleanly beside the 12 o'clock actuator housing!
        const b12 = this.flaTopLift12Box || { x: c.cx - 8, y: c.cy - c.rad - 18, w: 16, h: 14 };
        ctx.textAlign = 'left';
        ctx.fillStyle = isArmUpAnnT ? '#b45309' : '#334155';
        ctx.font = '700 7.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          isArmUpAnnT ? '▲ Lift Arm 11/12 (12點 · 旋入頂起)' : 'Lift Arm 11/12 (12點 · 擺開退避)',
          b12.x + b12.w + 5,
          Math.max(29, b12.y + b12.h * 0.5)
        );

        // 3b. Pyro 1 (220 -> slot 78, ~11 o'clock) & Pyro 2 (230 -> slot 73, ~5 o'clock) per US9390947B2 FIG. 4!
        if (this.flaTopPyro1Tip) {
          ctx.textAlign = 'right';
          ctx.fillStyle = '#1d4ed8';
          ctx.font = '700 7.1px "SF Mono", "JetBrains Mono", monospace';
          ctx.fillText('Pyro 1 (220→槽78)', Math.max(88, this.flaTopPyro1Tip.tipX - 2), Math.max(28, this.flaTopPyro1Tip.tipY - 2));
        }
        if (this.flaTopPyro2Tip) {
          ctx.textAlign = 'left';
          ctx.fillStyle = '#1d4ed8';
          ctx.font = '700 7.1px "SF Mono", "JetBrains Mono", monospace';
          ctx.fillText('Pyro 2 (230→槽73)', Math.min(cw - 88, this.flaTopPyro2Tip.tipX + 2), Math.min(ch - 26, this.flaTopPyro2Tip.tipY + 2));
        }

        // 4. 9 o'clock (Left): Gate Valve & Gate-Valve-Side ATM Exhaust
        const leftExhHalfH = this.flaTopExhHalfH || (c.rad * 0.44);
        const leftLblX = Math.max(72, (this.flaTopLeftEdgeX || (c.cx - c.rad - 36)) - 4);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#5b21b6';
        ctx.font = '700 7.9px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Gate Valve 側排氣 (9點)', leftLblX, c.cy + leftExhHalfH + 6);
        const gTop = Number.isFinite(s.params.gaugePressureTorr) ? s.params.gaugePressureTorr : 1.5;
        const kPaTop = (gTop * 101.325 / 760.0).toFixed(2);
        ctx.font = '700 7.4px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#047857';
        ctx.fillText(`+${kPaTop} kPa (+${gTop.toFixed(1)}T)`, leftLblX, c.cy + leftExhHalfH + 17);
        ctx.font = '600 6.9px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#475569';
        ctx.fillText(`${s.getEffectivePressureTorr().toFixed(1)}T Abs`, leftLblX, c.cy + leftExhHalfH + 27);

        // Crisp external callout pill pointing directly to the 360° Annular Gas Ring OUTSIDE Bump Plate at ~2 o'clock!
        const grAng = (-26.0 * Math.PI) / 180.0;
        const grTargetR = this.flaTopGasRingMidR || (c.rad - 12);
        const grRingX = c.cx + Math.cos(grAng) * grTargetR;
        const grRingY = c.cy + Math.sin(grAng) * grTargetR;
        const grPillX = Math.min(cw - 88, c.cx + Math.cos(grAng) * (c.rad + 14));
        const grPillY = Math.max(44, c.cy + Math.sin(grAng) * (c.rad + 12));
        const grTxt = '金屬多孔 Gas Ring';
        ctx.font = '700 7.0px "Helvetica Neue", "Inter", sans-serif';
        const grTw = ctx.measureText(grTxt).width + 6;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(grRingX, grRingY); ctx.lineTo(grPillX, grPillY); ctx.stroke();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.05;
        ctx.beginPath(); ctx.moveTo(grRingX, grRingY); ctx.lineTo(grPillX, grPillY); ctx.stroke();
        ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, grPillX - 1, grPillY - 6.0, grTw, 12.0, 2.0);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1e293b';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(grTxt, grPillX + 2.0, grPillY + 0.3);

        const bpMidR = c.rad * (0.5 * (s.Rwafer + (s.Rsusceptor || 0.159)) / s.R);
        ctx.strokeText('Quartz Bump Plate (固定不動)', c.cx, c.cy + bpMidR + 6.5);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillText('Quartz Bump Plate (固定不動)', c.cx, c.cy + bpMidR + 6.5);

        // Bottom caption strictly BELOW circle
        const botY1 = Math.min(ch - 18, c.cy + c.rad + 14);
        const botY2 = Math.min(ch - 6, botY1 + 12);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0369a1';
        ctx.font = '700 7.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('SCREEN LA-3000-U · Bump Plate 固定不動 · 12點位置單側 Lift Arm 頂起晶圓 · 0 RPM', c.cx, botY1, Math.max(180, cw - 12));
        ctx.fillStyle = isArmUpAnnT ? '#b45309' : '#4b5563';
        ctx.font = isArmUpAnnT ? '700 7.5px "Helvetica Neue", "Inter", sans-serif' : '500 7.5px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          isArmUpAnnT
            ? '▲ Bump Plate 固定不動 · 12點單側 Lift Arm 頂起晶圓 · Robot 由 9點 Gate Valve 取放'
            : '同環 Gas Ring 10點與4點對角雙進氣 (50%/50%) 均壓供氣 → 9點 Gate Valve 側常壓排氣',
          c.cx,
          botY2,
          Math.max(180, cw - 12)
        );
        ctx.restore();
        return;
      }

      // Mattson Helios® XP Top-Down Annotations (Square/Rectangular Quartz Chamber per WO2009109896A1 Fig. 2/3)
      if (isMattsonHeliosAnn) {
        const hel = s.heliosThermalModel ? s.heliosThermalModel.getState() : null;
        const topPct = hel ? Math.round(hel.topPowerPct) : Math.round((s.params.dtecTopRatio || 0.50) * 100);
        const botPct = 100 - topPct;
        const isRingTiltedAnn = !!(s.ringTiltRaised || (s.params && s.params.liftPinsRaised));
        const dtecPillTxt = isRingTiltedAnn
          ? (cw >= 580 ? '▲ Ring-Tilt 單邊抬起 · Wafer 傳片淨空' : '▲ Ring-Tilt 單邊抬起')
          : `DTEC 上${topPct}%/下${botPct}% · Ripple™ MBC`;
        ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", monospace';
        const dpw = ctx.measureText(dtecPillTxt).width + 10;
        ctx.fillStyle = isRingTiltedAnn ? '#fffbeb' : '#fff7ed';
        ctx.strokeStyle = isRingTiltedAnn ? '#d97706' : '#ea580c';
        ctx.lineWidth = isRingTiltedAnn ? 1.2 : 1;
        this.roundRect(ctx, cw - dpw - 6, 5, dpw, 17, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isRingTiltedAnn ? '#b45309' : '#c2410c';
        ctx.textAlign = 'right';
        ctx.fillText(dtecPillTxt, cw - 11, 14);

        const hg = this.heliosTopGeom || {
          sqOuterL: c.cx - c.rad - 7,
          sqOuterR: c.cx + c.rad + 7,
          sqOuterT: c.cy - c.rad - 7,
          sqOuterB: c.cy + c.rad + 7,
          exhHalfH: c.rad * 0.41,
          inDuctHalfH: Math.max(12, c.rad * 0.22),
          tgfEntryY: c.cy - c.rad * 0.65
        };

        // LEFT exterior (right-aligned strictly outside square left wall, zero wall or border overlap)
        const leftExhHalfH = hg.exhHalfH;
        const leftAnchorX = Math.max(76, hg.sqOuterL - 6);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#5b21b6';
        ctx.font = '700 8.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Door-side Exh (14)', leftAnchorX, c.cy - leftExhHalfH - 20);
        ctx.font = '600 7.3px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#475569';
        ctx.fillText('常壓背壓控制', leftAnchorX, c.cy - leftExhHalfH - 9);
        ctx.font = '600 7.8px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#047857';
        ctx.fillText(`${Math.round(s.getEffectivePressureTorr())}T ATM`, leftAnchorX, c.cy + leftExhHalfH + 12);
        ctx.fillStyle = '#475569';
        ctx.fillText('O₂ < 1 ppm', leftAnchorX, c.cy + leftExhHalfH + 23);

        // RIGHT exterior: Multi-Zone Porous Quartz Side Inlet Plate (26/60/61) (left-aligned strictly outside square right wall)
        const rightInHalfH = hg.inDuctHalfH;
        const rightAnchorX = Math.min(cw - 64, hg.sqOuterR + 6);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '700 8.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('側進氣板', rightAnchorX, c.cy - rightInHalfH - 20);
        ctx.font = '600 7.4px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#334155';
        ctx.fillText('(26/60/61)', rightAnchorX, c.cy - rightInHalfH - 9);
        ctx.font = '600 7.9px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#111827';
        ctx.fillText(`${s.params.carrierFlowSlm.toFixed(1)} SLM`, rightAnchorX, c.cy + rightInHalfH + 12);
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(`${s.params.gasId}`, rightAnchorX, c.cy + rightInHalfH + 23);

        // Upper-right exterior TGF Tube (40) label with crisp short leader line (strictly clear of DTEC pill, frame & 側進氣板!)
        const tgfTxt = 'TGF Tube (40)';
        ctx.font = '700 7.5px "SF Mono", "JetBrains Mono", monospace';
        const tgfTextW = ctx.measureText(tgfTxt).width;
        const tgfLblX = Math.min(cw - tgfTextW - 6, hg.sqOuterR + 7);
        const sidePlateTopY = c.cy - rightInHalfH - 20;
        const tgfLblY = Math.max(33, Math.min(sidePlateTopY - 18, hg.tgfEntryY - 12));
        const tgfTargetX = typeof this.heliosTopTgfBendX === 'number' ? (this.heliosTopTgfBendX + 3) : (hg.sqOuterR - 4);
        const tgfTargetY = typeof this.heliosTopTgfBendY === 'number' ? (this.heliosTopTgfBendY - 1) : hg.tgfEntryY;
        ctx.save();
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(tgfLblX - 2, tgfLblY + 2);
        ctx.lineTo(hg.sqOuterR + 2, tgfLblY + 2);
        ctx.lineTo(tgfTargetX, tgfTargetY);
        ctx.stroke();
        ctx.fillStyle = '#0369a1';
        ctx.beginPath();
        ctx.arc(tgfTargetX, tgfTargetY, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0369a1';
        ctx.fillText(tgfTxt, tgfLblX, tgfLblY);

        // On-circle 6-Segment Thin SiC Guide Ring (6×60°) label cleanly along top ring arc (clear of Collar Ring 38, Notch 48 & TGF 40)
        const hsMidR = c.rad * (0.5 * ((s.RhsIn || 0.143) + (s.RhsOut || 0.174)) / s.R);
        const hsTopLabel = '6-Segment Thin SiC Guide Ring (6×60°)';
        const hsTopMaxW = Math.max(120, hg.sqHalfW * 1.88);
        ctx.font = '700 6.9px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.lineWidth = 2.6;
        ctx.strokeText(hsTopLabel, c.cx, c.cy - hsMidR - 1.5, hsTopMaxW);
        ctx.fillStyle = '#ffedd5';
        ctx.fillText(hsTopLabel, c.cx, c.cy - hsMidR - 1.5, hsTopMaxW);

        // On-circle Collar Ring (38) label neatly along upper-left arc
        const colR = this.heliosTopCollarR || (c.rad * 0.79);
        const colAng = -2.35; // ~10:30 clock position, clear of HotShield™ & TGF
        const colLx = c.cx + Math.cos(colAng) * (colR * 0.86);
        const colLy = c.cy + Math.sin(colAng) * (colR * 0.86);
        ctx.font = '700 6.9px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.lineWidth = 2.5;
        ctx.strokeText('Collar Ring (38)', colLx, colLy);
        ctx.fillStyle = '#bae6fd';
        ctx.fillText('Collar Ring (38)', colLx, colLy);

        // Notch (48) label just below-left of the upper-right collar opening (clear of TGF tube & RPM)
        if (typeof this.heliosTopNotchX === 'number') {
          const nxL = this.heliosTopNotchX - 24;
          const nyL = this.heliosTopNotchY + 8;
          ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.90)';
          ctx.lineWidth = 2.4;
          ctx.strokeText('缺口 (48)', nxL, nyL);
          ctx.fillStyle = '#e0f2fe';
          ctx.fillText('缺口 (48)', nxL, nyL);
        }

        // Central Shaft (32) + Central Bearing label neatly below center bearing
        const bearAnnR = this.heliosTopBearingR || 12;
        ctx.font = '700 6.8px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.lineWidth = 2.4;
        ctx.strokeText('中心軸心 (32) + 軸承', c.cx, c.cy + bearAnnR + 9.5);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillText('中心軸心 (32) + 軸承', c.cx, c.cy + bearAnnR + 9.5);

        // On-circle Porous Quartz Distribution Plate / Liner Plate (36) label cleanly along bottom arc
        const linerAnnR = (this.heliosTopLinerR || (c.rad * 0.83)) * 0.82;
        ctx.font = '700 7.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.lineWidth = 2.5;
        ctx.strokeText('多孔石英分氣板 / Liner Plate (36)', c.cx, c.cy + linerAnnR);
        ctx.fillStyle = '#ede9fe';
        ctx.fillText('多孔石英分氣板 / Liner Plate (36)', c.cx, c.cy + linerAnnR);

        // Compact asymmetric Ring-Tilt labels inside square chamber margins (zero overlap with Collar / TGF / Liner)
        ctx.font = '700 6.5px "SF Mono", "JetBrains Mono", monospace';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.lineWidth = 2.4;
        if (typeof this.heliosTopLiftX === 'number') {
          const liftTxt = isRingTiltedAnn ? '▲ Seesaw 頂起' : 'Seesaw / Cyl';
          ctx.textAlign = 'left';
          const lxPos = Math.max(hg.sqOuterL + 4, this.heliosTopLiftX + 5);
          const lyPos = c.cy + 16;
          ctx.strokeText(liftTxt, lxPos, lyPos);
          ctx.fillStyle = isRingTiltedAnn ? '#fde047' : '#bae6fd';
          ctx.fillText(liftTxt, lxPos, lyPos);
        }
        if (typeof this.heliosTopPivAxisX === 'number') {
          ctx.textAlign = 'right';
          const pxPos = Math.min(hg.sqOuterR - 4, this.heliosTopPivAxisX - 4);
          const pyPos = c.cy + 26;
          ctx.strokeText('後支點軸 (58500029)', pxPos, pyPos);
          ctx.fillStyle = '#bae6fd';
          ctx.fillText('後支點軸 (58500029)', pxPos, pyPos);
        }

        // Bottom caption strictly BELOW square outer quartz chamber wall (zero overlap!)
        const botY1 = Math.min(ch - 18, hg.sqOuterB + 12);
        const botY2 = Math.min(ch - 6, botY1 + 11.5);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#9a3412';
        ctx.font = '700 7.5px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('上下單層同方向平行線性鹵素燈 (18/19，實機與 WO2009109896A1 Fig. 1 確認) · 方形石英腔 (Fig. 2/3)', c.cx, botY1);
        ctx.fillStyle = isRingTiltedAnn ? '#b45309' : '#4b5563';
        ctx.font = isRingTiltedAnn ? '700 7.3px "Helvetica Neue", "Inter", sans-serif' : '500 7.4px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText(
          isRingTiltedAnn
            ? '▲ Tilt Cylinder 下壓 Seesaw (Fulcrum 58500059) 頂起左側石英支撐件 (0 RPM) · Robot 從支撐件下方進片放於 Pin'
            : '方形石英腔 · 780µm 晶圓 · 左側門端 Tilt Cylinder → Seesaw (58500059) → 石英支撐件(58600071)＋6×60° SiC Guide Ring · 分氣板(36)+TGF(40)',
          c.cx,
          botY2,
          Math.max(180, cw - 12)
        );
        ctx.restore();
        return;
      }

      // Active Producer Pyra Twin Site Top-Down Annotations
      if (isPyraAnn) {
        const py = s.pyraThermalModel ? s.pyraThermalModel.getState() : null;
        let pyPillLeftX = cw - 8;
        if (py) {
          const pyTxt = `內 ${Math.round(py.innerPowerPct)}% / 外 ${Math.round(py.outerPowerPct)}% · ΔT ${py.radialDeltaTC.toFixed(1)}°C`;
          ctx.font = '700 8.1px "SF Mono", "JetBrains Mono", monospace';
          const pwPill = ctx.measureText(pyTxt).width + 10;
          pyPillLeftX = cw - pwPill - 6;
          ctx.fillStyle = '#fff7ed';
          ctx.strokeStyle = '#ea580c';
          ctx.lineWidth = 1;
          this.roundRect(ctx, pyPillLeftX, 5, pwPill, 17, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#c2410c';
          ctx.textAlign = 'right';
          ctx.fillText(pyTxt, cw - 11, 14);
        }

        const pf = this.pyraTopFrame || { L: c.cx - c.rad * 2, R: c.cx + c.rad * 2, T: c.cy - c.rad, B: c.cy + c.rad, svBotY: c.cy + c.rad + 14 };
        const topLpPy = this.getTopLiftPinSpec();
        const pinsUpPy = !!(topLpPy && topLpPy.raised);

        // Active Lift Pins raised banner strictly placed in Row 1 between Fig. 1(b) title & heater pill
        // so it NEVER collides with the Dual Site Exhaust callout header below!
        if (pinsUpPy) {
          ctx.save();
          ctx.font = '700 7.7px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const row1LeftX = 122;
          const row1Gap = pyPillLeftX - row1LeftX;
          const cand1 = '▲ Twin Pins Up · Vac OFF';
          const cand2 = '▲ Pins Up · Vac OFF';
          const cand3 = '▲ Pins Up';
          let badgeTxt = cand1;
          let bw = ctx.measureText(badgeTxt).width + 10;
          if (row1Gap < bw + 8) {
            badgeTxt = cand2;
            bw = ctx.measureText(badgeTxt).width + 10;
          }
          if (row1Gap < bw + 8) {
            badgeTxt = cand3;
            bw = ctx.measureText(badgeTxt).width + 8;
          }
          if (row1Gap >= bw + 4) {
            const bh = 16;
            const bx = Math.round(row1LeftX + (row1Gap - bw) * 0.5);
            const by = 5.5;
            ctx.fillStyle = 'rgba(255, 251, 235, 0.96)';
            ctx.strokeStyle = '#d97706';
            ctx.lineWidth = 1.15;
            this.roundRect(ctx, bx, by, bw, bh, 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#b45309';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeTxt, bx + bw * 0.5, by + bh * 0.5 + 0.5);
          }
          ctx.restore();
        }

        // Top Converged Single PCV Summary + Two Non-Overlapping Site A & Site B Inner-Bottom Exhaust Callout Pills with Leader Lines
        const exhPillY = Math.max(44, pf.T - 12);
        const sumLineY = Math.max(29, exhPillY - 15);
        const pcvPctTop = Math.round(
          Number.isFinite(s.pcvOpenPct)
            ? s.pcvOpenPct
            : (s.params && s.params.pcvStuckEnabled ? s.params.pcvStuckOpenPct : 35)
        );
        const pcvStuckTop = !!s.pcvAlarm;
        ctx.textAlign = 'center';
        ctx.font = '700 7.7px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = pcvStuckTop ? '#dc2626' : '#5b21b6';
        const topSumTxt = pcvStuckTop
          ? `Site A + Site B 排氣管匯流 → 共用單一 PCV 卡滯 (${pcvPctTop}%) → Pump`
          : `Site A + Site B 排氣管匯流 → 共用單一 PCV (${pcvPctTop}%) → Pump`;
        ctx.fillText(topSumTxt, c.cx, sumLineY, Math.max(180, cw - 16));

        const availExhHalf = Math.max(76, c.cx - 10);
        const drawPyraExhCallout = (isLeft, exhPt) => {
          const cands = isLeft
            ? ['Site A Exhaust (Heater 內側下方)', 'Site A Exh (Heater 內側下方)', 'Site A 內側下排氣']
            : ['Site B Exhaust (Heater 內側下方)', 'Site B Exh (Heater 內側下方)', 'Site B 內側下排氣'];
          ctx.font = '700 7.4px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          let txt = cands[cands.length - 1];
          for (const ct of cands) {
            if (ctx.measureText(ct).width + 10 <= availExhHalf) {
              txt = ct;
              break;
            }
          }
          const pw = Math.min(availExhHalf, ctx.measureText(txt).width + 10);
          const ph = 14.5;
          const bx = isLeft
            ? Math.max(5, Math.min(c.cx - 5 - pw, (exhPt ? exhPt.cx - pw * 0.72 : c.cx - 5 - pw)))
            : Math.min(cw - 5 - pw, Math.max(c.cx + 5, (exhPt ? exhPt.cx - pw * 0.28 : c.cx + 5)));
          const by = exhPillY - ph * 0.5;

          if (exhPt) {
            const lx0 = isLeft ? Math.min(bx + pw - 6, Math.max(bx + 6, exhPt.cx)) : Math.max(bx + 6, Math.min(bx + pw - 6, exhPt.cx));
            const ly0 = by + ph;
            const ly1 = exhPt.cy - exhPt.r - 2;
            ctx.save();
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(lx0, ly0);
            ctx.lineTo(exhPt.cx, ly1);
            ctx.stroke();
            ctx.strokeStyle = '#7c3aed';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(lx0, ly0);
            ctx.lineTo(exhPt.cx, ly1);
            ctx.stroke();
            ctx.fillStyle = '#ddd6fe';
            ctx.strokeStyle = '#5b21b6';
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.arc(exhPt.cx, ly1, 2.0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          ctx.fillStyle = 'rgba(245, 243, 255, 0.96)';
          ctx.strokeStyle = '#7c3aed';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, bx, by, pw, ph, 2.2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#5b21b6';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(txt, bx + pw * 0.5, exhPillY + 0.3, pw - 4);
        };
        drawPyraExhCallout(true, this.pyraTopExhA);
        drawPyraExhCallout(false, this.pyraTopExhB);

        // v93: Multi-line "Heater 上方局部連通通道（Inter-Site Passage）" callout placed cleanly in the wide
        // lower V-wedge between Site A & Site B circular cavities with an upward leader line to the narrow passage
        // (100% clear of both exhaust ports, wafers, Lift Pins & bottom Dual Slit Valves, zero clipping)
        if (Number.isFinite(pf.bridgeHalfPx)) {
          const pGapPx = pf.bridgeHalfPx;
          const dxSites = (this.pyraTopSiteA && this.pyraTopSiteB)
            ? Math.abs(this.pyraTopSiteB.cx - this.pyraTopSiteA.cx)
            : (c.rad * 2.36);

          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          const twoLines = ['Heater 上方局部連通通道', '（Inter-Site Passage）'];
          const threeLines = ['Heater 上方', '局部連通通道', '（Inter-Site Passage）'];

          const wedgeGapAtY = (yPos) => {
            const dy = Math.max(0, yPos - c.cy);
            const rOuter = c.rad + 4;
            if (dy >= rOuter) return Math.max(60, dxSites - 8);
            const chordHalf = Math.sqrt(Math.max(0, rOuter * rOuter - dy * dy));
            return Math.max(24, dxSites - 2 * chordHalf - 6);
          };

          let passFont = c.rad >= 130 ? 7.2 : (c.rad >= 95 ? 6.7 : 6.0);
          let passLines = twoLines;
          let lineStep = passFont + 2.2;
          let pph = passLines.length * lineStep + 4.8;
          let ppy = pf.B - pph - 3.5;

          ctx.font = `700 ${passFont}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
          let maxTxtW = Math.max(...passLines.map((ln) => ctx.measureText(ln).width));
          let ppw = maxTxtW + 9;
          let availW = wedgeGapAtY(ppy);

          if (ppw > availW) {
            passFont = Math.max(5.8, passFont - 0.5);
            ctx.font = `700 ${passFont}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
            lineStep = passFont + 2.0;
            pph = twoLines.length * lineStep + 4.4;
            ppy = pf.B - pph - 3.5;
            maxTxtW = Math.max(...twoLines.map((ln) => ctx.measureText(ln).width));
            ppw = maxTxtW + 8;
            availW = wedgeGapAtY(ppy);
          }

          if (ppw > availW) {
            passLines = threeLines;
            passFont = Math.min(passFont, 5.8);
            ctx.font = `700 ${passFont}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
            lineStep = passFont + 1.9;
            pph = passLines.length * lineStep + 4.4;
            ppy = Math.max(c.cy + pGapPx + 8, pf.B - pph - 3.0);
            maxTxtW = Math.max(...passLines.map((ln) => ctx.measureText(ln).width));
            ppw = maxTxtW + 8;
            availW = wedgeGapAtY(ppy);
            if (ppw > availW && availW >= 36) {
              passFont = Math.max(4.9, passFont * ((availW - 7) / Math.max(1, maxTxtW)));
              ctx.font = `700 ${passFont.toFixed(2)}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
              lineStep = passFont + 1.7;
              pph = passLines.length * lineStep + 4.0;
              ppy = Math.max(c.cy + pGapPx + 7, pf.B - pph - 3.0);
              maxTxtW = Math.max(...passLines.map((ln) => ctx.measureText(ln).width));
              ppw = Math.min(availW, maxTxtW + 7);
            }
          }

          ppy = Math.min(pf.B - pph - 2.5, Math.max(c.cy + pGapPx + 6, ppy));
          if (ppy > c.cy + pGapPx + 4) {
            const targetY = c.cy + pGapPx - 0.5;
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.moveTo(c.cx, ppy);
            ctx.lineTo(c.cx, targetY);
            ctx.stroke();
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 1.05;
            ctx.beginPath();
            ctx.moveTo(c.cx, ppy);
            ctx.lineTo(c.cx, targetY);
            ctx.stroke();
            ctx.fillStyle = '#e0f2fe';
            ctx.strokeStyle = '#0369a1';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.arc(c.cx, targetY, 1.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = 'rgba(240, 249, 255, 0.96)';
            ctx.strokeStyle = '#0284c7';
            ctx.lineWidth = 0.85;
            this.roundRect(ctx, c.cx - ppw * 0.5, ppy, ppw, pph, 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#0369a1';
            for (let li = 0; li < passLines.length; li++) {
              const ly = ppy + pph * 0.5 + (li - (passLines.length - 1) * 0.5) * lineStep + 0.25;
              ctx.fillText(passLines[li], c.cx, ly, ppw - 4);
            }
          }
          ctx.restore();
        }

        // Bottom Front: Dual Slit Valves callout cleanly below Site A & Site B front gates
        const svLblY = Math.min(ch - 19, pf.svBotY + 8);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#b91c1c';
        ctx.font = '700 8.1px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Dual Slit Valves (Site A / Site B 傳片口 · 關)', c.cx, svLblY);

        // Bottom architecture caption strictly below Dual Slit Valves label (auto-compact on narrow panes)
        ctx.textAlign = 'center';
        ctx.fillStyle = '#4b5563';
        ctx.font = '500 8.0px "Helvetica Neue", "Inter", sans-serif';
        const botY = Math.min(ch - 7, Math.max(svLblY + 11, pf.svBotY + 19));
        ctx.fillText(
          cw < 450
            ? 'Twin Site · 中央腔壁區隔＋Heater 上方局部連通通道均壓 · 下方匯流共用單一 PCV · 0 RPM'
            : 'Producer® Twin Chamber® · 雙站以中央腔壁（Common Chamber Wall）區隔＋Heater 上方局部連通通道（Inter-Site Passage）均壓 · 內側下排匯流共用單一 PCV · 0 RPM',
          c.cx,
          botY,
          Math.max(180, cw - 16)
        );
        ctx.restore();
        return;
      }

      // Active Astra DSA Top-Down Annotations (Right 3 o'clock Gas Inlet -> Left 9 o'clock Door-side Exhaust)
      const isLaserDsaAnn = chCfg.chamberArch === 'laser_dsa';
      if (isLaserDsaAnn) {
        const dsaPinsUpTop = !!(s.liftPinsRaised || (s.params && s.params.liftPinsRaised));
        if (dsaPinsUpTop) {
          const trTopTxt = cw < 660
            ? '▲ 兩段頂起 · SP(高)+LP(中)'
            : '▲ 兩段式頂起 Transfer · Shadow Pins(高) ＋ Lift Pins(中) · Vac OFF';
          ctx.font = '700 8.0px "SF Mono", "JetBrains Mono", "PingFang TC", monospace';
          const dw = ctx.measureText(trTopTxt).width + 10;
          ctx.fillStyle = '#fffbeb';
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.1;
          this.roundRect(ctx, cw - dw - 6, 5, dw, 17, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#b45309';
          ctx.textAlign = 'right';
          ctx.fillText(trTopTxt, cw - 11, 14);
        } else if (s.dsaThermalModel) {
          const dsa = s.dsaThermalModel.getState();
          const dsaTxt = `Pass #${dsa.passIndex} · ${dsa.dwellTimeMs.toFixed(2)}ms · ${Math.round(dsa.peakTempC)}°C`;
          ctx.font = '700 8.4px "SF Mono", "JetBrains Mono", monospace';
          const dw = ctx.measureText(dsaTxt).width + 10;
          ctx.fillStyle = '#fff7ed';
          ctx.strokeStyle = '#ea580c';
          ctx.lineWidth = 1;
          this.roundRect(ctx, cw - dw - 6, 5, dw, 17, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#c2410c';
          ctx.textAlign = 'right';
          ctx.fillText(dsaTxt, cw - 11, 14);
        }

        // LEFT (9 o'clock, Door side): Door-side Exhaust + Differential Pressure readout
        const ambT = Number.isFinite(s.params.ambientAtmTorr) ? s.params.ambientAtmTorr : 760.0;
        const effP = s.getEffectivePressureTorr();
        const effG = effP - ambT;
        const gSign = effG >= 0 ? '+' : '';
        const leftExhHalfH = this.dsaTopExhHalfH || (c.rad * 0.34);
        const leftLblX = Math.max(46, Math.min(c.cx - c.rad - 24, (this.dsaTopLeftEdgeX || (c.cx - c.rad - 38)) + 16));
        ctx.textAlign = 'center';
        ctx.fillStyle = '#5b21b6';
        ctx.font = '700 8.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Door-side Exh', leftLblX, c.cy - leftExhHalfH - 22);
        ctx.font = '600 8.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#475569';
        ctx.fillText('傳片門側 (9時)', leftLblX, c.cy - leftExhHalfH - 10);
        ctx.font = '600 8.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#047857';
        ctx.fillText(`${gSign}${effG.toFixed(1)}T Gauge`, leftLblX, c.cy + leftExhHalfH + 13);
        ctx.fillStyle = '#334155';
        ctx.fillText(`${effP.toFixed(1)}T Abs`, leftLblX, c.cy + leftExhHalfH + 24);

        // RIGHT (3 o'clock, opposite Door): Main Process Gas Inlet readout
        const rightInHalfH = this.dsaTopInHalfH || (c.rad * 0.44);
        const rightLblX = Math.min(cw - 44, Math.max(c.cx + c.rad + 26, (this.dsaTopRightEdgeX || (c.cx + c.rad + 32)) - 12));
        ctx.textAlign = 'center';
        ctx.fillStyle = '#1d4ed8';
        ctx.font = '700 8.8px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillText('Gas Inlet', rightLblX, c.cy - rightInHalfH - 21);
        ctx.font = '600 8.0px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#334155';
        ctx.fillText('門對面 (3時)', rightLblX, c.cy - rightInHalfH - 10);
        ctx.font = '600 8.4px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = '#111827';
        ctx.fillText(`${s.params.carrierFlowSlm.toFixed(1)} SLM`, rightLblX, c.cy + rightInHalfH + 12);
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(`${s.params.gasId}`, rightLblX, c.cy + rightInHalfH + 23);

        // On-circle labels for Wide Continuous Quartz Window / External Moving Gantry & Heated Vacuum Chuck
        const winR = c.rad * ((s.Rwin || 0.158) / s.R);
        const chuckRAnn = c.rad * ((s.Rchuck || 0.162) / s.R);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.lineWidth = 2.4;

        ctx.font = '700 7.3px "SF Mono", "JetBrains Mono", "PingFang TC", monospace';
        const winLblTxt = '連續 Quartz Window · 腔外移動式 Gantry';
        const winLblY = c.cy - winR * 0.81;
        const maxWinLblW = Math.max(96, winR * 1.32);
        ctx.strokeText(winLblTxt, c.cx, winLblY, maxWinLblW);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillText(winLblTxt, c.cx, winLblY, maxWinLblW);

        ctx.font = '700 7.4px "SF Mono", "JetBrains Mono", monospace';
        const chuckLblY = c.cy + Math.min(c.rad - 9.5, chuckRAnn + 14.5);
        ctx.strokeText('VACUUM CHUCK (0 RPM)', c.cx, chuckLblY);
        ctx.fillStyle = '#fef3c7';
        ctx.fillText('VACUUM CHUCK (0 RPM)', c.cx, chuckLblY);
        ctx.restore();

        // Compact Quartz Riverbed Flow-Guide callout cleanly placed in lower-left quadrant (zero overlap with Door-side Exh / +2.0T Gauge)
        if (s.hasQuartzFlowGuide && Number.isFinite(this.dsaTopQuartzRIn)) {
          ctx.save();
          const qTxt = 'Quartz 導流河道 (示意)';
          ctx.font = '700 7.3px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const qtw = ctx.measureText(qTxt).width + 8;
          const rAnchor = 0.52 * (this.dsaTopQuartzRIn + (this.dsaTopQuartzROut || c.rad));
          const ancAng = Math.PI - 0.68; // lower-left quartz embankment (~7:45 o'clock, canvas +y down -> sin > 0)
          const ancX = c.cx + Math.cos(ancAng) * rAnchor;
          const ancY = c.cy + Math.sin(ancAng) * rAnchor;

          const pillX = Math.max(4, Math.min(c.cx - qtw - 38, c.cx - c.rad - 18));
          const pillY = Math.min(ch - 26, c.cy + c.rad * 0.86);

          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(pillX + qtw * 0.62, pillY - 6.5);
          ctx.lineTo(ancX, ancY);
          ctx.stroke();

          ctx.fillStyle = 'rgba(240, 249, 255, 0.96)';
          ctx.strokeStyle = '#0284c7';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, pillX, pillY - 6.5, qtw, 13, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0369a1';
          ctx.textAlign = 'center';
          ctx.fillText(qTxt, pillX + qtw * 0.5, pillY + 0.3);
          ctx.restore();
        }

        // Compact SiC Shadow Ring + SP/LP pin callout cleanly placed in UPPER-RIGHT empty white margin
        // (strictly below top-right Pass/Transfer badge, strictly above 3 o'clock Gas Inlet, 100% clear of 6 o'clock VACUUM CHUCK!)
        if (s.hasShadowRing && Number.isFinite(this.dsaTopShadowROut)) {
          ctx.save();
          const sTxt = 'SiC Shadow Ring · SP/LP';
          ctx.font = '700 7.2px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
          const stw = ctx.measureText(sTxt).width + 8;
          const rShMid = 0.5 * ((this.dsaTopShadowRIn || waferR) + this.dsaTopShadowROut);
          const ancAngS = -0.82; // upper-right ~1:30 o'clock (canvas +y down -> sin < 0)
          const ancXS = c.cx + Math.cos(ancAngS) * rShMid;
          const ancYS = c.cy + Math.sin(ancAngS) * rShMid;

          const pillXS = Math.min(cw - stw - 4, Math.max(c.cx + c.rad * 0.54, cw - stw - 6));
          const maxPillYS = Math.min(c.cy - rightInHalfH - 36, c.cy - c.rad * 0.62);
          const pillYS = Math.max(32, Math.min(maxPillYS, c.cy - c.rad * 0.84));

          ctx.strokeStyle = dsaPinsUpTop ? '#d97706' : '#334155';
          ctx.lineWidth = 0.95;
          ctx.beginPath();
          ctx.moveTo(pillXS + stw * 0.25, pillYS + 6.5);
          ctx.lineTo(ancXS, ancYS);
          ctx.stroke();

          ctx.fillStyle = dsaPinsUpTop ? 'rgba(255, 251, 235, 0.96)' : 'rgba(241, 245, 249, 0.96)';
          ctx.strokeStyle = dsaPinsUpTop ? '#d97706' : '#334155';
          ctx.lineWidth = 0.95;
          this.roundRect(ctx, pillXS, pillYS - 6.5, stw, 13, 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = dsaPinsUpTop ? '#92400e' : '#0f172a';
          ctx.textAlign = 'center';
          ctx.fillText(sTxt, pillXS + stw * 0.5, pillYS + 0.3);
          ctx.restore();
        }

        // Bottom caption strictly below circular chamber
        ctx.textAlign = 'center';
        ctx.fillStyle = '#4b5563';
        ctx.font = '500 8.2px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        const botY = Math.min(ch - 8, c.cy + c.rad + 18);
        ctx.fillText(
          'SiC Shadow Ring (3mm遮緣) · SP1–3 (r=158mm) ＋ LP1–3 (r=95mm) · 右進氣 → 左 Quartz 河道導流 → Door-side Exhaust',
          c.cx,
          botY,
          Math.max(160, cw - 12)
        );
        ctx.restore();
        return;
      }

      // Active Vulcan Upper Reflector 2-Hole Micro-He Quench status pill in top-right of Top View
      if (chCfg.heatingSide === 'bottom' && (s.heQuenchSccm || 0) > 0.5) {
        const heSccmTop = Math.round(s.heQuenchSccm);
        const heTxt = cw < 520
          ? (s.hasMwbc ? `He ${heSccmTop} sccm (2孔·推定)` : `He ${heSccmTop} sccm (2孔)`)
          : (s.hasMwbc ? `He ${heSccmTop} sccm (反射板2孔→間隙·推定)` : `He ${heSccmTop} sccm (反射板2孔)`);
        ctx.font = '700 8.5px "SF Mono", "JetBrains Mono", monospace';
        const hw = ctx.measureText(heTxt).width + 10;
        ctx.fillStyle = '#ecfeff';
        ctx.strokeStyle = '#0891b2';
        ctx.lineWidth = 1;
        this.roundRect(ctx, cw - hw - 6, 5, hw, 17, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0e7490';
        ctx.textAlign = 'right';
        ctx.fillText(heTxt, cw - 11, 14);
      }

      ctx.font = '700 9.2px "Helvetica Neue", "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#1d4ed8';
      ctx.fillText(hasInsert ? `Gas Insert` : '進氣口', labelX, ib.y - 21 - topStubPad);
      ctx.font = '600 8.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#111827';
      ctx.fillText(
        hasInsert ? `${s.params.insertHoles}×Ø${(s.params.insertHoleDiaMm || 1.0).toFixed(1)} ${feedShort}` : '開放狹縫',
        labelX,
        ib.y - 10 - topStubPad
      );
      ctx.fillStyle = '#111827';
      ctx.fillText(`${s.params.carrierFlowSlm.toFixed(1)} SLM`, labelX, ib.y + ib.h + 10 + botStubPad);
      if (hasInsert && man && man.hasInsert) {
        ctx.font = '600 8.5px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = man.spanPct > 20 ? '#b45309' : '#1d4ed8';
        ctx.fillText(`Δ ${man.spanPct.toFixed(0)}%`, labelX, ib.y + ib.h + 21 + botStubPad);
      }

      // Closed Slit Valve Architecture Callout cleanly above the tunnel roof (crisp breathing room from Gas Insert!)
      const svType = s.slitValveType || 'vulcan_lmotion';
      const isPlug = s.slitValveDoorFace === 'plug';
      const svTitle = svType === 'centura_45deg'
        ? (isPlug ? 'Centura 45° (凸台)' : 'Centura 45° (關)')
        : (isPlug ? 'Vulcan SVB (凸台)' : (cw < 470 ? 'Vulcan SVB (關)' : 'Vulcan SVB (L-Motion)'));
      ctx.font = '700 9px "Helvetica Neue", "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#b91c1c';
      ctx.fillText(svTitle, Math.max(ib.x + ib.w + 13, ib.svDoorPx - 2), c.cy - ib.svHalfPx - 16);

      // Right Exhaust Label
      const exArcDeg = s.exhaustArcDeg || 16;
      const exhHalfH = Math.max(10, c.rad * Math.sin((exArcDeg * Math.PI) / 180));
      const chordMm = Math.round(2 * (s.R * 1000) * Math.sin((exArcDeg * Math.PI) / 180));
      ctx.font = '700 10px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#334155';
      ctx.textAlign = 'center';
      ctx.fillText(`Exhaust`, c.cx + c.rad + 24, c.cy - exhHalfH - 21);
      ctx.font = '600 9px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#1f2937';
      ctx.fillText(`${chordMm} mm`, c.cx + c.rad + 24, c.cy - exhHalfH - 9);
      ctx.fillStyle = '#111827';
      ctx.fillText(`${s.params.pressureTorr} Torr`, c.cx + c.rad + 24, c.cy + exhHalfH + 11);

      // Top-arc annular ring label (Heated Chuck on Astra DSA, Extended Support Ring on Vulcan, Rotor Cover on Radiance)
      const isNestedAnn = chCfg.chamberArch === 'nested_backside';
      if (isLaserDsaAnn) {
        const chuckMidR = c.rad * (0.5 * (s.Rwafer + (s.Rchuck || s.R)) / s.R);
        ctx.font = '700 8.4px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fef3c7';
        ctx.fillText('HEATED CHUCK (0 RPM)', c.cx, c.cy - chuckMidR);
      } else {
        const rcMidR = isNestedAnn
          ? c.rad * (0.5 * (s.Redge + (s.RsuppRingOut || s.R)) / s.R)
          : c.rad * (0.5 * ((s.RbaffleIn || s.RrcIn || s.Redge) + (s.RrcOut || s.R)) / s.R);
        ctx.font = '700 8.8px "SF Mono", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(isNestedAnn ? 'SUPPORT RING' : 'ROTOR COVER', c.cx, c.cy - rcMidR);
      }

      // Active Transfer / Pins Up status badge when Lift Pins are raised (Radiance / Vulcan ONLY)
      const topLpAnn = this.getTopLiftPinSpec();
      if (topLpAnn && topLpAnn.raised) {
        const badgeTxt = cw < 380
          ? '▲ Transfer / Pins Up · 旋轉停止'
          : '▲ Lift Pins 頂起 · Transfer / Pins Up · 旋轉停止';
        ctx.save();
        ctx.font = '700 8.5px "Helvetica Neue", "Inter", "PingFang TC", sans-serif';
        const bw = ctx.measureText(badgeTxt).width + 12;
        const bh = 16;
        const bx = Math.max(6, Math.min(cw - bw - 6, c.cx - bw * 0.5));
        const by = 23;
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

      // Bottom legend line strictly below outer chamber ring (guaranteed zero overlap with circle!)
      ctx.textAlign = 'center';
      ctx.fillStyle = '#4b5563';
      ctx.font = '500 9.0px "Helvetica Neue", "Inter", sans-serif';
      const dsaSt = isLaserDsaAnn && s.dsaThermalModel ? s.dsaThermalModel.getState() : null;
      const pinRLabel = Math.round(chCfg.liftPinPcrMm || 95);
      const botTxt = isLaserDsaAnn
        ? `300mm 晶圓 (平放 0 RPM) · Heated Chuck · 雷射線光束 Raster Scan（顯示帶寬 ~12mm · 物理寬 ${dsaSt ? Math.round(dsaSt.beamWidthUm) : 75}µm）`
        : (isNestedAnn
          ? (s.hasMwbc
            ? (cw < 480
              ? `晶圓·支撐環·3×頂針·MWBC多孔蓋板(示意)·He反射板2孔(推定)·P1–P7`
              : `晶圓 · Uni/Support Ring · 3×頂針(r=${pinRLabel}mm) · MWBC多孔蓋板(示意) · He反射板2孔→間隙(推定) · P1–P7`)
            : `晶圓 · Uni/Support Ring · 3×頂針(r=${pinRLabel}mm·120°) · 反射板He2孔直出 · P1–P7`)
          : (s.hasMwbc && chCfg.id !== 'radiance_300'
            ? `晶圓 · Edge Ring/支撐筒 · Rotor Cover · 3×頂針孔(r=${pinRLabel}mm) · MWBC · P1–P7`
            : (chCfg.id === 'radiance_300'
              ? (cw < 480
                ? `晶圓·Edge Ring·Rotor Cover·腔體凹槽磁浮轉子·3×頂針·P1–P7`
                : `晶圓與定位缺口 · Edge Ring · Rotor Cover · 腔體環形凹槽內置磁浮轉子 · 3×頂針孔(r=${pinRLabel}mm·120°) · P1–P7`)
              : `晶圓與定位缺口 · Edge Ring · Rotor Cover · 3×頂針孔(r=${pinRLabel}mm·120°) · P1–P7`)));
      const botY = Math.min(ch - 8, c.cy + c.rad + 18);
      if (isNestedAnn || chCfg.id === 'radiance_300') {
        ctx.fillText(botTxt, c.cx, botY, Math.max(200, cw - 12));
      } else {
        ctx.fillText(botTxt, c.cx, botY);
      }

      ctx.restore();
    }

    drawHoverProbe(ctx, cw, ch) {
      const h = this.hover;
      const probe = this.solver.probeAt(h.fx, h.fz);
      const c = this.circle;
      const pCanvas = this.physToCanvas(h.fx * this.solver.Ldom, h.fz * this.solver.Ldom);
      const px = pCanvas.cx;
      const py = pCanvas.cy;

      ctx.save();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      if (this.solver.isPyraAnneal && this.pyraTopFrame) {
        const pfH = this.pyraTopFrame;
        ctx.moveTo(px, pfH.T); ctx.lineTo(px, pfH.B);
        ctx.moveTo(pfH.L, py); ctx.lineTo(pfH.R, py);
      } else {
        ctx.moveTo(px, c.cy - c.rad); ctx.lineTo(px, c.cy + c.rad);
        ctx.moveTo(c.cx - c.rad, py); ctx.lineTo(c.cx + c.rad, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const lines = [
        `${probe.regionName}`,
        `(x, z) = (${probe.xMm >= 0 ? '+' : ''}${probe.xMm.toFixed(0)}, ${probe.zMm >= 0 ? '+' : ''}${probe.zMm.toFixed(0)}) mm   r = ${probe.rMm.toFixed(0)} mm`,
        `|V| = ${probe.speed.toFixed(3)} m/s   (ux=${probe.u.toFixed(2)}, uz=${probe.v.toFixed(2)})`,
        `T = ${probe.tempC.toFixed(1)} °C   |   ΔP = ${probe.deltaPPa.toFixed(3)} Pa`,
        `O₂ = ${probe.o2Ppm < 10 ? probe.o2Ppm.toFixed(2) : Math.round(probe.o2Ppm)} ppm   |   τ = ${probe.ageSec.toFixed(2)} s`
      ];

      ctx.font = '500 10px "SF Mono", "JetBrains Mono", monospace';
      const boxW = Math.min(cw - 16, 286);
      const boxH = 86;
      let bx = px + 12;
      let by = py - boxH - 10;
      if (bx + boxW > cw - 8) bx = px - boxW - 12;
      if (bx < 8) bx = 8;
      if (by < 8) by = py + 12;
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
        ctx.fillText(lines[i], bx + 9, by + 7 + i * 15.2);
      }
      ctx.restore();
    }

    /**
     * Veeco LSA101® (v89) Right-Column 79-Scan Line-Arc-Line Trajectory Diagram
     * (Ultratech/Veeco US8314360B2 Fig. 4 / 10 / 11: R_arc = R - w_E, Step = 3.8 mm, 50% Overlap / 2X).
     */
    drawLsaArcScanPanel(ctx) {
      const rp = this.lsaRightPanel;
      const s = this.solver;
      if (!rp || !s || !s.isVeecoLsa) return;

      const { x: rx, y: ry, w: rw, h: rh } = rp;
      const lsa = s.lsaThermalModel ? s.lsaThermalModel.getState() : null;
      const simT = (lsa && Number.isFinite(lsa.simTime)) ? lsa.simTime : (Number.isFinite(s.simTime) ? s.simTime : 0.40);

      // Map simulation time smoothly so t = 0.40s lands cleanly on Scan #26 / 79 (upper-mid wafer, clear of Zoom Inset)
      const N_SCANS = 79;
      const scanPeriodSec = 1.25;
      const phaseFloat = 25.45 + (simT - 0.40) / scanPeriodSec;
      const activeIdx = ((Math.floor(phaseFloat) % N_SCANS) + N_SCANS) % N_SCANS;
      const passFrac = ((phaseFloat % 1) + 1) % 1;

      // Wafer & panel layout (scaled smoothly across Split View ~223x201 and Full Top View ~510x432)
      const isSpacious = rw >= 330 && rh >= 280;
      const wcx = Math.round(rx + rw * (isSpacious ? 0.425 : 0.415));
      const wcy = Math.round(ry + rh * (isSpacious ? 0.515 : 0.505));
      const wR = Math.max(44, Math.min(rw * (isSpacious ? 0.275 : 0.255), rh * (isSpacious ? 0.365 : 0.340)));
      const mmToPx = wR / 150.0;

      // Line-Arc-Line physical geometry (US8314360B2):
      //   R = 150 mm, w_E = 2.5 mm, R_arc = R - w_E = 147.5 mm, L = 7.6 mm, Step = 3.8 mm (50% Overlap / 2X)
      //   Single smooth continuous circular bow inside the wafer (zero central V-kink at x = 0),
      //   smoothly transitioning C1-tangentially to straight entry/exit lines outside the wafer rim.
      const R_WAFER_MM = 150.0;
      const W_EXCL_MM = 2.5;
      const R_ARC_MM = R_WAFER_MM - W_EXCL_MM; // 147.5 mm
      const R_BOW_MM = 2.4 * R_ARC_MM; // 354 mm single smooth circular bow across full Ø300 mm wafer

      const bowOffsetMm = (ax) => R_BOW_MM - Math.sqrt(Math.max(0, R_BOW_MM * R_BOW_MM - ax * ax));

      const solveWaferHalfWidthMm = (yBaseMm) => {
        let lo = 0.0;
        let hi = R_WAFER_MM;
        for (let it = 0; it < 16; it++) {
          const mid = 0.5 * (lo + hi);
          const ym = yBaseMm + bowOffsetMm(mid);
          if (mid * mid + ym * ym <= R_WAFER_MM * R_WAFER_MM) lo = mid;
          else hi = mid;
        }
        return lo;
      };

      // Precompute 79 scan geometry records (k = 0..78 from top to bottom)
      const leadOutPx = isSpacious ? 6.5 : 4.5;
      const overMm = Math.min(16.0, Math.max(5.5, leadOutPx / Math.max(0.1, mmToPx)));
      const scans = new Array(N_SCANS);
      for (let k = 0; k < N_SCANS; k++) {
        const yBaseMm = -145.5 + (k / (N_SCANS - 1)) * 291.0;
        const xEdgeMm = solveWaferHalfWidthMm(yBaseMm);
        const yEdgeOffMm = bowOffsetMm(xEdgeMm);
        const alphaEdge = Math.asin(Math.min(0.96, xEdgeMm / R_BOW_MM));
        const tanSlope = Math.tan(alphaEdge);
        const xOutMm = Math.min(R_WAFER_MM + overMm, xEdgeMm + overMm);
        scans[k] = {
          k,
          yBaseMm,
          xEdgeMm,
          yEdgeOffMm,
          alphaEdge,
          tanSlope,
          xOutMm,
          dir: (k % 2 === 0) ? 1 : -1 // even: left -> right, U-turn on right; odd: right -> left, U-turn on left
        };
      }

      const evalScanPt = (sc, xMm) => {
        const ax = Math.abs(xMm);
        const offMm = ax <= sc.xEdgeMm
          ? bowOffsetMm(ax)
          : (sc.yEdgeOffMm + sc.tanSlope * (ax - sc.xEdgeMm));
        return {
          x: wcx + xMm * mmToPx,
          y: wcy + (sc.yBaseMm + offMm) * mmToPx
        };
      };

      // Draw exact smooth circular arc inside wafer (ctx.arc) + C1-tangent straight lines outside wafer
      const traceScanCurve = (sc, skipSide) => {
        const cyArc = wcy + (sc.yBaseMm + R_BOW_MM) * mmToPx;
        const rArcPx = R_BOW_MM * mmToPx;
        const aLeft = -Math.PI * 0.5 - sc.alphaEdge;
        const aRight = -Math.PI * 0.5 + sc.alphaEdge;

        if (skipSide !== -1) {
          const pLeftOut = evalScanPt(sc, -sc.xOutMm);
          ctx.moveTo(pLeftOut.x, pLeftOut.y);
        } else {
          const pLeftEdge = evalScanPt(sc, -sc.xEdgeMm);
          ctx.moveTo(pLeftEdge.x, pLeftEdge.y);
        }
        ctx.arc(wcx, cyArc, rArcPx, aLeft, aRight, false);
        if (skipSide !== 1) {
          const pRightOut = evalScanPt(sc, sc.xOutMm);
          ctx.lineTo(pRightOut.x, pRightOut.y);
        }
      };

      // Compact turnaround loops for the 78 background U-turns
      const computeUTurnGeom = (kIdx) => {
        const kA = Math.min(N_SCANS - 2, Math.max(0, kIdx));
        const scA = scans[kA];
        const scB = scans[kA + 1];
        const side = scA.dir; // +1 right U-turn, -1 left U-turn
        const p1 = evalScanPt(scA, side * scA.xOutMm);
        const p2 = evalScanPt(scB, side * scB.xOutMm);
        const bulgePx = Math.max(3.6, Math.min(6.8, wR * 0.055));
        const c1x = Math.max(rx + 5, Math.min(rx + rw - 5, p1.x + side * bulgePx));
        const c2x = Math.max(rx + 5, Math.min(rx + rw - 5, p2.x + side * bulgePx));
        return { side, p1, p2, c1x, c2x };
      };

      // Clear C1-tangent semicircular / hairpin outside-wafer U-turn for active Scan #k -> Scan #k+1 (10-14 px outside rim)
      const computeActiveUTurnGeom = (kIdx) => {
        const kA = Math.min(N_SCANS - 2, Math.max(0, kIdx));
        const scA = scans[kA];
        const scB = scans[kA + 1];
        const side = scA.dir; // +1 right U-turn, -1 left U-turn
        const pEdge1 = evalScanPt(scA, side * scA.xEdgeMm);
        const pEdge2 = evalScanPt(scB, side * scB.xEdgeMm);

        // Local tangent unit vector u (outward along exit tangent) & downward normal n
        const cosA = Math.cos(scA.alphaEdge);
        const sinA = Math.sin(scA.alphaEdge);
        const ux = side * cosA;
        const uy = sinA;
        const nx = -side * sinA;
        const ny = cosA;

        // Extend 11.5-13.5 px outside wafer rim (clamped safely inside right-panel border)
        const availOutX = side > 0 ? (rx + rw - 7 - pEdge1.x) : (pEdge1.x - (rx + 7));
        const desiredReach = isSpacious ? 13.5 : 11.5;
        const reachPx = Math.max(8.0, Math.min(desiredReach, availOutX / Math.max(0.55, cosA)));
        const loopH = isSpacious ? 9.6 : 7.8;

        const cp1x = pEdge1.x + ux * (reachPx * 0.65);
        const cp1y = pEdge1.y + uy * (reachPx * 0.65);

        const apexX = pEdge1.x + ux * reachPx + nx * (loopH * 0.50);
        const apexY = pEdge1.y + uy * reachPx + ny * (loopH * 0.50);

        const cp2x = apexX - nx * (loopH * 0.46);
        const cp2y = apexY - ny * (loopH * 0.46);

        const cp3x = apexX + nx * (loopH * 0.44);
        const cp3y = apexY + ny * (loopH * 0.44);

        const cp4x = pEdge2.x + ux * (reachPx * 0.52) + nx * (loopH * 0.72);
        const cp4y = pEdge2.y + uy * (reachPx * 0.52) + ny * (loopH * 0.72);

        const angApex = Math.atan2(ny, nx);
        return {
          side,
          pEdge1,
          pEdge2,
          cp1x, cp1y,
          cp2x, cp2y,
          apexX, apexY,
          cp3x, cp3y,
          cp4x, cp4y,
          angApex
        };
      };

      ctx.save();

      // 1. Light engineering panel frame (#f8fafc + #cbd5e1 border) & strict interior clip
      this.roundRect(ctx, rx, ry, rw, rh, 3);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.beginPath();
      this.roundRect(ctx, rx + 0.5, ry + 0.5, rw - 1, rh - 1, 2.5);
      ctx.clip();

      // Subtle architectural micro-grid inside right panel
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 0.7;
      for (let gx = rx + 24; gx < rx + rw; gx += 24) {
        ctx.beginPath(); ctx.moveTo(gx, ry); ctx.lineTo(gx, ry + rh); ctx.stroke();
      }
      for (let gy = ry + 24; gy < ry + rh; gy += 24) {
        ctx.beginPath(); ctx.moveTo(rx, gy); ctx.lineTo(rx + rw, gy); ctx.stroke();
      }

      // 2. 300 mm Blue-Gray Silicon Wafer Disk (R = 150 mm) + 6 o'clock Notch + Edge Exclusion Ring (w_E = 2.5 mm)
      const wGrad = ctx.createRadialGradient(wcx - wR * 0.25, wcy - wR * 0.25, wR * 0.08, wcx, wcy, wR);
      wGrad.addColorStop(0.0, '#dce5f0');
      wGrad.addColorStop(0.65, '#cbd5e1');
      wGrad.addColorStop(1.0, '#94a3b8');
      ctx.fillStyle = wGrad;
      ctx.beginPath();
      ctx.arc(wcx, wcy, wR, 0, Math.PI * 2);
      ctx.fill();

      // Crisp dark blue-gray wafer rim
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(wcx, wcy, wR, 0, Math.PI * 2);
      ctx.stroke();

      // 6 o'clock Orientation Notch on wafer bottom perimeter
      const notchR = Math.max(2.6, Math.min(4.2, wR * 0.032));
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(wcx, wcy + wR, notchR, Math.PI, 0, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Dashed Edge Exclusion Ring (w_E = 2.5 mm, physical radius wR * 147.5 / 150; min visual separation 2.4 px)
      const exclR = Math.min(wR - 2.4, wR * (R_ARC_MM / R_WAFER_MM));
      ctx.save();
      ctx.strokeStyle = '#0369a1';
      ctx.lineWidth = 0.95;
      ctx.setLineDash([3.5, 2.5]);
      ctx.beginPath();
      ctx.arc(wcx, wcy, exclR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 3. All 78 Outside-Wafer U-turn Turnaround Loops (thin semi-transparent slate-blue, zero clutter)
      ctx.save();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.16)';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      for (let k = 0; k < N_SCANS - 1; k++) {
        if (k === activeIdx) continue;
        const ug = computeUTurnGeom(k);
        ctx.moveTo(ug.p1.x, ug.p1.y);
        ctx.bezierCurveTo(ug.c1x, ug.p1.y, ug.c2x, ug.p2.y, ug.p2.x, ug.p2.y);
      }
      ctx.stroke();

      // 4. All 79 Line-Arc-Line Scan Paths (crisp 0.65 px semi-transparent smooth circular arcs)
      ctx.lineWidth = 0.65;
      // 4a. Already-scanned passes (k < activeIdx)
      ctx.strokeStyle = 'rgba(14, 116, 144, 0.28)';
      ctx.beginPath();
      for (let k = 0; k < activeIdx; k++) {
        traceScanCurve(scans[k]);
      }
      ctx.stroke();

      // 4b. Unscanned passes (k > activeIdx)
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.18)';
      ctx.beginPath();
      for (let k = activeIdx + 1; k < N_SCANS; k++) {
        traceScanCurve(scans[k]);
      }
      ctx.stroke();
      ctx.restore();

      // 5. Highlighted Active Scan (#activeIdx + 1 / 79) + Clear Outside-Wafer Hairpin U-turn + Moving 7.6 mm Line Beam
      const actScan = scans[activeIdx];
      const actUIdx = activeIdx < N_SCANS - 1 ? activeIdx : (N_SCANS - 2);
      const actUG = computeActiveUTurnGeom(actUIdx);

      // 5a. Highlighted Outside-Wafer Semicircular / Hairpin U-turn in vibrant amber (#f59e0b, lineWidth 1.8) + directional arrowhead
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const traceActiveUTurn = () => {
        ctx.beginPath();
        ctx.moveTo(actUG.pEdge1.x, actUG.pEdge1.y);
        ctx.bezierCurveTo(actUG.cp1x, actUG.cp1y, actUG.cp2x, actUG.cp2y, actUG.apexX, actUG.apexY);
        ctx.bezierCurveTo(actUG.cp3x, actUG.cp3y, actUG.cp4x, actUG.cp4y, actUG.pEdge2.x, actUG.pEdge2.y);
      };
      // Subtle amber outer glow for crisp visibility against background scan lines
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.24)';
      ctx.lineWidth = 4.2;
      traceActiveUTurn();
      ctx.stroke();

      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.8;
      traceActiveUTurn();
      ctx.stroke();

      // Crisp directional turnaround arrowhead aligned with exact hairpin tangent at apex
      const arrLen = isSpacious ? 4.8 : 4.2;
      const arrHalfW = isSpacious ? 2.7 : 2.3;
      const tipX = actUG.apexX + Math.cos(actUG.angApex) * (arrLen * 0.58);
      const tipY = actUG.apexY + Math.sin(actUG.angApex) * (arrLen * 0.58);
      const baseX = actUG.apexX - Math.cos(actUG.angApex) * (arrLen * 0.42);
      const baseY = actUG.apexY - Math.sin(actUG.angApex) * (arrLen * 0.42);
      const pnx = -Math.sin(actUG.angApex);
      const pny = Math.cos(actUG.angApex);
      ctx.fillStyle = '#d97706';
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseX + pnx * arrHalfW, baseY + pny * arrHalfW);
      ctx.lineTo(baseX - pnx * arrHalfW, baseY - pny * arrHalfW);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // 5b. Highlighted Active Line-Arc-Line Scan Path in bold red-orange (#ef4444, lineWidth 2.0)
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.25)';
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      traceScanCurve(actScan, actUG.side);
      ctx.stroke();

      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      traceScanCurve(actScan, actUG.side);
      ctx.stroke();

      // Moving 7.6 mm vertical line beam short marker & scan direction arrow along active scan
      const xBeamMm = actScan.dir > 0
        ? (-actScan.xEdgeMm * 0.85 + passFrac * (1.70 * actScan.xEdgeMm))
        : (actScan.xEdgeMm * 0.85 - passFrac * (1.70 * actScan.xEdgeMm));
      const beamPt = evalScanPt(actScan, xBeamMm);
      const beamHalfH = Math.max(4.8, 0.5 * 7.6 * mmToPx * 1.45);

      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(beamPt.x, beamPt.y - beamHalfH);
      ctx.lineTo(beamPt.x, beamPt.y + beamHalfH);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(beamPt.x, beamPt.y - beamHalfH + 0.8);
      ctx.lineTo(beamPt.x, beamPt.y + beamHalfH - 0.8);
      ctx.stroke();

      // Scan direction arrow just ahead of the moving line beam
      const aheadXMm = xBeamMm + actScan.dir * Math.min(26, actScan.xEdgeMm * 0.28);
      const aheadPt = evalScanPt(actScan, Math.max(-actScan.xOutMm, Math.min(actScan.xOutMm, aheadXMm)));
      const dirAng = Math.atan2(aheadPt.y - beamPt.y, aheadPt.x - beamPt.x);
      const arrDist = Math.max(10, Math.min(18, wR * 0.14));
      const arrTipX = beamPt.x + Math.cos(dirAng) * arrDist;
      const arrTipY = beamPt.y + Math.sin(dirAng) * arrDist;
      ctx.strokeStyle = '#b91c1c';
      ctx.fillStyle = '#b91c1c';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(beamPt.x + Math.cos(dirAng) * 3.5, beamPt.y + Math.sin(dirAng) * 3.5);
      ctx.lineTo(arrTipX, arrTipY);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(arrTipX, arrTipY);
      ctx.lineTo(arrTipX - 4.8 * Math.cos(dirAng - 0.52), arrTipY - 4.8 * Math.sin(dirAng - 0.52));
      ctx.lineTo(arrTipX - 4.8 * Math.cos(dirAng + 0.52), arrTipY - 4.8 * Math.sin(dirAng + 0.52));
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // 6. Tangent Entry/Exit Safe Polar Angle θ_C Geometry at Upper-Right Wafer Edge
      const phiTheta = (-42 * Math.PI) / 180; // upper-right ~1:30 o'clock
      const thEdgeX = wcx + Math.cos(phiTheta) * wR;
      const thEdgeY = wcy + Math.sin(phiTheta) * wR;
      ctx.save();
      // Subtle horizontal reference axis & dashed radius from wafer center to entry/exit point
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.05;
      ctx.setLineDash([3, 2.5]);
      ctx.beginPath();
      ctx.moveTo(wcx, wcy);
      ctx.lineTo(thEdgeX, thEdgeY);
      ctx.moveTo(wcx, wcy);
      ctx.lineTo(wcx + wR * 0.42, wcy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Polar angle arc θ_C at wafer center
      const arcR = Math.max(14, Math.min(26, wR * 0.23));
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(wcx, wcy, arcR, phiTheta, 0, false);
      ctx.stroke();
      ctx.fillStyle = '#0f766e';
      ctx.font = `700 ${isSpacious ? 7.6 : 6.4}px "SF Mono", "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('θ_C', wcx + arcR + 3, wcy - arcR * 0.34);

      // Tangent direction segment at (thEdgeX, thEdgeY) perpendicular to radius
      const tanAng = phiTheta + Math.PI * 0.5;
      const tanHalfLen = Math.max(12, Math.min(20, wR * 0.17));
      const t0x = thEdgeX - Math.cos(tanAng) * tanHalfLen;
      const t0y = thEdgeY - Math.sin(tanAng) * tanHalfLen;
      const t1x = thEdgeX + Math.cos(tanAng) * tanHalfLen;
      const t1y = thEdgeY + Math.sin(tanAng) * tanHalfLen;
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(t0x, t0y);
      ctx.lineTo(t1x, t1y);
      ctx.stroke();
      // Arrowhead on tangent entry/exit ray
      ctx.fillStyle = '#0f766e';
      ctx.beginPath();
      ctx.moveTo(t1x, t1y);
      ctx.lineTo(t1x - 4.5 * Math.cos(tanAng - 0.5), t1y - 4.5 * Math.sin(tanAng - 0.5));
      ctx.lineTo(t1x - 4.5 * Math.cos(tanAng + 0.5), t1y - 4.5 * Math.sin(tanAng + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(thEdgeX, thEdgeY, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // 7. Crisp Non-Overlapping Labels & Leader Lines inside Right Panel
      const lblFont = isSpacious ? 7.3 : 6.1;
      const lblFontSm = isSpacious ? 6.8 : 5.7;

      const drawRpPill = (txt, bx, by, fg, bg, bdr, fPx) => {
        const fp = fPx || lblFont;
        ctx.font = `700 ${fp}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
        const pw = ctx.measureText(txt).width + 7.5;
        const ph = fp + 4.4;
        ctx.fillStyle = bg;
        ctx.strokeStyle = bdr;
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, bx, by, pw, ph, 2.2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = fg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, bx + pw * 0.5, by + ph * 0.5 + 0.3);
        return { x: bx, y: by, w: pw, h: ph };
      };

      const drawRpPill2 = (l1, l2, bx, by, fg, bg, bdr, fPx) => {
        const fp = fPx || lblFontSm;
        ctx.font = `700 ${fp}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
        const pw = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 7.5;
        const step = fp + 2.0;
        const ph = step * 2 + 3.6;
        ctx.fillStyle = bg;
        ctx.strokeStyle = bdr;
        ctx.lineWidth = 0.9;
        this.roundRect(ctx, bx, by, pw, ph, 2.2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = fg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(l1, bx + pw * 0.5, by + ph * 0.5 - step * 0.5 + 0.2);
        ctx.fillText(l2, bx + pw * 0.5, by + ph * 0.5 + step * 0.5 + 0.2);
        return { x: bx, y: by, w: pw, h: ph };
      };

      const drawRpLeader = (x1, y1, x2, y2, col) => {
        ctx.save();
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.95;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x2, y2, 1.7, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      };

      // 7a. Upper-Left Status Badge: 'Scan #k / 79 · R_arc = R − w_E'
      const badgeTxt = `Scan #${activeIdx + 1} / 79 · R_arc = R − w_E`;
      const badgePill = drawRpPill(badgeTxt, rx + 5, ry + 5, '#991b1b', 'rgba(254, 242, 242, 0.96)', '#ef4444', isSpacious ? 7.3 : 5.8);

      // 7b. Upper-Right θ_C Callout: 'θ_C 切線進出（防迎光側 Edge Burn）' — guaranteed unclipped & non-overlapping
      const thetaFull = 'θ_C 切線進出（防迎光側 Edge Burn）';
      const availThetaW = Math.max(60, (rx + rw - 5) - (badgePill.x + badgePill.w + 5));
      ctx.font = `700 ${lblFontSm}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
      const thetaFullW = ctx.measureText(thetaFull).width + 7.5;
      let thetaPill;
      if (thetaFullW <= availThetaW) {
        const thx = rx + rw - thetaFullW - 5;
        const thy = ry + 5;
        drawRpLeader(thx + thetaFullW * 0.35, thy + lblFontSm + 4.4, thEdgeX + 2, thEdgeY - 2, '#0f766e');
        thetaPill = drawRpPill(thetaFull, thx, thy, '#0f766e', 'rgba(240, 253, 250, 0.96)', '#0f766e', lblFontSm);
      } else {
        const thL1 = 'θ_C 切線進出';
        const thL2 = '防迎光側 Edge Burn';
        let thFont = lblFontSm;
        ctx.font = `700 ${thFont}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
        let th2W = Math.max(ctx.measureText(thL1).width, ctx.measureText(thL2).width) + 7.5;
        if (th2W > availThetaW) {
          thFont = Math.max(5.0, thFont * (availThetaW / th2W));
          ctx.font = `700 ${thFont}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
          th2W = Math.max(ctx.measureText(thL1).width, ctx.measureText(thL2).width) + 7.5;
        }
        const thx = Math.max(badgePill.x + badgePill.w + 4, rx + rw - th2W - 5);
        const thy = ry + 5;
        const th2H = (thFont + 2.0) * 2 + 3.6;
        drawRpLeader(thx + th2W * 0.30, thy + th2H, thEdgeX + 2, thEdgeY - 2, '#0f766e');
        thetaPill = drawRpPill2(thL1, thL2, thx, thy, '#0f766e', 'rgba(240, 253, 250, 0.96)', '#0f766e', thFont);
      }

      // 7c. Lower-Right Zoom Inset Box (ample margin so L = 7.6 mm & Step = 3.8 mm never clip or squash)
      const insetW = Math.round(Math.max(114, Math.min(148, rw * 0.34)));
      const insetH = Math.round(Math.max(58, Math.min(74, rh * 0.22)));
      const insetX = rx + rw - insetW - 6;
      const insetY = ry + rh - insetH - 6;

      // 7d. 'Edge Excl. w_E' label (upper-left above wafer, strictly below status badge)
      const exclAng = (-124 * Math.PI) / 180;
      const exclPtX = wcx + Math.cos(exclAng) * exclR;
      const exclPtY = wcy + Math.sin(exclAng) * exclR;
      const exclTxt = 'Edge Excl. w_E';
      ctx.font = `700 ${lblFontSm}px "SF Mono", "JetBrains Mono", monospace`;
      const exclW = ctx.measureText(exclTxt).width + 7.5;
      const exclBx = rx + 5;
      const exclBy = badgePill.y + badgePill.h + 4;
      drawRpLeader(exclBx + exclW * 0.72, exclBy + lblFontSm + 4.4, exclPtX, exclPtY, '#0369a1');
      const exclPill = drawRpPill(exclTxt, exclBx, exclBy, '#0369a1', 'rgba(240, 249, 255, 0.96)', '#0284c7', lblFontSm);

      // 7e. 'Ø300 mm Wafer' label (lower-left corner, pointing cleanly to lower-left wafer rim)
      const wfrAng = (132 * Math.PI) / 180;
      const wfrPtX = wcx + Math.cos(wfrAng) * wR;
      const wfrPtY = wcy + Math.sin(wfrAng) * wR;
      const wfrTxt = 'Ø300 mm Wafer';
      ctx.font = `700 ${lblFontSm}px "SF Mono", "JetBrains Mono", monospace`;
      const wfrW = ctx.measureText(wfrTxt).width + 7.5;
      const wfrH = lblFontSm + 4.4;
      const wfrBx = rx + 5;
      const wfrBy = ry + rh - wfrH - 6;
      drawRpLeader(wfrBx + wfrW * 0.65, wfrBy, wfrPtX, wfrPtY, '#334155');
      const wfrPill = drawRpPill(wfrTxt, wfrBx, wfrBy, '#1e293b', 'rgba(255, 255, 255, 0.96)', '#475569', lblFontSm);

      // 7f. Highlighted Outside-Wafer U-turn Callout: '晶圓外 U-turn 折返' pointing directly to clear hairpin apex
      const utTxt = '晶圓外 U-turn 折返';
      ctx.font = `700 ${lblFontSm}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
      const utW = ctx.measureText(utTxt).width + 7.5;
      const utH = lblFontSm + 4.4;
      if (actUG.side < 0) {
        // Left-side U-turn: tuck cleanly in left-top corridor above wafer curve (strictly below Edge Excl. & clear of wafer)
        // or in lower-left corridor above Ø300 mm Wafer if U-turn is in lower half
        const minUy = exclPill.y + exclPill.h + 4;
        const maxUy = wfrPill.y - utH - 4;
        const utBx = rx + 5;
        const useTopLeftSlot = actUG.apexY <= wcy + wR * 0.25;
        let utBy = useTopLeftSlot ? minUy : maxUy;
        utBy = Math.max(minUy, Math.min(maxUy, utBy));
        const leadX = Math.min(utBx + utW - 6, Math.max(utBx + 6, actUG.apexX));
        const leadY = (utBy + utH * 0.5 < actUG.apexY) ? (utBy + utH) : utBy;
        drawRpLeader(leadX, leadY, actUG.apexX, actUG.apexY, '#d97706');
        drawRpPill(utTxt, utBx, utBy, '#b45309', 'rgba(255, 251, 235, 0.97)', '#f59e0b', lblFontSm);
      } else {
        // Right-side U-turn: place cleanly in right corridor strictly clear of hairpin apex, θ_C pill & Zoom Inset
        const rightCorridorW = (rx + rw - 5) - Math.max(wcx + wR + 6, actUG.apexX + 5);
        const minUy = thetaPill.y + thetaPill.h + 5;
        if (utW <= rightCorridorW) {
          const maxUy = insetY - utH - 5;
          const utBy = Math.max(minUy, Math.min(maxUy, actUG.apexY - utH * 0.5));
          const utBx = rx + rw - utW - 5;
          drawRpLeader(utBx, utBy + utH * 0.5, actUG.apexX, actUG.apexY, '#d97706');
          drawRpPill(utTxt, utBx, utBy, '#b45309', 'rgba(255, 251, 235, 0.97)', '#f59e0b', lblFontSm);
        } else {
          const utL1 = '晶圓外';
          const utL2 = 'U-turn 折返';
          ctx.font = `700 ${lblFontSm}px "SF Mono", "JetBrains Mono", "PingFang TC", monospace`;
          const ut2W = Math.max(ctx.measureText(utL1).width, ctx.measureText(utL2).width) + 7.5;
          const ut2H = (lblFontSm + 2.0) * 2 + 3.6;
          const maxUy = insetY - ut2H - 5;
          let utBy = Math.max(minUy, Math.min(maxUy, actUG.apexY - ut2H * 0.5));
          if (ut2W > rightCorridorW) {
            // Steer cleanly above or below apex so pill never sits over the hairpin loop
            utBy = (actUG.apexY - minUy >= maxUy - actUG.apexY) ? minUy : maxUy;
          }
          const utBx = rx + rw - ut2W - 5;
          const leadX = (utBx > actUG.apexX + 2) ? utBx : (utBx + ut2W * 0.35);
          const leadY = (utBy + ut2H < actUG.apexY - 2) ? (utBy + ut2H) : ((utBy > actUG.apexY + 2) ? utBy : (utBy + ut2H * 0.5));
          drawRpLeader(leadX, leadY, actUG.apexX, actUG.apexY, '#d97706');
          drawRpPill2(utL1, utL2, utBx, utBy, '#b45309', 'rgba(255, 251, 235, 0.97)', '#f59e0b', lblFontSm);
        }
      }

      // 8. Draw Lower-Right Zoom Inset ('局部放大 · 50% Overlap (2X)')
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.0;
      this.roundRect(ctx, insetX, insetY, insetW, insetH, 2.5);
      ctx.fill();
      ctx.stroke();

      // Zoom Inset Title
      const inHdrFont = insetW >= 132 ? 7.0 : 6.1;
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${inHdrFont}px "Helvetica Neue", "Inter", "PingFang TC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('局部放大 · 50% Overlap (2X)', insetX + insetW * 0.5, insetY + 8.0, insetW - 6);

      // Subtle divider below header
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(insetX + 3, insetY + 14.5);
      ctx.lineTo(insetX + insetW - 3, insetY + 14.5);
      ctx.stroke();

      // Two adjacent overlapping scan ribbons (Scan #k blue + Scan #k+1 orange, 50% overlap hatched '2X')
      const ribX = insetX + 5;
      const ribW = Math.round(insetW * 0.37);
      const ribY0 = insetY + 18.0;
      const bandH = Math.max(20, Math.round((insetH - 23) * (2 / 3)));
      const halfBand = bandH * 0.5;
      const ovY = ribY0 + halfBand;

      // Scan #k (upper ribbon, light blue)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 0.9;
      ctx.fillRect(ribX, ribY0, ribW, bandH);
      ctx.strokeRect(ribX, ribY0, ribW, bandH);

      // Scan #k+1 (lower ribbon, light orange)
      ctx.fillStyle = 'rgba(251, 146, 60, 0.28)';
      ctx.strokeStyle = '#ea580c';
      ctx.lineWidth = 0.9;
      ctx.fillRect(ribX, ovY, ribW, bandH);
      ctx.strokeRect(ribX, ovY, ribW, bandH);

      // 50% Overlap zone (amber fill + diagonal hatch + bold '2X')
      ctx.save();
      ctx.beginPath();
      ctx.rect(ribX, ovY, ribW, halfBand);
      ctx.clip();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.26)';
      ctx.fillRect(ribX, ovY, ribW, halfBand);
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.48)';
      ctx.lineWidth = 0.75;
      for (let d = -halfBand; d < ribW + halfBand; d += 5) {
        ctx.beginPath();
        ctx.moveTo(ribX + d, ovY + halfBand);
        ctx.lineTo(ribX + d + halfBand, ovY);
        ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 0.85;
      ctx.strokeRect(ribX, ovY, ribW, halfBand);

      // Tiny scan labels & bold '2X' inside ribbons
      const ribFont = insetW >= 132 ? 6.2 : 5.4;
      ctx.font = `700 ${ribFont}px "SF Mono", "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0369a1';
      ctx.fillText('Scan #k', ribX + ribW * 0.5, ribY0 + halfBand * 0.52, ribW - 3);
      ctx.fillStyle = '#c2410c';
      ctx.fillText('Scan #k+1', ribX + ribW * 0.5, ovY + bandH * 0.75, ribW - 3);
      // White halo behind '2X' for razor clarity over hatching
      ctx.font = `700 ${ribFont + 0.6}px "SF Mono", "JetBrains Mono", monospace`;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.strokeText('2X', ribX + ribW * 0.5, ovY + halfBand * 0.52);
      ctx.fillStyle = '#92400e';
      ctx.fillText('2X', ribX + ribW * 0.5, ovY + halfBand * 0.52);

      // Double-headed vertical dimension arrows on right side of ribbons: L = 7.6 mm & Step = 3.8 mm
      const drawDimArrowV = (ax, yA, yB, col) => {
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(ax, yA + 1.5);
        ctx.lineTo(ax, yB - 1.5);
        ctx.stroke();
        // Top arrowhead
        ctx.beginPath();
        ctx.moveTo(ax, yA);
        ctx.lineTo(ax - 2.0, yA + 3.0);
        ctx.lineTo(ax + 2.0, yA + 3.0);
        ctx.closePath();
        ctx.fill();
        // Bottom arrowhead
        ctx.beginPath();
        ctx.moveTo(ax, yB);
        ctx.lineTo(ax - 2.0, yB - 3.0);
        ctx.lineTo(ax + 2.0, yB - 3.0);
        ctx.closePath();
        ctx.fill();
        // Tiny horizontal extension ticks
        ctx.beginPath();
        ctx.moveTo(ax - 2.5, yA); ctx.lineTo(ax + 2.2, yA);
        ctx.moveTo(ax - 2.5, yB); ctx.lineTo(ax + 2.2, yB);
        ctx.stroke();
      };

      const arrX = ribX + ribW + 5.5;
      const dimTxtX = arrX + 4.5;
      const dimMaxW = Math.max(42, insetX + insetW - 4 - dimTxtX);
      const dimFont = insetW >= 132 ? 6.4 : 5.5;

      drawDimArrowV(arrX, ribY0, ribY0 + bandH - 0.5, '#0369a1');
      drawDimArrowV(arrX, ribY0 + bandH + 0.5, ribY0 + bandH + halfBand, '#b45309');

      ctx.font = `700 ${dimFont}px "SF Mono", "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0369a1';
      ctx.fillText('L = 7.6 mm', dimTxtX, ribY0 + halfBand, dimMaxW);
      ctx.fillStyle = '#b45309';
      ctx.fillText('Step = 3.8 mm', dimTxtX, ribY0 + bandH + halfBand * 0.52, dimMaxW);

      ctx.restore();
      ctx.restore();
    }

    drawFlowArrow(ctx, x1, y1, x2, y2, color, lw) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw || 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const hl = 5.5;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - hl * Math.cos(ang - 0.5), y2 - hl * Math.sin(ang - 0.5));
      ctx.lineTo(x2 - hl * Math.cos(ang + 0.5), y2 - hl * Math.sin(ang + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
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

  global.TopDownRenderer = TopDownRenderer;
})(window);
