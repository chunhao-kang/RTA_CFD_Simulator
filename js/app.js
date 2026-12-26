/**
 * AMAT Vantage® Vulcan® / Radiance® RTP Chamber CFD Simulator — Application Controller
 * Orchestrates coupled 2D Side Cross-Section (x-y) and 2D Top-Down (x-z) CFD solvers,
 * perspective switcher (Split / Side / Top), process presets, O2 purge & Spike Anneal tests.
 */
(function () {
  'use strict';

  const C = window.RTPConstants;
  const CM = window.RTPColormaps;
  const ThermalModel = window.RTPThermalModel;
  const Solver = window.RTPCFDSolver;
  const TopSolver = window.TopDownCFDSolver;
  const Renderer = window.ChamberRenderer;
  const TopRenderer = window.TopDownRenderer;
  const Charts = window.RTPCharts;

  // Chamber-aware pressure slider mappings:
  //   - Vulcan (Atmospheric chamber): linear 700..800 Torr (1 Torr precision)
  //   - Radiance (Vacuum/Full-range chamber): logarithmic 1..900 Torr
  function pressureToSlider(p, ch) {
    const isAtm = !!(ch && ch.isAtmospheric);
    const pMin = (ch && ch.minPressureTorr) || (isAtm ? 700 : 1);
    const pMax = (ch && ch.maxPressureTorr) || (isAtm ? 800 : 900);
    const clamped = Math.max(pMin, Math.min(pMax, p));
    if (isAtm) {
      return Math.round(((clamped - pMin) / Math.max(1, pMax - pMin)) * 1000);
    }
    return Math.round((Math.log(clamped / pMin) / Math.log(pMax / pMin)) * 1000);
  }
  function sliderToPressure(v, ch) {
    const isAtm = !!(ch && ch.isAtmospheric);
    const pMin = (ch && ch.minPressureTorr) || (isAtm ? 700 : 1);
    const pMax = (ch && ch.maxPressureTorr) || (isAtm ? 800 : 900);
    if (isAtm) {
      return Math.round(pMin + (v / 1000) * (pMax - pMin));
    }
    const raw = pMin * Math.pow(pMax / pMin, v / 1000);
    if (raw < 10) return Math.round(raw * 2) / 2;
    if (raw < 100) return Math.round(raw);
    return Math.round(raw / 5) * 5;
  }

  function o2ToSlider(ppm) {
    if (ppm <= 0.1) return 0;
    const clamped = Math.max(0.5, Math.min(50000, ppm));
    return Math.round((Math.log10(clamped / 0.5) / Math.log10(50000 / 0.5)) * 1000);
  }
  function sliderToO2(v) {
    if (v <= 5) return 0;
    const raw = 0.5 * Math.pow(50000 / 0.5, v / 1000);
    if (raw < 10) return Math.round(raw * 2) / 2;
    if (raw < 100) return Math.round(raw);
    if (raw < 1000) return Math.round(raw / 10) * 10;
    return Math.round(raw / 100) * 100;
  }

  // Initialize coupled Side (x-y), Top-Down (x-z) CFD Solvers & 7-Zone Radiation/PID Thermal Model
  const defaultPreset = C.PRESETS.us7414224;
  const defaultCh = C.getChamber(defaultPreset.chamberId);
  const thermalModel = ThermalModel ? new ThermalModel({
    chamberId: defaultCh.id,
    heatingSide: defaultCh.heatingSide,
    waferDiaMm: defaultCh.waferDiaMm,
    targetTempC: defaultPreset.waferTempC,
    initialTempC: defaultPreset.waferTempC,
    envTempC: defaultPreset.windowTempC,
    controlMode: 'pid',
    waferEmissivity: 0.65,
    pyroEmissivitySetting: 0.65,
    reflectorReflectivity: 0.90
  }) : null;
  const solver = new Solver(defaultPreset, { thermalModel });
  const topSolver = new TopSolver(defaultPreset);

  const cfdCanvas = document.getElementById('cfdCanvas');
  const topCfdCanvas = document.getElementById('topCfdCanvas');
  const profileCanvas = document.getElementById('profileCanvas');

  const renderer = new Renderer(cfdCanvas, solver);
  const topRenderer = new TopRenderer(topCfdCanvas, topSolver);
  const recipeChart = new Charts.RecipeTempChartRenderer(profileCanvas, solver);
  const profileChart = new Charts.ProfileChartRenderer(profileCanvas, solver);
  const transientChart = new Charts.TransientChartRenderer(profileCanvas, solver);

  // App state — 統一真實物理時間軸（預設 1× 實時，可切換 1× / 2× / 5×）
  let isRunning = true;
  let timeScale = 1; // 統一物理時間倍率：1 (實時) | 2 | 5
  let activePresetId = defaultPreset.id;
  let activeRecipeSpec = C.getRecipeSpec(activePresetId, solver.params);
  let bottomChartMode = 'recipe'; // recipe | heatflux | velocity | temp | o2 | transient
  let perspectiveMode = 'split'; // split | side | top
  let spikeActive = false;
  let spikeElapsed = 0;
  let spikeLastTargetC = defaultPreset.waferTempC;
  let purgeTestActive = false;
  let purgeHit5ppmTime = null;

  // DOM References
  const el = {
    chamberSelect: document.getElementById('chamberSelect'),
    mwbcToggle: document.getElementById('mwbcToggle'),
    mwbcInfoLine: document.getElementById('mwbcInfoLine'),
    chamberDesc: document.getElementById('chamberDesc'),
    platformBadge: document.getElementById('platformBadge'),
    patentCountBadge: document.getElementById('patentCountBadge'),
    presetGrid: document.getElementById('presetGrid'),
    presetNote: document.getElementById('presetNote'),
    gasSelect: document.getElementById('gasSelect'),

    pressureSectionTitle: document.getElementById('pressureSectionTitle'),
    pressureSlider: document.getElementById('pressureSlider'),
    pressureInput: document.getElementById('pressureInput'),
    pressureChips: document.getElementById('pressureChips'),
    pcvLabelText: document.getElementById('pcvLabelText'),
    pcvPctText: document.getElementById('pcvPctText'),
    pcvBar: document.getElementById('pcvBar'),
    pumpWarnBadge: document.getElementById('pumpWarnBadge'),

    carrierSlider: document.getElementById('carrierSlider'),
    carrierInput: document.getElementById('carrierInput'),
    carrierChips: document.getElementById('carrierChips'),

    o2Slider: document.getElementById('o2Slider'),
    o2Input: document.getElementById('o2Input'),
    o2Chips: document.getElementById('o2Chips'),

    lowerPurgeSlider: document.getElementById('lowerPurgeSlider'),
    lowerPurgeInput: document.getElementById('lowerPurgeInput'),
    lowerPurgeChips: document.getElementById('lowerPurgeChips'),

    heQuenchGroup: document.getElementById('heQuenchGroup'),
    heQuenchSlider: document.getElementById('heQuenchSlider'),
    heQuenchVal: document.getElementById('heQuenchVal'),
    heQuenchChips: document.getElementById('heQuenchChips'),

    waferTempLabel: document.getElementById('waferTempLabel'),
    waferTempSlider: document.getElementById('waferTempSlider'),
    waferTempInput: document.getElementById('waferTempInput'),
    windowTempLabel: document.getElementById('windowTempLabel'),
    windowTempSlider: document.getElementById('windowTempSlider'),
    windowTempInput: document.getElementById('windowTempInput'),
    rpmSlider: document.getElementById('rpmSlider'),
    rpmInput: document.getElementById('rpmInput'),

    thermalModeBadge: document.getElementById('thermalModeBadge'),
    thermalModeToggle: document.getElementById('thermalModeToggle'),
    waferEpsSlider: document.getElementById('waferEpsSlider'),
    waferEpsVal: document.getElementById('waferEpsVal'),
    pyroEpsSlider: document.getElementById('pyroEpsSlider'),
    pyroEpsVal: document.getElementById('pyroEpsVal'),
    btnSyncPyroEps: document.getElementById('btnSyncPyroEps'),
    reflSlider: document.getElementById('reflSlider'),
    reflVal: document.getElementById('reflVal'),
    thermalCavityInfo: document.getElementById('thermalCavityInfo'),
    thermalDeltaTVal: document.getElementById('thermalDeltaTVal'),
    slipRiskBadge: document.getElementById('slipRiskBadge'),
    thermalMeanRingText: document.getElementById('thermalMeanRingText'),
    pyroZoneStrip: document.getElementById('pyroZoneStrip'),

    btnPlayPause: document.getElementById('btnPlayPause'),
    btnStep: document.getElementById('btnStep'),
    btnReset: document.getElementById('btnReset'),
    timeScaleGroup: document.getElementById('timeScaleGroup'),
    recipeTimeScaleGroup: document.getElementById('recipeTimeScaleGroup'),
    btnExportPng: document.getElementById('btnExportPng'),
    btnExportCsv: document.getElementById('btnExportCsv'),
    btnPurgeTest: document.getElementById('btnPurgeTest'),
    btnSpikeRun: document.getElementById('btnSpikeRun'),
    experimentStatus: document.getElementById('experimentStatus'),

    simTimeDisplay: document.getElementById('simTimeDisplay'),
    perspectiveTabs: document.getElementById('perspectiveTabs'),
    cfdSplitPanes: document.getElementById('cfdSplitPanes'),
    viewModeTabs: document.getElementById('viewModeTabs'),
    chkParticles: document.getElementById('chkParticles'),
    chkVectors: document.getElementById('chkVectors'),
    chkStreamlines: document.getElementById('chkStreamlines'),
    chkIsotherms: document.getElementById('chkIsotherms'),
    chkAnnotations: document.getElementById('chkAnnotations'),
    bottomLeftTitle: document.getElementById('bottomLeftTitle'),
    bottomChartModeSelect: document.getElementById('bottomChartModeSelect'),
    btnRunRecipe: document.getElementById('btnRunRecipe'),
    recipeSpecPatentLink: document.getElementById('recipeSpecPatentLink'),
    rsTitle: document.getElementById('rsTitle'),
    rsCategory: document.getElementById('rsCategory'),
    rsPeak: document.getElementById('rsPeak'),
    rsRamp: document.getElementById('rsRamp'),
    rsAmbient: document.getElementById('rsAmbient'),
    rsTarget: document.getElementById('rsTarget'),
    rsObjective: document.getElementById('rsObjective'),
    rsRationale: document.getElementById('rsRationale'),

    cbLabel: document.getElementById('cbLabel'),
    cbMin: document.getElementById('cbMin'),
    cbMid: document.getElementById('cbMid'),
    cbMax: document.getElementById('cbMax'),
    cbGradient: document.getElementById('cbGradient'),

    kpiRegime: document.getElementById('kpiRegime'),
    kpiDimless: document.getElementById('kpiDimless'),
    kpiVel: document.getElementById('kpiVel'),
    kpiDeltaP: document.getElementById('kpiDeltaP'),
    kpiTau: document.getElementById('kpiTau'),
    kpiPurgeEst: document.getElementById('kpiPurgeEst'),
    kpiNu: document.getElementById('kpiNu'),
    kpiHeatFlux: document.getElementById('kpiHeatFlux'),
    kpiPump: document.getElementById('kpiPump'),
    kpiPcvSub: document.getElementById('kpiPcvSub'),
    kpiLowerDp: document.getElementById('kpiLowerDp'),
    kpiBackstream: document.getElementById('kpiBackstream'),
    kpiGasProp: document.getElementById('kpiGasProp'),
    kpiKn: document.getElementById('kpiKn')
  };

  // Populate Chamber dropdown
  for (const ch of Object.values(C.CHAMBERS)) {
    const opt = document.createElement('option');
    opt.value = ch.id;
    opt.textContent = ch.name;
    el.chamberSelect.appendChild(opt);
  }

  // Populate Gas dropdown
  for (const g of Object.values(C.GASES)) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    el.gasSelect.appendChild(opt);
  }

  // Build 7-Point Pyrometer & Lamp Power Strip DOM cells (P1..P7) once
  const pyroZoneEls = [];
  if (el.pyroZoneStrip) {
    el.pyroZoneStrip.textContent = '';
    for (let k = 0; k < 7; k++) {
      const cell = document.createElement('div');
      cell.className = 'pyro-zone-cell';
      const head = document.createElement('div');
      head.className = 'pz-head';
      const idSpan = document.createElement('span');
      idSpan.className = 'pz-id mono';
      idSpan.textContent = `P${k + 1}`;
      const tempSpan = document.createElement('span');
      tempSpan.className = 'pz-temp mono';
      tempSpan.textContent = '--°';
      head.appendChild(idSpan);
      head.appendChild(tempSpan);

      const barTrack = document.createElement('div');
      barTrack.className = 'pz-bar-track';
      const barFill = document.createElement('div');
      barFill.className = 'pz-bar-fill';
      barFill.style.width = '0%';
      barTrack.appendChild(barFill);

      const foot = document.createElement('div');
      foot.className = 'pz-foot mono';
      const pwrSpan = document.createElement('span');
      pwrSpan.className = 'pz-pwr';
      pwrSpan.textContent = '0%';
      const trueSpan = document.createElement('span');
      trueSpan.className = 'pz-true';
      trueSpan.textContent = '';
      foot.appendChild(pwrSpan);
      foot.appendChild(trueSpan);

      cell.appendChild(head);
      cell.appendChild(barTrack);
      cell.appendChild(foot);
      el.pyroZoneStrip.appendChild(cell);
      pyroZoneEls.push({ cell, tempSpan, barFill, pwrSpan, trueSpan });
    }
  }

  // Populate Verified AMAT Patent Presets Grid dynamically for active chamber (Vulcan 常壓 vs Radiance 真空)
  let renderedPresetChamberId = null;
  function renderPresetGridForChamber(chamberId) {
    const normChamberId = C.normalizeChamberId(chamberId);
    if (renderedPresetChamberId === normChamberId) return;
    renderedPresetChamberId = normChamberId;
    el.presetGrid.textContent = '';
    const ch = C.getChamber(normChamberId);
    const matched = Object.values(C.PRESETS).filter((pr) => C.normalizeChamberId(pr.chamberId) === normChamberId);
    if (el.patentCountBadge) {
      el.patentCountBadge.textContent = ch.isAtmospheric
        ? `常壓 · ${matched.length} Patents`
        : `真空 · ${matched.length} Patents`;
    }
    for (const preset of matched) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.dataset.preset = preset.id;
      btn.title = `${preset.patentId} (${preset.year}) — ${preset.patentTitle}`;

      const head = document.createElement('span');
      head.className = 'p-head';
      const tagSpan = document.createElement('span');
      tagSpan.className = 'p-tag';
      tagSpan.textContent = preset.tag;
      const yearSpan = document.createElement('span');
      yearSpan.className = 'p-year';
      yearSpan.textContent = String(preset.year);
      head.appendChild(tagSpan);
      head.appendChild(yearSpan);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'p-name';
      nameSpan.textContent = preset.name;

      btn.appendChild(head);
      btn.appendChild(nameSpan);
      btn.addEventListener('click', () => applyPreset(preset.id));
      el.presetGrid.appendChild(btn);
    }
  }

  let renderedPressureMode = null;
  function renderPressureControlsForChamber(ch) {
    const mode = ch.isAtmospheric ? 'atm' : 'vac';
    if (renderedPressureMode === mode) return;
    renderedPressureMode = mode;

    el.pressureInput.min = ch.minPressureTorr || (ch.isAtmospheric ? 700 : 1);
    el.pressureInput.max = ch.maxPressureTorr || (ch.isAtmospheric ? 800 : 900);
    if (el.pressureSectionTitle) {
      el.pressureSectionTitle.textContent = ch.isAtmospheric
        ? '3. 腔體壓力 · ATM Pressure (~760T)'
        : '3. 腔體壓力 · Pressure (PCV 84)';
    }
    if (el.pcvLabelText) {
      el.pcvLabelText.textContent = ch.isAtmospheric
        ? '排氣節流閥 (Atm Exhaust)'
        : 'PCV 84 蝶閥開度';
    }
    const chipSpecs = ch.isAtmospheric
      ? [[740, '740'], [750, '750'], [760, '760 atm'], [770, '770'], [775, '775']]
      : [[5, '5'], [10, '10'], [50, '50'], [100, '100'], [300, '300'], [760, '760 atm']];
    el.pressureChips.textContent = '';
    for (const [val, txt] of chipSpecs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.val = String(val);
      b.textContent = txt;
      el.pressureChips.appendChild(b);
    }
  }

  function syncControlsFromSolver() {
    const p = solver.params;
    const ch = solver.getChamber();

    renderPresetGridForChamber(p.chamberId);
    renderPressureControlsForChamber(ch);

    el.chamberSelect.value = p.chamberId;
    el.chamberDesc.textContent = ch.description;
    el.platformBadge.textContent = ch.isAtmospheric ? `${ch.platform} 常壓` : `${ch.platform} 真空`;

    const hasMwbc = p.mwbcKit !== false;
    if (el.mwbcToggle) {
      el.mwbcToggle.querySelectorAll('.chip').forEach((b) => {
        b.classList.toggle('active', (b.dataset.val === 'on') === hasMwbc);
      });
    }
    if (el.mwbcInfoLine) {
      const covT = Math.round(Math.min(400, p.windowTempC + 0.17 * Math.max(0, p.waferTempC - p.windowTempC)));
      el.mwbcInfoLine.classList.toggle('off', !hasMwbc);
      el.mwbcInfoLine.textContent = hasMwbc
        ? `透明石英反射防護蓋板 (支撐間隙 ~1.3mm · 面溫 ~${covT}°C)`
        : '標準金屬反射板（未安裝透明石英防護蓋板）';
    }

    el.gasSelect.value = p.gasId;

    el.pressureInput.value = p.pressureTorr;
    el.pressureSlider.value = pressureToSlider(p.pressureTorr, ch);
    updateChipActive(el.pressureChips, p.pressureTorr);

    el.carrierInput.value = p.carrierFlowSlm;
    el.carrierSlider.value = p.carrierFlowSlm;
    updateChipActive(el.carrierChips, p.carrierFlowSlm);

    el.o2Input.value = p.o2SetPpm;
    el.o2Slider.value = o2ToSlider(p.o2SetPpm);
    updateChipActive(el.o2Chips, p.o2SetPpm);

    if (el.lowerPurgeSlider && el.lowerPurgeInput) {
      const lpVal = Number.isFinite(Number(p.lowerPurgeSlm)) ? Number(p.lowerPurgeSlm) : (ch.defaultLowerPurgeSlm || 2.0);
      el.lowerPurgeInput.value = lpVal.toFixed(1);
      el.lowerPurgeSlider.value = lpVal;
      if (el.lowerPurgeChips) updateChipActive(el.lowerPurgeChips, lpVal);
    }

    if (el.heQuenchGroup) {
      const isVulcan = ch.heatingSide === 'bottom';
      el.heQuenchGroup.classList.toggle('hidden', !isVulcan);
      const heVal = isVulcan ? Math.round(p.heQuenchSccm || 0) : 0;
      el.heQuenchSlider.value = heVal;
      el.heQuenchVal.textContent = heVal > 0 ? `${heVal} sccm (急冷中)` : '0 sccm (待機)';
      updateChipActive(el.heQuenchChips, heVal);
    }

    el.waferTempInput.value = Math.round(p.waferTempC);
    el.waferTempSlider.value = Math.round(p.waferTempC);

    el.windowTempInput.value = p.windowTempC;
    el.windowTempSlider.value = p.windowTempC;
    if (el.windowTempLabel) {
      el.windowTempLabel.textContent = ch.heatingSide === 'bottom'
        ? '上冷卻反射板溫度 Lid'
        : '水冷石英窗溫度 Window';
    }

    el.rpmSlider.max = ch.maxRpm;
    el.rpmInput.max = ch.maxRpm;
    el.rpmInput.value = p.rpm;
    el.rpmSlider.value = p.rpm;

    if (thermalModel) {
      const isPid = thermalModel.controlMode === 'pid';
      if (el.thermalModeToggle) {
        el.thermalModeToggle.querySelectorAll('.chip').forEach((b) => {
          b.classList.toggle('active', b.dataset.val === thermalModel.controlMode);
        });
      }
      if (el.thermalModeBadge) {
        el.thermalModeBadge.textContent = isPid ? 'PID 閉迴路' : '固定晶圓 T';
      }
      if (el.waferTempLabel) {
        el.waferTempLabel.textContent = isPid ? '目標晶圓溫度 Target T' : '晶圓溫度 Wafer Temp';
      }
      if (el.waferEpsSlider) el.waferEpsSlider.value = thermalModel.waferEmissivity.toFixed(2);
      if (el.waferEpsVal) el.waferEpsVal.textContent = thermalModel.waferEmissivity.toFixed(2);
      if (el.pyroEpsSlider) el.pyroEpsSlider.value = thermalModel.pyroEmissivitySetting.toFixed(2);
      if (el.pyroEpsVal) el.pyroEpsVal.textContent = thermalModel.pyroEmissivitySetting.toFixed(2);
      if (el.reflSlider) el.reflSlider.value = thermalModel.reflectorReflectivity.toFixed(2);
      if (el.reflVal) el.reflVal.textContent = thermalModel.reflectorReflectivity.toFixed(2);
    }

    el.presetGrid.querySelectorAll('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === activePresetId);
    });
    const presetObj = C.PRESETS[activePresetId];
    el.presetNote.textContent = '';
    if (presetObj) {
      const metaRow = document.createElement('div');
      metaRow.className = 'patent-meta-row';
      const idSpan = document.createElement('span');
      idSpan.className = 'patent-meta-id';
      idSpan.textContent = `${presetObj.patentId} (AMAT · ${presetObj.year})`;
      const link = document.createElement('a');
      link.className = 'patent-link';
      link.href = presetObj.patentUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '專利原文 ↗';
      metaRow.appendChild(idSpan);
      metaRow.appendChild(link);

      const titleDiv = document.createElement('div');
      titleDiv.className = 'patent-meta-title';
      titleDiv.textContent = presetObj.patentTitle;

      const descDiv = document.createElement('div');
      descDiv.className = 'patent-meta-desc';
      descDiv.textContent = presetObj.note;

      el.presetNote.appendChild(metaRow);
      el.presetNote.appendChild(titleDiv);
      el.presetNote.appendChild(descDiv);
    } else {
      const descDiv = document.createElement('div');
      descDiv.className = 'patent-meta-desc';
      descDiv.textContent = '自訂製程參數：調整壓力（Torr）與流量（SLM）可同時觀察剖面熱浮力與上視旋轉流場變化。';
      el.presetNote.appendChild(descDiv);
    }

    updateRecipeSpecPanel();
  }

  function updateRecipeSpecPanel() {
    activeRecipeSpec = C.getRecipeSpec(activePresetId, solver.params);
    recipeChart.recipe = activeRecipeSpec;
    if (!el.rsTitle) return;
    el.rsTitle.textContent = activeRecipeSpec.title;
    el.rsCategory.textContent = activeRecipeSpec.category;
    el.rsPeak.textContent = activeRecipeSpec.peakSpec;
    el.rsRamp.textContent = activeRecipeSpec.rampSpec;
    el.rsAmbient.textContent = activeRecipeSpec.ambientSpec;
    el.rsTarget.textContent = activeRecipeSpec.targetMetric;
    el.rsObjective.textContent = activeRecipeSpec.objective;
    el.rsRationale.textContent = activeRecipeSpec.flowRationale;

    if (el.btnSpikeRun) {
      el.btnSpikeRun.textContent = activeRecipeSpec.isCustom
        ? '執行自訂配方溫度曲線'
        : `執行 ${activeRecipeSpec.patentId} 溫度曲線`;
    }
    if (el.recipeSpecPatentLink) {
      if (activeRecipeSpec.patentUrl) {
        el.recipeSpecPatentLink.textContent = `${activeRecipeSpec.patentId} (${activeRecipeSpec.year}) ↗`;
        el.recipeSpecPatentLink.href = activeRecipeSpec.patentUrl;
        el.recipeSpecPatentLink.style.display = 'inline-block';
      } else {
        el.recipeSpecPatentLink.style.display = 'none';
      }
    }
  }

  function updateChipActive(container, val) {
    container.querySelectorAll('.chip').forEach((chip) => {
      const cv = parseFloat(chip.dataset.val);
      chip.classList.toggle('active', Math.abs(cv - val) < 1e-3);
    });
  }

  /**
   * Advance topSolver by exact physical increment targetDt so Top-Down and Side solvers stay locked on one clock.
   */
  function stepTopSolverExact(targetDt) {
    let rem = targetDt;
    for (let s = 0; s < 4 && rem > 1e-6; s++) {
      const tBefore = topSolver.simTime;
      topSolver.step(rem);
      const advanced = Math.max(1e-6, topSolver.simTime - tBefore);
      rem -= advanced;
    }
  }

  /**
   * Advance one unified physical substep (CFD + Thermal Model + O2 + Top-Down + Recipe) by the EXACT same dt.
   */
  function stepSingleUnified(maxDt) {
    solver.step(maxDt);
    const dt = solver.lastDt;
    if (thermalModel && thermalModel.controlMode === 'pid' && typeof solver.metrics.waferMeanTempC === 'number') {
      topSolver.params.waferTempC = solver.metrics.waferMeanTempC;
    } else {
      topSolver.params.waferTempC = solver.params.waferTempC;
    }
    stepTopSolverExact(dt);
    if (spikeActive) {
      advanceRecipeByPhysDt(dt);
    }
    return dt;
  }

  function stepBoth(nSteps) {
    let dtSum = 0;
    for (let i = 0; i < nSteps; i++) {
      dtSum += stepSingleUnified(0.04);
    }
    return dtSum;
  }

  /**
   * Advance the unified physical timeline by up to targetPhysDt (= wallDt * timeScale),
   * bounded by a smooth per-frame CPU budget so all subsystems share the exact same physical clock.
   */
  function advanceUnifiedTime(targetPhysDt) {
    const frameStart = performance.now();
    const maxSubsteps = Math.max(2, Math.min(20, Math.round(timeScale * 4)));
    const budgetMs = 26;
    let remaining = Math.max(0, targetPhysDt);
    let advanced = 0;
    let steps = 0;

    while (remaining > 1e-4 && steps < maxSubsteps) {
      if (steps > 0 && (performance.now() - frameStart) >= budgetMs) break;
      const dt = stepSingleUnified(Math.min(0.04, remaining));
      advanced += dt;
      remaining -= dt;
      steps++;
    }
    return advanced;
  }

  function applyPreset(presetId) {
    const preset = C.PRESETS[presetId];
    if (!preset) return;
    activePresetId = presetId;
    spikeActive = false;
    purgeTestActive = false;
    recipeChart.playbackTime = -1;
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    el.experimentStatus.textContent = '';

    const chPreset = C.getChamber(preset.chamberId);
    const patch = {
      chamberId: chPreset.id,
      gasId: preset.gasId,
      pressureTorr: preset.pressureTorr,
      carrierFlowSlm: preset.carrierFlowSlm,
      lowerPurgeSlm: preset.lowerPurgeSlm !== undefined ? preset.lowerPurgeSlm : (chPreset.defaultLowerPurgeSlm !== undefined ? chPreset.defaultLowerPurgeSlm : 2.0),
      heQuenchSccm: 0,
      o2SetPpm: preset.o2SetPpm,
      waferTempC: preset.waferTempC,
      windowTempC: preset.windowTempC,
      rpm: preset.rpm,
      exhaustArcDeg: chPreset.exhaustArcDeg || 16,
      slitValveType: chPreset.slitValveType || 'vulcan_lmotion'
    };
    solver.setParams(patch);
    topSolver.setParams(patch);
    if (thermalModel) {
      thermalModel.setChamberConfig({
        chamberId: chPreset.id,
        heatingSide: chPreset.heatingSide,
        waferDiaMm: chPreset.waferDiaMm
      });
      thermalModel.setEnvTemp(preset.windowTempC);
      thermalModel.reset(preset.waferTempC, preset.waferTempC);
    }
    solver.resetFields();
    topSolver.resetFields();
    stepBoth(28);
    renderer.initParticles(420);
    topRenderer.initParticles(320);
    syncControlsFromSolver();
    updateTelemetry();
  }

  function setCustomParam(patch) {
    activePresetId = null;
    solver.setParams(patch);
    topSolver.setParams(patch);
    syncControlsFromSolver();
  }

  // Event Listeners — Chamber & Gas (switching chamber automatically loads its authentic default patent & pressure class!)
  el.chamberSelect.addEventListener('change', () => {
    const ch = C.getChamber(el.chamberSelect.value);
    if (ch && ch.defaultPresetId && C.PRESETS[ch.defaultPresetId]) {
      applyPreset(ch.defaultPresetId);
      return;
    }
    setCustomParam({
      chamberId: ch.id,
      pressureTorr: ch ? (ch.defaultPressureTorr || 760) : 760,
      heQuenchSccm: 0,
      exhaustArcDeg: ch ? ch.exhaustArcDeg : 16,
      slitValveType: ch ? (ch.slitValveType || 'vulcan_lmotion') : 'vulcan_lmotion',
      slitValveDoorFace: 'flat'
    });
    stepBoth(22);
    renderer.initParticles(420);
    topRenderer.initParticles(320);
  });

  el.gasSelect.addEventListener('change', () => {
    setCustomParam({ gasId: el.gasSelect.value });
  });

  // Event Listener — AMAT MWBC Improvement Kit (US9449858B2 Transparent Quartz Reflector Cover)
  if (el.mwbcToggle) {
    el.mwbcToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip')) return;
      const enableMwbc = e.target.dataset.val === 'on';
      if ((solver.params.mwbcKit !== false) === enableMwbc) return;
      solver.setParams({ mwbcKit: enableMwbc });
      topSolver.setParams({ mwbcKit: enableMwbc });
      stepBoth(12);
      syncControlsFromSolver();
      updateTelemetry();
    });
  }

  // Event Listeners — Pressure (chamber-aware atmospheric 700–800 Torr on Vulcan vs 1–900 Torr on Radiance)
  el.pressureSlider.addEventListener('input', () => {
    setCustomParam({ pressureTorr: sliderToPressure(parseFloat(el.pressureSlider.value), solver.getChamber()) });
  });
  el.pressureInput.addEventListener('change', () => {
    const ch = solver.getChamber();
    const pMin = ch.minPressureTorr || 1;
    const pMax = ch.maxPressureTorr || 900;
    const pVal = Math.max(pMin, Math.min(pMax, parseFloat(el.pressureInput.value) || (ch.defaultPressureTorr || 760)));
    setCustomParam({ pressureTorr: pVal });
  });
  el.pressureChips.addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      setCustomParam({ pressureTorr: parseFloat(e.target.dataset.val) });
    }
  });

  // Event Listeners — Carrier Flow (MFC 81)
  el.carrierSlider.addEventListener('input', () => {
    setCustomParam({ carrierFlowSlm: parseFloat(el.carrierSlider.value) });
  });
  el.carrierInput.addEventListener('change', () => {
    const v = Math.max(0.5, Math.min(100, parseFloat(el.carrierInput.value) || 10));
    setCustomParam({ carrierFlowSlm: v });
  });
  el.carrierChips.addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      setCustomParam({ carrierFlowSlm: parseFloat(e.target.dataset.val) });
    }
  });

  // Event Listeners — O2 Setpoint (MFC 80)
  el.o2Slider.addEventListener('input', () => {
    setCustomParam({ o2SetPpm: sliderToO2(parseFloat(el.o2Slider.value)) });
  });
  el.o2Input.addEventListener('change', () => {
    const v = Math.max(0, Math.min(50000, parseFloat(el.o2Input.value) || 0));
    setCustomParam({ o2SetPpm: v });
  });
  el.o2Chips.addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      setCustomParam({ o2SetPpm: parseFloat(e.target.dataset.val) });
    }
  });

  // Event Listeners — Lower-Cavity Inert Gas Purge (0–20 SLM, 工程可調參數)
  function setLowerPurge(val) {
    const v = Math.max(0, Math.min(20, Math.round((parseFloat(val) || 0) * 2) / 2));
    solver.setParams({ lowerPurgeSlm: v });
    topSolver.setParams({ lowerPurgeSlm: v });
    syncControlsFromSolver();
  }
  if (el.lowerPurgeSlider) {
    el.lowerPurgeSlider.addEventListener('input', () => setLowerPurge(el.lowerPurgeSlider.value));
  }
  if (el.lowerPurgeInput) {
    el.lowerPurgeInput.addEventListener('change', () => setLowerPurge(el.lowerPurgeInput.value));
  }
  if (el.lowerPurgeChips) {
    el.lowerPurgeChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) setLowerPurge(e.target.dataset.val);
    });
  }

  // Event Listeners — Vulcan Upper Reflector 2-Hole Micro-He Quench (sccm)
  function setHeQuench(val) {
    const v = Math.max(0, Math.min(500, Math.round(parseFloat(val) || 0)));
    solver.setParams({ heQuenchSccm: v });
    topSolver.setParams({ heQuenchSccm: v });
    syncControlsFromSolver();
  }
  if (el.heQuenchSlider) {
    el.heQuenchSlider.addEventListener('input', () => setHeQuench(el.heQuenchSlider.value));
  }
  if (el.heQuenchChips) {
    el.heQuenchChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) setHeQuench(e.target.dataset.val);
    });
  }

  // Event Listeners — Thermal & RPM
  el.waferTempSlider.addEventListener('input', () => {
    spikeActive = false;
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    setCustomParam({ waferTempC: parseFloat(el.waferTempSlider.value) });
  });
  el.waferTempInput.addEventListener('change', () => {
    spikeActive = false;
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    const v = Math.max(200, Math.min(1350, parseFloat(el.waferTempInput.value) || 1050));
    setCustomParam({ waferTempC: v });
  });

  // Event Listeners — Thermal Radiation, Pyrometry & PID Controls
  if (el.thermalModeToggle && thermalModel) {
    el.thermalModeToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip')) return;
      const mode = e.target.dataset.val === 'fixed' ? 'fixed' : 'pid';
      if (thermalModel.controlMode === mode) return;
      thermalModel.setControlMode(mode);
      solver.thermalState = thermalModel.getState();
      solver.waferTempProfileC = solver.thermalState.T_trueC.slice();
      solver.applyScalarBC();
      solver.computeDerivedAndMetrics();
      if (mode === 'fixed') {
        topSolver.params.waferTempC = solver.params.waferTempC;
      }
      syncControlsFromSolver();
      updateTelemetry();
    });
  }

  if (el.waferEpsSlider && thermalModel) {
    el.waferEpsSlider.addEventListener('input', () => {
      const v = parseFloat(el.waferEpsSlider.value);
      thermalModel.setOpticalParams({ waferEmissivity: v });
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
      if (el.waferEpsVal) el.waferEpsVal.textContent = v.toFixed(2);
      updateTelemetry();
    });
  }

  if (el.pyroEpsSlider && thermalModel) {
    el.pyroEpsSlider.addEventListener('input', () => {
      const v = parseFloat(el.pyroEpsSlider.value);
      thermalModel.setOpticalParams({ pyroEmissivitySetting: v });
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
      if (el.pyroEpsVal) el.pyroEpsVal.textContent = v.toFixed(2);
      updateTelemetry();
    });
  }

  if (el.btnSyncPyroEps && thermalModel) {
    el.btnSyncPyroEps.addEventListener('click', () => {
      const v = thermalModel.waferEmissivity;
      thermalModel.setOpticalParams({ pyroEmissivitySetting: v });
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
      if (el.pyroEpsSlider) el.pyroEpsSlider.value = v.toFixed(2);
      if (el.pyroEpsVal) el.pyroEpsVal.textContent = v.toFixed(2);
      updateTelemetry();
    });
  }

  if (el.reflSlider && thermalModel) {
    el.reflSlider.addEventListener('input', () => {
      const v = parseFloat(el.reflSlider.value);
      thermalModel.setOpticalParams({ reflectorReflectivity: v });
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
      if (el.reflVal) el.reflVal.textContent = v.toFixed(2);
      updateTelemetry();
    });
  }

  el.windowTempSlider.addEventListener('input', () => {
    setCustomParam({ windowTempC: parseFloat(el.windowTempSlider.value) });
  });
  el.windowTempInput.addEventListener('change', () => {
    const v = Math.max(30, Math.min(150, parseFloat(el.windowTempInput.value) || 60));
    setCustomParam({ windowTempC: v });
  });

  el.rpmSlider.addEventListener('input', () => {
    setCustomParam({ rpm: parseFloat(el.rpmSlider.value) });
  });
  el.rpmInput.addEventListener('change', () => {
    const ch = solver.getChamber();
    const v = Math.max(0, Math.min(ch.maxRpm, parseFloat(el.rpmInput.value) || 0));
    setCustomParam({ rpm: v });
  });

  // Playback Controls
  el.btnPlayPause.addEventListener('click', () => {
    isRunning = !isRunning;
    el.btnPlayPause.textContent = isRunning ? '暫停' : '執行';
  });

  el.btnStep.addEventListener('click', () => {
    isRunning = false;
    el.btnPlayPause.textContent = '執行';
    const dt = stepSingleUnified(0.04);
    renderer.updateParticles(0.025, dt);
    topRenderer.updateParticles(0.025, dt);
    renderAll();
  });

  el.btnReset.addEventListener('click', () => {
    spikeActive = false;
    purgeTestActive = false;
    recipeChart.playbackTime = -1;
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    el.experimentStatus.textContent = '';
    if (thermalModel) {
      thermalModel.reset(solver.params.waferTempC, solver.params.waferTempC);
    }
    solver.resetFields();
    topSolver.resetFields();
    stepBoth(20);
    renderer.initParticles(420);
    topRenderer.initParticles(320);
    renderAll();
  });

  // 統一物理時間軸倍率切換（1× 實時、2×、5×），同步於頂部工具列與 Recipe 控制列
  function setTimeScale(scale) {
    const allowed = [1, 2, 5];
    const parsed = Number(scale);
    timeScale = allowed.includes(parsed) ? parsed : 1;
    const syncButtons = (container) => {
      if (!container) return;
      container.querySelectorAll('[data-scale]').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.scale) === timeScale);
      });
    };
    syncButtons(el.timeScaleGroup);
    syncButtons(el.recipeTimeScaleGroup);
  }

  if (el.timeScaleGroup) {
    el.timeScaleGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-scale]');
      if (btn) setTimeScale(btn.dataset.scale);
    });
  }
  if (el.recipeTimeScaleGroup) {
    el.recipeTimeScaleGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-scale]');
      if (btn) setTimeScale(btn.dataset.scale);
    });
  }

  // Perspective Switcher (Split / Side / Top)
  function setPerspective(mode) {
    perspectiveMode = mode;
    el.cfdSplitPanes.className = `cfd-split-panes mode-${mode}`;
    el.perspectiveTabs.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.perspective === mode);
    });
    renderAll();
  }

  el.perspectiveTabs.addEventListener('click', (e) => {
    if (e.target.classList.contains('tab')) {
      setPerspective(e.target.dataset.perspective);
    }
  });

  // Field View Mode Tabs (Synchronized across Side + Top-Down!)
  function setViewMode(mode) {
    renderer.viewMode = mode;
    topRenderer.viewMode = mode;
    el.viewModeTabs.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.mode === mode);
    });
    el.cbGradient.style.background = CM.cssGradient(mode);
  }

  el.viewModeTabs.addEventListener('click', (e) => {
    if (e.target.classList.contains('tab')) {
      setViewMode(e.target.dataset.mode);
    }
  });

  // Overlay Checkboxes (Synchronized across Side + Top-Down!)
  el.chkParticles.addEventListener('change', () => {
    renderer.showParticles = el.chkParticles.checked;
    topRenderer.showParticles = el.chkParticles.checked;
  });
  el.chkVectors.addEventListener('change', () => {
    renderer.showVectors = el.chkVectors.checked;
    topRenderer.showVectors = el.chkVectors.checked;
  });
  if (el.chkStreamlines) {
    el.chkStreamlines.addEventListener('change', () => {
      renderer.showStreamlines = el.chkStreamlines.checked;
      topRenderer.showStreamlines = el.chkStreamlines.checked;
    });
  }
  el.chkIsotherms.addEventListener('change', () => {
    renderer.showIsotherms = el.chkIsotherms.checked;
    topRenderer.showIsotherms = el.chkIsotherms.checked;
  });
  el.chkAnnotations.addEventListener('change', () => {
    renderer.showAnnotations = el.chkAnnotations.checked;
    topRenderer.showAnnotations = el.chkAnnotations.checked;
  });
  if (el.bottomChartModeSelect) {
    el.bottomChartModeSelect.addEventListener('change', () => {
      bottomChartMode = el.bottomChartModeSelect.value;
      if (bottomChartMode === 'recipe') {
        el.bottomLeftTitle.textContent = 'Fig. 2  Recipe 溫度曲線 T(t)';
      } else if (bottomChartMode === 'transient') {
        el.bottomLeftTitle.textContent = 'Fig. 2  瞬態歷程：O₂ 吹掃 (log₁₀) 與晶圓溫度';
      } else if (bottomChartMode === 'wafer_temp') {
        profileChart.metric = 'wafer_temp';
        el.bottomLeftTitle.textContent = 'Fig. 2  晶圓徑向溫度 P1–P7 與 7 區燈管功率';
      } else {
        profileChart.metric = bottomChartMode;
        el.bottomLeftTitle.textContent = 'Fig. 2  晶圓徑向剖面 (−R → +R)';
      }
      if (el.btnRunRecipe) {
        el.btnRunRecipe.style.display = bottomChartMode === 'recipe' ? 'inline-block' : 'none';
      }
    });
  }

  // Dynamic Experiment 1: O2 Purge Test (Synchronized across Side + Top-Down!)
  el.btnPurgeTest.addEventListener('click', () => {
    purgeTestActive = true;
    purgeHit5ppmTime = null;
    solver.triggerO2PurgeTest(20000);
    topSolver.triggerO2PurgeTest(20000);
    syncControlsFromSolver();
    setViewMode('o2');
    isRunning = true;
    el.btnPlayPause.textContent = '暫停';
    el.experimentStatus.textContent = `O₂ 吹掃測試進行中（${solver.params.pressureTorr} Torr / ${solver.params.carrierFlowSlm} SLM）：起始 20,000 ppm → 追蹤降至 < 5 ppm...`;
  });

  // Dynamic Experiment 2: Live Thermal Recipe Curve Execution (plays active AMAT recipe T(t)!)
  function toggleRecipePlayback() {
    spikeActive = !spikeActive;
    if (spikeActive) {
      spikeElapsed = 0;
      activeRecipeSpec = C.getRecipeSpec(activePresetId, solver.params);
      recipeChart.recipe = activeRecipeSpec;
      recipeChart.playbackTime = 0;
      const startSample = C.sampleRecipeTemp(activeRecipeSpec, 0);
      spikeLastTargetC = startSample.tempC;
      solver.params.waferTempC = startSample.tempC;
      topSolver.params.waferTempC = startSample.tempC;
      if (thermalModel) {
        thermalModel.reset(startSample.tempC, startSample.tempC);
        solver.thermalState = thermalModel.getState();
        solver.waferTempProfileC = solver.thermalState.T_trueC.slice();
        solver.applyScalarBC();
      }
      el.waferTempInput.value = Math.round(startSample.tempC);
      el.waferTempSlider.value = Math.round(startSample.tempC);
      el.btnSpikeRun.classList.add('running');
      if (el.btnRunRecipe) {
        el.btnRunRecipe.classList.add('running');
        el.btnRunRecipe.textContent = '停止執行';
      }
      isRunning = true;
      el.btnPlayPause.textContent = '暫停';
      setViewMode('temperature');
      el.experimentStatus.textContent = `正在執行 ${activeRecipeSpec.patentId} 溫度曲線...`;
    } else {
      recipeChart.playbackTime = -1;
      if (thermalModel) thermalModel.setSetpoint(solver.params.waferTempC, 0);
      el.btnSpikeRun.classList.remove('running');
      if (el.btnRunRecipe) {
        el.btnRunRecipe.classList.remove('running');
        el.btnRunRecipe.textContent = '執行曲線';
      }
      el.experimentStatus.textContent = '已停止 Recipe 溫控循環。';
      if ((solver.params.heQuenchSccm || 0) > 0) setHeQuench(0);
    }
  }

  el.btnSpikeRun.addEventListener('click', toggleRecipePlayback);
  if (el.btnRunRecipe) {
    el.btnRunRecipe.addEventListener('click', toggleRecipePlayback);
  }

  /**
   * 依統一物理時間增量 physDt 推進 Recipe 溫度曲線（無任何失真加速；與 CFD、熱模型、O₂ 吹掃共用同一時間軸）。
   */
  function advanceRecipeByPhysDt(physDt) {
    if (!spikeActive || physDt <= 0) return;
    const rec = activeRecipeSpec || C.getRecipeSpec(activePresetId, solver.params);
    spikeElapsed += physDt;
    recipeChart.playbackTime = spikeElapsed;

    const sample = C.sampleRecipeTemp(rec, spikeElapsed);
    const targetT = sample.tempC;
    const rampRate = (targetT - spikeLastTargetC) / Math.max(1e-4, physDt);
    spikeLastTargetC = targetT;

    solver.params.waferTempC = targetT;
    if (thermalModel) {
      thermalModel.setSetpoint(targetT, rampRate);
    }
    if (!thermalModel || thermalModel.controlMode !== 'pid') {
      topSolver.params.waferTempC = targetT;
    }
    el.waferTempInput.value = Math.round(targetT);
    el.waferTempSlider.value = Math.round(targetT);

    // Automatically fire Vulcan Upper Reflector 2-Hole Micro-He Quench right after Spike Peak!
    const targetHe = sample.heQuenchActive ? (sample.heQuenchSccm || 300) : 0;
    if (Math.abs((solver.params.heQuenchSccm || 0) - targetHe) > 0.5) {
      solver.setParams({ heQuenchSccm: targetHe });
      topSolver.setParams({ heQuenchSccm: targetHe });
      if (el.heQuenchSlider) {
        el.heQuenchSlider.value = targetHe;
        el.heQuenchVal.textContent = targetHe > 0 ? `${targetHe} sccm (急冷中)` : '0 sccm (待機)';
        updateChipActive(el.heQuenchChips, targetHe);
      }
    }

    if (sample.done) {
      spikeActive = false;
      recipeChart.playbackTime = -1;
      if (thermalModel) thermalModel.setSetpoint(targetT, 0);
      if ((solver.params.heQuenchSccm || 0) > 0) setHeQuench(0);
      el.btnSpikeRun.classList.remove('running');
      if (el.btnRunRecipe) {
        el.btnRunRecipe.classList.remove('running');
        el.btnRunRecipe.textContent = '執行曲線';
      }
      el.experimentStatus.textContent = `${rec.patentId} 溫度循環完成 (${rec.peakSpec})`;
    } else {
      const heTag = sample.heQuenchActive ? ` · 反射板 He ${targetHe} sccm (2孔)` : '';
      const actTag = (thermalModel && thermalModel.controlMode === 'pid' && solver.metrics.thermal)
        ? ` · 實溫 ${Math.round(solver.metrics.thermal.meanTempC)}°C`
        : '';
      el.experimentStatus.textContent = `${rec.patentId} · t=${spikeElapsed.toFixed(1)}s (${timeScale}×) · ${sample.phase}${heTag} (目標 ${Math.round(targetT)}°C${actTag})`;
    }
  }

  // Hover Probes on BOTH Side Cross-Section & Top-Down Canvases
  cfdCanvas.addEventListener('mousemove', (e) => {
    const rect = cfdCanvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const norm = renderer.canvasToNorm(cx, cy);
    renderer.hover = norm ? { fx: norm.fx, fy: norm.fy, canvasX: cx, canvasY: cy } : null;
  });
  cfdCanvas.addEventListener('mouseleave', () => {
    renderer.hover = null;
  });

  topCfdCanvas.addEventListener('mousemove', (e) => {
    const rect = topCfdCanvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const norm = topRenderer.canvasToNorm(px, py);
    topRenderer.hover = norm ? { fx: norm.fx, fz: norm.fz, canvasX: px, canvasY: py } : null;
  });
  topCfdCanvas.addEventListener('mouseleave', () => {
    topRenderer.hover = null;
  });

  // Export PNG Snapshot (Supports Split Composite, Side-Only, or Top-Only!)
  el.btnExportPng.addEventListener('click', () => {
    const p = solver.params;
    let dataUrl = '';
    if (perspectiveMode === 'side') {
      dataUrl = cfdCanvas.toDataURL('image/png');
    } else if (perspectiveMode === 'top') {
      dataUrl = topCfdCanvas.toDataURL('image/png');
    } else {
      const comp = document.createElement('canvas');
      comp.width = cfdCanvas.width + topCfdCanvas.width;
      comp.height = Math.max(cfdCanvas.height, topCfdCanvas.height);
      const cctx = comp.getContext('2d');
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, comp.width, comp.height);
      cctx.drawImage(cfdCanvas, 0, 0);
      cctx.drawImage(topCfdCanvas, cfdCanvas.width, 0);
      cctx.strokeStyle = '#cbd5e1';
      cctx.lineWidth = 2;
      cctx.beginPath();
      cctx.moveTo(cfdCanvas.width, 0);
      cctx.lineTo(cfdCanvas.width, comp.height);
      cctx.stroke();
      dataUrl = comp.toDataURL('image/png');
    }
    const link = document.createElement('a');
    link.download = `AMAT_${p.chamberId}_${perspectiveMode}_${p.pressureTorr}Torr_${p.carrierFlowSlm}SLM_${renderer.viewMode}.png`;
    link.href = dataUrl;
    link.click();
  });

  // Export Wafer Profile + Summary CSV
  el.btnExportCsv.addEventListener('click', () => {
    const p = solver.params;
    const m = solver.metrics;
    const rows = [
      '# AMAT Vantage Vulcan / Radiance RTP Chamber 2D CFD Export (Side x-y & Top-Down x-z)',
      `# Chamber,${solver.getChamber().shortName}`,
      `# Gas,${p.gasId},Pressure_Torr,${p.pressureTorr},Carrier_SLM,${p.carrierFlowSlm},LowerPurge_SLM,${(p.lowerPurgeSlm || 0).toFixed(1)},O2_Set_ppm,${p.o2SetPpm}`,
      `# WaferTemp_C,${p.waferTempC},WindowTemp_C,${p.windowTempC},RPM,${p.rpm},DeltaP_LowerUpper_Pa,${(m.deltaP_upperLowerPa || 0).toFixed(4)},Backstream_Status,${m.backstreamStatus || ''}`,
      `# Re,${m.Re.toFixed(2)},Gr,${m.Gr.toExponential(3)},Ra,${m.Ra.toExponential(3)},Ri,${m.Ri.toFixed(3)},WIWNU_pct,${m.wiwnuPct.toFixed(2)},TopView_T_NU_pct,${topSolver.metrics.waferTempNuPct.toFixed(2)}`,
      '',
      'Radius_mm,NearWafer_Velocity_m_s,BoundaryGas_Temp_C,Surface_O2_ppm,HeatFlux_Static_W_m2,HeatFlux_RotAvg_W_m2'
    ];
    for (const pt of m.profile || []) {
      rows.push([
        pt.rMm.toFixed(2),
        pt.vel.toFixed(4),
        pt.tempC.toFixed(2),
        pt.o2.toFixed(3),
        pt.qFlux.toFixed(1),
        (pt.qFluxEff || pt.qFlux).toFixed(1)
      ].join(','));
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `AMAT_RTP_${p.chamberId}_Profile_${p.pressureTorr}Torr_${p.carrierFlowSlm}SLM.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function formatVal(val, isLog) {
    if (isLog) {
      if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
      return val < 10 ? val.toFixed(1) : Math.round(val).toString();
    }
    const av = Math.abs(val);
    if (av >= 100) return Math.round(val).toString();
    if (av >= 10) return val.toFixed(1);
    return val.toFixed(2);
  }

  function updateTelemetry() {
    const m = solver.metrics;
    const p = solver.params;

    el.simTimeDisplay.textContent = `${solver.simTime.toFixed(2)} s`;

    // Regime card
    el.kpiRegime.textContent = m.regime;
    el.kpiRegime.className = `kpi-regime ${m.regimeLevel}`;
    const raStr = m.Ra >= 1000 ? m.Ra.toExponential(1).replace('+', '') : m.Ra.toFixed(0);
    const riStr = m.Ri >= 100 ? Math.round(m.Ri) : (m.Ri >= 10 ? m.Ri.toFixed(1) : m.Ri.toFixed(2));
    el.kpiDimless.textContent = `Re${m.Re.toFixed(0)} · Ra${raStr} · Ri${riStr}`;

    // Velocity & dP
    el.kpiVel.textContent = `${m.uBulk.toFixed(2)} m/s`;
    el.kpiDeltaP.textContent = `Max ${m.maxSpeed.toFixed(1)} · ΔP ${m.deltaPPa.toFixed(2)}Pa`;

    // Residence time & O2
    el.kpiTau.textContent = `${m.tauUpper.toFixed(2)} s`;
    const o2Str = m.o2MeanPpm < 10 ? m.o2MeanPpm.toFixed(1) : Math.round(m.o2MeanPpm);
    el.kpiPurgeEst.textContent = `<5ppm≈${m.estPurge5ppmSec.toFixed(1)}s · O₂ ${o2Str}`;

    // Uniformity
    el.kpiNu.textContent = `${m.wiwnuPct.toFixed(1)}%`;
    el.kpiHeatFlux.textContent = `${p.rpm > 0 ? '旋轉1σ' : '靜止1σ'} · ${(m.qMeanFlux / 1000).toFixed(1)}kW/m²`;

    // Pump / Atmospheric Exhaust & PCV (cooled manifold flow + equal-percentage butterfly angle)
    const pcvDeg = (m.pcvAngleDeg || m.pcvOpenPct * 0.9).toFixed(0);
    el.kpiPump.textContent = m.qTotalLps < 2 ? `${m.qTotalLps.toFixed(2)} L/s` : `${m.qTotalLps.toFixed(1)} L/s`;
    el.kpiPcvSub.textContent = `PCV ${m.pcvOpenPct.toFixed(0)}%(${pcvDeg}°) / ${m.maxPumpLps}L/s`;
    el.pcvPctText.textContent = `${m.pcvOpenPct.toFixed(0)}% (${pcvDeg}°)`;
    el.pcvBar.style.width = `${Math.min(100, m.pcvOpenPct).toFixed(1)}%`;
    el.pcvBar.classList.toggle('overload', !!m.pumpOverloaded);
    el.pumpWarnBadge.classList.toggle('hidden', !m.pumpOverloaded);

    // Lower-Cavity Purge Pressure Balance (deltaP_upperLowerPa = P_lower - P_upper) & Backstreaming Status
    if (el.kpiLowerDp && el.kpiBackstream) {
      const dpUL = Number.isFinite(m.deltaP_upperLowerPa) ? m.deltaP_upperLowerPa : 0;
      const dpSign = dpUL >= 0 ? '+' : '';
      const dpText = Math.abs(dpUL) >= 10 ? dpUL.toFixed(1) : dpUL.toFixed(2);
      const bsLevel = m.backstreamLevel || 'alert';
      el.kpiLowerDp.textContent = `${dpSign}${dpText} Pa`;
      el.kpiLowerDp.className = `kpi-value mono ${bsLevel}`;
      el.kpiBackstream.textContent = `${m.backstreamStatus || '可能倒灌'} · Purge ${(m.lowerPurgeSlm || 0).toFixed(1)}`;
      el.kpiBackstream.className = `kpi-sub mono ${bsLevel}`;
    }

    // Gas properties & Knudsen
    el.kpiGasProp.textContent = `${m.rho.toFixed(4)} kg/m³`;
    el.kpiKn.textContent = `ν ${(m.nu * 1e6).toFixed(0)} · Kn ${m.Kn.toExponential(1)}`;

    // 7-Point Pyrometer (P1–P7), Lamp Power & Slip Risk Strip
    const th = m.thermal || (thermalModel ? thermalModel.getState() : null);
    if (th) {
      if (el.thermalDeltaTVal) {
        el.thermalDeltaTVal.textContent = `${th.radialDeltaTC.toFixed(1)} °C`;
      }
      if (el.slipRiskBadge) {
        el.slipRiskBadge.textContent = th.slipRisk.label;
        el.slipRiskBadge.className = `slip-badge slip-${th.slipRisk.level}`;
      }
      if (el.thermalMeanRingText) {
        el.thermalMeanRingText.textContent = `均溫 ${Math.round(th.meanTempC)}°C · ${th.ringName} ${Math.round(th.ringTempC)}°C`;
      }
      if (el.thermalCavityInfo) {
        const meanOff = th.meanPyroTempC - th.meanTempC;
        const offSign = meanOff >= 0 ? '+' : '';
        const sideTxt = th.heatingSide === 'bottom' ? '背照加熱' : '正照加熱';
        el.thermalCavityInfo.textContent = `腔體 ε_cav ${th.effectiveCavityEmissivity.toFixed(2)} · 偏移 ${offSign}${meanOff.toFixed(1)}°C · ${sideTxt}`;
      }
      for (let k = 0; k < pyroZoneEls.length && k < th.zones.length; k++) {
        const z = th.zones[k];
        const ze = pyroZoneEls[k];
        ze.tempSpan.textContent = `${Math.round(z.tempPyroC)}°`;
        ze.barFill.style.width = `${Math.max(0, Math.min(100, z.lampPowerPct)).toFixed(0)}%`;
        ze.pwrSpan.textContent = `${Math.round(z.lampPowerPct)}%`;
        ze.trueSpan.textContent = Math.abs(z.pyroOffsetC) >= 0.5
          ? `實${Math.round(z.tempTrueC)}°`
          : `r${Math.round(z.rPyroMm)}`;
        ze.cell.title = `${z.id} (r=${z.rPyroMm.toFixed(1)} mm) | T_true=${z.tempTrueC.toFixed(1)}°C, T_pyro=${z.tempPyroC.toFixed(1)}°C (Δ=${z.pyroOffsetC >= 0 ? '+' : ''}${z.pyroOffsetC.toFixed(1)}°C) | Lamp=${z.lampPowerPct.toFixed(0)}% | q_lamp=${(z.qLampWm2 / 1000).toFixed(1)}, q_rad=${(z.qRadLossWm2 / 1000).toFixed(1)}, q_conv=${(z.qConvWm2 / 1000).toFixed(1)} kW/m²`;
      }
    }

    // Colorbar reflects active primary view
    const sr = perspectiveMode === 'top' ? topRenderer.scaleRange : renderer.scaleRange;
    el.cbLabel.textContent = sr.label;
    el.cbMin.textContent = formatVal(sr.min, sr.isLog);
    const mid = sr.isLog ? Math.sqrt(sr.min * sr.max) : 0.5 * (sr.min + sr.max);
    el.cbMid.textContent = formatVal(mid, sr.isLog);
    el.cbMax.textContent = `${formatVal(sr.max, sr.isLog)}${sr.unit ? ' ' + sr.unit : ''}`;

    // Purge test completion check
    if (purgeTestActive && purgeHit5ppmTime === null && m.o2MeanPpm <= 5.0 && solver.simTime > 0.05) {
      purgeHit5ppmTime = solver.simTime;
      el.experimentStatus.textContent = `[達標] O₂ 吹掃降至 < 5 ppm 耗時 ${purgeHit5ppmTime.toFixed(2)} s (${p.pressureTorr} Torr / ${p.carrierFlowSlm} SLM)`;
    }
  }

  function renderAll() {
    if (perspectiveMode !== 'top') renderer.render();
    if (perspectiveMode !== 'side') topRenderer.render();
    if (bottomChartMode === 'recipe') {
      recipeChart.render();
    } else if (bottomChartMode === 'transient') {
      transientChart.render();
    } else {
      profileChart.render();
    }
    updateTelemetry();
  }

  // Initial Setup & Pre-Warm both solvers
  setViewMode('velocity');
  setPerspective('split');
  setTimeScale(1);
  syncControlsFromSolver();
  stepBoth(30);
  renderAll();

  // Main Unified Real-Time Physical Simulation Loop
  // 所有子系統（CFD、切向流、熱模型、O₂ 吹掃、Recipe 曲線）皆同步於同一個物理時間軸 physDt，
  // timeScale（1× 實時 / 2× / 5×）僅改變同一條物理時間軸的播放倍率。
  let lastTs = performance.now();
  function animate(ts) {
    const rawDt = Math.min(0.05, Math.max(0.005, (ts - lastTs) / 1000));
    lastTs = ts;

    if (isRunning) {
      const targetPhysDt = rawDt * timeScale;
      const physDt = advanceUnifiedTime(targetPhysDt);
      const particleVisDt = rawDt * Math.min(2.5, Math.sqrt(timeScale));
      if (perspectiveMode !== 'top') renderer.updateParticles(particleVisDt, physDt);
      if (perspectiveMode !== 'side') topRenderer.updateParticles(particleVisDt, physDt);
    }

    renderAll();
    requestAnimationFrame(animate);
  }

  requestAnimationFrame(animate);

  // Expose debug handle
  window.__rtpApp = { solver, topSolver, thermalModel, renderer, topRenderer, applyPreset, setViewMode, setPerspective, setTimeScale };
})();
