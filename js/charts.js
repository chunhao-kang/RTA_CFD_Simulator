/**
 * Diagnostic Visualization Panels:
 *   1. Top-Down Circular Wafer Swirl & Cross-Flow View (x-z plane)
 *   2. Wafer Surface Radial Profile Chart (Heat Flux / Velocity / Temp / O2)
 *   3. Transient O2 Purge Decay (Log ppm) & Spike Anneal Temp Time-Series
 */
(function (global) {
  'use strict';

  function setupHiDPI(canvas) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width));
    const h = Math.max(100, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  /**
   * 1. Top-Down Wafer View (x-z plane) showing horizontal cross-flow + rotating wafer swirl streamlines
   */
  class TopViewRenderer {
    constructor(canvas, solver) {
      this.canvas = canvas;
      this.solver = solver;
      this.phase = 0;
      this.streamParticles = [];
      for (let i = 0; i < 85; i++) {
        this.streamParticles.push({
          x: -1 + Math.random() * 2,
          z: -0.9 + Math.random() * 1.8,
          age: Math.random() * 3
        });
      }
    }

    update(dt) {
      const s = this.solver;
      const omega = (2 * Math.PI * s.params.rpm) / 60;
      this.phase = (this.phase + omega * dt) % (2 * Math.PI);

      // Compute relative swirl-to-crossflow ratio
      const ch = s.getChamber();
      const R = (ch.waferDiaMm * 0.5) * 1e-3;
      const uCross = Math.max(0.05, s.metrics.uBulk || 0.2);
      const vSwirlMax = 0.28 * omega * R; // boundary layer drag velocity (~28% of disk speed)
      const ratio = Math.min(3.5, vSwirlMax / uCross);

      const step = dt * 0.55;
      for (const p of this.streamParticles) {
        p.px = p.x;
        p.pz = p.z;
        const r = Math.hypot(p.x, p.z);
        let vx = 1.0; // cross-flow left to right
        let vz = 0;
        if (r < 0.88) {
          // Tangential swirl + slight outward centrifugal pump inside wafer radius
          const swirlFactor = ratio * (1 - 0.15 * r);
          vx += -swirlFactor * p.z + 0.18 * ratio * p.x;
          vz += swirlFactor * p.x + 0.18 * ratio * p.z;
        } else if (s.geom.exhaustMode === 'basering') {
          // Radial pull toward circumferential base ring
          vx += 0.5 * p.x;
          vz += 0.5 * p.z;
        }
        const norm = Math.max(0.5, Math.hypot(vx, vz));
        p.x += (vx / norm) * step;
        p.z += (vz / norm) * step;
        p.age += dt;
        if (p.x > 1.05 || Math.hypot(p.x, p.z) > 1.08 || p.age > 4.0) {
          p.x = -0.98;
          p.z = (Math.random() - 0.5) * 1.65;
          p.px = p.x;
          p.pz = p.z;
          p.age = 0;
        }
      }
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      const s = this.solver;
      const ch = s.getChamber();

      ctx.fillStyle = '#0d1424';
      ctx.fillRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.52;
      const chRad = Math.min(w * 0.39, h * 0.42);
      const wfRad = chRad * (ch.waferDiaMm / ch.chamberDiaMm);

      // Chamber outer wall ring
      ctx.beginPath();
      ctx.arc(cx, cy, chRad, 0, Math.PI * 2);
      ctx.fillStyle = '#131d31';
      ctx.fill();
      ctx.strokeStyle = s.geom.exhaustMode === 'basering' ? '#a78bfa' : '#475569';
      ctx.lineWidth = s.geom.exhaustMode === 'basering' ? 3 : 2;
      ctx.stroke();

      // Slit-valve inlet arc on left
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, chRad, Math.PI - 0.48, Math.PI + 0.48);
      ctx.stroke();

      // Side exhaust arc on right (if side mode)
      if (s.geom.exhaustMode === 'side') {
        ctx.strokeStyle = '#a78bfa';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, chRad, -0.48, 0.48);
        ctx.stroke();
      }

      // Heated Silicon Wafer Disk
      const tempNorm = Math.max(0, Math.min(1, (s.params.waferTempC - 200) / 1150));
      const wGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, wfRad);
      wGrad.addColorStop(0, `rgba(${Math.round(90 + 150 * tempNorm)}, ${Math.round(55 + 90 * tempNorm)}, ${Math.round(70 - 40 * tempNorm)}, 0.55)`);
      wGrad.addColorStop(1, `rgba(${Math.round(60 + 120 * tempNorm)}, ${Math.round(45 + 60 * tempNorm)}, ${Math.round(80 - 45 * tempNorm)}, 0.38)`);
      ctx.beginPath();
      ctx.arc(cx, cy, wfRad, 0, Math.PI * 2);
      ctx.fillStyle = wGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Wafer rotation notch & crosslines
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.phase);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-wfRad, 0); ctx.lineTo(wfRad, 0);
      ctx.moveTo(0, -wfRad); ctx.lineTo(0, wfRad);
      ctx.stroke();
      // Notch dot
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(wfRad - 4, 0, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Pyrometer concentric measurement rings
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      for (const frac of [0.25, 0.55, 0.85]) {
        ctx.beginPath();
        ctx.arc(cx, cy, wfRad * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Spiral flow tracer streaks
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.8)';
      ctx.lineWidth = 1.4;
      for (const p of this.streamParticles) {
        if (Math.hypot(p.x - p.px, p.z - p.pz) > 0.3) continue;
        ctx.beginPath();
        ctx.moveTo(cx + p.px * chRad * 0.94, cy + p.pz * chRad * 0.94);
        ctx.lineTo(cx + p.x * chRad * 0.94, cy + p.z * chRad * 0.94);
        ctx.stroke();
      }

      // Labels
      ctx.font = '600 10px "Inter", sans-serif';
      ctx.fillStyle = '#38bdf8';
      ctx.textAlign = 'left';
      ctx.fillText('IN', 6, cy + 3);
      ctx.fillStyle = '#c4b5fd';
      ctx.textAlign = 'right';
      ctx.fillText(s.geom.exhaustMode === 'basering' ? '360° EXH' : 'EXH', w - 6, cy + 3);

      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText(`↻ ${s.params.rpm} RPM  ·  Ø${ch.waferDiaMm}mm`, cx, 13);
    }
  }

  /**
   * 2. Radial Wafer Surface Profile Chart (-R to +R, plus 7-Zone Wafer Temp & Lamp Power mode)
   */
  class ProfileChartRenderer {
    constructor(canvas, solver) {
      this.canvas = canvas;
      this.solver = solver;
      this.metric = 'heatflux'; // wafer_temp | heatflux | velocity | temp | o2
    }

    renderWaferThermalChart(ctx, w, h) {
      const s = this.solver;
      const th = s.metrics && s.metrics.thermal;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const padL = 46;
      const padR = 38;
      const padT = 22;
      const padB = 24;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(40, h - padT - padB);

      if (!th || !th.zones || th.zones.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('熱控模型未啟用', w * 0.5, h * 0.5);
        return;
      }

      const zones = th.zones;
      const rMax = (s.getChamber().waferDiaMm || 300) * 0.5;
      let tMin = th.targetTempC;
      let tMax = th.targetTempC;
      for (const z of zones) {
        if (z.tempTrueC < tMin) tMin = z.tempTrueC;
        if (z.tempTrueC > tMax) tMax = z.tempTrueC;
        if (z.tempPyroC < tMin) tMin = z.tempPyroC;
        if (z.tempPyroC > tMax) tMax = z.tempPyroC;
      }
      const span = Math.max(20, tMax - tMin);
      const yMin = Math.floor((tMin - span * 0.25) / 5) * 5;
      const yMax = Math.ceil((tMax + span * 0.25) / 5) * 5;

      const mapX = (rMm) => padL + (rMm / Math.max(1, rMax)) * pw;
      const mapYT = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;
      const mapYPwr = (pct) => padT + ph - (Math.max(0, Math.min(100, pct)) / 100) * ph;

      // Dashed horizontal gridlines
      ctx.save();
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      for (let k = 1; k < 4; k++) {
        const y = padT + (k / 4) * ph;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      }
      ctx.restore();

      // Background lamp power bars (0-100%, right axis)
      for (const z of zones) {
        const x0 = mapX(z.rInMm) + 1.5;
        const x1 = mapX(z.rOutMm) - 1.5;
        const bw = Math.max(4, x1 - x0);
        const yTop = mapYPwr(z.lampPowerPct);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.strokeStyle = 'rgba(217, 119, 6, 0.45)';
        ctx.lineWidth = 0.8;
        ctx.fillRect(x0, yTop, bw, (padT + ph) - yTop);
        ctx.strokeRect(x0, yTop, bw, (padT + ph) - yTop);
      }

      // Target setpoint line
      const ySet = mapYT(th.targetTempC);
      if (ySet >= padT && ySet <= padT + ph) {
        ctx.save();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.7)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(padL, ySet); ctx.lineTo(padL + pw, ySet); ctx.stroke();
        ctx.restore();
      }

      // True wafer temperature curve T_true (solid crimson)
      ctx.strokeStyle = '#b91c1c';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let k = 0; k < zones.length; k++) {
        const x = mapX(zones[k].rPyroMm);
        const y = mapYT(zones[k].tempTrueC);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Pyrometer reading curve T_pyro (dashed blue)
      ctx.save();
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 2.5]);
      ctx.beginPath();
      for (let k = 0; k < zones.length; k++) {
        const x = mapX(zones[k].rPyroMm);
        const y = mapYT(zones[k].tempPyroC);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Point markers for P1..P7
      for (let k = 0; k < zones.length; k++) {
        const x = mapX(zones[k].rPyroMm);
        const yt = mapYT(zones[k].tempTrueC);
        const yp = mapYT(zones[k].tempPyroC);
        ctx.fillStyle = '#b91c1c';
        ctx.beginPath(); ctx.arc(x, yt, 2.8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(x, yp, 2.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }

      // Crisp plot frame
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // Left axis (Temperature °C)
      ctx.fillStyle = '#374151';
      ctx.font = '500 9.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(yMax)}°`, padL - 4, padT + 4);
      ctx.fillText(`${Math.round(0.5 * (yMax + yMin))}°`, padL - 4, padT + ph * 0.5 + 3);
      ctx.fillText(`${Math.round(yMin)}°`, padL - 4, padT + ph + 2);

      // Right axis (Lamp Power %)
      ctx.fillStyle = '#b45309';
      ctx.textAlign = 'left';
      ctx.fillText('100%', padL + pw + 4, padT + 4);
      ctx.fillText('50%', padL + pw + 4, padT + ph * 0.5 + 3);
      ctx.fillText('0%', padL + pw + 4, padT + ph + 2);

      // X axis labels
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'center';
      ctx.fillText('P1 (0)', padL + 14, h - 6);
      ctx.fillText('P4 (76mm)', padL + pw * 0.5, h - 6);
      ctx.fillText(`P7 (${Math.round(rMax)}mm)`, padL + pw - 18, h - 6);

      // Legend header
      ctx.textAlign = 'left';
      ctx.font = '600 9.8px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#b91c1c';
      ctx.fillText(`— T_true  --- T_pyro  ▮ Lamp%`, padL, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = th.slipRisk.level === 'high' ? '#b91c1c' : (th.slipRisk.level === 'warn' ? '#b45309' : '#047857');
      ctx.font = '600 9.6px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`ΔT ${th.radialDeltaTC.toFixed(1)}°C (${th.slipRisk.label}) · ${th.ringName} ${Math.round(th.ringTempC)}°C`, padL + pw, 12);
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      if (this.metric === 'wafer_temp') {
        this.renderWaferThermalChart(ctx, w, h);
        return;
      }
      const s = this.solver;
      const prof = s.metrics.profile || [];

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const padL = 46;
      const padR = 14;
      const padT = 22;
      const padB = 24;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(40, h - padT - padB);

      // Subtle publication dashed gridlines
      ctx.save();
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      for (let k = 1; k < 4; k++) {
        const y = padT + (k / 4) * ph;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      }
      // Center vertical axis r = 0
      const xZero = padL + pw * 0.5;
      ctx.strokeStyle = '#cbd5e1';
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(xZero, padT); ctx.lineTo(xZero, padT + ph); ctx.stroke();
      ctx.restore();

      // Matplotlib / OriginPro crisp 1px full box frame + inward ticks
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
      for (let k = 0; k <= 4; k++) {
        const y = padT + (k / 4) * ph;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + 4, y); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(xZero, padT + ph); ctx.lineTo(xZero, padT + ph - 4); ctx.stroke();

      if (prof.length < 2) return;

      const vals = [];
      const valsRot = [];
      let label = '';
      let color = '#b45309';

      for (const pt of prof) {
        if (this.metric === 'heatflux') {
          vals.push(pt.qFlux / 1000);       // kW/m^2
          valsRot.push((pt.qFluxEff || pt.qFlux) / 1000);
          label = 'Heat Flux q" (kW/m²)';
          color = '#b45309';
        } else if (this.metric === 'velocity') {
          vals.push(pt.vel);
          label = 'Near-Wall |V| (m/s)';
          color = '#1d4ed8';
        } else if (this.metric === 'temp') {
          vals.push(pt.tempC);
          label = 'Boundary Temp T (°C)';
          color = '#b91c1c';
        } else {
          vals.push(pt.o2);
          label = 'Surface O₂ (ppm)';
          color = '#047857';
        }
      }

      let vMin = Math.min(...vals);
      let vMax = Math.max(...vals);
      if (this.metric === 'velocity' || this.metric === 'o2') vMin = 0;
      if (vMax - vMin < 1e-4) vMax = vMin + 1;
      const padV = (vMax - vMin) * 0.12;
      const yMin = Math.max(0, vMin - padV);
      const yMax = vMax + padV;

      const xMin = prof[0].rMm;
      const xMax = prof[prof.length - 1].rMm;
      const mapX = (rMm) => padL + ((rMm - xMin) / Math.max(1, xMax - xMin)) * pw;
      const mapY = (v) => padT + ph - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * ph;

      // Draw static profile (dashed if heatflux with rotation)
      ctx.save();
      ctx.strokeStyle = this.metric === 'heatflux' && s.params.rpm > 0 ? 'rgba(180, 83, 9, 0.45)' : color;
      ctx.lineWidth = this.metric === 'heatflux' && s.params.rpm > 0 ? 1.25 : 1.9;
      if (this.metric === 'heatflux' && s.params.rpm > 0) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < prof.length; i++) {
        const x = mapX(prof[i].rMm);
        const y = mapY(vals[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Draw rotation-averaged profile for heat flux
      if (this.metric === 'heatflux' && s.params.rpm > 0) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let i = 0; i < prof.length; i++) {
          const x = mapX(prof[i].rMm);
          const y = mapY(valsRot[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Crisp dark ink axis labels
      ctx.fillStyle = '#374151';
      ctx.font = '500 9.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(yMax >= 100 ? Math.round(yMax) : yMax.toFixed(1), padL - 5, padT + 4);
      ctx.fillText(yMin >= 100 ? Math.round(yMin) : yMin.toFixed(1), padL - 5, padT + ph + 3);

      ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(xMin)} mm`, padL + 16, h - 7);
      ctx.fillText('0', xZero, h - 7);
      ctx.fillText(`+${Math.round(xMax)} mm`, padL + pw - 16, h - 7);

      ctx.textAlign = 'left';
      ctx.fillStyle = color;
      ctx.font = '600 10.5px "Helvetica Neue", "Inter", sans-serif';
      const extra = this.metric === 'heatflux' ? `  |  1σ NU = ${s.metrics.wiwnuPct.toFixed(1)}%` : '';
      ctx.fillText(label + extra, padL, 12);
    }
  }

  /**
   * 3. Transient O2 Purge (Log ppm) & Wafer Temp Time-Series Chart
   */
  class TransientChartRenderer {
    constructor(canvas, solver) {
      this.canvas = canvas;
      this.solver = solver;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      const s = this.solver;
      const hist = s.history || [];

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const padL = 44;
      const padR = 42;
      const padT = 22;
      const padB = 24;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(40, h - padT - padB);

      // Log10 O2 scale: 0.1 ppm (-1) to 100,000 ppm (5)
      const logMin = -1;
      const logMax = 5;
      const mapYLog = (ppm) => {
        const lv = Math.max(logMin, Math.min(logMax, Math.log10(Math.max(0.1, ppm))));
        return padT + ph - ((lv - logMin) / (logMax - logMin)) * ph;
      };
      const mapYTemp = (tC) => {
        const clamped = Math.max(150, Math.min(1400, tC));
        return padT + ph - ((clamped - 150) / (1400 - 150)) * ph;
      };

      // Horizontal log decade gridlines + ticks
      ctx.font = '500 9.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (const dec of [0, 1, 2, 3, 4]) {
        const y = mapYLog(Math.pow(10, dec));
        ctx.save();
        ctx.strokeStyle = '#e5e7eb';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
        ctx.restore();
        const txt = dec === 0 ? '1' : (dec === 3 ? '1k' : (dec === 4 ? '10k' : `${Math.pow(10, dec)}`));
        ctx.fillText(txt, padL - 5, y + 3);
      }

      // Crisp 1px full box frame + inward ticks
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
      for (const dec of [0, 1, 2, 3, 4]) {
        const y = mapYLog(Math.pow(10, dec));
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + 4, y); ctx.stroke();
      }

      // 5 ppm Spec Reference Line (US6897131B2 purge target)
      const y5 = mapYLog(5);
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, y5); ctx.lineTo(padL + pw, y5); ctx.stroke();
      ctx.fillStyle = '#b91c1c';
      ctx.textAlign = 'right';
      ctx.fillText('5 ppm spec', padL + pw - 6, y5 - 4);
      ctx.restore();

      if (hist.length >= 2) {
        const t0 = hist[0].t;
        const t1 = Math.max(t0 + 0.2, hist[hist.length - 1].t);
        const mapX = (t) => padL + ((t - t0) / (t1 - t0)) * pw;

        // O2 Mean curve (laboratory forest green)
        ctx.strokeStyle = '#047857';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < hist.length; i++) {
          const x = mapX(hist[i].t);
          const y = mapYLog(hist[i].o2Mean);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Target Setpoint curve (subtle dashed) when different from dynamic wafer temperature
        ctx.save();
        ctx.strokeStyle = 'rgba(180, 83, 9, 0.45)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        for (let i = 0; i < hist.length; i++) {
          const x = mapX(hist[i].t);
          const y = mapYTemp(hist[i].targetTempC !== undefined ? hist[i].targetTempC : hist[i].waferTempC);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        // Wafer Temp curve (burnt sienna right-axis)
        ctx.strokeStyle = '#c2410c';
        ctx.lineWidth = 1.65;
        ctx.beginPath();
        for (let i = 0; i < hist.length; i++) {
          const x = mapX(hist[i].t);
          const y = mapYTemp(hist[i].waferTempC);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Time axis labels
        ctx.fillStyle = '#374151';
        ctx.textAlign = 'center';
        ctx.fillText(`${t0.toFixed(1)} s`, padL + 12, h - 7);
        ctx.fillText(`${t1.toFixed(2)} s`, padL + pw - 16, h - 7);
      }

      // Right axis temperature ticks
      ctx.fillStyle = '#c2410c';
      ctx.textAlign = 'left';
      ctx.fillText('1350°', padL + pw + 4, padT + 5);
      ctx.fillText('200°', padL + pw + 4, padT + ph + 2);

      // Legend Header
      ctx.textAlign = 'left';
      ctx.fillStyle = '#047857';
      ctx.font = '600 10.5px "Helvetica Neue", "Inter", sans-serif';
      const curO2 = s.metrics.o2MeanPpm < 10 ? s.metrics.o2MeanPpm.toFixed(2) : Math.round(s.metrics.o2MeanPpm);
      ctx.fillText(`O₂ = ${curO2} ppm`, padL, 12);
      ctx.fillStyle = '#c2410c';
      ctx.textAlign = 'right';
      const dispT = (s.metrics && typeof s.metrics.waferMeanTempC === 'number')
        ? s.metrics.waferMeanTempC
        : s.params.waferTempC;
      ctx.fillText(`T_wafer = ${Math.round(dispT)} °C`, padL + pw, 12);
    }
  }

  /**
   * 4. Publication-Grade RTP Thermal Recipe Curve T(t) Renderer (Matplotlib / OriginPro style)
   * Renders the selected AMAT patent recipe's target temperature schedule (Purge -> Stabilize -> Ramp -> Peak/Soak -> Cool-Down)
   * with shaded process zones, ramp-rate & peak callouts, and an interactive live playback time cursor.
   */
  class RecipeTempChartRenderer {
    constructor(canvas, solver) {
      this.canvas = canvas;
      this.solver = solver;
      this.recipe = null;
      this.playbackTime = -1; // -1 = static preview; >= 0 = live recipe playback cursor (s)
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      const C = global.RTPConstants;
      const rec = this.recipe || (C && C.getRecipeSpec ? C.getRecipeSpec(null, this.solver.params) : null);
      if (!rec || !rec.points || rec.points.length < 2) return;

      // Pure white publication backdrop
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const padL = 42;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const pts = rec.points;
      const basePts = rec.baselinePoints || null;
      let tMax = Math.max(10, pts[pts.length - 1][0]);
      if (basePts && basePts.length > 1) {
        tMax = Math.max(tMax, basePts[basePts.length - 1][0]);
      }
      let peakT = 0;
      for (const pt of pts) if (pt[1] > peakT) peakT = pt[1];

      // Clean rounded upper Y-axis bound & tick step
      const yStep = peakT <= 420 ? 100 : (peakT <= 850 ? 200 : 300);
      const yMax = Math.ceil((peakT + yStep * 0.45) / yStep) * yStep;
      const yMin = 0;

      const mapX = (t) => padL + (t / tMax) * pw;
      const mapY = (T) => padT + ph - ((T - yMin) / Math.max(1, yMax - yMin)) * ph;

      // 1. Subtle shaded process step zones (Peak/Soak = warm amber, Vulcan He Quench = cyan, standard Cool = ice-blue)
      if (rec.soakWindow && rec.soakWindow.length === 2) {
        const sx0 = mapX(rec.soakWindow[0]);
        const sx1 = mapX(rec.soakWindow[1]);
        if (rec.isZeroSoakSpike || Math.abs(rec.soakWindow[1] - rec.soakWindow[0]) < 1e-6) {
          // Zero flat-top spike apex hairline (e.g., Mattson Helios USJ Spike, Soak = 0 s)
          ctx.save();
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.72)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 2]);
          ctx.beginPath();
          ctx.moveTo(sx0, padT);
          ctx.lineTo(sx0, padT + ph);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.fillStyle = 'rgba(254, 243, 199, 0.55)';
          ctx.fillRect(sx0, padT, Math.max(3, sx1 - sx0), ph);
        }
      }
      if (rec.isCustomSteps && Array.isArray(rec.steps)) {
        for (const st of rec.steps) {
          if (st.heQuenchSccm > 0) {
            const hx0 = mapX(st.tStart);
            const hx1 = mapX(st.tEnd);
            ctx.fillStyle = 'rgba(207, 250, 254, 0.72)';
            ctx.fillRect(hx0, padT, Math.max(3, hx1 - hx0), ph);
          }
        }
      } else if (rec.hasHeQuench && rec.heQuenchWindow && rec.heQuenchWindow.length === 2) {
        const hx0 = mapX(rec.heQuenchWindow[0]);
        const hx1 = mapX(rec.heQuenchWindow[1]);
        ctx.fillStyle = 'rgba(207, 250, 254, 0.72)';
        ctx.fillRect(hx0, padT, Math.max(4, hx1 - hx0), ph);
      } else if (typeof rec.coolStart === 'number') {
        const cx0 = mapX(rec.coolStart);
        ctx.fillStyle = 'rgba(239, 246, 255, 0.58)';
        ctx.fillRect(cx0, padT, (padL + pw) - cx0, ph);
      }

      // 2. Horizontal temperature gridlines & Y ticks
      ctx.font = '500 9.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = 0; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > 0 && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // 3. Vertical time gridlines & X ticks
      const nXTicks = 4;
      ctx.textAlign = 'center';
      for (let k = 0; k <= nXTicks; k++) {
        const tVal = (k / nXTicks) * tMax;
        const x = mapX(tVal);
        if (k > 0 && k < nXTicks) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const tTxt = tVal === 0 ? '0 s' : `${Math.round(tVal)} s`;
        ctx.fillText(tTxt, k === 0 ? x + 8 : (k === nXTicks ? x - 10 : x), h - 6);
      }

      // 4. Crisp 1px full box spines + 4px inward ticks
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);
      for (let tv = yStep; tv < yMax; tv += yStep) {
        const y = mapY(tv);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + 4, y); ctx.stroke();
      }
      for (let k = 1; k < nXTicks; k++) {
        const x = mapX((k / nXTicks) * tMax);
        ctx.beginPath(); ctx.moveTo(x, padT + ph); ctx.lineTo(x, padT + ph - 4); ctx.stroke();
      }

      // 5. Peak temperature horizontal dashed reference line
      const yPeak = mapY(peakT);
      ctx.save();
      ctx.strokeStyle = 'rgba(185, 28, 28, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yPeak); ctx.lineTo(padL + pw, yPeak); ctx.stroke();
      ctx.restore();

      // 5b. Dashed baseline curve without Vulcan Upper Reflector He Quench (visualizes Sharpness improvement!)
      if (basePts && basePts.length > 1) {
        ctx.save();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.62)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        for (let i = 0; i < basePts.length; i++) {
          const x = mapX(basePts[i][0]);
          const y = mapY(basePts[i][1]);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 6. Subtle area fill + crisp crimson recipe temperature profile curve T(t)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(pts[0][0]), mapY(yMin));
      for (let i = 0; i < pts.length; i++) {
        ctx.lineTo(mapX(pts[i][0]), mapY(pts[i][1]));
      }
      ctx.lineTo(mapX(pts[pts.length - 1][0]), mapY(yMin));
      ctx.closePath();
      ctx.fillStyle = 'rgba(185, 28, 28, 0.065)';
      ctx.fill();

      ctx.strokeStyle = '#b91c1c';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = mapX(pts[i][0]);
        const y = mapY(pts[i][1]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Clean waypoint markers along curve
      for (let i = 1; i < pts.length - 1; i++) {
        const x = mapX(pts[i][0]);
        const y = mapY(pts[i][1]);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#b91c1c';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(x, y, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      // 7. Step phase callouts inside plot (Purge, Stabilize, Peak/Soak, Cool)
      ctx.save();
      ctx.font = '600 9px "SF Mono", "JetBrains Mono", monospace';
      if (rec.soakWindow && rec.soakWindow.length === 2) {
        const peakMidX = mapX(0.5 * (rec.soakWindow[0] + rec.soakWindow[1]));
        const peakLblTxt = rec.peakChartLabel || rec.peakSpec;
        const halfLblW = Math.max(42, ctx.measureText(peakLblTxt).width * 0.5 + 4);
        const labelX = Math.max(padL + halfLblW, Math.min(padL + pw - halfLblW, peakMidX));
        ctx.fillStyle = '#991b1b';
        ctx.textAlign = 'center';
        ctx.fillText(peakLblTxt, labelX, Math.max(padT + 11, yPeak - 6));
      }
      // Subtle step labels near bottom of Purge & Cool zones
      ctx.fillStyle = '#64748b';
      ctx.font = '500 8.5px "Helvetica Neue", "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Purge / Stab', padL + 5, padT + ph - 5);
      if (rec.hasHeQuench && rec.heQuenchWindow) {
        const hx0 = mapX(rec.heQuenchWindow[0]);
        const hx1 = mapX(rec.heQuenchWindow[1]);
        const hMid = Math.min(padL + pw - 44, Math.max(padL + 60, 0.5 * (hx0 + hx1) + 4));
        ctx.fillStyle = '#0e7490';
        ctx.font = '700 8.5px "Helvetica Neue", "Inter", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`He 急冷 (2孔)`, hMid, padT + ph - 5);
        // Compact dashed-vs-solid sharpness comparison cue at top-right of plot
        if (rec.baselineSharpnessSec && rec.sharpnessSec) {
          ctx.font = '600 8.3px "SF Mono", "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillStyle = '#64748b';
          ctx.fillText(`--- 無He ${rec.baselineSharpnessSec.toFixed(1)}s`, padL + pw - 5, padT + 11);
        }
      } else if (typeof rec.coolStart === 'number') {
        const coolX = mapX(rec.coolStart);
        if (padL + pw - coolX > 36) {
          ctx.fillStyle = '#1d4ed8';
          ctx.textAlign = 'right';
          ctx.fillText('Cool-Down', padL + pw - 5, padT + ph - 5);
        }
      }
      ctx.restore();

      // 8. Live Recipe Playback Cursor (or subtle current waferTempC indicator)
      if (this.playbackTime >= 0 && C && C.sampleRecipeTemp) {
        const sample = C.sampleRecipeTemp(rec, this.playbackTime);
        const cx = mapX(Math.min(tMax, this.playbackTime));
        const cy = mapY(sample.tempC);
        const curCol = sample.heQuenchActive ? '#0891b2' : '#1d4ed8';
        ctx.save();
        ctx.strokeStyle = curCol;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 2]);
        ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, padT + ph); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = curCol;
        ctx.beginPath(); ctx.arc(cx, cy, 4.3, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        // Live actual wafer temperature dot on playback cursor (shows real PID / Helios MBC tracking vs T_set!)
        const isHeliosRec = !!(this.solver.geom && this.solver.geom.isMattsonHelios);
        const helCur = isHeliosRec ? (this.solver.metrics && this.solver.metrics.helios) : null;
        const thCur = this.solver.metrics && this.solver.metrics.thermal;
        if (helCur && Number.isFinite(helCur.waferMeanTempC)) {
          const cyAct = mapY(helCur.waferMeanTempC);
          ctx.fillStyle = '#ea580c';
          ctx.beginPath(); ctx.arc(cx, cyAct, 3.8, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else if (thCur && thCur.controlMode === 'pid') {
          const cyAct = mapY(thCur.meanTempC);
          ctx.fillStyle = '#ea580c';
          ctx.beginPath(); ctx.arc(cx, cyAct, 3.8, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();

        // Live header readout
        ctx.font = '600 10px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = curCol;
        ctx.textAlign = 'left';
        const phaseTxt = sample.heQuenchActive ? `He ${sample.heQuenchSccm}sccm · ${sample.phase}` : sample.phase;
        const stepExtra = (typeof sample.carrierFlowSlm === 'number')
          ? ` (${sample.carrierFlowSlm}SLM/${Math.round(sample.rpm || 0)}RPM)`
          : '';
        ctx.fillText(`RUN t=${this.playbackTime.toFixed(1)}s · ${phaseTxt}${stepExtra}`, padL, 12);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#b91c1c';
        const actTxt = (helCur && Number.isFinite(helCur.waferMeanTempC))
          ? `Set ${Math.round(sample.tempC)}° / 實 ${Math.round(helCur.waferMeanTempC)}°C`
          : (thCur && thCur.controlMode === 'pid'
            ? `Set ${Math.round(sample.tempC)}° / 實 ${Math.round(thCur.meanTempC)}°C`
            : `T = ${Math.round(sample.tempC)} °C`);
        ctx.fillText(actTxt, padL + pw, 12);
      } else {
        // Static recipe summary header inside chart margin
        const isHeliosStat = !!(this.solver.geom && this.solver.geom.isMattsonHelios);
        const helStat = isHeliosStat ? (this.solver.metrics && this.solver.metrics.helios) : null;
        const thStat = this.solver.metrics && this.solver.metrics.thermal;
        const curT = (helStat && Number.isFinite(helStat.waferMeanTempC))
          ? helStat.waferMeanTempC
          : (thStat ? thStat.meanTempC : this.solver.params.waferTempC);
        ctx.font = '600 10px "Helvetica Neue", "Inter", sans-serif';
        ctx.fillStyle = '#b91c1c';
        ctx.textAlign = 'left';
        ctx.fillText(`T_set(t) °C  |  ${rec.rampSpec}`, padL, 12);
        ctx.fillStyle = '#475569';
        ctx.textAlign = 'right';
        ctx.font = '500 9.5px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillText(`晶圓實溫 ${Math.round(curT)} °C (目標 ${Math.round(this.solver.params.waferTempC)}°)`, padL + pw, 12);
      }
    }
  }

  /**
   * 5. Astra™ DSA Millisecond Surface Temperature Spike Chart T(t) [ms]
   */
  class DSATempTimeChartRenderer {
    constructor(canvas, dsaModel) {
      this.canvas = canvas;
      this.dsaModel = dsaModel;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const dsa = this.dsaModel ? this.dsaModel.getState() : null;
      if (!dsa || !dsa.timeProfileMs || dsa.timeProfileMs.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('DSA 毫秒雷射熱模型未啟用', w * 0.5, h * 0.5);
        return;
      }

      const padL = 44;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const tArr = dsa.timeProfileMs;
      const TArr = dsa.surfaceTempProfileC;
      const tMax = Math.max(0.1, tArr[tArr.length - 1]);
      const yMin = Math.max(0, Math.floor((dsa.preheatTempC - 80) / 100) * 100);
      const yStep = dsa.peakTempC > 1050 ? 300 : 200;
      const yMax = Math.ceil((Math.max(dsa.peakTempC, dsa.preheatTempC + 200) + 120) / yStep) * yStep;

      const mapX = (tMs) => padL + (tMs / tMax) * pw;
      const mapY = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;

      // Shaded FWHM laser dwell window around pulse center
      const tCenterMs = 1.8 * dsa.dwellTimeMs;
      const dwX0 = mapX(Math.max(0, tCenterMs - 0.5 * dsa.dwellTimeMs));
      const dwX1 = mapX(Math.min(tMax, tCenterMs + 0.5 * dsa.dwellTimeMs));
      ctx.fillStyle = 'rgba(254, 215, 170, 0.50)';
      ctx.fillRect(dwX0, padT, Math.max(3, dwX1 - dwX0), ph);

      // Horizontal gridlines & Y ticks
      ctx.font = '500 9.4px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = yMin; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > yMin && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // Vertical time gridlines & X ticks (ms)
      const nXTicks = 4;
      ctx.textAlign = 'center';
      for (let k = 0; k <= nXTicks; k++) {
        const tVal = (k / nXTicks) * tMax;
        const x = mapX(tVal);
        if (k > 0 && k < nXTicks) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const lbl = tVal === 0 ? '0 ms' : `${tVal.toFixed(tMax < 2 ? 2 : 1)} ms`;
        ctx.fillText(lbl, k === 0 ? x + 12 : (k === nXTicks ? x - 14 : x), h - 6);
      }

      // Crisp 1px plot box
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // Preheat baseline
      const yPre = mapY(dsa.preheatTempC);
      ctx.save();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yPre); ctx.lineTo(padL + pw, yPre); ctx.stroke();
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'right';
      ctx.font = '600 8.5px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`T_preheat ${Math.round(dsa.preheatTempC)}°C`, padL + pw - 5, yPre - 4);
      ctx.restore();

      // Optional silicon melt line (1414°C) if within chart scale
      if (yMax >= 1414) {
        const yMelt = mapY(1414);
        ctx.save();
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.58)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath(); ctx.moveTo(padL, yMelt); ctx.lineTo(padL + pw, yMelt); ctx.stroke();
        ctx.fillStyle = '#b91c1c';
        ctx.textAlign = 'right';
        ctx.font = '600 8.2px "SF Mono", "JetBrains Mono", monospace';
        ctx.fillText('Si 熔點 1414°C', padL + pw - 5, yMelt + 9);
        ctx.restore();
      }

      // Area fill under T(t) above preheat + crisp crimson-orange curve
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(tArr[0]), yPre);
      for (let i = 0; i < tArr.length; i++) {
        ctx.lineTo(mapX(tArr[i]), mapY(TArr[i]));
      }
      ctx.lineTo(mapX(tArr[tArr.length - 1]), yPre);
      ctx.closePath();
      ctx.fillStyle = 'rgba(234, 88, 12, 0.12)';
      ctx.fill();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < tArr.length; i++) {
        const x = mapX(tArr[i]);
        const y = mapY(TArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Peak marker dot & label
      const pxPeak = mapX(dsa.peakTimeMs);
      const pyPeak = mapY(dsa.peakTempC);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(pxPeak, pyPeak, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#991b1b';
      ctx.font = '700 9.0px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      const peakLblX = Math.min(padL + pw - 86, pxPeak + 6);
      ctx.fillText(`Peak ${Math.round(dsa.peakTempC)}°C`, peakLblX, Math.max(padT + 10, pyPeak - 2));
      ctx.restore();

      // Header legend
      const rampM = (dsa.maxRampRateCPerS / 1e6).toFixed(2);
      ctx.font = '600 9.8px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#c2410c';
      ctx.textAlign = 'left';
      ctx.fillText(`T_surf(t) °C  |  Dwell ${dsa.dwellTimeMs.toFixed(2)} ms`, padL, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.2px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`dT/dt_max ${rampM}×10⁶ °C/s · ΔT +${Math.round(dsa.jumpTempC)}°C`, padL + pw, 12);
    }
  }

  /**
   * 6. Astra™ DSA Peak-Instant Depth Temperature Profile Chart T(z) [0–775 µm]
   */
  class DSADepthChartRenderer {
    constructor(canvas, dsaModel) {
      this.canvas = canvas;
      this.dsaModel = dsaModel;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const dsa = this.dsaModel ? this.dsaModel.getState() : null;
      if (!dsa || !dsa.depthUm || dsa.depthUm.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('DSA 深度溫度剖面未啟用', w * 0.5, h * 0.5);
        return;
      }

      const padL = 44;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const zArr = dsa.depthUm;
      const TArr = dsa.peakDepthTempC;
      const zMax = dsa.waferThickUm || 775.0;
      const yMin = Math.max(0, Math.floor((dsa.preheatTempC - 80) / 100) * 100);
      const yStep = dsa.peakTempC > 1050 ? 300 : 200;
      const yMax = Math.ceil((Math.max(dsa.peakTempC, dsa.preheatTempC + 200) + 120) / yStep) * yStep;

      const mapX = (zUm) => padL + (zUm / zMax) * pw;
      const mapY = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;

      // Subtle highlight for 0–150 µm high-resolution surface heating layer
      ctx.fillStyle = 'rgba(254, 243, 199, 0.55)';
      ctx.fillRect(padL, padT, mapX(150) - padL, ph);

      // Horizontal gridlines & Y ticks
      ctx.font = '500 9.4px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = yMin; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > yMin && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // Vertical depth ticks (0, 150, 350, 550, 775 µm)
      const zTicks = [0, 150, 350, 550, Math.round(zMax)];
      ctx.textAlign = 'center';
      for (let k = 0; k < zTicks.length; k++) {
        const zv = zTicks[k];
        const x = mapX(zv);
        if (k > 0 && k < zTicks.length - 1) {
          ctx.save();
          ctx.strokeStyle = zv === 150 ? 'rgba(217, 119, 6, 0.42)' : '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const lbl = zv === 0 ? '0 µm' : (k === zTicks.length - 1 ? `${zv} µm` : `${zv}`);
        ctx.fillText(lbl, k === 0 ? x + 10 : (k === zTicks.length - 1 ? x - 14 : x), h - 6);
      }

      // Crisp 1px plot box
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // Heated Vacuum Chuck preheat baseline
      const yPre = mapY(dsa.preheatTempC);
      ctx.save();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.72)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yPre); ctx.lineTo(padL + pw, yPre); ctx.stroke();
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'right';
      ctx.font = '600 8.3px "SF Mono", "JetBrains Mono", monospace';
      const vacTag = dsa.vacuumChuckClamped !== false ? 'Clamped' : 'Unclamped';
      ctx.fillText(`Heated Vacuum Chuck ${Math.round(dsa.bottomTempC)}°C (${vacTag})`, padL + pw - 5, yPre - 4);
      ctx.restore();

      // 50% temperature rise thermal diffusion depth marker z_50
      const z50 = dsa.thermalDepthUm;
      const t50 = dsa.preheatTempC + 0.5 * dsa.jumpTempC;
      const x50 = mapX(Math.min(zMax, z50));
      const y50 = mapY(t50);
      ctx.save();
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(x50, y50);
      ctx.lineTo(x50, padT + ph);
      ctx.moveTo(padL, y50);
      ctx.lineTo(x50, y50);
      ctx.stroke();
      ctx.restore();

      // Depth temperature curve T(z) with subtle fill
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(zArr[0]), yPre);
      for (let i = 0; i < zArr.length; i++) {
        ctx.lineTo(mapX(zArr[i]), mapY(TArr[i]));
      }
      ctx.lineTo(mapX(zArr[zArr.length - 1]), yPre);
      ctx.closePath();
      ctx.fillStyle = 'rgba(29, 78, 216, 0.09)';
      ctx.fill();

      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < zArr.length; i++) {
        const x = mapX(zArr[i]);
        const y = mapY(TArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // 50% thermal depth intersection dot & callout
      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.arc(x50, y50, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#1e40af';
      ctx.font = '700 8.8px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`z₅₀ = ${z50.toFixed(0)} µm (50% 溫升)`, Math.min(padL + pw - 118, x50 + 6), Math.max(padT + 12, y50 - 3));
      ctx.restore();

      // Header legend
      ctx.font = '600 9.8px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#1d4ed8';
      ctx.textAlign = 'left';
      ctx.fillText(`T_peak(z) 0–775 µm`, padL, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.2px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`z₅₀ ${z50.toFixed(0)} µm · z₁₀ ${dsa.thermalDepth10Um.toFixed(0)} µm · 本體急冷熱沉`, padL + pw, 12);
    }
  }

  /**
   * 7. SCREEN LA-3000-F Two-Stage FLA Temperature Curve T(t) [ms]:
   *    Clearly separates Lower Assist Preheat Hold (200–600°C plateau) ->
   *    Upper Xenon Flash Fire (>1000–1200°C ms spike) -> Rapid Bulk Self-Quench,
   *    plotting BOTH T_surface(t) (solid) and T_backside(t) (dashed) + live phase cursor.
   */
  class FLATempTimeChartRenderer {
    constructor(canvas, flaModel) {
      this.canvas = canvas;
      this.flaModel = flaModel;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const fla = this.flaModel ? this.flaModel.getState() : null;
      if (!fla || !fla.timeProfileMs || fla.timeProfileMs.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('FLA 閃光退火熱模型未啟用', w * 0.5, h * 0.5);
        return;
      }

      const padL = 44;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const tArr = fla.timeProfileMs;
      const sArr = fla.surfaceTempProfileC;
      const bArr = fla.backsideTempProfileC;
      const tMax = Math.max(1.0, tArr[tArr.length - 1]);
      const yMin = 0;
      const peakT = Math.max(fla.T_peak_surface || 1000, fla.T_preheat + 200);
      const yStep = peakT > 1050 ? 300 : 200;
      const yMax = Math.ceil((peakT + 140) / yStep) * yStep;

      const mapX = (tMs) => padL + (tMs / tMax) * pw;
      const mapY = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;

      // 1. Shaded Three FLA Thermal Stages: Preheat Hold -> Flash Fire -> Rapid Bulk Self-Quench
      const xFlash0 = mapX(fla.flashStartMs);
      const xFlash1 = mapX(fla.flashEndMs);
      ctx.fillStyle = 'rgba(254, 243, 199, 0.50)'; // Lower Preheat Hold plateau (warm amber)
      ctx.fillRect(padL, padT, Math.max(2, xFlash0 - padL), ph);
      ctx.fillStyle = 'rgba(186, 230, 253, 0.65)'; // Upper Xenon Flash Fire (blue-white)
      ctx.fillRect(xFlash0, padT, Math.max(3, xFlash1 - xFlash0), ph);
      ctx.fillStyle = 'rgba(240, 249, 255, 0.68)'; // Rapid Bulk Self-Quench (ice-blue)
      ctx.fillRect(xFlash1, padT, Math.max(2, (padL + pw) - xFlash1), ph);

      // 2. Horizontal temperature gridlines & Y ticks
      ctx.font = '500 9.4px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = yMin; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > yMin && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // 3. Vertical time gridlines & X ticks (ms)
      const nXTicks = 4;
      ctx.textAlign = 'center';
      for (let k = 0; k <= nXTicks; k++) {
        const tVal = (k / nXTicks) * tMax;
        const x = mapX(tVal);
        if (k > 0 && k < nXTicks) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const lbl = tVal === 0 ? '0 ms' : `${tVal.toFixed(tMax < 10 ? 1 : 0)} ms`;
        ctx.fillText(lbl, k === 0 ? x + 12 : (k === nXTicks ? x - 14 : x), h - 6);
      }

      // 4. Crisp 1px plot box
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // 5. Stage captions tucked neatly at bottom of plot
      ctx.save();
      ctx.font = '600 8.1px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#b45309';
      ctx.textAlign = 'left';
      ctx.fillText('Preheat Hold', padL + 4, padT + ph - 5);
      ctx.fillStyle = '#0369a1';
      ctx.textAlign = 'center';
      ctx.fillText('Flash', Math.max(padL + 48, 0.5 * (xFlash0 + xFlash1)), padT + 10);
      ctx.fillStyle = '#0f766e';
      ctx.textAlign = 'right';
      ctx.fillText('Self-Quench', padL + pw - 4, padT + ph - 5);
      ctx.restore();

      // 6. T_backside(t) dashed curve (775 µm backside stays near T_preheat!)
      ctx.save();
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.65;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < tArr.length; i++) {
        const x = mapX(tArr[i]);
        const y = mapY(bArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 7. T_surface(t) solid crimson-orange curve + subtle area fill above backside
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(tArr[0]), mapY(bArr[0]));
      for (let i = 0; i < tArr.length; i++) {
        ctx.lineTo(mapX(tArr[i]), mapY(sArr[i]));
      }
      for (let i = tArr.length - 1; i >= 0; i--) {
        ctx.lineTo(mapX(tArr[i]), mapY(bArr[i]));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(220, 38, 38, 0.11)';
      ctx.fill();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < tArr.length; i++) {
        const x = mapX(tArr[i]);
        const y = mapY(sArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Peak marker dot & callout
      const pxPeak = mapX(fla.peakTimeMs);
      const pyPeak = mapY(fla.T_peak_surface);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(pxPeak, pyPeak, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#991b1b';
      ctx.font = '700 8.8px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      const peakLblX = Math.min(padL + pw - 92, pxPeak + 6);
      ctx.fillText(`Peak ${Math.round(fla.T_peak_surface)}°C`, peakLblX, Math.max(padT + 11, pyPeak - 2));

      // Backside label near preheat plateau
      const yBackEnd = mapY(fla.T_peak_backside);
      ctx.fillStyle = '#0f766e';
      ctx.font = '600 8.2px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`背面 ${Math.round(fla.T_backside_at_peak)}°C`, padL + pw - 5, Math.min(padT + ph - 14, yBackEnd - 4));

      // 8. Live periodic animation cursor synced with Side/Top View Xenon Flash Pulse
      if (Number.isFinite(fla.currentCurveTimeMs)) {
        const cxCur = mapX(Math.max(0, Math.min(tMax, fla.currentCurveTimeMs)));
        const cyCur = mapY(fla.currentSurfaceTempC);
        const curCol = fla.phaseId === 'flash' ? '#0284c7' : (fla.phaseId === 'quench' ? '#059669' : '#d97706');
        ctx.strokeStyle = curCol;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(cxCur, padT);
        ctx.lineTo(cxCur, padT + ph);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = curCol;
        ctx.beginPath();
        ctx.arc(cxCur, cyCur, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      ctx.restore();

      // Header legend (clear solid vs dashed distinction!)
      ctx.font = '600 9.4px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#dc2626';
      ctx.textAlign = 'left';
      ctx.fillText(`— 表層 T_surf`, padL, 12);
      ctx.fillStyle = '#0f766e';
      ctx.fillText(`--- 背面 T_back`, padL + 72, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.0px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(
        `${fla.pulseWidthMs.toFixed(1)}ms · ${fla.energyDensityJcm2.toFixed(0)}J/cm² · ΔT_FB ${Math.round(fla.deltaT_front_back)}°C`,
        padL + pw,
        12
      );
    }
  }

  /**
   * 8. SCREEN LA-3000-F Peak-Instant Wafer Depth Profile T_peak(z) [0–775 µm]
   */
  class FLADepthChartRenderer {
    constructor(canvas, flaModel) {
      this.canvas = canvas;
      this.flaModel = flaModel;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const fla = this.flaModel ? this.flaModel.getState() : null;
      if (!fla || !fla.depthUm || fla.depthUm.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('FLA 深度溫度剖面未啟用', w * 0.5, h * 0.5);
        return;
      }

      const padL = 44;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const zArr = fla.depthUm;
      const TArr = fla.peakDepthTempC;
      const zMax = fla.waferThickUm || 775.0;
      const yMin = Math.max(0, Math.floor((fla.T_preheat - 100) / 100) * 100);
      const peakT = Math.max(fla.T_peak_surface, fla.T_preheat + 200);
      const yStep = peakT > 1050 ? 300 : 200;
      const yMax = Math.ceil((peakT + 120) / yStep) * yStep;

      const mapX = (zUm) => padL + (zUm / zMax) * pw;
      const mapY = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;

      // Subtle highlight for 0–150 µm flash surface heating layer
      ctx.fillStyle = 'rgba(224, 242, 254, 0.65)';
      ctx.fillRect(padL, padT, mapX(150) - padL, ph);

      // Horizontal gridlines & Y ticks
      ctx.font = '500 9.4px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = yMin; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > yMin && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // Vertical depth ticks (0, 150, 350, 550, 775 µm)
      const zTicks = [0, 150, 350, 550, Math.round(zMax)];
      ctx.textAlign = 'center';
      for (let k = 0; k < zTicks.length; k++) {
        const zv = zTicks[k];
        const x = mapX(zv);
        if (k > 0 && k < zTicks.length - 1) {
          ctx.save();
          ctx.strokeStyle = zv === 150 ? 'rgba(2, 132, 199, 0.45)' : '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const lbl = zv === 0 ? '0 µm' : (k === zTicks.length - 1 ? `${zv} µm` : `${zv}`);
        ctx.fillText(lbl, k === 0 ? x + 10 : (k === zTicks.length - 1 ? x - 14 : x), h - 6);
      }

      // Crisp 1px plot box
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // Lower Preheat baseline
      const yPre = mapY(fla.T_preheat);
      ctx.save();
      ctx.strokeStyle = 'rgba(180, 83, 9, 0.65)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yPre); ctx.lineTo(padL + pw, yPre); ctx.stroke();
      ctx.fillStyle = '#9a3412';
      ctx.textAlign = 'right';
      ctx.font = '600 8.3px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`下方預熱 T_preheat ${Math.round(fla.T_preheat)}°C · 背面 ${Math.round(fla.T_backside_at_peak)}°C`, padL + pw - 5, yPre - 4);
      ctx.restore();

      // 50% rise thermal diffusion depth marker z_50
      const z50 = fla.thermalDiffusionLengthUm;
      const t50 = fla.T_preheat + 0.5 * Math.max(1, fla.T_peak_surface - fla.T_preheat);
      const x50 = mapX(Math.min(zMax, z50));
      const y50 = mapY(t50);
      ctx.save();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(x50, y50);
      ctx.lineTo(x50, padT + ph);
      ctx.moveTo(padL, y50);
      ctx.lineTo(x50, y50);
      ctx.stroke();
      ctx.restore();

      // Depth temperature curve T_peak(z)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(zArr[0]), yPre);
      for (let i = 0; i < zArr.length; i++) {
        ctx.lineTo(mapX(zArr[i]), mapY(TArr[i]));
      }
      ctx.lineTo(mapX(zArr[zArr.length - 1]), yPre);
      ctx.closePath();
      ctx.fillStyle = 'rgba(2, 132, 199, 0.11)';
      ctx.fill();

      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < zArr.length; i++) {
        const x = mapX(zArr[i]);
        const y = mapY(TArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // z_50 intersection dot & label
      ctx.fillStyle = '#0284c7';
      ctx.beginPath();
      ctx.arc(x50, y50, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#0369a1';
      ctx.font = '700 8.6px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`z₅₀ = ${z50.toFixed(0)} µm`, Math.min(padL + pw - 86, x50 + 6), Math.max(padT + 12, y50 - 3));
      ctx.restore();

      // Header legend
      ctx.font = '600 9.6px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#0369a1';
      ctx.textAlign = 'left';
      ctx.fillText(`T_peak(z) 0–775 µm`, padL, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.0px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`表層 ${Math.round(fla.T_peak_surface)}°C → 背面 ${Math.round(fla.T_backside_at_peak)}°C · ΔT ${Math.round(fla.deltaT_front_back)}°C`, padL + pw, 12);
    }
  }

  /**
   * 9. Veeco LSA101® Microsecond/Millisecond CO2 Laser Spike Anneal T(t) Chart:
   *    Surface T_surf(t) (solid) vs Backside T_back(t) (dashed), showing:
   *      - Chuck backside heat-sink baseline (150–450°C)
   *      - Optional leading Dual-Beam Preheat shoulder (~400°C) when lsaDualBeam === true
   *      - Main CO2 10.6 µm line beam spike (0.2–40 ms dwell, up to ~1350°C)
   *      - Rapid crystalline Si bulk self-quenching
   */
  class LSATempTimeChartRenderer {
    constructor(canvas, lsaModel) {
      this.canvas = canvas;
      this.lsaModel = lsaModel;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const lsa = this.lsaModel ? this.lsaModel.getState() : null;
      if (!lsa || !lsa.timeProfileMs || lsa.timeProfileMs.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('LSA 毫秒/微秒熱曲線未啟用', w * 0.5, h * 0.5);
        return;
      }

      const padL = 44;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const tArr = lsa.timeProfileMs;
      const sArr = lsa.surfaceTempProfileC;
      const bArr = lsa.backsideTempProfileC;
      const tMax = Math.max(0.5, lsa.totalTimeMs || tArr[tArr.length - 1] || 2.8);

      const yMin = Math.max(0, Math.floor((lsa.T_chuck - 100) / 100) * 100);
      const peakT = Math.max(lsa.T_peak_surface, lsa.T_chuck + 250);
      const yStep = peakT > 1100 ? 300 : 200;
      const yMax = Math.ceil((peakT + 140) / yStep) * yStep;

      const mapX = (tMs) => padL + (tMs / tMax) * pw;
      const mapY = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;

      // 1. Shaded thermal bands: Optional Dual-Beam Preheat band + Main CO2 10.6 µm Spike band + Self-Quench
      if (lsa.lsaDualBeam && Number.isFinite(lsa.preheatCenterMs)) {
        const preHalf = 2.0 * lsa.dwellTimeMs;
        const xp0 = mapX(Math.max(0, lsa.preheatCenterMs - preHalf));
        const xp1 = mapX(Math.min(tMax, lsa.preheatCenterMs + preHalf));
        ctx.fillStyle = 'rgba(254, 243, 199, 0.62)';
        ctx.fillRect(xp0, padT, Math.max(4, xp1 - xp0), ph);
      }
      const xMain0 = mapX(Math.max(0, lsa.mainCenterMs - 0.5 * lsa.dwellTimeMs));
      const xMain1 = mapX(Math.min(tMax, lsa.mainCenterMs + 0.5 * lsa.dwellTimeMs));
      ctx.fillStyle = 'rgba(254, 226, 226, 0.72)';
      ctx.fillRect(xMain0, padT, Math.max(3, xMain1 - xMain0), ph);

      ctx.fillStyle = 'rgba(240, 249, 255, 0.55)';
      ctx.fillRect(xMain1, padT, Math.max(2, (padL + pw) - xMain1), ph);

      // 2. Horizontal gridlines & Y ticks
      ctx.font = '500 9.4px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = yMin; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > yMin && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // 3. Vertical time gridlines & X ticks (ms)
      const nXTicks = 4;
      ctx.textAlign = 'center';
      for (let k = 0; k <= nXTicks; k++) {
        const tVal = (k / nXTicks) * tMax;
        const x = mapX(tVal);
        if (k > 0 && k < nXTicks) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const lbl = tVal === 0 ? '0 ms' : `${tVal.toFixed(tMax < 4 ? 2 : (tMax < 20 ? 1 : 0))} ms`;
        ctx.fillText(lbl, k === 0 ? x + 12 : (k === nXTicks ? x - 14 : x), h - 6);
      }

      // 4. Crisp 1px plot box
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // 5. Phase captions
      ctx.save();
      ctx.font = '600 8.0px "Helvetica Neue", "Inter", sans-serif';
      if (lsa.lsaDualBeam && Number.isFinite(lsa.preheatCenterMs)) {
        ctx.fillStyle = '#b45309';
        ctx.textAlign = 'center';
        ctx.fillText(`Preheat ~${Math.round(lsa.T_preheat_shoulder)}°C`, Math.max(padL + 46, mapX(lsa.preheatCenterMs)), padT + 10);
      }
      ctx.fillStyle = '#b91c1c';
      ctx.textAlign = 'center';
      ctx.fillText('CO₂ Spike', Math.min(padL + pw - 36, Math.max(padL + 36, 0.5 * (xMain0 + xMain1))), padT + ph - 5);
      ctx.fillStyle = '#0f766e';
      ctx.textAlign = 'right';
      ctx.fillText('Self-Quench', padL + pw - 4, padT + ph - 5);
      ctx.restore();

      // 6. T_back(t) dashed curve (Chuck backside heat sink)
      ctx.save();
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.65;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < tArr.length; i++) {
        const x = mapX(tArr[i]);
        const y = mapY(bArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 7. T_surf(t) solid crimson curve + area fill above backside
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(tArr[0]), mapY(bArr[0]));
      for (let i = 0; i < tArr.length; i++) {
        ctx.lineTo(mapX(tArr[i]), mapY(sArr[i]));
      }
      for (let i = tArr.length - 1; i >= 0; i--) {
        ctx.lineTo(mapX(tArr[i]), mapY(bArr[i]));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(220, 38, 38, 0.11)';
      ctx.fill();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < tArr.length; i++) {
        const x = mapX(tArr[i]);
        const y = mapY(sArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Peak marker dot & callout
      const pxPeak = mapX(lsa.peakTimeMs);
      const pyPeak = mapY(lsa.T_peak_surface);
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(pxPeak, pyPeak, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#991b1b';
      ctx.font = '700 8.8px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      const peakLblX = Math.min(padL + pw - 96, pxPeak + 6);
      ctx.fillText(`Peak ${Math.round(lsa.T_peak_surface)}°C`, peakLblX, Math.max(padT + 11, pyPeak - 2));

      // Backside Chuck baseline callout
      const yBackEnd = mapY(lsa.T_backside_at_peak);
      ctx.fillStyle = '#0f766e';
      ctx.font = '600 8.2px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`Chuck/背面 ${Math.round(lsa.T_backside_at_peak)}°C`, padL + pw - 5, Math.min(padT + ph - 14, yBackEnd - 4));
      ctx.restore();

      // Header legend
      ctx.font = '600 9.4px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#dc2626';
      ctx.textAlign = 'left';
      ctx.fillText(`— 表層 T_surf`, padL, 12);
      ctx.fillStyle = '#0f766e';
      ctx.fillText(`--- 背面 T_back`, padL + 72, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.0px "SF Mono", "JetBrains Mono", monospace';
      const dTxt = lsa.dwellTimeMs >= 1 ? lsa.dwellTimeMs.toFixed(1) : lsa.dwellTimeMs.toFixed(2);
      ctx.fillText(
        `${lsa.lsaDualBeam ? 'Dual-Beam' : 'Single'} · ${dTxt}ms · vₓ ${Math.round(lsa.scanSpeedMmS)}mm/s`,
        padL + pw,
        12
      );
    }
  }

  /**
   * 10. Veeco LSA101® Peak-Instant Wafer Depth Profile T_peak(z) [0–775 µm]
   */
  class LSADepthChartRenderer {
    constructor(canvas, lsaModel) {
      this.canvas = canvas;
      this.lsaModel = lsaModel;
    }

    render() {
      const { ctx, w, h } = setupHiDPI(this.canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const lsa = this.lsaModel ? this.lsaModel.getState() : null;
      if (!lsa || !lsa.depthUm || lsa.depthUm.length < 2) {
        ctx.fillStyle = '#64748b';
        ctx.font = '500 11px "Helvetica Neue", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('LSA 深度溫度剖面未啟用', w * 0.5, h * 0.5);
        return;
      }

      const padL = 44;
      const padR = 14;
      const padT = 22;
      const padB = 22;
      const pw = Math.max(40, w - padL - padR);
      const ph = Math.max(30, h - padT - padB);

      const zArr = lsa.depthUm;
      const TArr = lsa.peakDepthTempC;
      const zMax = lsa.waferThickUm || 775.0;
      const yMin = Math.max(0, Math.floor((lsa.T_chuck - 100) / 100) * 100);
      const peakT = Math.max(lsa.T_peak_surface, lsa.T_chuck + 250);
      const yStep = peakT > 1100 ? 300 : 200;
      const yMax = Math.ceil((peakT + 140) / yStep) * yStep;

      const mapX = (zUm) => padL + (zUm / zMax) * pw;
      const mapY = (tC) => padT + ph - ((tC - yMin) / Math.max(1, yMax - yMin)) * ph;

      // Subtle highlight for 0–150 µm surface spike layer
      ctx.fillStyle = 'rgba(254, 226, 226, 0.52)';
      ctx.fillRect(padL, padT, mapX(150) - padL, ph);

      // Horizontal gridlines & Y ticks
      ctx.font = '500 9.4px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillStyle = '#374151';
      ctx.textAlign = 'right';
      for (let tv = yMin; tv <= yMax; tv += yStep) {
        const y = mapY(tv);
        if (tv > yMin && tv < yMax) {
          ctx.save();
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillText(`${tv}`, padL - 5, y + 3);
      }

      // Vertical depth ticks (0, 150, 350, 550, 775 µm)
      const zTicks = [0, 150, 350, 550, Math.round(zMax)];
      ctx.textAlign = 'center';
      for (let k = 0; k < zTicks.length; k++) {
        const zv = zTicks[k];
        const x = mapX(zv);
        if (k > 0 && k < zTicks.length - 1) {
          ctx.save();
          ctx.strokeStyle = zv === 150 ? 'rgba(220, 38, 38, 0.40)' : '#e5e7eb';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ph); ctx.stroke();
          ctx.restore();
        }
        const lbl = zv === 0 ? '0 µm' : (k === zTicks.length - 1 ? `${zv} µm` : `${zv}`);
        ctx.fillText(lbl, k === 0 ? x + 10 : (k === zTicks.length - 1 ? x - 14 : x), h - 6);
      }

      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw, ph);

      // Chuck backside heat-sink baseline
      const yCh = mapY(lsa.T_chuck);
      ctx.save();
      ctx.strokeStyle = 'rgba(15, 118, 110, 0.65)';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yCh); ctx.lineTo(padL + pw, yCh); ctx.stroke();
      ctx.fillStyle = '#0f766e';
      ctx.textAlign = 'right';
      ctx.font = '600 8.3px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`Chuck 熱沉 ${Math.round(lsa.T_chuck)}°C · 背面 ${Math.round(lsa.T_backside_at_peak)}°C`, padL + pw - 5, yCh - 4);
      ctx.restore();

      // z50 marker
      const z50 = lsa.thermalDiffusionLengthUm;
      const t50 = lsa.T_chuck + 0.5 * Math.max(1, lsa.T_peak_surface - lsa.T_chuck);
      const x50 = mapX(Math.min(zMax, z50));
      const y50 = mapY(t50);
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(x50, y50); ctx.lineTo(x50, padT + ph);
      ctx.moveTo(padL, y50); ctx.lineTo(x50, y50);
      ctx.stroke();
      ctx.restore();

      // Depth temperature curve T_peak(z)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(mapX(zArr[0]), yCh);
      for (let i = 0; i < zArr.length; i++) {
        ctx.lineTo(mapX(zArr[i]), mapY(TArr[i]));
      }
      ctx.lineTo(mapX(zArr[zArr.length - 1]), yCh);
      ctx.closePath();
      ctx.fillStyle = 'rgba(220, 38, 38, 0.11)';
      ctx.fill();

      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < zArr.length; i++) {
        const x = mapX(zArr[i]);
        const y = mapY(TArr[i]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(x50, y50, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#991b1b';
      ctx.font = '700 8.6px "SF Mono", "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`z₅₀ = ${z50.toFixed(0)} µm`, Math.min(padL + pw - 86, x50 + 6), Math.max(padT + 12, y50 - 3));
      ctx.restore();

      // Header legend
      ctx.font = '600 9.6px "Helvetica Neue", "Inter", sans-serif';
      ctx.fillStyle = '#b91c1c';
      ctx.textAlign = 'left';
      ctx.fillText(`T_peak(z) 0–775 µm`, padL, 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = '600 9.0px "SF Mono", "JetBrains Mono", monospace';
      ctx.fillText(`表層 ${Math.round(lsa.T_peak_surface)}°C → 背面 ${Math.round(lsa.T_backside_at_peak)}°C · ΔT ${Math.round(lsa.deltaT_front_back)}°C`, padL + pw, 12);
    }
  }

  global.RTPCharts = {
    TopViewRenderer,
    ProfileChartRenderer,
    TransientChartRenderer,
    RecipeTempChartRenderer,
    DSATempTimeChartRenderer,
    DSADepthChartRenderer,
    FLATempTimeChartRenderer,
    FLADepthChartRenderer,
    LSATempTimeChartRenderer,
    LSADepthChartRenderer
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
