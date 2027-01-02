/**
 * AMAT Vantage® Vulcan® / Centura® Radiance® RTP Chamber CFD Simulator — Application Controller
 * Orchestrates coupled 2D Side Cross-Section (x-y) and 2D Top-Down (x-z) CFD solvers,
 * perspective switcher (Split / Side / Top), process presets, O2 purge & Spike Anneal tests.
 */
(function () {
  'use strict';

  const C = window.RTPConstants;
  const CM = window.RTPColormaps;
  const ThermalModel = window.RTPThermalModel;
  const DSAThermalModel = window.DSAThermalModel;
  const PyraThermalModel = window.PyraThermalModel;
  const HeliosThermalModel = window.HeliosThermalModel;
  const FLAThermalModel = window.FLAThermalModel;
  const LSAThermalModel = window.LSAThermalModel;
  const Solver = window.RTPCFDSolver;
  const TopSolver = window.TopDownCFDSolver;
  const Renderer = window.ChamberRenderer;
  const TopRenderer = window.TopDownRenderer;
  const Charts = window.RTPCharts;

  // Chamber-aware pressure slider mappings:
  //   - Vulcan (Atmospheric chamber) & Producer Pyra (18–760 Torr): linear (1 Torr precision)
  //   - AMAT Centura® Radiance® (Vacuum/Full-range chamber): logarithmic 1..760 Torr
  function pressureToSlider(p, ch) {
    const isLinear = !!(ch && (ch.isAtmospheric || ch.chamberArch === 'pyra_anneal'));
    const pMin = (ch && ch.minPressureTorr) || (isLinear ? 700 : 1);
    const pMax = (ch && ch.maxPressureTorr) || (isLinear ? 800 : 900);
    const clamped = Math.max(pMin, Math.min(pMax, p));
    if (isLinear) {
      return Math.round(((clamped - pMin) / Math.max(1, pMax - pMin)) * 1000);
    }
    return Math.round((Math.log(clamped / pMin) / Math.log(pMax / pMin)) * 1000);
  }
  function sliderToPressure(v, ch) {
    const isLinear = !!(ch && (ch.isAtmospheric || ch.chamberArch === 'pyra_anneal'));
    const pMin = (ch && ch.minPressureTorr) || (isLinear ? 700 : 1);
    const pMax = (ch && ch.maxPressureTorr) || (isLinear ? 800 : 900);
    if (isLinear) {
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

  // Logarithmic mapping for Veeco LSA101® Dwell Time (0.2–40 ms) so 0.2, 0.4, 1.0, 5.0 ms have fine resolution
  function lsaDwellToSlider(ms) {
    const clamped = Math.max(0.2, Math.min(40.0, ms || 0.4));
    return Math.round((Math.log(clamped / 0.2) / Math.log(40.0 / 0.2)) * 1000);
  }
  function sliderToLsaDwell(v) {
    const raw = 0.2 * Math.pow(40.0 / 0.2, Math.max(0, Math.min(1000, v)) / 1000);
    if (raw < 1.0) return Math.round(raw * 20) / 20;   // 0.05 ms steps (hits 0.20, 0.40 cleanly)
    if (raw < 5.0) return Math.round(raw * 10) / 10;   // 0.1 ms steps (hits 1.0 cleanly)
    if (raw < 15.0) return Math.round(raw * 2) / 2;    // 0.5 ms steps (hits 5.0 cleanly)
    return Math.round(raw);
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
  const dsaThermalModel = DSAThermalModel ? new DSAThermalModel({
    preheatTempC: 350,
    laserPowerDensityKwCm2: 180,
    scanSpeedMmS: 150,
    beamWidthUm: 75,
    laserAbsorptance: 0.55,
    envTempC: 45
  }) : null;
  const pyraThermalModel = PyraThermalModel ? new PyraThermalModel({
    targetTempC: 350,
    initialTempC: 350,
    showerheadTempC: 80,
    chuckVacClamped: true
  }) : null;
  const heliosThermalModel = HeliosThermalModel ? new HeliosThermalModel({
    targetTempC: 1050,
    initialTempC: 1050,
    dtecTopRatio: 0.50,
    reflectorTempC: 60,
    pressureTorr: 760,
    o2Ppm: 0.5,
    rpm: 90
  }) : null;
  const flaThermalModel = FLAThermalModel ? new FLAThermalModel({
    preheatTempC: 450,
    pulseMode: 'single',
    pulseWidthMs: 0.8,
    energyDensityJcm2: 25.15,
    envTempC: 55
  }) : null;
  const lsaThermalModel = LSAThermalModel ? new LSAThermalModel({
    chuckTempC: 400,
    dwellTimeMs: 0.4,
    laserPowerDensityKwCm2: 58.5,
    envTempC: 25
  }) : null;
  const solver = new Solver(defaultPreset, { thermalModel, dsaThermalModel, pyraThermalModel, heliosThermalModel, flaThermalModel, lsaThermalModel });
  const topSolver = new TopSolver(defaultPreset, { dsaThermalModel, pyraThermalModel, heliosThermalModel, flaThermalModel, lsaThermalModel });

  const cfdCanvas = document.getElementById('cfdCanvas');
  const topCfdCanvas = document.getElementById('topCfdCanvas');
  const profileCanvas = document.getElementById('profileCanvas');
  const dsaDepthCanvas = document.getElementById('dsaDepthCanvas');

  const renderer = new Renderer(cfdCanvas, solver);
  const topRenderer = new TopRenderer(topCfdCanvas, topSolver);
  const recipeChart = new Charts.RecipeTempChartRenderer(profileCanvas, solver);
  const profileChart = new Charts.ProfileChartRenderer(profileCanvas, solver);
  const transientChart = new Charts.TransientChartRenderer(profileCanvas, solver);
  const dsaTimeChart = Charts.DSATempTimeChartRenderer ? new Charts.DSATempTimeChartRenderer(profileCanvas, dsaThermalModel) : null;
  const dsaDepthChart = (Charts.DSADepthChartRenderer && dsaDepthCanvas) ? new Charts.DSADepthChartRenderer(dsaDepthCanvas, dsaThermalModel) : null;
  const flaTimeChart = Charts.FLATempTimeChartRenderer ? new Charts.FLATempTimeChartRenderer(profileCanvas, flaThermalModel) : null;
  const flaDepthChart = (Charts.FLADepthChartRenderer && dsaDepthCanvas) ? new Charts.FLADepthChartRenderer(dsaDepthCanvas, flaThermalModel) : null;
  const lsaTimeChart = Charts.LSATempTimeChartRenderer ? new Charts.LSATempTimeChartRenderer(profileCanvas, lsaThermalModel) : null;
  const lsaDepthChart = (Charts.LSADepthChartRenderer && dsaDepthCanvas) ? new Charts.LSADepthChartRenderer(dsaDepthCanvas, lsaThermalModel) : null;

  // App state — 統一真實物理時間軸（預設 1× 實時，可切換 1× / 2× / 5×）
  let isRunning = true;
  let timeScale = 1; // 統一物理時間倍率：1 (實時) | 2 | 5
  let activePresetId = defaultPreset.id;
  let activeRecipeSpec = C.getRecipeSpec(activePresetId, solver.params);
  let useCustomRecipeSteps = false;
  let customRecipeSteps = C.recipeSpecToSteps(activeRecipeSpec, solver.params);
  let recipeEditorOpen = false;
  let dsaShowSpecTable = false;
  let faultPanelOpen = false;
  let activeRecipeStepIdx = -1;
  let bottomChartMode = 'recipe'; // recipe | dsa_time | wafer_temp | heatflux | velocity | temp | o2 | transient
  let perspectiveMode = 'split'; // split | side | top
  let spikeActive = false;
  let spikeElapsed = 0;
  let spikeLastTargetC = defaultPreset.waferTempC;
  let purgeTestActive = false;
  let purgeHit5ppmTime = null;

  // DOM References
  const el = {
    faultActiveBanner: document.getElementById('faultActiveBanner'),
    activeToolCard: document.getElementById('activeToolCard'),
    activeToolMain: document.querySelector('#activeToolCard .atc-main'),
    activeToolThumb: document.getElementById('activeToolThumb'),
    activeToolFallback: document.getElementById('activeToolFallback'),
    activeToolMeta: document.getElementById('activeToolMeta'),
    activeToolName: document.getElementById('activeToolName'),
    activeToolSpecs: document.getElementById('activeToolSpecs'),
    activeToolPressureRange: document.getElementById('activeToolPressureRange'),
    btnOpenToolGallery: document.getElementById('btnOpenToolGallery'),
    toolGalleryModal: document.getElementById('toolGalleryModal'),
    toolGalleryCount: document.getElementById('toolGalleryCount'),
    btnCloseToolGallery: document.getElementById('btnCloseToolGallery'),
    toolGalleryFilters: document.getElementById('toolGalleryFilters'),
    toolGalleryGrid: document.getElementById('toolGalleryGrid'),
    toolGalleryRefs: document.getElementById('toolGalleryRefs'),
    toolGalleryTabs: document.getElementById('toolGalleryTabs'),
    btnTgTabGrid: document.getElementById('btnTgTabGrid'),
    btnTgTabRefs: document.getElementById('btnTgTabRefs'),
    toolGalleryEmpty: document.getElementById('toolGalleryEmpty'),
    btnResetToolFilters: document.getElementById('btnResetToolFilters'),
    mwbcRow: document.getElementById('mwbcRow'),
    mwbcToggle: document.getElementById('mwbcToggle'),
    mwbcInfoLine: document.getElementById('mwbcInfoLine'),
    chamberDesc: document.getElementById('chamberDesc'),
    platformBadge: document.getElementById('platformBadge'),
    patentCountBadge: document.getElementById('patentCountBadge'),
    presetGrid: document.getElementById('presetGrid'),
    presetNote: document.getElementById('presetNote'),
    gasSelect: document.getElementById('gasSelect'),

    pressureSectionTitle: document.getElementById('pressureSectionTitle'),
    rtpPressureControls: document.getElementById('rtpPressureControls'),
    dsaPressureControls: document.getElementById('dsaPressureControls'),
    dsaGaugeSlider: document.getElementById('dsaGaugeSlider'),
    dsaGaugeInput: document.getElementById('dsaGaugeInput'),
    dsaGaugeChips: document.getElementById('dsaGaugeChips'),
    dsaAmbientSlider: document.getElementById('dsaAmbientSlider'),
    dsaAmbientInput: document.getElementById('dsaAmbientInput'),
    dsaAmbientChips: document.getElementById('dsaAmbientChips'),
    dsaPressureSummary: document.getElementById('dsaPressureSummary'),
    pressureSlider: document.getElementById('pressureSlider'),
    pressureInput: document.getElementById('pressureInput'),
    pressureChips: document.getElementById('pressureChips'),
    pcvLabelText: document.getElementById('pcvLabelText'),
    pcvPctText: document.getElementById('pcvPctText'),
    pcvBar: document.getElementById('pcvBar'),
    pumpWarnBadge: document.getElementById('pumpWarnBadge'),
    actualPressureNote: document.getElementById('actualPressureNote'),

    carrierSlider: document.getElementById('carrierSlider'),
    carrierInput: document.getElementById('carrierInput'),
    carrierChips: document.getElementById('carrierChips'),

    o2Slider: document.getElementById('o2Slider'),
    o2Input: document.getElementById('o2Input'),
    o2Chips: document.getElementById('o2Chips'),

    lowerPurgeGroup: document.getElementById('lowerPurgeGroup'),
    lowerPurgeSlider: document.getElementById('lowerPurgeSlider'),
    lowerPurgeInput: document.getElementById('lowerPurgeInput'),
    lowerPurgeChips: document.getElementById('lowerPurgeChips'),

    dsaControlSection: document.getElementById('dsaControlSection'),
    dsaPreheatSlider: document.getElementById('dsaPreheatSlider'),
    dsaPreheatInput: document.getElementById('dsaPreheatInput'),
    dsaPreheatChips: document.getElementById('dsaPreheatChips'),
    dsaChuckVacToggle: document.getElementById('dsaChuckVacToggle'),
    dsaChuckVacInfo: document.getElementById('dsaChuckVacInfo'),
    dsaPowerSlider: document.getElementById('dsaPowerSlider'),
    dsaPowerInput: document.getElementById('dsaPowerInput'),
    dsaPowerChips: document.getElementById('dsaPowerChips'),
    dsaSpeedSlider: document.getElementById('dsaSpeedSlider'),
    dsaSpeedInput: document.getElementById('dsaSpeedInput'),
    dsaSpeedChips: document.getElementById('dsaSpeedChips'),
    dsaBeamSlider: document.getElementById('dsaBeamSlider'),
    dsaBeamInput: document.getElementById('dsaBeamInput'),
    dsaBeamChips: document.getElementById('dsaBeamChips'),
    dsaAbsSlider: document.getElementById('dsaAbsSlider'),
    dsaAbsVal: document.getElementById('dsaAbsVal'),
    dsaInfoLine: document.getElementById('dsaInfoLine'),

    rtpThermalMechanicalSection: document.getElementById('rtpThermalMechanicalSection'),
    thermalMechSectionTitle: document.getElementById('thermalMechSectionTitle'),
    waferTempGroup: document.getElementById('waferTempGroup'),
    windowTempGroup: document.getElementById('windowTempGroup'),
    rpmGroup: document.getElementById('rpmGroup'),
    liftPinsGroup: document.getElementById('liftPinsGroup'),
    liftPinsStatusBadge: document.getElementById('liftPinsStatusBadge'),
    liftPinsToggle: document.getElementById('liftPinsToggle'),
    btnLiftPinsRetract: document.getElementById('btnLiftPinsRetract'),
    btnLiftPinsRaise: document.getElementById('btnLiftPinsRaise'),
    liftPinsInfoLine: document.getElementById('liftPinsInfoLine'),
    rtpThermalSection: document.getElementById('rtpThermalSection'),
    thermalStrip: document.getElementById('thermalStrip'),

    dsaKpiStrip: document.getElementById('dsaKpiStrip'),
    dsaKpiDwell: document.getElementById('dsaKpiDwell'),
    dsaKpiDwellSub: document.getElementById('dsaKpiDwellSub'),
    dsaKpiPeak: document.getElementById('dsaKpiPeak'),
    dsaKpiPeakSub: document.getElementById('dsaKpiPeakSub'),
    dsaKpiRamp: document.getElementById('dsaKpiRamp'),
    dsaKpiRampSub: document.getElementById('dsaKpiRampSub'),
    dsaKpiDepth: document.getElementById('dsaKpiDepth'),
    dsaKpiDepthSub: document.getElementById('dsaKpiDepthSub'),
    dsaKpiShockBadge: document.getElementById('dsaKpiShockBadge'),
    dsaKpiPassText: document.getElementById('dsaKpiPassText'),
    dsaKpiScanSub: document.getElementById('dsaKpiScanSub'),
    dsaKpiChuckVac: document.getElementById('dsaKpiChuckVac'),
    dsaKpiChuckSub: document.getElementById('dsaKpiChuckSub'),
    pyraKpiStrip: document.getElementById('pyraKpiStrip'),
    pyraKpiInnerPower: document.getElementById('pyraKpiInnerPower'),
    pyraKpiInnerPedTemp: document.getElementById('pyraKpiInnerPedTemp'),
    pyraKpiOuterPower: document.getElementById('pyraKpiOuterPower'),
    pyraKpiOuterPedTemp: document.getElementById('pyraKpiOuterPedTemp'),
    pyraKpiCenterMid: document.getElementById('pyraKpiCenterMid'),
    pyraKpiCenterMidSub: document.getElementById('pyraKpiCenterMidSub'),
    pyraKpiDeltaT: document.getElementById('pyraKpiDeltaT'),
    pyraKpiUnifBadge: document.getElementById('pyraKpiUnifBadge'),
    pyraKpiEdgeSub: document.getElementById('pyraKpiEdgeSub'),
    pyraKpiChuckVac: document.getElementById('pyraKpiChuckVac'),
    pyraKpiChuckSub: document.getElementById('pyraKpiChuckSub'),
    heliosControlSection: document.getElementById('heliosControlSection'),
    heliosDtecSlider: document.getElementById('heliosDtecSlider'),
    heliosDtecVal: document.getElementById('heliosDtecVal'),
    heliosDtecChips: document.getElementById('heliosDtecChips'),
    heliosRippleToggle: document.getElementById('heliosRippleToggle'),
    heliosRippleInfo: document.getElementById('heliosRippleInfo'),
    heliosAtmInfo: document.getElementById('heliosAtmInfo'),
    heliosKpiStrip: document.getElementById('heliosKpiStrip'),
    heliosKpiPower: document.getElementById('heliosKpiPower'),
    heliosKpiDtec: document.getElementById('heliosKpiDtec'),
    heliosKpiRippleTemp: document.getElementById('heliosKpiRippleTemp'),
    heliosKpiRippleSub: document.getElementById('heliosKpiRippleSub'),
    heliosKpiDeltaT: document.getElementById('heliosKpiDeltaT'),
    heliosKpiUnifBadge: document.getElementById('heliosKpiUnifBadge'),
    heliosKpiHotShield: document.getElementById('heliosKpiHotShield'),
    heliosKpiAtm: document.getElementById('heliosKpiAtm'),
    heliosKpiO2: document.getElementById('heliosKpiO2'),
    heliosKpiRpm: document.getElementById('heliosKpiRpm'),
    heliosKpiSupport: document.getElementById('heliosKpiSupport'),
    flaControlSection: document.getElementById('flaControlSection'),
    flaPreheatSlider: document.getElementById('flaPreheatSlider'),
    flaPreheatInput: document.getElementById('flaPreheatInput'),
    flaPreheatChips: document.getElementById('flaPreheatChips'),
    flaPulseModeBadge: document.getElementById('flaPulseModeBadge'),
    flaPulseModeToggle: document.getElementById('flaPulseModeToggle'),
    flaPulseWidthSlider: document.getElementById('flaPulseWidthSlider'),
    flaPulseWidthInput: document.getElementById('flaPulseWidthInput'),
    flaPulseWidthChips: document.getElementById('flaPulseWidthChips'),
    flaEnergySlider: document.getElementById('flaEnergySlider'),
    flaEnergyInput: document.getElementById('flaEnergyInput'),
    flaEnergyChips: document.getElementById('flaEnergyChips'),
    flaInfoLine: document.getElementById('flaInfoLine'),
    flaKpiStrip: document.getElementById('flaKpiStrip'),
    flaKpiPeak: document.getElementById('flaKpiPeak'),
    flaKpiPreheatSub: document.getElementById('flaKpiPreheatSub'),
    flaKpiDeltaT: document.getElementById('flaKpiDeltaT'),
    flaKpiBacksideSub: document.getElementById('flaKpiBacksideSub'),
    flaKpiPulse: document.getElementById('flaKpiPulse'),
    flaKpiEnergySub: document.getElementById('flaKpiEnergySub'),
    flaKpiDepth: document.getElementById('flaKpiDepth'),
    flaKpiDepthSub: document.getElementById('flaKpiDepthSub'),
    flaKpiPhase: document.getElementById('flaKpiPhase'),
    flaKpiAtmSub: document.getElementById('flaKpiAtmSub'),
    pressureControlSection: document.getElementById('pressureControlSection'),
    gasFlowSection: document.getElementById('gasFlowSection'),
    transientStudiesSection: document.getElementById('transientStudiesSection'),
    lsaControlSection: document.getElementById('lsaControlSection'),
    lsaBeamModeBadge: document.getElementById('lsaBeamModeBadge'),
    lsaChuckSlider: document.getElementById('lsaChuckSlider'),
    lsaChuckInput: document.getElementById('lsaChuckInput'),
    lsaChuckChips: document.getElementById('lsaChuckChips'),
    lsaDwellSlider: document.getElementById('lsaDwellSlider'),
    lsaDwellInput: document.getElementById('lsaDwellInput'),
    lsaDwellChips: document.getElementById('lsaDwellChips'),
    lsaPowerSlider: document.getElementById('lsaPowerSlider'),
    lsaPowerInput: document.getElementById('lsaPowerInput'),
    lsaPowerChips: document.getElementById('lsaPowerChips'),
    lsaInfoLine: document.getElementById('lsaInfoLine'),
    lsaKpiStrip: document.getElementById('lsaKpiStrip'),
    lsaKpiPeak: document.getElementById('lsaKpiPeak'),
    lsaKpiChuckSub: document.getElementById('lsaKpiChuckSub'),
    lsaKpiDwell: document.getElementById('lsaKpiDwell'),
    lsaKpiSpeedSub: document.getElementById('lsaKpiSpeedSub'),
    lsaKpiMode: document.getElementById('lsaKpiMode'),
    lsaKpiOpticsSub: document.getElementById('lsaKpiOpticsSub'),
    lsaKpiDepth: document.getElementById('lsaKpiDepth'),
    lsaKpiDepthSub: document.getElementById('lsaKpiDepthSub'),
    lsaKpiPyro: document.getElementById('lsaKpiPyro'),
    lsaKpiAtmSub: document.getElementById('lsaKpiAtmSub'),
    dsaDepthWrap: document.getElementById('dsaDepthWrap'),
    btnToggleDsaSpec: document.getElementById('btnToggleDsaSpec'),
    kpiLowerPurgeCard: document.getElementById('kpiLowerPurgeCard'),
    kpiLowerPurgeLabel: document.getElementById('kpiLowerPurgeLabel'),

    heQuenchGroup: document.getElementById('heQuenchGroup'),
    heQuenchSlider: document.getElementById('heQuenchSlider'),
    heQuenchVal: document.getElementById('heQuenchVal'),
    heQuenchChips: document.getElementById('heQuenchChips'),

    faultSection: document.getElementById('faultSection'),
    btnToggleFaultPanel: document.getElementById('btnToggleFaultPanel'),
    faultPanelChevron: document.getElementById('faultPanelChevron'),
    faultCountBadge: document.getElementById('faultCountBadge'),
    faultPanelBody: document.getElementById('faultPanelBody'),
    btnClearAllFaults: document.getElementById('btnClearAllFaults'),
    faultItemLamp: document.getElementById('faultItemLamp'),
    faultLampZoneSelect: document.getElementById('faultLampZoneSelect'),
    faultLampEffSlider: document.getElementById('faultLampEffSlider'),
    faultLampEffVal: document.getElementById('faultLampEffVal'),
    faultLampEffChips: document.getElementById('faultLampEffChips'),
    faultItemPyro: document.getElementById('faultItemPyro'),
    faultPyroZoneSelect: document.getElementById('faultPyroZoneSelect'),
    faultPyroOffsetSlider: document.getElementById('faultPyroOffsetSlider'),
    faultPyroOffsetVal: document.getElementById('faultPyroOffsetVal'),
    faultPyroOffsetChips: document.getElementById('faultPyroOffsetChips'),
    faultItemRefl: document.getElementById('faultItemRefl'),
    faultReflContamToggle: document.getElementById('faultReflContamToggle'),
    faultReflDropSlider: document.getElementById('faultReflDropSlider'),
    faultReflDropVal: document.getElementById('faultReflDropVal'),
    faultItemO2Leak: document.getElementById('faultItemO2Leak'),
    faultO2LeakSlider: document.getElementById('faultO2LeakSlider'),
    faultO2LeakVal: document.getElementById('faultO2LeakVal'),
    faultO2LeakChips: document.getElementById('faultO2LeakChips'),
    faultItemPcv: document.getElementById('faultItemPcv'),
    faultPcvStuckToggle: document.getElementById('faultPcvStuckToggle'),
    faultPcvOpenSlider: document.getElementById('faultPcvOpenSlider'),
    faultPcvOpenVal: document.getElementById('faultPcvOpenVal'),
    faultPcvDriftInfo: document.getElementById('faultPcvDriftInfo'),

    waferTempLabel: document.getElementById('waferTempLabel'),
    waferTempSlider: document.getElementById('waferTempSlider'),
    waferTempInput: document.getElementById('waferTempInput'),
    windowTempLabel: document.getElementById('windowTempLabel'),
    windowTempSlider: document.getElementById('windowTempSlider'),
    windowTempInput: document.getElementById('windowTempInput'),
    rpmLabel: document.getElementById('rpmLabel'),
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

    simTimeLabel: document.getElementById('simTimeLabel'),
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
    bottomRightTitle: document.getElementById('bottomRightTitle'),
    bottomChartModeSelect: document.getElementById('bottomChartModeSelect'),
    btnRunRecipe: document.getElementById('btnRunRecipe'),
    btnToggleRecipeEditor: document.getElementById('btnToggleRecipeEditor'),
    recipeSpecBody: document.getElementById('recipeSpecBody'),
    customRecipeEditor: document.getElementById('customRecipeEditor'),
    btnRecipeAddStep: document.getElementById('btnRecipeAddStep'),
    btnRecipeDelStep: document.getElementById('btnRecipeDelStep'),
    btnRecipeLoadPreset: document.getElementById('btnRecipeLoadPreset'),
    btnRecipeApplyRun: document.getElementById('btnRecipeApplyRun'),
    recipeStepsTbody: document.getElementById('recipeStepsTbody'),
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
    kpiNuLabel: document.getElementById('kpiNu') ? document.getElementById('kpiNu').previousElementSibling : null,
    kpiHeatFlux: document.getElementById('kpiHeatFlux'),
    kpiPump: document.getElementById('kpiPump'),
    kpiPumpLabel: document.getElementById('kpiPump') ? document.getElementById('kpiPump').previousElementSibling : null,
    kpiPcvSub: document.getElementById('kpiPcvSub'),
    kpiLowerDp: document.getElementById('kpiLowerDp'),
    kpiBackstream: document.getElementById('kpiBackstream'),
    kpiGasProp: document.getElementById('kpiGasProp'),
    kpiKn: document.getElementById('kpiKn')
  };

  // =========================================================================
  // Data-Driven Active Tool Card & Tool Gallery Modal (from C.CHAMBERS)
  // =========================================================================
  let toolGalleryOpen = false;
  let toolGalleryTab = 'grid';
  let toolGalleryFilter = { type: 'all', value: 'all' };
  let toolGalleryLastFocus = null;

  function getGalleryChambersList() {
    if (typeof C.getGalleryChambers === 'function') {
      return C.getGalleryChambers();
    }
    const seen = new Set();
    const list = [];
    for (const ch of Object.values(C.CHAMBERS)) {
      if (!ch || !ch.id || seen.has(ch.id)) continue;
      seen.add(ch.id);
      list.push(ch);
    }
    return list;
  }

  function getChamberDisplayTitle(ch) {
    if (!ch) return '';
    if (ch.name) {
      const idx = ch.name.indexOf('(');
      const base = idx > 0 ? ch.name.slice(0, idx).trim() : ch.name.trim();
      if (base) return base;
    }
    return ch.shortName || ch.platform || ch.id;
  }

  function getChamberShortSpecs(ch) {
    if (Array.isArray(ch.shortSpecs) && ch.shortSpecs.length > 0) {
      return ch.shortSpecs;
    }
    return [
      ch.waferDiaMm ? `${ch.waferDiaMm} mm` : null,
      ch.heatingTag || (ch.heatingSide === 'bottom' ? '背照' : '正照'),
      ch.pressureTag || (ch.isAtmospheric ? '常壓' : '真空')
    ].filter(Boolean);
  }

  function formatChamberPressureRange(ch) {
    if (ch && ch.pressureRangeLabel) {
      return ch.pressureRangeLabel;
    }
    if (ch && ch.isDifferentialPressure) {
      const defG = ch.defaultGaugePressureTorr !== undefined ? ch.defaultGaugePressureTorr : 2.0;
      const pMin = ch.minPressureTorr !== undefined ? ch.minPressureTorr : 740;
      const pMax = ch.maxPressureTorr !== undefined ? ch.maxPressureTorr : 790;
      return `+${defG.toFixed(1)}T Gauge (${pMin}–${pMax}T)`;
    }
    const pMin = ch.minPressureTorr !== undefined ? ch.minPressureTorr : (ch.isAtmospheric ? 700 : 1);
    const pMax = ch.maxPressureTorr !== undefined ? ch.maxPressureTorr : (ch.isAtmospheric ? 800 : 900);
    return `${pMin}–${pMax} Torr`;
  }

  function getSpecPillClass(ch, specText) {
    if (ch.heatingTag && specText === ch.heatingTag) return 'spec-pill spec-pill-heat';
    if (ch.pressureTag && specText === ch.pressureTag) return 'spec-pill spec-pill-press';
    return 'spec-pill';
  }

  function createFallbackChamberSvg(width, height) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 48 34');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('fill', 'none');

    const r1 = document.createElementNS(svgNS, 'rect');
    r1.setAttribute('x', '4');
    r1.setAttribute('y', '4');
    r1.setAttribute('width', '40');
    r1.setAttribute('height', '6');
    r1.setAttribute('rx', '1.5');
    r1.setAttribute('stroke', '#475569');
    r1.setAttribute('stroke-width', '1.6');
    r1.setAttribute('fill', '#e2e8f0');

    const r2 = document.createElementNS(svgNS, 'rect');
    r2.setAttribute('x', '10');
    r2.setAttribute('y', '15');
    r2.setAttribute('width', '28');
    r2.setAttribute('height', '3.5');
    r2.setAttribute('rx', '1');
    r2.setAttribute('fill', '#1d4ed8');

    const r3 = document.createElementNS(svgNS, 'rect');
    r3.setAttribute('x', '6');
    r3.setAttribute('y', '24');
    r3.setAttribute('width', '36');
    r3.setAttribute('height', '5');
    r3.setAttribute('rx', '1.5');
    r3.setAttribute('stroke', '#64748b');
    r3.setAttribute('stroke-width', '1.4');
    r3.setAttribute('fill', '#f1f5f9');

    svg.appendChild(r1);
    svg.appendChild(r2);
    svg.appendChild(r3);
    return svg;
  }

  // Wire graceful onerror fallback for the Active Tool Card thumbnail once
  if (el.activeToolThumb && el.activeToolFallback) {
    el.activeToolThumb.addEventListener('error', () => {
      el.activeToolThumb.classList.add('hidden');
      el.activeToolFallback.classList.remove('hidden');
    });
    el.activeToolThumb.addEventListener('load', () => {
      el.activeToolThumb.classList.remove('hidden');
      el.activeToolFallback.classList.add('hidden');
    });
  }

  function updateActiveToolCard(ch) {
    if (!ch) return;
    if (el.activeToolMeta) {
      const parts = [ch.vendor, ch.category].filter(Boolean);
      el.activeToolMeta.textContent = parts.length > 0 ? parts.join(' · ') : (ch.platform || 'RTP');
    }
    if (el.activeToolName) {
      el.activeToolName.textContent = getChamberDisplayTitle(ch);
      el.activeToolName.title = ch.name || getChamberDisplayTitle(ch);
    }
    if (el.activeToolPressureRange) {
      el.activeToolPressureRange.textContent = formatChamberPressureRange(ch);
    }
    if (el.activeToolSpecs) {
      el.activeToolSpecs.textContent = '';
      for (const spec of getChamberShortSpecs(ch)) {
        const pill = document.createElement('span');
        pill.className = getSpecPillClass(ch, spec);
        pill.textContent = spec;
        el.activeToolSpecs.appendChild(pill);
      }
    }
    if (el.activeToolThumb && el.activeToolFallback) {
      const imgSrc = ch.image || '';
      el.activeToolThumb.alt = ch.name || getChamberDisplayTitle(ch);
      if (!imgSrc) {
        el.activeToolThumb.removeAttribute('src');
        el.activeToolThumb.dataset.srcPath = '';
        el.activeToolThumb.classList.add('hidden');
        el.activeToolFallback.classList.remove('hidden');
      } else {
        if (el.activeToolThumb.dataset.srcPath !== imgSrc) {
          el.activeToolThumb.dataset.srcPath = imgSrc;
          el.activeToolFallback.classList.add('hidden');
          el.activeToolThumb.classList.remove('hidden');
          el.activeToolThumb.src = imgSrc;
        }
        if (el.activeToolThumb.complete && el.activeToolThumb.naturalWidth === 0) {
          el.activeToolThumb.classList.add('hidden');
          el.activeToolFallback.classList.remove('hidden');
        }
      }
    }
  }

  function isDsaChamber(ch) {
    const target = ch || solver.getChamber();
    return !!(target && target.chamberArch === 'laser_dsa');
  }

  function isPyraChamber(ch) {
    const target = ch || solver.getChamber();
    return !!(target && target.chamberArch === 'pyra_anneal');
  }

  function isHeliosChamber(ch) {
    const target = ch || solver.getChamber();
    return !!(target && target.chamberArch === 'mattson_helios');
  }

  function isScreenFlaChamber(ch) {
    const target = ch || solver.getChamber();
    return !!(target && target.chamberArch === 'screen_fla');
  }

  function isVeecoLsaChamber(ch) {
    const target = ch || solver.getChamber();
    return !!(target && target.chamberArch === 'veeco_lsa');
  }

  function renderToolGalleryFilters() {
    if (!el.toolGalleryFilters) return;
    const chambers = getGalleryChambersList();
    const vendors = [];
    const categories = [];
    const archTags = [];
    for (const ch of chambers) {
      if (ch.vendor && !vendors.includes(ch.vendor)) vendors.push(ch.vendor);
      if (ch.category && !categories.includes(ch.category)) categories.push(ch.category);
      if (ch.heatingTag && !archTags.includes(ch.heatingTag)) archTags.push(ch.heatingTag);
      if (ch.pressureTag && !archTags.includes(ch.pressureTag)) archTags.push(ch.pressureTag);
    }

    el.toolGalleryFilters.textContent = '';
    const appendChip = (type, value, label) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tg-filter-chip';
      btn.dataset.filterType = type;
      btn.dataset.filterValue = value;
      const isActive = toolGalleryFilter.type === type && toolGalleryFilter.value === value;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      btn.textContent = label;
      el.toolGalleryFilters.appendChild(btn);
    };

    appendChip('all', 'all', '全部');

    if (categories.length > 0) {
      const sep = document.createElement('span');
      sep.className = 'tg-filter-sep';
      sep.setAttribute('aria-hidden', 'true');
      el.toolGalleryFilters.appendChild(sep);
      for (const cat of categories) {
        appendChip('category', cat, cat);
      }
    }

    if (vendors.length > 0) {
      const sep = document.createElement('span');
      sep.className = 'tg-filter-sep';
      sep.setAttribute('aria-hidden', 'true');
      el.toolGalleryFilters.appendChild(sep);
      for (const v of vendors) {
        appendChip('vendor', v, v);
      }
    }

    if (archTags.length > 0) {
      const sep = document.createElement('span');
      sep.className = 'tg-filter-sep';
      sep.setAttribute('aria-hidden', 'true');
      el.toolGalleryFilters.appendChild(sep);
      for (const tag of archTags) {
        appendChip('tag', tag, tag);
      }
    }
  }

  function matchesToolGalleryQuery(ch) {
    if (toolGalleryFilter.type === 'vendor') {
      if ((ch.vendor || '').toLowerCase() !== toolGalleryFilter.value.toLowerCase()) return false;
    } else if (toolGalleryFilter.type === 'category') {
      if ((ch.category || '').toLowerCase() !== toolGalleryFilter.value.toLowerCase()) return false;
    } else if (toolGalleryFilter.type === 'tag') {
      const val = toolGalleryFilter.value;
      const specs = getChamberShortSpecs(ch);
      if (ch.heatingTag !== val && ch.pressureTag !== val && ch.category !== val && !specs.includes(val)) {
        return false;
      }
    }
    return true;
  }

  function renderToolGalleryCards() {
    if (!el.toolGalleryGrid) return;
    const allChambers = getGalleryChambersList();
    const activeChamberId = C.normalizeChamberId(solver.params.chamberId);
    const filtered = allChambers.filter(matchesToolGalleryQuery);

    if (el.toolGalleryCount) {
      el.toolGalleryCount.textContent = `顯示 ${filtered.length} / ${allChambers.length} 台機台`;
    }

    el.toolGalleryGrid.textContent = '';
    if (el.toolGalleryEmpty) {
      el.toolGalleryEmpty.classList.toggle('hidden', filtered.length > 0);
    }

    for (const ch of filtered) {
      const isCurrent = ch.id === activeChamberId;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `tool-card${isCurrent ? ' is-active' : ''}`;
      card.dataset.chamberId = ch.id;
      card.setAttribute('aria-current', isCurrent ? 'true' : 'false');

      // Media stage with official photo + graceful onerror placeholder
      const media = document.createElement('div');
      media.className = 'tool-card-media';

      const fallback = document.createElement('div');
      fallback.className = 'tool-img-fallback';
      fallback.appendChild(createFallbackChamberSvg(44, 32));
      const fbTitle = document.createElement('div');
      fbTitle.className = 'tool-img-fallback-title';
      fbTitle.textContent = ch.galleryTitle || getChamberDisplayTitle(ch);
      const fbSub = document.createElement('div');
      fbSub.className = 'tool-img-fallback-sub mono';
      fbSub.textContent = `${ch.vendor || 'RTP'} · 機台示意佔位圖`;
      fallback.appendChild(fbTitle);
      fallback.appendChild(fbSub);

      if (ch.image) {
        fallback.classList.add('hidden');
        const img = document.createElement('img');
        img.className = 'tool-card-img';
        img.src = ch.image;
        img.alt = ch.name || getChamberDisplayTitle(ch);
        img.loading = 'lazy';
        img.addEventListener('error', () => {
          img.classList.add('hidden');
          fallback.classList.remove('hidden');
        });
        media.appendChild(img);
      }
      media.appendChild(fallback);

      // Overlay badges (vendor + active indicator)
      const badges = document.createElement('div');
      badges.className = 'tool-card-badges';

      const vendorBadge = document.createElement('span');
      vendorBadge.className = 'tool-vendor-badge';
      vendorBadge.textContent = ch.vendor || 'RTP';
      badges.appendChild(vendorBadge);

      if (isCurrent) {
        const activeBadge = document.createElement('span');
        activeBadge.className = 'tool-active-badge';
        activeBadge.textContent = '目前使用中';
        badges.appendChild(activeBadge);
      }
      media.appendChild(badges);
      card.appendChild(media);

      // Card text body
      const content = document.createElement('div');
      content.className = 'tool-card-content';

      const head = document.createElement('div');
      head.className = 'tool-card-head';
      const title = document.createElement('div');
      title.className = 'tool-card-title';
      title.textContent = ch.galleryTitle || getChamberDisplayTitle(ch);
      const pRange = document.createElement('div');
      pRange.className = 'tool-card-prange mono';
      pRange.textContent = formatChamberPressureRange(ch);
      head.appendChild(title);
      head.appendChild(pRange);
      content.appendChild(head);

      const specsWrap = document.createElement('div');
      specsWrap.className = 'tool-card-specs';
      for (const spec of getChamberShortSpecs(ch)) {
        const pill = document.createElement('span');
        pill.className = getSpecPillClass(ch, spec);
        pill.textContent = spec;
        specsWrap.appendChild(pill);
      }
      content.appendChild(specsWrap);

      const summary = document.createElement('p');
      summary.className = 'tool-card-summary';
      summary.textContent = ch.summary || ch.description || '';
      content.appendChild(summary);

      card.appendChild(content);

      card.addEventListener('click', () => {
        if (ch.id !== C.normalizeChamberId(solver.params.chamberId)) {
          selectChamber(ch.id);
        }
        closeToolGallery();
      });

      el.toolGalleryGrid.appendChild(card);
    }
  }

  function renderToolGalleryRefs() {
    if (!el.toolGalleryRefs) return;
    const allChambers = getGalleryChambersList();
    const activeChamberId = C.normalizeChamberId(solver.params.chamberId);
    const refsMap = C.CHAMBER_REFERENCES || {};
    el.toolGalleryRefs.textContent = '';

    for (const ch of allChambers) {
      const refs = refsMap[ch.id] || [];
      const isCurrent = ch.id === activeChamberId;
      const card = document.createElement('section');
      card.className = `tg-ref-card${isCurrent ? ' is-active' : ''}`;

      const head = document.createElement('div');
      head.className = 'tg-ref-head';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'tg-ref-title-group';
      const vBadge = document.createElement('span');
      vBadge.className = 'tg-ref-vendor';
      vBadge.textContent = ch.vendor || 'OEM';
      const nameEl = document.createElement('span');
      nameEl.className = 'tg-ref-name';
      nameEl.textContent = ch.galleryTitle || getChamberDisplayTitle(ch);
      titleGroup.appendChild(vBadge);
      titleGroup.appendChild(nameEl);

      const selBtn = document.createElement('button');
      selBtn.type = 'button';
      selBtn.className = `tg-ref-select-btn${isCurrent ? ' is-current' : ''}`;
      selBtn.textContent = isCurrent ? '目前使用中' : '切換至此機台';
      selBtn.addEventListener('click', () => {
        if (ch.id !== C.normalizeChamberId(solver.params.chamberId)) {
          selectChamber(ch.id);
        }
        closeToolGallery();
      });

      head.appendChild(titleGroup);
      head.appendChild(selBtn);
      card.appendChild(head);

      const table = document.createElement('table');
      table.className = 'tg-ref-table';
      const tbody = document.createElement('tbody');
      for (const ref of refs) {
        const tr = document.createElement('tr');
        const tdId = document.createElement('td');
        tdId.className = 'tg-ref-col-id';
        const a = document.createElement('a');
        a.className = 'tg-ref-link';
        a.href = ref.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `${ref.id} ↗`;
        const kind = document.createElement('span');
        const kindCls = ref.kind === '原廠頁' ? ' oem' : (ref.kind === '構造專利' ? ' struct' : '');
        kind.className = `tg-ref-kind${kindCls}`;
        kind.textContent = ref.kind || '專利';
        tdId.appendChild(a);
        tdId.appendChild(kind);

        const tdDesc = document.createElement('td');
        const tDiv = document.createElement('div');
        tDiv.className = 'tg-ref-title';
        tDiv.textContent = ref.title;
        const nDiv = document.createElement('div');
        nDiv.className = 'tg-ref-note';
        nDiv.textContent = ref.note;
        tdDesc.appendChild(tDiv);
        tdDesc.appendChild(nDiv);

        tr.appendChild(tdId);
        tr.appendChild(tdDesc);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      card.appendChild(table);
      el.toolGalleryRefs.appendChild(card);
    }
  }

  function setToolGalleryTab(tab) {
    toolGalleryTab = tab === 'refs' ? 'refs' : 'grid';
    const isRefs = toolGalleryTab === 'refs';
    if (el.btnTgTabGrid) {
      el.btnTgTabGrid.classList.toggle('active', !isRefs);
      el.btnTgTabGrid.setAttribute('aria-selected', String(!isRefs));
    }
    if (el.btnTgTabRefs) {
      el.btnTgTabRefs.classList.toggle('active', isRefs);
      el.btnTgTabRefs.setAttribute('aria-selected', String(isRefs));
    }
    if (el.toolGalleryGrid) el.toolGalleryGrid.classList.toggle('hidden', isRefs);
    if (el.toolGalleryRefs) el.toolGalleryRefs.classList.toggle('hidden', !isRefs);
    if (isRefs) {
      renderToolGalleryRefs();
    } else {
      renderToolGalleryCards();
    }
  }

  function openToolGallery() {
    if (!el.toolGalleryModal) return;
    toolGalleryLastFocus = document.activeElement;
    toolGalleryOpen = true;
    toolGalleryFilter = { type: 'all', value: 'all' };
    renderToolGalleryFilters();
    setToolGalleryTab('grid');
    el.toolGalleryModal.classList.remove('hidden');
    if (el.btnCloseToolGallery) {
      el.btnCloseToolGallery.focus({ preventScroll: true });
    }
  }

  function closeToolGallery() {
    if (!el.toolGalleryModal || !toolGalleryOpen) return;
    toolGalleryOpen = false;
    el.toolGalleryModal.classList.add('hidden');
    if (toolGalleryLastFocus && typeof toolGalleryLastFocus.focus === 'function' && document.contains(toolGalleryLastFocus)) {
      toolGalleryLastFocus.focus({ preventScroll: true });
    }
    toolGalleryLastFocus = null;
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
      if (isVeecoLsaChamber(ch)) {
        el.patentCountBadge.textContent = `Veeco LSA · ${matched.length} Presets`;
      } else if (isScreenFlaChamber(ch)) {
        el.patentCountBadge.textContent = `SCREEN FLA · ${matched.length} Presets`;
      } else if (isHeliosChamber(ch)) {
        el.patentCountBadge.textContent = `Helios® XP · ${matched.length} Presets`;
      } else if (isPyraChamber(ch)) {
        el.patentCountBadge.textContent = `Pyra · ${matched.length} Presets`;
      } else if (isDsaChamber(ch)) {
        el.patentCountBadge.textContent = `DSA · ${matched.length} Presets`;
      } else {
        el.patentCountBadge.textContent = ch.isAtmospheric
          ? `常壓 · ${matched.length} Patents`
          : `真空 · ${matched.length} Patents`;
      }
    }
    for (const preset of matched) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.dataset.preset = preset.id;
      const yearText = (preset.year !== undefined && preset.year !== null && String(preset.year).trim() !== '')
        ? String(preset.year)
        : '';
      btn.title = yearText
        ? `${preset.patentId} (${yearText}) — ${preset.patentTitle}`
        : `${preset.patentId} — ${preset.patentTitle}`;

      const head = document.createElement('span');
      head.className = 'p-head';
      const tagSpan = document.createElement('span');
      tagSpan.className = 'p-tag';
      tagSpan.textContent = preset.tag;
      const yearSpan = document.createElement('span');
      yearSpan.className = 'p-year';
      yearSpan.textContent = (isScreenFlaChamber(ch) || isVeecoLsaChamber(ch))
        ? (yearText && !String(preset.tag || '').includes(yearText) ? yearText : '')
        : (isHeliosChamber(ch) && yearText
          ? `${ch.vendor || 'Mattson'} · ${yearText}`
          : yearText);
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
    const isDiff = !!ch.isDifferentialPressure;
    const isPyra = isPyraChamber(ch);
    const isHelios = isHeliosChamber(ch);
    const isFla = isScreenFlaChamber(ch);
    const mode = isDiff ? (isFla ? 'fla_diff' : 'dsa_diff') : (isFla ? 'fla_atm' : (isHelios ? 'helios_atm' : (isPyra ? 'pyra_subatm' : (ch.isAtmospheric ? 'atm' : 'vac'))));
    if (renderedPressureMode === mode) return;
    renderedPressureMode = mode;

    if (el.rtpPressureControls) el.rtpPressureControls.classList.toggle('hidden', isDiff);
    if (el.dsaPressureControls) el.dsaPressureControls.classList.toggle('hidden', !isDiff);

    if (isDiff) {
      if (el.pressureSectionTitle) {
        el.pressureSectionTitle.textContent = isFla
          ? '3. 腔體正壓 · Gauge (+0.2 kPa / +1.5T)'
          : '3. 腔體差壓 · Gauge (+2T vs Atm)';
      }
      if (el.pcvLabelText) {
        el.pcvLabelText.textContent = isFla
          ? 'Gate Valve 側排氣節流閥 (正壓控壓)'
          : 'Door-side 排氣控壓閥 (Diff. Exhaust)';
      }
      if (el.dsaGaugeChips) {
        const diffChips = isFla
          ? [[0, '0'], [0.75, '+0.1kPa'], [1.5, '+0.2kPa (+1.5T)'], [3.75, '+0.5kPa'], [7.5, '+1.0kPa']]
          : [[0, '0'], [1, '+1'], [2, '+2.0'], [5, '+5'], [10, '+10']];
        el.dsaGaugeChips.textContent = '';
        for (const [val, txt] of diffChips) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'chip';
          b.dataset.val = String(val);
          b.textContent = txt;
          el.dsaGaugeChips.appendChild(b);
        }
      }
      return;
    }

    el.pressureInput.min = ch.minPressureTorr || (ch.isAtmospheric ? 700 : 1);
    el.pressureInput.max = ch.maxPressureTorr || (ch.isAtmospheric ? 800 : 900);
    if (el.pressureSectionTitle) {
      el.pressureSectionTitle.textContent = isFla
        ? '3. 腔體壓力 · ATM 低氧 N₂ (~760T，實機未揭露)'
        : (isHelios
          ? '3. 腔體壓力 · ATM 常壓 (740–780T · O₂<1ppm)'
          : (isPyra
            ? '3. 腔體壓力 · PYRA 減壓 / 常壓 (18–760T)'
            : (ch.isAtmospheric
              ? '3. 腔體壓力 · ATM Pressure (~760T)'
              : '3. 腔體壓力 · Pressure (PCV 84)')));
    }
    if (el.pcvLabelText) {
      el.pcvLabelText.textContent = isFla
        ? '常壓對側排氣節流閥 (ATM Exhaust)'
        : (isHelios
          ? '常壓排氣背壓控制 (ATM Door-side Exhaust)'
          : (isPyra
            ? '共用單一控壓閥 PCV (Site A + Site B 匯流 → Pump)'
            : (ch.isAtmospheric
              ? '排氣節流閥 (Atm Exhaust)'
              : 'PCV 84 蝶閥開度')));
    }
    const chipSpecs = (isHelios || isFla)
      ? [[740, '740'], [750, '750'], [760, '760 atm'], [770, '770'], [780, '780']]
      : (isPyra
        ? [[18, '18'], [100, '100'], [300, '300'], [530, '530'], [760, '760 atm']]
        : (ch.isAtmospheric
          ? [[740, '740'], [750, '750'], [760, '760 atm'], [770, '770'], [775, '775']]
          : [[5, '5'], [10, '10'], [50, '50'], [100, '100'], [300, '300'], [760, '760 atm']]));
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

  function syncBottomPanelsForMode(isDsa, isPyra, isHelios, isFla, isLsa) {
    if (el.bottomChartModeSelect) {
      const optLsa = el.bottomChartModeSelect.querySelector('option[value="lsa_time"]');
      const optFla = el.bottomChartModeSelect.querySelector('option[value="fla_time"]');
      const optDsa = el.bottomChartModeSelect.querySelector('option[value="dsa_time"]');
      const optRec = el.bottomChartModeSelect.querySelector('option[value="recipe"]');
      const optWt = el.bottomChartModeSelect.querySelector('option[value="wafer_temp"]');
      if (optLsa) optLsa.classList.toggle('hidden', !isLsa);
      if (optFla) optFla.classList.toggle('hidden', !isFla);
      if (optDsa) optDsa.classList.toggle('hidden', !isDsa);
      if (optRec) optRec.classList.toggle('hidden', isDsa || !!isFla || !!isLsa);
      if (optWt) optWt.classList.toggle('hidden', isDsa || !!isPyra || !!isHelios || !!isFla || !!isLsa);

      if (isLsa && (bottomChartMode === 'recipe' || bottomChartMode === 'wafer_temp' || bottomChartMode === 'dsa_time' || bottomChartMode === 'fla_time')) {
        bottomChartMode = 'lsa_time';
      } else if (!isLsa && bottomChartMode === 'lsa_time') {
        bottomChartMode = isFla ? 'fla_time' : (isDsa ? 'dsa_time' : 'recipe');
      } else if (isFla && (bottomChartMode === 'recipe' || bottomChartMode === 'wafer_temp' || bottomChartMode === 'dsa_time')) {
        bottomChartMode = 'fla_time';
      } else if (!isFla && bottomChartMode === 'fla_time') {
        bottomChartMode = isDsa ? 'dsa_time' : 'recipe';
      } else if (isDsa && (bottomChartMode === 'recipe' || bottomChartMode === 'wafer_temp')) {
        bottomChartMode = 'dsa_time';
      } else if (!isDsa && bottomChartMode === 'dsa_time') {
        bottomChartMode = 'recipe';
      } else if ((isPyra || isHelios) && bottomChartMode === 'wafer_temp') {
        bottomChartMode = 'recipe';
      }
      el.bottomChartModeSelect.value = bottomChartMode;
    }

    if (el.bottomLeftTitle) {
      if (bottomChartMode === 'lsa_time') {
        el.bottomLeftTitle.textContent = 'Fig. 2  LSA 表層/背面熱曲線 T(t) (ms)';
      } else if (bottomChartMode === 'fla_time') {
        el.bottomLeftTitle.textContent = 'Fig. 2  FLA 兩段式溫度曲線：預熱平台 + 閃光尖峰 T(t) (ms)';
      } else if (bottomChartMode === 'dsa_time') {
        el.bottomLeftTitle.textContent = 'Fig. 2  DSA 毫秒表層溫度尖峰曲線 T(t) (ms)';
      } else if (bottomChartMode === 'recipe') {
        el.bottomLeftTitle.textContent = 'Fig. 2  Recipe 溫度曲線 T(t)';
      } else if (bottomChartMode === 'transient') {
        el.bottomLeftTitle.textContent = 'Fig. 2  瞬態歷程：O₂ 吹掃 (log₁₀) 與晶圓溫度';
      } else if (bottomChartMode === 'wafer_temp') {
        el.bottomLeftTitle.textContent = 'Fig. 2  晶圓徑向溫度 P1–P7 與 7 區燈管功率';
      } else {
        el.bottomLeftTitle.textContent = 'Fig. 2  晶圓徑向剖面 (−R → +R)';
      }
    }

    if (el.btnRunRecipe) {
      el.btnRunRecipe.style.display = (!isDsa && !isFla && !isLsa && bottomChartMode === 'recipe') ? 'inline-block' : 'none';
    }
    if (el.recipeTimeScaleGroup) {
      el.recipeTimeScaleGroup.classList.toggle('hidden', isDsa || !!isFla || !!isLsa);
    }

    if (isDsa || isFla || isLsa) {
      if (el.btnToggleRecipeEditor) el.btnToggleRecipeEditor.classList.add('hidden');
      if (el.customRecipeEditor) el.customRecipeEditor.classList.add('hidden');
      if (el.btnToggleDsaSpec) {
        el.btnToggleDsaSpec.classList.remove('hidden');
        el.btnToggleDsaSpec.classList.toggle('active-toggle', dsaShowSpecTable);
        el.btnToggleDsaSpec.textContent = dsaShowSpecTable ? '深度剖面 T(z)' : '製程規格';
      }
      if (el.dsaDepthWrap) el.dsaDepthWrap.classList.toggle('hidden', dsaShowSpecTable);
      if (el.recipeSpecBody) el.recipeSpecBody.classList.toggle('hidden', !dsaShowSpecTable);
      if (el.bottomRightTitle) {
        if (isLsa) {
          el.bottomRightTitle.textContent = dsaShowSpecTable
            ? 'Table 1  LSA 製程功能與規格說明'
            : 'Fig. 3  LSA 尖峰深度溫度剖面 T(z) (0–775 µm)';
        } else if (isFla) {
          el.bottomRightTitle.textContent = dsaShowSpecTable
            ? 'Table 1  FLA 製程功能與規格說明'
            : 'Fig. 3  FLA 尖峰深度溫度剖面 T(z) (0–780 µm)';
        } else {
          el.bottomRightTitle.textContent = dsaShowSpecTable
            ? 'Table 1  DSA 製程功能與規格說明'
            : 'Fig. 3  尖峰瞬間深度溫度剖面 T(z) (0–780 µm)';
        }
      }
    } else {
      if (el.btnToggleDsaSpec) el.btnToggleDsaSpec.classList.add('hidden');
      if (el.dsaDepthWrap) el.dsaDepthWrap.classList.add('hidden');
      if (el.btnToggleRecipeEditor) el.btnToggleRecipeEditor.classList.remove('hidden');
      if (el.customRecipeEditor) el.customRecipeEditor.classList.toggle('hidden', !recipeEditorOpen);
      if (el.recipeSpecBody) el.recipeSpecBody.classList.toggle('hidden', recipeEditorOpen);
      if (el.bottomRightTitle) {
        el.bottomRightTitle.textContent = recipeEditorOpen
          ? 'Custom Recipe Editor  自訂步驟編輯器'
          : 'Table 1  Recipe 製程功能與規格說明';
      }
    }
  }

  function syncControlsFromSolver() {
    const p = solver.params;
    const ch = solver.getChamber();
    const isDsa = isDsaChamber(ch);
    const isPyra = isPyraChamber(ch);
    const isHelios = isHeliosChamber(ch);
    const isFla = isScreenFlaChamber(ch);
    const isLsa = isVeecoLsaChamber(ch);

    renderPresetGridForChamber(p.chamberId);
    renderPressureControlsForChamber(ch);

    updateActiveToolCard(ch);
    el.chamberDesc.textContent = ch.description;
    if (isLsa) {
      el.platformBadge.textContent = 'Veeco LSA 開放常壓';
    } else if (isFla) {
      const gFla = Number.isFinite(p.gaugePressureTorr) ? p.gaugePressureTorr : (ch.defaultGaugePressureTorr || 1.5);
      const kPaFla = (gFla * 101.325 / 760.0).toFixed(2);
      el.platformBadge.textContent = `LA-3000-U +${kPaFla}kPa`;
    } else if (isHelios) {
      el.platformBadge.textContent = 'Helios® XP 常壓';
    } else if (isPyra) {
      el.platformBadge.textContent = 'Producer® Pyra® 微減壓';
    } else if (isDsa && ch.isDifferentialPressure) {
      const gNow = Number.isFinite(p.gaugePressureTorr) ? p.gaugePressureTorr : 2.0;
      el.platformBadge.textContent = `${ch.platform} ${gNow >= 0 ? '+' : ''}${gNow.toFixed(1)}T`;
    } else {
      el.platformBadge.textContent = isDsa
        ? `${ch.platform} 常壓`
        : (ch.isAtmospheric ? `${ch.platform} 常壓` : `${ch.platform} 真空`);
    }
    if (toolGalleryOpen) {
      renderToolGalleryCards();
    }

    // Toggle LSA / FLA / Helios / Pyra / DSA / RTP sidebar controls, strips, and inapplicable fault items
    if (el.pressureControlSection) el.pressureControlSection.classList.toggle('hidden', isLsa);
    if (el.gasFlowSection) el.gasFlowSection.classList.toggle('hidden', isLsa);
    if (el.rtpThermalMechanicalSection) el.rtpThermalMechanicalSection.classList.toggle('hidden', isLsa);
    if (el.transientStudiesSection) el.transientStudiesSection.classList.toggle('hidden', isLsa);
    if (el.faultSection) el.faultSection.classList.toggle('hidden', isLsa);
    if (el.mwbcRow) el.mwbcRow.classList.toggle('hidden', ch.id === 'radiance_300' || isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.mwbcInfoLine) el.mwbcInfoLine.classList.toggle('hidden', ch.id === 'radiance_300' || isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.lowerPurgeGroup) el.lowerPurgeGroup.classList.toggle('hidden', ch.id === 'radiance_300' || ch.id === 'vulcan_300' || isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.dsaControlSection) el.dsaControlSection.classList.toggle('hidden', !isDsa);
    if (el.heliosControlSection) el.heliosControlSection.classList.toggle('hidden', !isHelios);
    if (el.flaControlSection) el.flaControlSection.classList.toggle('hidden', !isFla);
    if (el.lsaControlSection) el.lsaControlSection.classList.toggle('hidden', !isLsa);
    if (el.waferTempGroup) el.waferTempGroup.classList.toggle('hidden', isDsa || isFla || isLsa);
    if (el.rpmGroup) el.rpmGroup.classList.toggle('hidden', isDsa || isPyra || isFla || isLsa);
    const hasLiftPins = !!(ch && ch.hasLiftPins && !isHelios && !isFla && !isLsa);
    const hasRingTilt = !!(ch && isHelios && ch.hasRingTilt);
    const hasLiftArm = !!(ch && isFla && ch.hasLiftArm);
    const showTransferCtrl = hasLiftPins || hasRingTilt || hasLiftArm;
    if (el.liftPinsGroup) el.liftPinsGroup.classList.toggle('hidden', !showTransferCtrl);
    if (showTransferCtrl) {
      const lpState = typeof solver.getLiftPinState === 'function'
        ? solver.getLiftPinState()
        : { supported: hasLiftPins, hasRingTilt, hasLiftArm, raised: !!p.liftPinsRaised, ringTiltRaised: hasRingTilt && !!p.liftPinsRaised, liftArmRaised: hasLiftArm && !!p.liftPinsRaised, count: ch.liftPinCount || 3, pcrMm: ch.liftPinPcrMm || 95 };
      const isRaised = hasRingTilt ? !!lpState.ringTiltRaised : (hasLiftArm ? !!lpState.liftArmRaised : !!lpState.raised);
      const isVulcan = !!(ch && ch.id === 'vulcan_300');
      if (el.btnLiftPinsRetract) {
        el.btnLiftPinsRetract.textContent = isVulcan
          ? '製程位 (高位)'
          : (hasRingTilt ? '水平 (Process)' : '縮回 (Process)');
        el.btnLiftPinsRetract.classList.toggle('active', !isRaised);
        el.btnLiftPinsRetract.setAttribute('aria-pressed', String(!isRaised));
      }
      if (el.btnLiftPinsRaise) {
        el.btnLiftPinsRaise.textContent = isVulcan
          ? '傳片位 (螺桿降下)'
          : (hasRingTilt
            ? '單邊抬起 (Transfer)'
            : (hasLiftArm ? '頂起晶圓 (Transfer)' : '頂起 (Load/Unload)'));
        el.btnLiftPinsRaise.classList.toggle('active', isRaised);
        el.btnLiftPinsRaise.setAttribute('aria-pressed', String(isRaised));
      }
      if (el.liftPinsStatusBadge) {
        el.liftPinsStatusBadge.textContent = isVulcan
          ? (isRaised ? '傳片位 · 支撐降下 ↓' : '製程位 · 支撐高位')
          : (hasRingTilt
            ? (isRaised ? '單邊抬起 Tilt ↑' : '水平製程 0°')
            : (hasLiftArm
              ? (isRaised ? 'Lift Arm 頂起晶圓 ↑' : '縮回 (放於凸點板)')
              : (isRaised ? '頂起 Transfer' : '縮回 Process')));
        el.liftPinsStatusBadge.className = isRaised ? 'tag tag-warn' : 'tag tag-blue';
      }
      if (el.liftPinsInfoLine) {
        const pcrDisp = Math.round(lpState.pcrMm || 95);
        const cntDisp = lpState.count || 3;
        el.liftPinsInfoLine.classList.toggle('warn', isRaised);
        el.liftPinsInfoLine.classList.remove('off');
        if (isVulcan) {
          el.liftPinsInfoLine.textContent = isRaised
            ? '螺桿降下四層旋轉支撐至 Slit Valve 下方 · 780µm 晶圓坐落 3× 固定頂針 · Robot Blade 從下方伸入取放 · 0 RPM'
            : '3× 固定石英頂針 (144) 立於下石英窗 · 四層旋轉支撐位於製程高位';
        } else if (hasRingTilt) {
          el.liftPinsInfoLine.textContent = isRaised
            ? 'Tilt Cylinder 下壓 → Seesaw (Fulcrum 58500059) 頂起左側石英支撐件 · 旋轉停止 · Robot 從支撐件下方進片放 Pin'
            : '水平製程 (0°) · 左側門端上方 Tilt Cylinder ＋ Seesaw (Fulcrum 58500059) 歸位';
        } else if (hasLiftArm) {
          el.liftPinsInfoLine.textContent = isRaised
            ? 'Bump Plate 固定不動 · 12點單側 Lift Arm 頂起 780µm 晶圓對齊 9點 Gate Valve · 閃光聯鎖待機'
            : 'Bump Plate 固定不動 · 12點單側 Lift Arm 縮回於下方 · 晶圓背面坐落於微凸點上 (0 RPM 靜止)';
        } else if (isDsa) {
          el.liftPinsInfoLine.textContent = isRaised
            ? 'Chuck Vac: OFF · Shadow Pins(232) 先頂起 SiC Shadow Ring(高位) ＋ Lift Pins(230) 頂起晶圓'
            : `Chuck Vac: ON · 3× Wafer Lift Pins(r=${pcrDisp}mm) + 3× Shadow Pins(r=158mm) 縮回 · SiC Shadow Ring 就位`;
        } else if (isPyra) {
          el.liftPinsInfoLine.textContent = isRaised
            ? 'Chuck Vac: OFF (Released) · 雙站同步頂起 · 對齊 Slit Valve'
            : `Chuck Vac: ON (Clamped) · 雙站 ${cntDisp}×120° 頂針縮回於加熱盤導孔 (r=${pcrDisp}mm)`;
        } else {
          el.liftPinsInfoLine.textContent = isRaised
            ? `Transfer / Pins Up · 對齊 Slit Valve · 旋轉停止`
            : (ch.heatingSide === 'bottom'
              ? `${cntDisp}×120° 頂針 · r=${pcrDisp} mm · 縮回於下石英窗安全位`
              : `${cntDisp}×120° 頂針 · r=${pcrDisp} mm · 縮回於底反射板安全位`);
        }
      }
    }
    if (el.liftPinsGroup) {
      const fixedVulcanPins = !!(ch && ch.id === 'vulcan_300');
      const pinLabel = el.liftPinsGroup.querySelector('label');
      if (pinLabel) {
        if (pinLabel.dataset.defaultTitle === undefined) pinLabel.dataset.defaultTitle = pinLabel.title;
        pinLabel.textContent = fixedVulcanPins
          ? '四層支撐升降 (螺桿傳片)'
          : (hasRingTilt
            ? 'Guide Ring 傾斜 (Ring-Tilt)'
            : (hasLiftArm
              ? '單側 Lift Arm 升降 (LA-3000-U)'
              : (isDsa ? '頂針 / Shadow Ring 升降' : '頂針狀態 Lift Pins')));
        pinLabel.title = fixedVulcanPins
          ? 'AMAT Vantage® Vulcan®：3 支固定式石英頂針 (144) 立於下石英窗；傳片時外部螺桿降下四層旋轉支撐，使 780µm 晶圓留於固定頂針上供 Robot Blade 由 Slit Valve 下方取放'
          : (hasRingTilt
            ? 'Mattson Helios® XP：左側門端上方 Tilt Cylinder 下壓 Seesaw 繞中間支點 Fulcrum (58500059) 頂起左側石英支撐件與 Guide Ring，讓 Robot 從支撐件下方進片放於 Pin 上'
            : (hasLiftArm
              ? 'SCREEN LA-3000-U：Quartz Bump Plate 固定不動，製程時 12 點鐘單側 Lift Arm 縮回於下方、晶圓坐落微凸點；傳片時 12 點鐘 Lift Arm 向上頂起晶圓對齊 9 點鐘 Gate Valve'
              : (isDsa
                ? 'US7923280B2 兩段式傳片：較長 Shadow Pins (232) 先頂起 SiC Shadow Ring 至高位，Wafer Lift Pins (230) 再頂起晶圓供 Robot 取放'
                : pinLabel.dataset.defaultTitle)));
      }
      if (el.liftPinsToggle) el.liftPinsToggle.classList.remove('hidden');
    }
    if (el.rtpThermalSection) el.rtpThermalSection.classList.toggle('hidden', isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.thermalStrip) el.thermalStrip.classList.toggle('hidden', isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.dsaKpiStrip) el.dsaKpiStrip.classList.toggle('hidden', !isDsa);
    if (el.pyraKpiStrip) el.pyraKpiStrip.classList.toggle('hidden', !isPyra);
    if (el.heliosKpiStrip) el.heliosKpiStrip.classList.toggle('hidden', !isHelios);
    if (el.flaKpiStrip) el.flaKpiStrip.classList.toggle('hidden', !isFla);
    if (el.lsaKpiStrip) el.lsaKpiStrip.classList.toggle('hidden', !isLsa);
    if (el.btnSpikeRun) el.btnSpikeRun.classList.toggle('hidden', isDsa || isFla || isLsa);
    if (el.faultItemLamp) el.faultItemLamp.classList.toggle('hidden', isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.faultItemPyro) el.faultItemPyro.classList.toggle('hidden', isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.faultItemRefl) el.faultItemRefl.classList.toggle('hidden', isDsa || isPyra || isHelios || isFla || isLsa);
    if (el.thermalMechSectionTitle) {
      el.thermalMechSectionTitle.textContent = isFla
        ? '5. 石英腔窗冷卻 · Quartz Window'
        : (isHelios
          ? '5. 熱場與旋轉 · Thermal & Rotation'
          : (isPyra
            ? '5. 加熱盤與頂針 · Heater & Lift Pins'
            : (isDsa
              ? '6. 光學視窗冷卻 · Optics Window'
              : '5. 熱場與旋轉 · Thermal & Maglev')));
    }

    // Sync Veeco LSA101® Pure Single-Beam Rofin CO2 10.6 µm LSA controls when in LSA mode
    if (isLsa && lsaThermalModel) {
      const lst = lsaThermalModel.getState();
      if (el.lsaBeamModeBadge) {
        el.lsaBeamModeBadge.textContent = 'Single Beam';
      }
      if (el.lsaChuckInput) el.lsaChuckInput.value = Math.round(lst.T_chuck);
      if (el.lsaChuckSlider) el.lsaChuckSlider.value = Math.round(lst.T_chuck);
      if (el.lsaChuckChips) updateChipActive(el.lsaChuckChips, lst.T_chuck);

      const dDisp = lst.dwellTimeMs >= 1 ? lst.dwellTimeMs.toFixed(1) : lst.dwellTimeMs.toFixed(2);
      if (el.lsaDwellInput) el.lsaDwellInput.value = dDisp;
      if (el.lsaDwellSlider) el.lsaDwellSlider.value = lsaDwellToSlider(lst.dwellTimeMs);
      if (el.lsaDwellChips) updateChipActive(el.lsaDwellChips, lst.dwellTimeMs);

      const pDisp = Math.abs(lst.laserPowerDensityKwCm2 - Math.round(lst.laserPowerDensityKwCm2)) > 0.05
        ? lst.laserPowerDensityKwCm2.toFixed(1)
        : String(Math.round(lst.laserPowerDensityKwCm2));
      if (el.lsaPowerInput) el.lsaPowerInput.value = pDisp;
      if (el.lsaPowerSlider) el.lsaPowerSlider.value = pDisp;
      if (el.lsaPowerChips) updateChipActive(el.lsaPowerChips, lst.laserPowerDensityKwCm2);

      if (el.lsaInfoLine) {
        const fluDisp = Number.isFinite(lst.absorbedFluenceJCm2) ? lst.absorbedFluenceJCm2.toFixed(1) : '0.0';
        el.lsaInfoLine.textContent = `Chuck ${Math.round(lst.T_chuck)}°C → Peak ~${Math.round(lst.T_peak_surface)}°C · ${pDisp} kW/cm² (${fluDisp} J/cm² abs) · vₓ ${Math.round(lst.scanSpeedMmS)} mm/s`;
      }
    }

    // Sync SCREEN LA-3000-F Xenon FLA controls when in FLA mode
    if (isFla && flaThermalModel) {
      const fst = flaThermalModel.getState();
      if (el.flaPreheatInput) el.flaPreheatInput.value = Math.round(fst.T_preheat);
      if (el.flaPreheatSlider) el.flaPreheatSlider.value = Math.round(fst.T_preheat);
      if (el.flaPreheatChips) updateChipActive(el.flaPreheatChips, fst.T_preheat);

      if (el.flaPulseModeToggle) {
        el.flaPulseModeToggle.querySelectorAll('.chip').forEach((b) => {
          b.classList.toggle('active', b.dataset.val === fst.pulseMode);
        });
      }
      if (el.flaPulseModeBadge) {
        el.flaPulseModeBadge.textContent = fst.pulseModeLabel;
      }

      if (el.flaPulseWidthInput) el.flaPulseWidthInput.value = fst.pulseWidthMs.toFixed(1);
      if (el.flaPulseWidthSlider) el.flaPulseWidthSlider.value = fst.pulseWidthMs.toFixed(1);
      if (el.flaPulseWidthChips) updateChipActive(el.flaPulseWidthChips, fst.pulseWidthMs);

      if (el.flaEnergyInput) el.flaEnergyInput.value = fst.energyDensityJcm2.toFixed(1);
      if (el.flaEnergySlider) el.flaEnergySlider.value = fst.energyDensityJcm2.toFixed(1);
      if (el.flaEnergyChips) updateChipActive(el.flaEnergyChips, fst.energyDensityJcm2);

      if (el.flaInfoLine) {
        el.flaInfoLine.textContent = `Preheat ${Math.round(fst.T_preheat)}°C → Peak ${Math.round(fst.T_peak_surface)}°C · 背面 ${Math.round(fst.T_backside_at_peak)}°C · z₅₀ ${fst.thermalDiffusionLengthUm.toFixed(0)}µm`;
      }
    }

    // Sync Mattson Helios® XP DTEC & Ripple™ controls when in Helios mode
    if (isHelios && heliosThermalModel) {
      const hst = heliosThermalModel.getState();
      const topPct = Math.round(hst.topPowerPct);
      const botPct = 100 - topPct;
      if (el.heliosDtecSlider) el.heliosDtecSlider.value = String(topPct);
      if (el.heliosDtecVal) el.heliosDtecVal.textContent = `上 ${topPct}% / 下 ${botPct}%`;
      if (el.heliosDtecChips) updateChipActive(el.heliosDtecChips, topPct);
      if (el.heliosRippleToggle) {
        el.heliosRippleToggle.querySelectorAll('.chip').forEach((b) => {
          b.classList.toggle('active', (b.dataset.val === 'on') === !!hst.rippleActiveComp);
        });
      }
      if (el.heliosRippleInfo) {
        el.heliosRippleInfo.classList.toggle('off', !hst.rippleActiveComp);
        el.heliosRippleInfo.textContent = `Wafer+Lamp Pyro · ${hst.rippleActiveComp ? 'Active' : '固定'} ε_eff ${hst.emissivityEff.toFixed(2)} · ${hst.mbcStatus}`;
      }
      if (el.heliosAtmInfo) {
        el.heliosAtmInfo.textContent = `ATM ${Math.round(p.pressureTorr)} Torr · O₂ < 1 ppm · 6×60° 薄型 SiC Guide Ring / HotShield™ · ${Math.round(p.rpm)} RPM`;
      }
    }

    // Sync DSA Laser, Preheat & Vacuum Chuck controls when in Astra DSA mode
    if (isDsa && dsaThermalModel) {
      const dst = dsaThermalModel.getState();
      if (el.dsaPreheatInput) el.dsaPreheatInput.value = Math.round(dst.preheatTempC);
      if (el.dsaPreheatSlider) el.dsaPreheatSlider.value = Math.round(dst.preheatTempC);
      if (el.dsaPreheatChips) updateChipActive(el.dsaPreheatChips, dst.preheatTempC);

      if (el.dsaChuckVacToggle) {
        el.dsaChuckVacToggle.querySelectorAll('.chip').forEach((b) => {
          b.classList.toggle('active', (b.dataset.val === 'on') === !!dst.vacuumChuckClamped);
        });
      }
      if (el.dsaChuckVacInfo) {
        el.dsaChuckVacInfo.classList.toggle('off', !dst.vacuumChuckClamped);
        el.dsaChuckVacInfo.textContent = `${dst.chuckVacStatusLabel} · 均勻度 ${dst.chuckBacksideUniformityPct.toFixed(1)}% · h_c ${(dst.chuckContactConductanceWm2K / 1000).toFixed(1)} kW/m²K`;
      }

      if (el.dsaPowerInput) el.dsaPowerInput.value = Math.round(dst.laserPowerDensityKwCm2);
      if (el.dsaPowerSlider) el.dsaPowerSlider.value = Math.round(dst.laserPowerDensityKwCm2);
      if (el.dsaPowerChips) updateChipActive(el.dsaPowerChips, dst.laserPowerDensityKwCm2);

      if (el.dsaSpeedInput) el.dsaSpeedInput.value = Math.round(dst.scanSpeedMmS);
      if (el.dsaSpeedSlider) el.dsaSpeedSlider.value = Math.round(dst.scanSpeedMmS);
      if (el.dsaSpeedChips) updateChipActive(el.dsaSpeedChips, dst.scanSpeedMmS);

      if (el.dsaBeamInput) el.dsaBeamInput.value = Math.round(dst.beamWidthUm);
      if (el.dsaBeamSlider) el.dsaBeamSlider.value = Math.round(dst.beamWidthUm);
      if (el.dsaBeamChips) updateChipActive(el.dsaBeamChips, dst.beamWidthUm);

      if (el.dsaAbsSlider) el.dsaAbsSlider.value = dst.laserAbsorptance.toFixed(2);
      if (el.dsaAbsVal) el.dsaAbsVal.textContent = dst.laserAbsorptance.toFixed(2);
    }

    syncBottomPanelsForMode(isDsa, isPyra, isHelios, isFla, isLsa);

    const hasMwbc = ch.id !== 'radiance_300' && p.mwbcKit !== false;
    if (el.mwbcToggle) {
      el.mwbcToggle.querySelectorAll('.chip').forEach((b) => {
        b.classList.toggle('active', (b.dataset.val === 'on') === hasMwbc);
      });
    }
    if (el.mwbcInfoLine) {
      const covT = Math.round(Math.min(400, p.windowTempC + 0.17 * Math.max(0, p.waferTempC - p.windowTempC)));
      el.mwbcInfoLine.classList.toggle('off', !hasMwbc);
      el.mwbcInfoLine.textContent = ch.id === 'radiance_300'
        ? ''
        : hasMwbc
        ? `多孔透明石英蓋板 (孔數孔徑未揭露，示意 · He經間隙→多孔推定 · 面溫 ~${covT}°C)`
        : '標準金屬反射板（未安裝 MWBC · He 2孔由反射板底面直出）';
    }

    el.gasSelect.value = p.gasId;

    if (ch.isDifferentialPressure) {
      const amb = Number.isFinite(p.ambientAtmTorr) ? p.ambientAtmTorr : (ch.defaultAmbientAtmTorr || 760.0);
      const gauge = Number.isFinite(p.gaugePressureTorr) ? p.gaugePressureTorr : (ch.defaultGaugePressureTorr || 2.0);
      const absP = +(amb + gauge).toFixed(2);
      if (el.dsaAmbientInput) el.dsaAmbientInput.value = amb.toFixed(1);
      if (el.dsaAmbientSlider) el.dsaAmbientSlider.value = amb.toFixed(1);
      if (el.dsaAmbientChips) updateChipActive(el.dsaAmbientChips, amb);
      if (el.dsaGaugeInput) el.dsaGaugeInput.value = gauge.toFixed(1);
      if (el.dsaGaugeSlider) el.dsaGaugeSlider.value = gauge.toFixed(1);
      if (el.dsaGaugeChips) updateChipActive(el.dsaGaugeChips, gauge);
      if (el.dsaPressureSummary) {
        const kPaStr = (gauge * 101.325 / 760.0).toFixed(2);
        el.dsaPressureSummary.textContent = isFla
          ? `${gauge >= 0 ? '+' : ''}${kPaStr} kPa (${gauge >= 0 ? '+' : ''}${gauge.toFixed(1)}T) · ${absP.toFixed(1)}T Abs`
          : `${gauge >= 0 ? '+' : ''}${gauge.toFixed(1)} Torr (Gauge) · ${absP.toFixed(1)} Torr Abs`;
      }
    } else {
      el.pressureInput.value = p.pressureTorr;
      el.pressureSlider.value = pressureToSlider(p.pressureTorr, ch);
      updateChipActive(el.pressureChips, p.pressureTorr);
    }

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
      el.heQuenchGroup.classList.toggle('hidden', isDsa || isPyra || isHelios || isFla || !isVulcan);
      const heVal = (!isDsa && !isPyra && !isHelios && !isFla && isVulcan) ? Math.round(p.heQuenchSccm || 0) : 0;
      el.heQuenchSlider.value = heVal;
      el.heQuenchVal.textContent = heVal > 0 ? `${heVal} sccm (急冷中)` : '0 sccm (待機)';
      updateChipActive(el.heQuenchChips, heVal);
    }

    el.waferTempInput.min = isPyra ? '100' : '200';
    el.waferTempInput.max = isPyra ? '550' : (isHelios ? '1300' : '1350');
    el.waferTempSlider.min = isPyra ? '100' : '200';
    el.waferTempSlider.max = isPyra ? '550' : (isHelios ? '1300' : '1350');
    el.waferTempInput.value = Math.round(p.waferTempC);
    el.waferTempSlider.value = Math.round(p.waferTempC);

    el.windowTempInput.value = p.windowTempC;
    el.windowTempSlider.value = p.windowTempC;
    if (el.windowTempLabel) {
      el.windowTempLabel.textContent = isFla
        ? '上方石英腔窗冷卻溫度 Window'
        : (isHelios
          ? '石英壁／反射罩冷卻溫度'
          : (isPyra
            ? '頂部 Matte Showerhead 溫度'
            : (isDsa
              ? '雷射光學視窗溫度 Window'
              : (ch.heatingSide === 'bottom'
                ? '上冷卻反射板溫度 Lid'
                : '水冷石英窗溫度 Window'))));
    }

    if (el.rpmLabel) {
      el.rpmLabel.textContent = isHelios ? '晶圓旋轉轉速 Rotation' : '磁浮晶圓轉速 Rotation';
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
        el.waferTempLabel.textContent = isHelios
          ? '目標晶圓溫度 Target T (200–1300°C)'
          : (isPyra
            ? '雙區加熱盤目標溫度 Target T'
            : (isPid ? '目標晶圓溫度 Target T' : '晶圓溫度 Wafer Temp'));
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
      const presetCh = C.getChamber(presetObj.chamberId);
      const vendorTag = (presetCh && presetCh.vendor) ? presetCh.vendor : 'AMAT';
      const metaYear = (presetObj.year !== undefined && presetObj.year !== null && String(presetObj.year).trim() !== '')
        ? String(presetObj.year)
        : '';
      if (isScreenFlaChamber(presetCh)) {
        const pidStr = String(presetObj.patentId || '');
        idSpan.textContent = pidStr.includes(vendorTag)
          ? pidStr
          : `${pidStr} (${vendorTag}${metaYear ? ' · ' + metaYear : ''})`;
      } else {
        idSpan.textContent = metaYear
          ? `${presetObj.patentId} (${vendorTag} · ${metaYear})`
          : `${presetObj.patentId} (${vendorTag})`;
      }
      metaRow.appendChild(idSpan);
      if (presetObj.patentUrl) {
        const link = document.createElement('a');
        link.className = 'patent-link';
        link.href = presetObj.patentUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = presetObj.patentId && presetObj.patentId.startsWith('US') ? '專利原文 ↗' : '產品資訊 ↗';
        metaRow.appendChild(link);
      }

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
    syncFaultControlsFromModels();
  }

  function resolveActiveRecipeSpec() {
    if (useCustomRecipeSteps && Array.isArray(customRecipeSteps) && customRecipeSteps.length > 0) {
      return C.buildCustomRecipeSpec(customRecipeSteps, solver.params);
    }
    return C.getRecipeSpec(activePresetId, solver.params);
  }

  function updateRecipeSpecPanel() {
    activeRecipeSpec = resolveActiveRecipeSpec();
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
      el.btnSpikeRun.textContent = activeRecipeSpec.isCustomSteps
        ? `執行自訂曲線 (${activeRecipeSpec.steps.length} 步)`
        : (activeRecipeSpec.isCustom
          ? '執行自訂配方溫度曲線'
          : `執行 ${activeRecipeSpec.patentId} 溫度曲線`);
    }
    if (el.recipeSpecPatentLink) {
      if (activeRecipeSpec.patentUrl) {
        const specYear = (activeRecipeSpec.year !== undefined && activeRecipeSpec.year !== null && String(activeRecipeSpec.year).trim() !== '')
          ? String(activeRecipeSpec.year)
          : '';
        const pidText = String(activeRecipeSpec.patentId || '');
        el.recipeSpecPatentLink.textContent = (specYear && !pidText.includes(specYear))
          ? `${pidText} (${specYear}) ↗`
          : `${pidText} ↗`;
        el.recipeSpecPatentLink.href = activeRecipeSpec.patentUrl;
        el.recipeSpecPatentLink.style.display = 'inline-block';
      } else {
        el.recipeSpecPatentLink.style.display = 'none';
      }
    }
  }

  // =========================================================================
  // Phase 3.1: Custom Multi-Step Recipe Editor
  // =========================================================================
  function renderRecipeEditorTable() {
    if (!el.recipeStepsTbody) return;
    el.recipeStepsTbody.textContent = '';
    const ch = solver.getChamber();
    const isVulcan = ch.heatingSide === 'bottom';

    customRecipeSteps.forEach((step, idx) => {
      const tr = document.createElement('tr');
      tr.dataset.stepIndex = String(idx);
      if (spikeActive && useCustomRecipeSteps && activeRecipeStepIdx === idx) {
        tr.classList.add('active-step');
      }

      const tdIdx = document.createElement('td');
      tdIdx.className = 'col-idx';
      tdIdx.textContent = String(idx + 1);
      tr.appendChild(tdIdx);

      const makeInputTd = (field, type, val, attrs) => {
        const td = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = type;
        inp.className = field === 'name' ? 'cre-input cre-input-name' : 'cre-input';
        inp.value = String(val);
        if (attrs) {
          for (const [k, v] of Object.entries(attrs)) {
            if (k === 'disabled') inp.disabled = !!v;
            else inp.setAttribute(k, String(v));
          }
        }
        const commit = () => {
          if (field === 'name') {
            customRecipeSteps[idx].name = inp.value || `Step ${idx + 1}`;
          } else {
            const num = parseFloat(inp.value);
            if (!Number.isFinite(num)) return;
            if (field === 'durationSec') customRecipeSteps[idx].durationSec = Math.max(0.1, Math.min(600, num));
            else if (field === 'targetTempC') customRecipeSteps[idx].targetTempC = Math.max(50, Math.min(1350, num));
            else if (field === 'carrierFlowSlm') customRecipeSteps[idx].carrierFlowSlm = Math.max(0.5, Math.min(100, num));
            else if (field === 'rpm') customRecipeSteps[idx].rpm = Math.max(0, Math.min(ch.maxRpm || 240, num));
            else if (field === 'heQuenchSccm') customRecipeSteps[idx].heQuenchSccm = Math.max(0, Math.min(500, Math.round(num)));
          }
          useCustomRecipeSteps = true;
          updateRecipeSpecPanel();
          if (bottomChartMode === 'recipe') recipeChart.render();
        };
        inp.addEventListener('change', commit);
        if (field !== 'name') inp.addEventListener('input', commit);
        td.appendChild(inp);
        return td;
      };

      tr.appendChild(makeInputTd('name', 'text', step.name || `Step ${idx + 1}`));
      tr.appendChild(makeInputTd('durationSec', 'number', step.durationSec, { min: 0.1, max: 600, step: 0.5 }));
      tr.appendChild(makeInputTd('targetTempC', 'number', Math.round(step.targetTempC), { min: 50, max: 1350, step: 10 }));
      tr.appendChild(makeInputTd('carrierFlowSlm', 'number', step.carrierFlowSlm, { min: 0.5, max: 100, step: 0.5 }));
      tr.appendChild(makeInputTd('rpm', 'number', Math.round(step.rpm), { min: 0, max: ch.maxRpm || 240, step: 10 }));
      tr.appendChild(makeInputTd('heQuenchSccm', 'number', Math.round(step.heQuenchSccm || 0), {
        min: 0,
        max: 500,
        step: 10,
        disabled: !isVulcan,
        title: isVulcan ? 'Vulcan 上反射板(180) 2 孔 He 急冷 (0–500 sccm；裝 MWBC 時經間隙→多孔蓋板擴散，推定)' : 'Radiance 腔體無上反射板 He 急冷孔'
      }));

      const tdDel = document.createElement('td');
      tdDel.className = 'col-act';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'cre-row-del';
      delBtn.textContent = '×';
      delBtn.title = '刪除此步驟';
      delBtn.addEventListener('click', () => {
        if (customRecipeSteps.length <= 1) return;
        customRecipeSteps.splice(idx, 1);
        useCustomRecipeSteps = true;
        renderRecipeEditorTable();
        updateRecipeSpecPanel();
        if (bottomChartMode === 'recipe') recipeChart.render();
      });
      tdDel.appendChild(delBtn);
      tr.appendChild(tdDel);

      el.recipeStepsTbody.appendChild(tr);
    });
  }

  function toggleRecipeEditor(forceOpen) {
    recipeEditorOpen = typeof forceOpen === 'boolean' ? forceOpen : !recipeEditorOpen;
    if (el.customRecipeEditor) el.customRecipeEditor.classList.toggle('hidden', !recipeEditorOpen);
    if (el.recipeSpecBody) el.recipeSpecBody.classList.toggle('hidden', recipeEditorOpen);
    if (el.btnToggleRecipeEditor) {
      el.btnToggleRecipeEditor.classList.toggle('active-toggle', recipeEditorOpen);
      el.btnToggleRecipeEditor.textContent = recipeEditorOpen ? '規格說明' : '自訂步驟編輯器';
    }
    if (el.bottomRightTitle) {
      el.bottomRightTitle.textContent = recipeEditorOpen
        ? 'Custom Recipe Editor  自訂步驟編輯器'
        : 'Table 1  Recipe 製程功能與規格說明';
    }
    if (recipeEditorOpen) {
      renderRecipeEditorTable();
    }
  }

  function setCustomRecipeSteps(steps, activate) {
    if (!Array.isArray(steps) || steps.length === 0) return;
    customRecipeSteps = C.recipeSpecToSteps({ steps }, solver.params);
    if (activate !== false) {
      useCustomRecipeSteps = true;
    }
    updateRecipeSpecPanel();
    if (recipeEditorOpen) renderRecipeEditorTable();
    if (bottomChartMode === 'recipe') recipeChart.render();
  }

  function applyCustomRecipe(runNow) {
    if (!Array.isArray(customRecipeSteps) || customRecipeSteps.length === 0) {
      customRecipeSteps = C.recipeSpecToSteps(activeRecipeSpec, solver.params);
    }
    useCustomRecipeSteps = true;
    updateRecipeSpecPanel();
    if (bottomChartMode !== 'recipe' && el.bottomChartModeSelect) {
      el.bottomChartModeSelect.value = 'recipe';
      bottomChartMode = 'recipe';
      if (el.bottomLeftTitle) el.bottomLeftTitle.textContent = 'Fig. 2  Recipe 溫度曲線 T(t)';
      if (el.btnRunRecipe) el.btnRunRecipe.style.display = 'inline-block';
    }
    if (recipeEditorOpen) renderRecipeEditorTable();
    recipeChart.render();
    if (runNow) {
      startRecipePlayback();
    }
  }

  if (el.btnToggleRecipeEditor) {
    el.btnToggleRecipeEditor.addEventListener('click', () => toggleRecipeEditor());
  }
  if (el.btnRecipeAddStep) {
    el.btnRecipeAddStep.addEventListener('click', () => {
      const last = customRecipeSteps[customRecipeSteps.length - 1] || {
        targetTempC: solver.params.waferTempC,
        carrierFlowSlm: solver.params.carrierFlowSlm,
        rpm: solver.params.rpm,
        heQuenchSccm: 0
      };
      customRecipeSteps.push({
        name: `Step ${customRecipeSteps.length + 1}`,
        durationSec: 3.0,
        targetTempC: Math.round(last.targetTempC),
        carrierFlowSlm: last.carrierFlowSlm,
        rpm: Math.round(last.rpm),
        heQuenchSccm: 0
      });
      useCustomRecipeSteps = true;
      renderRecipeEditorTable();
      updateRecipeSpecPanel();
      if (bottomChartMode === 'recipe') recipeChart.render();
    });
  }
  if (el.btnRecipeDelStep) {
    el.btnRecipeDelStep.addEventListener('click', () => {
      if (customRecipeSteps.length <= 1) return;
      customRecipeSteps.pop();
      useCustomRecipeSteps = true;
      renderRecipeEditorTable();
      updateRecipeSpecPanel();
      if (bottomChartMode === 'recipe') recipeChart.render();
    });
  }
  if (el.btnRecipeLoadPreset) {
    el.btnRecipeLoadPreset.addEventListener('click', () => {
      const ch = solver.getChamber();
      const basePresetId = (activePresetId && C.PRESETS[activePresetId])
        ? activePresetId
        : (ch.defaultPresetId || 'us7414224');
      const presetSpec = C.getRecipeSpec(basePresetId, solver.params);
      customRecipeSteps = C.recipeSpecToSteps(presetSpec, solver.params);
      useCustomRecipeSteps = true;
      renderRecipeEditorTable();
      updateRecipeSpecPanel();
      if (bottomChartMode === 'recipe') recipeChart.render();
    });
  }
  if (el.btnRecipeApplyRun) {
    el.btnRecipeApplyRun.addEventListener('click', () => applyCustomRecipe(true));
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
    if (solver.params.pcvStuckEnabled) {
      topSolver.setEffectivePressureTorr(solver.getEffectivePressureTorr());
    }
    if (isVeecoLsaChamber()) {
      const lsaSt = lsaThermalModel ? lsaThermalModel.getState() : null;
      topSolver.params.waferTempC = (lsaSt && Number.isFinite(lsaSt.T_chuck)) ? lsaSt.T_chuck : solver.params.waferTempC;
    } else if (isScreenFlaChamber()) {
      const flaSt = flaThermalModel ? flaThermalModel.getState() : null;
      topSolver.params.waferTempC = (flaSt && Number.isFinite(flaSt.currentSurfaceTempC)) ? flaSt.currentSurfaceTempC : solver.params.waferTempC;
    } else if (isHeliosChamber()) {
      const helSt = heliosThermalModel ? heliosThermalModel.getState() : null;
      topSolver.params.waferTempC = (helSt && Number.isFinite(helSt.waferMeanTempC)) ? helSt.waferMeanTempC : solver.params.waferTempC;
    } else if (isPyraChamber()) {
      const pySt = pyraThermalModel ? pyraThermalModel.getState() : null;
      topSolver.params.waferTempC = (pySt && Number.isFinite(pySt.waferMeanTempC)) ? pySt.waferMeanTempC : solver.params.waferTempC;
      topSolver.pcvOpenPct = solver.metrics.pcvOpenPct;
      topSolver.pcvAlarm = !!solver.metrics.pcvAlarm;
    } else if (isDsaChamber()) {
      topSolver.params.waferTempC = dsaThermalModel ? dsaThermalModel.preheatTempC : solver.params.waferTempC;
    } else if (thermalModel && thermalModel.controlMode === 'pid' && typeof solver.metrics.waferMeanTempC === 'number') {
      topSolver.params.waferTempC = solver.metrics.waferMeanTempC;
    } else {
      topSolver.params.waferTempC = solver.params.waferTempC;
    }
    stepTopSolverExact(dt);
    if (spikeActive && !isDsaChamber() && !isScreenFlaChamber() && !isVeecoLsaChamber()) {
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
    useCustomRecipeSteps = false;
    activeRecipeStepIdx = -1;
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
    const isDsaPreset = chPreset.chamberArch === 'laser_dsa';
    const isPyraPreset = chPreset.chamberArch === 'pyra_anneal';
    const isHeliosPreset = chPreset.chamberArch === 'mattson_helios';
    const isFlaPreset = chPreset.chamberArch === 'screen_fla';
    const isLsaPreset = chPreset.chamberArch === 'veeco_lsa';
    const patch = {
      chamberId: chPreset.id,
      gasId: preset.gasId,
      pressureTorr: preset.pressureTorr,
      carrierFlowSlm: preset.carrierFlowSlm,
      lowerPurgeSlm: preset.lowerPurgeSlm !== undefined ? preset.lowerPurgeSlm : (chPreset.defaultLowerPurgeSlm !== undefined ? chPreset.defaultLowerPurgeSlm : 2.0),
      heQuenchSccm: 0,
      o2SetPpm: preset.o2SetPpm,
      waferTempC: isLsaPreset && preset.chuckTempC !== undefined
        ? preset.chuckTempC
        : ((isDsaPreset || isFlaPreset) && preset.preheatTempC !== undefined ? preset.preheatTempC : preset.waferTempC),
      chuckTempC: isLsaPreset && preset.chuckTempC !== undefined ? preset.chuckTempC : 400,
      windowTempC: preset.windowTempC,
      rpm: (isDsaPreset || isPyraPreset || isFlaPreset || isLsaPreset) ? 0 : (preset.rpm !== undefined ? preset.rpm : (chPreset.defaultRpm || 90)),
      dtecTopRatio: isHeliosPreset ? (preset.dtecTopRatio !== undefined ? preset.dtecTopRatio : 0.50) : 0.50,
      liftPinsRaised: false,
      exhaustArcDeg: chPreset.exhaustArcDeg || 16,
      slitValveType: chPreset.slitValveType || 'vulcan_lmotion'
    };
    if (chPreset.isDifferentialPressure) {
      const amb = preset.ambientAtmTorr !== undefined ? preset.ambientAtmTorr : (chPreset.defaultAmbientAtmTorr || 760.0);
      const gauge = preset.gaugePressureTorr !== undefined ? preset.gaugePressureTorr : (chPreset.defaultGaugePressureTorr || 2.0);
      patch.ambientAtmTorr = amb;
      patch.gaugePressureTorr = gauge;
      patch.pressureTorr = +(amb + gauge).toFixed(2);
    }
    if (isLsaPreset && lsaThermalModel) {
      lsaThermalModel.reset({
        chuckTempC: preset.chuckTempC !== undefined ? preset.chuckTempC : 400,
        dwellTimeMs: preset.dwellTimeMs !== undefined ? preset.dwellTimeMs : 0.4,
        laserPowerDensityKwCm2: preset.laserPowerDensityKwCm2 !== undefined ? preset.laserPowerDensityKwCm2 : 58.5,
        envTempC: 25
      });
      dsaShowSpecTable = false;
      bottomChartMode = 'lsa_time';
    } else if (isFlaPreset && flaThermalModel) {
      flaThermalModel.reset({
        preheatTempC: preset.preheatTempC !== undefined ? preset.preheatTempC : 450,
        pulseMode: preset.pulseMode || 'single',
        pulseWidthMs: preset.pulseWidthMs !== undefined ? preset.pulseWidthMs : 0.8,
        soakDurationMs: preset.soakDurationMs !== undefined ? preset.soakDurationMs : 4.0,
        energyDensityJcm2: preset.energyDensityJcm2 !== undefined ? preset.energyDensityJcm2 : 27.0,
        envTempC: preset.windowTempC !== undefined ? preset.windowTempC : 55
      });
      dsaShowSpecTable = false;
      bottomChartMode = 'fla_time';
    } else if (isHeliosPreset && heliosThermalModel) {
      heliosThermalModel.setParams({
        targetTempC: preset.waferTempC,
        dtecTopRatio: patch.dtecTopRatio,
        reflectorTempC: preset.windowTempC !== undefined ? preset.windowTempC : 60,
        pressureTorr: preset.pressureTorr,
        o2Ppm: preset.o2SetPpm,
        rpm: patch.rpm,
        rippleActiveComp: true
      });
      heliosThermalModel.reset(preset.waferTempC, preset.waferTempC);
      dsaShowSpecTable = false;
      if (bottomChartMode === 'dsa_time' || bottomChartMode === 'fla_time' || bottomChartMode === 'wafer_temp') bottomChartMode = 'recipe';
    } else if (isPyraPreset && pyraThermalModel) {
      pyraThermalModel.setParams({
        targetTempC: preset.waferTempC,
        showerheadTempC: preset.windowTempC !== undefined ? preset.windowTempC : 80,
        chuckVacClamped: true
      });
      pyraThermalModel.reset(preset.waferTempC, preset.waferTempC);
      dsaShowSpecTable = false;
      if (bottomChartMode === 'dsa_time' || bottomChartMode === 'fla_time' || bottomChartMode === 'wafer_temp') bottomChartMode = 'recipe';
    } else if (isDsaPreset && dsaThermalModel) {
      dsaThermalModel.reset({
        preheatTempC: preset.preheatTempC !== undefined ? preset.preheatTempC : 350,
        laserPowerDensityKwCm2: preset.laserPowerDensityKwCm2 !== undefined ? preset.laserPowerDensityKwCm2 : 180,
        scanSpeedMmS: preset.scanSpeedMmS !== undefined ? preset.scanSpeedMmS : 150,
        beamWidthUm: preset.beamWidthUm !== undefined ? preset.beamWidthUm : 75,
        laserAbsorptance: preset.laserAbsorptance !== undefined ? preset.laserAbsorptance : 0.55,
        vacuumChuckClamped: true,
        envTempC: preset.windowTempC !== undefined ? preset.windowTempC : 45
      });
      dsaShowSpecTable = false;
      bottomChartMode = 'dsa_time';
    } else {
      dsaShowSpecTable = false;
      if (bottomChartMode === 'dsa_time' || bottomChartMode === 'fla_time' || bottomChartMode === 'lsa_time') bottomChartMode = 'recipe';
    }
    solver.setParams(patch);
    topSolver.setParams(patch);
    if (!isDsaPreset && !isPyraPreset && !isHeliosPreset && !isFlaPreset && !isLsaPreset && thermalModel) {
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
    customRecipeSteps = C.recipeSpecToSteps(C.getRecipeSpec(presetId, solver.params), solver.params);
    if (recipeEditorOpen && !isDsaPreset) renderRecipeEditorTable();
    stepBoth(28);
    renderer.initParticles(420);
    topRenderer.initParticles(320);
    syncControlsFromSolver();
    renderAll();
  }

  function setCustomParam(patch) {
    activePresetId = null;
    solver.setParams(patch);
    topSolver.setParams(patch);
    syncControlsFromSolver();
  }

  // Chamber switching flow (loads authentic default patent, rebuilds geometry & syncs thermal model)
  function selectChamber(chamberId) {
    const ch = C.getChamber(chamberId);
    if (!ch) return;
    if (ch.defaultPresetId && C.PRESETS[ch.defaultPresetId]) {
      applyPreset(ch.defaultPresetId);
      return;
    }
    setCustomParam({
      chamberId: ch.id,
      pressureTorr: ch.defaultPressureTorr || 760,
      heQuenchSccm: 0,
      liftPinsRaised: false,
      exhaustArcDeg: ch.exhaustArcDeg || 16,
      slitValveType: ch.slitValveType || 'vulcan_lmotion',
      slitValveDoorFace: 'flat'
    });
    if (thermalModel) {
      thermalModel.setChamberConfig({
        chamberId: ch.id,
        heatingSide: ch.heatingSide,
        waferDiaMm: ch.waferDiaMm
      });
      thermalModel.reset(solver.params.waferTempC, solver.params.waferTempC);
    }
    stepBoth(22);
    renderer.initParticles(420);
    topRenderer.initParticles(320);
    syncControlsFromSolver();
    updateTelemetry();
  }

  // Event Listeners — Active Tool Card, Platform Badge & Tool Gallery Modal
  if (el.btnOpenToolGallery) {
    el.btnOpenToolGallery.addEventListener('click', (e) => {
      e.stopPropagation();
      openToolGallery();
    });
  }
  if (el.activeToolMain) {
    el.activeToolMain.addEventListener('click', openToolGallery);
    el.activeToolMain.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openToolGallery();
      }
    });
  }
  if (el.platformBadge) {
    el.platformBadge.addEventListener('click', openToolGallery);
  }
  if (el.btnCloseToolGallery) {
    el.btnCloseToolGallery.addEventListener('click', closeToolGallery);
  }
  if (el.toolGalleryModal) {
    el.toolGalleryModal.addEventListener('click', (e) => {
      if (e.target === el.toolGalleryModal) {
        closeToolGallery();
      }
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toolGalleryOpen) {
      e.preventDefault();
      closeToolGallery();
    }
  });
  if (el.toolGalleryTabs) {
    el.toolGalleryTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.tg-tab');
      if (!btn) return;
      setToolGalleryTab(btn.dataset.tab);
    });
  }
  if (el.toolGalleryFilters) {
    el.toolGalleryFilters.addEventListener('click', (e) => {
      const chip = e.target.closest('.tg-filter-chip');
      if (!chip) return;
      const type = chip.dataset.filterType || 'all';
      const value = chip.dataset.filterValue || 'all';
      if (type !== 'all' && toolGalleryFilter.type === type && toolGalleryFilter.value === value) {
        toolGalleryFilter = { type: 'all', value: 'all' };
      } else {
        toolGalleryFilter = { type, value };
      }
      renderToolGalleryFilters();
      renderToolGalleryCards();
    });
  }
  if (el.btnResetToolFilters) {
    el.btnResetToolFilters.addEventListener('click', () => {
      toolGalleryFilter = { type: 'all', value: 'all' };
      renderToolGalleryFilters();
      renderToolGalleryCards();
    });
  }

  el.gasSelect.addEventListener('change', () => {
    setCustomParam({ gasId: el.gasSelect.value });
  });

  // Event Listener — AMAT MWBC Improvement Kit (US9449858B2 Transparent Quartz Reflector Cover)
  if (el.mwbcToggle) {
    el.mwbcToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip')) return;
      if (solver.params.chamberId === 'radiance_300') return;
      const enableMwbc = e.target.dataset.val === 'on';
      if ((solver.params.mwbcKit !== false) === enableMwbc) return;
      solver.setParams({ mwbcKit: enableMwbc });
      topSolver.setParams({ mwbcKit: enableMwbc });
      stepBoth(12);
      syncControlsFromSolver();
      updateTelemetry();
    });
  }

  // Event Listeners — Astra DSA Differential Pressure (Ambient Atm 740–780 Torr + Positive Gauge 0.0–+10.0 Torr)
  function setDsaDifferentialPressure(diffPatch) {
    const ch = solver.getChamber();
    if (!ch || !ch.isDifferentialPressure) return;
    const ambMin = ch.minAmbientAtmTorr !== undefined ? ch.minAmbientAtmTorr : 740.0;
    const ambMax = ch.maxAmbientAtmTorr !== undefined ? ch.maxAmbientAtmTorr : 780.0;
    const gMin = ch.minGaugePressureTorr !== undefined ? ch.minGaugePressureTorr : 0.0;
    const gMax = ch.maxGaugePressureTorr !== undefined ? ch.maxGaugePressureTorr : 10.0;
    const rawAmb = (diffPatch && typeof diffPatch.ambientAtmTorr === 'number' && Number.isFinite(diffPatch.ambientAtmTorr))
      ? diffPatch.ambientAtmTorr
      : (Number.isFinite(solver.params.ambientAtmTorr) ? solver.params.ambientAtmTorr : 760.0);
    const rawGauge = (diffPatch && typeof diffPatch.gaugePressureTorr === 'number' && Number.isFinite(diffPatch.gaugePressureTorr))
      ? diffPatch.gaugePressureTorr
      : (Number.isFinite(solver.params.gaugePressureTorr) ? solver.params.gaugePressureTorr : 2.0);
    const amb = +Math.max(ambMin, Math.min(ambMax, rawAmb)).toFixed(2);
    const gauge = +Math.max(gMin, Math.min(gMax, rawGauge)).toFixed(2);
    const absP = +(amb + gauge).toFixed(2);
    setCustomParam({ ambientAtmTorr: amb, gaugePressureTorr: gauge, pressureTorr: absP });
  }

  if (el.dsaGaugeSlider) {
    el.dsaGaugeSlider.addEventListener('input', () => {
      setDsaDifferentialPressure({ gaugePressureTorr: parseFloat(el.dsaGaugeSlider.value) });
    });
  }
  if (el.dsaGaugeInput) {
    el.dsaGaugeInput.addEventListener('change', () => {
      const v = parseFloat(el.dsaGaugeInput.value);
      setDsaDifferentialPressure({ gaugePressureTorr: Number.isFinite(v) ? v : 2.0 });
    });
  }
  if (el.dsaGaugeChips) {
    el.dsaGaugeChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) {
        setDsaDifferentialPressure({ gaugePressureTorr: parseFloat(e.target.dataset.val) });
      }
    });
  }
  if (el.dsaAmbientSlider) {
    el.dsaAmbientSlider.addEventListener('input', () => {
      setDsaDifferentialPressure({ ambientAtmTorr: parseFloat(el.dsaAmbientSlider.value) });
    });
  }
  if (el.dsaAmbientInput) {
    el.dsaAmbientInput.addEventListener('change', () => {
      const v = parseFloat(el.dsaAmbientInput.value);
      setDsaDifferentialPressure({ ambientAtmTorr: Number.isFinite(v) ? v : 760.0 });
    });
  }
  if (el.dsaAmbientChips) {
    el.dsaAmbientChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) {
        setDsaDifferentialPressure({ ambientAtmTorr: parseFloat(e.target.dataset.val) });
      }
    });
  }

  // Event Listeners — Pressure (chamber-aware atmospheric 700–800 Torr on Vulcan vs 1–760 Torr on Radiance)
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

  // Event Listeners — Astra™ DSA Millisecond Laser & Heated Chuck Controls
  function applyDsaParam(patch) {
    if (!dsaThermalModel || !patch) return;
    activePresetId = null;
    dsaThermalModel.setParams(patch);
    const st = dsaThermalModel.getState();
    solver.dsaState = st;
    if (typeof patch.preheatTempC === 'number') {
      solver.params.waferTempC = st.preheatTempC;
      topSolver.params.waferTempC = st.preheatTempC;
    }
    solver.applyScalarBC();
    solver.computeDerivedAndMetrics();
    syncControlsFromSolver();
    renderAll();
  }

  if (el.dsaPreheatSlider) {
    el.dsaPreheatSlider.addEventListener('input', () => applyDsaParam({ preheatTempC: parseFloat(el.dsaPreheatSlider.value) }));
  }
  if (el.dsaPreheatInput) {
    el.dsaPreheatInput.addEventListener('change', () => applyDsaParam({ preheatTempC: parseFloat(el.dsaPreheatInput.value) || 350 }));
  }
  if (el.dsaPreheatChips) {
    el.dsaPreheatChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyDsaParam({ preheatTempC: parseFloat(e.target.dataset.val) });
    });
  }

  if (el.dsaChuckVacToggle) {
    el.dsaChuckVacToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip')) return;
      applyDsaParam({ vacuumChuckClamped: e.target.dataset.val === 'on' });
    });
  }

  if (el.dsaPowerSlider) {
    el.dsaPowerSlider.addEventListener('input', () => applyDsaParam({ laserPowerDensityKwCm2: parseFloat(el.dsaPowerSlider.value) }));
  }
  if (el.dsaPowerInput) {
    el.dsaPowerInput.addEventListener('change', () => applyDsaParam({ laserPowerDensityKwCm2: parseFloat(el.dsaPowerInput.value) || 180 }));
  }
  if (el.dsaPowerChips) {
    el.dsaPowerChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyDsaParam({ laserPowerDensityKwCm2: parseFloat(e.target.dataset.val) });
    });
  }

  if (el.dsaSpeedSlider) {
    el.dsaSpeedSlider.addEventListener('input', () => applyDsaParam({ scanSpeedMmS: parseFloat(el.dsaSpeedSlider.value) }));
  }
  if (el.dsaSpeedInput) {
    el.dsaSpeedInput.addEventListener('change', () => applyDsaParam({ scanSpeedMmS: parseFloat(el.dsaSpeedInput.value) || 150 }));
  }
  if (el.dsaSpeedChips) {
    el.dsaSpeedChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyDsaParam({ scanSpeedMmS: parseFloat(e.target.dataset.val) });
    });
  }

  if (el.dsaBeamSlider) {
    el.dsaBeamSlider.addEventListener('input', () => applyDsaParam({ beamWidthUm: parseFloat(el.dsaBeamSlider.value) }));
  }
  if (el.dsaBeamInput) {
    el.dsaBeamInput.addEventListener('change', () => applyDsaParam({ beamWidthUm: parseFloat(el.dsaBeamInput.value) || 75 }));
  }
  if (el.dsaBeamChips) {
    el.dsaBeamChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyDsaParam({ beamWidthUm: parseFloat(e.target.dataset.val) });
    });
  }

  if (el.dsaAbsSlider) {
    el.dsaAbsSlider.addEventListener('input', () => applyDsaParam({ laserAbsorptance: parseFloat(el.dsaAbsSlider.value) }));
  }

  if (el.btnToggleDsaSpec) {
    el.btnToggleDsaSpec.addEventListener('click', () => {
      dsaShowSpecTable = !dsaShowSpecTable;
      syncBottomPanelsForMode(isDsaChamber(), isPyraChamber(), isHeliosChamber(), isScreenFlaChamber(), isVeecoLsaChamber());
      renderAll();
    });
  }

  // Event Listeners — Veeco LSA101® Pure Single-Beam Rofin CO2 10.6 µm LSA Controls
  function applyLsaParam(patch) {
    if (!lsaThermalModel || !patch) return;
    activePresetId = null;
    lsaThermalModel.setParams(patch);
    const st = lsaThermalModel.getState();
    solver.lsaState = st;
    if (typeof patch.chuckTempC === 'number') {
      solver.params.waferTempC = st.T_chuck;
      solver.params.chuckTempC = st.T_chuck;
      topSolver.params.waferTempC = st.T_chuck;
    }
    solver.applyScalarBC();
    solver.computeDerivedAndMetrics();
    syncControlsFromSolver();
    renderAll();
  }

  if (el.lsaChuckSlider) {
    el.lsaChuckSlider.addEventListener('input', () => applyLsaParam({ chuckTempC: parseFloat(el.lsaChuckSlider.value) }));
  }
  if (el.lsaChuckInput) {
    el.lsaChuckInput.addEventListener('change', () => applyLsaParam({ chuckTempC: parseFloat(el.lsaChuckInput.value) || 400 }));
  }
  if (el.lsaChuckChips) {
    el.lsaChuckChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyLsaParam({ chuckTempC: parseFloat(e.target.dataset.val) });
    });
  }
  if (el.lsaDwellSlider) {
    el.lsaDwellSlider.addEventListener('input', () => applyLsaParam({ dwellTimeMs: sliderToLsaDwell(parseFloat(el.lsaDwellSlider.value)) }));
  }
  if (el.lsaDwellInput) {
    el.lsaDwellInput.addEventListener('change', () => applyLsaParam({ dwellTimeMs: parseFloat(el.lsaDwellInput.value) || 0.4 }));
  }
  if (el.lsaDwellChips) {
    el.lsaDwellChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyLsaParam({ dwellTimeMs: parseFloat(e.target.dataset.val) });
    });
  }
  if (el.lsaPowerSlider) {
    el.lsaPowerSlider.addEventListener('input', () => applyLsaParam({ laserPowerDensityKwCm2: parseFloat(el.lsaPowerSlider.value) }));
  }
  if (el.lsaPowerInput) {
    el.lsaPowerInput.addEventListener('change', () => applyLsaParam({ laserPowerDensityKwCm2: parseFloat(el.lsaPowerInput.value) || 58.5 }));
  }
  if (el.lsaPowerChips) {
    el.lsaPowerChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyLsaParam({ laserPowerDensityKwCm2: parseFloat(e.target.dataset.val) });
    });
  }

  // Event Listeners — SCREEN LA-3000-F Xenon Flash Lamp Annealer (FLA) Controls
  function applyFlaParam(patch) {
    if (!flaThermalModel || !patch) return;
    activePresetId = null;
    flaThermalModel.setParams(patch);
    const st = flaThermalModel.getState();
    solver.flaState = st;
    if (typeof patch.preheatTempC === 'number') {
      solver.params.waferTempC = st.T_preheat;
      topSolver.params.waferTempC = st.currentSurfaceTempC;
    }
    solver.applyScalarBC();
    solver.computeDerivedAndMetrics();
    syncControlsFromSolver();
    renderAll();
  }

  if (el.flaPreheatSlider) {
    el.flaPreheatSlider.addEventListener('input', () => applyFlaParam({ preheatTempC: parseFloat(el.flaPreheatSlider.value) }));
  }
  if (el.flaPreheatInput) {
    el.flaPreheatInput.addEventListener('change', () => applyFlaParam({ preheatTempC: parseFloat(el.flaPreheatInput.value) || 450 }));
  }
  if (el.flaPreheatChips) {
    el.flaPreheatChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyFlaParam({ preheatTempC: parseFloat(e.target.dataset.val) });
    });
  }

  if (el.flaPulseModeToggle) {
    el.flaPulseModeToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip') || !flaThermalModel) return;
      const mode = e.target.dataset.val;
      const curW = flaThermalModel.pulseWidthMs || 0.8;
      const patch = { pulseMode: mode };
      if (mode === 'long' && curW < 3.0) patch.pulseWidthMs = 5.0;
      else if (mode === 'single' && curW > 2.0) patch.pulseWidthMs = 0.8;
      else if (mode === 'soak') {
        if (curW > 2.5) patch.pulseWidthMs = 1.4;
        patch.soakDurationMs = 4.0;
      }
      applyFlaParam(patch);
    });
  }

  if (el.flaPulseWidthSlider) {
    el.flaPulseWidthSlider.addEventListener('input', () => applyFlaParam({ pulseWidthMs: parseFloat(el.flaPulseWidthSlider.value) }));
  }
  if (el.flaPulseWidthInput) {
    el.flaPulseWidthInput.addEventListener('change', () => applyFlaParam({ pulseWidthMs: parseFloat(el.flaPulseWidthInput.value) || 0.8 }));
  }
  if (el.flaPulseWidthChips) {
    el.flaPulseWidthChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyFlaParam({ pulseWidthMs: parseFloat(e.target.dataset.val) });
    });
  }

  if (el.flaEnergySlider) {
    el.flaEnergySlider.addEventListener('input', () => applyFlaParam({ energyDensityJcm2: parseFloat(el.flaEnergySlider.value) }));
  }
  if (el.flaEnergyInput) {
    el.flaEnergyInput.addEventListener('change', () => applyFlaParam({ energyDensityJcm2: parseFloat(el.flaEnergyInput.value) || 27.0 }));
  }
  if (el.flaEnergyChips) {
    el.flaEnergyChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyFlaParam({ energyDensityJcm2: parseFloat(e.target.dataset.val) });
    });
  }

  // Event Listeners — Mattson Helios® XP DTEC Top/Bottom Ratio & Ripple™ Active Emissivity Compensation
  function applyHeliosDtecPct(pct) {
    if (!heliosThermalModel) return;
    const clampedPct = Math.max(30, Math.min(70, Math.round(parseFloat(pct) || 50)));
    const ratio = +(clampedPct / 100.0).toFixed(2);
    heliosThermalModel.setDtecTopRatio(ratio);
    solver.setParams({ dtecTopRatio: ratio });
    topSolver.setParams({ dtecTopRatio: ratio });
    syncControlsFromSolver();
    renderAll();
  }
  if (el.heliosDtecSlider) {
    el.heliosDtecSlider.addEventListener('input', () => applyHeliosDtecPct(el.heliosDtecSlider.value));
  }
  if (el.heliosDtecChips) {
    el.heliosDtecChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyHeliosDtecPct(e.target.dataset.val);
    });
  }
  if (el.heliosRippleToggle) {
    el.heliosRippleToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip') || !heliosThermalModel) return;
      const active = e.target.dataset.val === 'on';
      heliosThermalModel.setParams({ rippleActiveComp: active });
      solver.heliosState = heliosThermalModel.getState();
      syncControlsFromSolver();
      renderAll();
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

  // =========================================================================
  // Phase 3.3: Fault Injection Panel & APIs (5 Independent RCA Faults)
  // =========================================================================
  function getFaultState() {
    const thF = thermalModel ? thermalModel.getFaults() : {
      lampZoneEfficiency: [1, 1, 1, 1, 1, 1, 1],
      pyroOffsetC: [0, 0, 0, 0, 0, 0, 0],
      reflectorContamEnabled: false,
      reflectorContamDrop: 0.25,
      effectiveReflectorReflectivity: 0.90,
      hasLampFault: false,
      hasPyroFault: false,
      anyActive: false
    };
    const cfF = solver.getFaults();
    const isDsaNow = isDsaChamber();
    const isPyraNow = isPyraChamber();
    const isHeliosNow = isHeliosChamber();
    const isFlaNow = isScreenFlaChamber();
    let count = 0;
    if (!isDsaNow && !isPyraNow && !isHeliosNow && !isFlaNow && thF.hasLampFault) count++;
    if (!isDsaNow && !isPyraNow && !isHeliosNow && !isFlaNow && thF.hasPyroFault) count++;
    if (!isDsaNow && !isPyraNow && !isHeliosNow && !isFlaNow && thF.reflectorContamEnabled) count++;
    if (cfF.o2LeakPpm > 0.01) count++;
    if (cfF.pcvStuckEnabled) count++;
    return {
      thermal: thF,
      cfd: cfF,
      activeCount: count,
      anyActive: count > 0
    };
  }

  function syncFaultControlsFromModels() {
    const st = getFaultState();
    const thF = st.thermal;
    const cfF = st.cfd;

    // 1. Lamp zone efficiency
    if (el.faultLampZoneSelect && el.faultLampEffSlider) {
      const z = Math.max(0, Math.min(6, parseInt(el.faultLampZoneSelect.value, 10) || 0));
      const pct = Math.round((thF.lampZoneEfficiency[z] !== undefined ? thF.lampZoneEfficiency[z] : 1) * 100);
      el.faultLampEffSlider.value = pct;
      if (el.faultLampEffVal) el.faultLampEffVal.textContent = pct === 0 ? '0% (斷絲)' : `${pct}%`;
      if (el.faultLampEffChips) updateChipActive(el.faultLampEffChips, pct);
    }
    if (el.faultItemLamp) el.faultItemLamp.classList.toggle('active', !!thF.hasLampFault);

    // 2. Pyrometer offset
    if (el.faultPyroZoneSelect && el.faultPyroOffsetSlider) {
      const z = Math.max(0, Math.min(6, parseInt(el.faultPyroZoneSelect.value, 10) || 0));
      const off = Math.round(thF.pyroOffsetC[z] || 0);
      el.faultPyroOffsetSlider.value = off;
      if (el.faultPyroOffsetVal) el.faultPyroOffsetVal.textContent = `${off > 0 ? '+' : ''}${off} °C`;
      if (el.faultPyroOffsetChips) updateChipActive(el.faultPyroOffsetChips, off);
    }
    if (el.faultItemPyro) el.faultItemPyro.classList.toggle('active', !!thF.hasPyroFault);

    // 3. Reflector contamination
    if (el.faultReflContamToggle) {
      el.faultReflContamToggle.querySelectorAll('.chip').forEach((b) => {
        b.classList.toggle('active', (b.dataset.val === 'on') === !!thF.reflectorContamEnabled);
      });
    }
    if (el.faultReflDropSlider) {
      el.faultReflDropSlider.value = thF.reflectorContamDrop.toFixed(2);
    }
    if (el.faultReflDropVal) {
      el.faultReflDropVal.textContent = `−${thF.reflectorContamDrop.toFixed(2)} (R_eff ${thF.effectiveReflectorReflectivity.toFixed(2)})`;
    }
    if (el.faultItemRefl) el.faultItemRefl.classList.toggle('active', !!thF.reflectorContamEnabled);

    // 4. O2 micro-leak
    if (el.faultO2LeakSlider) {
      const leak = Math.round(cfF.o2LeakPpm || 0);
      el.faultO2LeakSlider.value = leak;
      if (el.faultO2LeakVal) el.faultO2LeakVal.textContent = `${leak} ppm`;
      if (el.faultO2LeakChips) updateChipActive(el.faultO2LeakChips, leak);
    }
    if (el.faultItemO2Leak) el.faultItemO2Leak.classList.toggle('active', cfF.o2LeakPpm > 0.01);

    // 5. Stuck PCV
    if (el.faultPcvStuckToggle) {
      el.faultPcvStuckToggle.querySelectorAll('.chip').forEach((b) => {
        b.classList.toggle('active', (b.dataset.val === 'on') === !!cfF.pcvStuckEnabled);
      });
    }
    if (el.faultPcvOpenSlider) {
      const pct = Math.round(cfF.pcvStuckOpenPct || 35);
      el.faultPcvOpenSlider.value = pct;
      if (el.faultPcvOpenVal) el.faultPcvOpenVal.textContent = `${pct}%`;
    }
    if (el.faultItemPcv) el.faultItemPcv.classList.toggle('active', !!cfF.pcvStuckEnabled);

    // Global Fault Active indicators (topbar banner + collapsible panel badge)
    if (el.faultSection) el.faultSection.classList.toggle('has-fault', st.anyActive);
    if (el.faultCountBadge) {
      el.faultCountBadge.textContent = `${st.activeCount} 項啟用`;
      el.faultCountBadge.classList.toggle('hidden', !st.anyActive);
    }
    if (el.faultActiveBanner) {
      el.faultActiveBanner.textContent = `⚠ 故障注入中 (Fault Active · ${st.activeCount})`;
      el.faultActiveBanner.classList.toggle('hidden', !st.anyActive);
    }
  }

  function setFaultPanelOpen(open) {
    faultPanelOpen = !!open;
    if (el.faultPanelBody) el.faultPanelBody.classList.toggle('hidden', !faultPanelOpen);
    if (el.faultPanelChevron) el.faultPanelChevron.textContent = faultPanelOpen ? '▾' : '▸';
    if (el.btnToggleFaultPanel) el.btnToggleFaultPanel.setAttribute('aria-expanded', String(faultPanelOpen));
  }

  function setFaults(opts) {
    if (!opts) return;
    if (thermalModel) {
      thermalModel.setFaults(opts);
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
    }
    const cfdPatch = {};
    if (typeof opts.o2LeakPpm === 'number') cfdPatch.o2LeakPpm = opts.o2LeakPpm;
    if (typeof opts.pcvStuckEnabled === 'boolean') cfdPatch.pcvStuckEnabled = opts.pcvStuckEnabled;
    if (typeof opts.pcvStuckOpenPct === 'number') cfdPatch.pcvStuckOpenPct = opts.pcvStuckOpenPct;
    if (Object.keys(cfdPatch).length > 0) {
      solver.setFaults(cfdPatch);
      topSolver.setParams(cfdPatch);
      if (cfdPatch.pcvStuckEnabled === false) {
        topSolver.setEffectivePressureTorr(solver.params.pressureTorr);
      }
    }
    syncFaultControlsFromModels();
    updateTelemetry();
  }

  function clearAllFaults() {
    if (thermalModel) {
      thermalModel.clearFaults();
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
    }
    solver.clearFaults();
    topSolver.setParams({ o2LeakPpm: 0, pcvStuckEnabled: false });
    topSolver.setEffectivePressureTorr(solver.params.pressureTorr);
    syncFaultControlsFromModels();
    updateTelemetry();
  }

  if (el.btnToggleFaultPanel) {
    el.btnToggleFaultPanel.addEventListener('click', () => setFaultPanelOpen(!faultPanelOpen));
  }
  if (el.faultActiveBanner) {
    el.faultActiveBanner.addEventListener('click', () => {
      setFaultPanelOpen(true);
      if (el.faultSection && typeof el.faultSection.scrollIntoView === 'function') {
        el.faultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }
  if (el.btnClearAllFaults) {
    el.btnClearAllFaults.addEventListener('click', clearAllFaults);
  }

  // Fault 1 UI listeners
  if (el.faultLampZoneSelect) {
    el.faultLampZoneSelect.addEventListener('change', syncFaultControlsFromModels);
  }
  function applyLampEffFromUI(pct) {
    if (!thermalModel || !el.faultLampZoneSelect) return;
    const z = Math.max(0, Math.min(6, parseInt(el.faultLampZoneSelect.value, 10) || 0));
    const eff = Math.max(0, Math.min(1, (parseFloat(pct) || 0) / 100));
    thermalModel.setLampZoneEfficiency(z, eff);
    solver.thermalState = thermalModel.getState();
    solver.metrics.thermal = solver.thermalState;
    syncFaultControlsFromModels();
    updateTelemetry();
  }
  if (el.faultLampEffSlider) {
    el.faultLampEffSlider.addEventListener('input', () => applyLampEffFromUI(el.faultLampEffSlider.value));
  }
  if (el.faultLampEffChips) {
    el.faultLampEffChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyLampEffFromUI(e.target.dataset.val);
    });
  }

  // Fault 2 UI listeners
  if (el.faultPyroZoneSelect) {
    el.faultPyroZoneSelect.addEventListener('change', syncFaultControlsFromModels);
  }
  function applyPyroOffsetFromUI(offC) {
    if (!thermalModel || !el.faultPyroZoneSelect) return;
    const z = Math.max(0, Math.min(6, parseInt(el.faultPyroZoneSelect.value, 10) || 0));
    const v = Math.max(-50, Math.min(50, parseFloat(offC) || 0));
    thermalModel.setPyroOffset(z, v);
    solver.thermalState = thermalModel.getState();
    solver.metrics.thermal = solver.thermalState;
    syncFaultControlsFromModels();
    updateTelemetry();
  }
  if (el.faultPyroOffsetSlider) {
    el.faultPyroOffsetSlider.addEventListener('input', () => applyPyroOffsetFromUI(el.faultPyroOffsetSlider.value));
  }
  if (el.faultPyroOffsetChips) {
    el.faultPyroOffsetChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyPyroOffsetFromUI(e.target.dataset.val);
    });
  }

  // Fault 3 UI listeners
  if (el.faultReflContamToggle) {
    el.faultReflContamToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip') || !thermalModel) return;
      const en = e.target.dataset.val === 'on';
      const drop = el.faultReflDropSlider ? parseFloat(el.faultReflDropSlider.value) : 0.25;
      thermalModel.setReflectorContamination(en, drop);
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
      syncFaultControlsFromModels();
      updateTelemetry();
    });
  }
  if (el.faultReflDropSlider) {
    el.faultReflDropSlider.addEventListener('input', () => {
      if (!thermalModel) return;
      const drop = parseFloat(el.faultReflDropSlider.value);
      thermalModel.setReflectorContamination(thermalModel.reflectorContamEnabled, drop);
      solver.thermalState = thermalModel.getState();
      solver.metrics.thermal = solver.thermalState;
      syncFaultControlsFromModels();
      updateTelemetry();
    });
  }

  // Fault 4 UI listeners
  function applyO2LeakFromUI(ppm) {
    const v = Math.max(0, Math.min(500, Math.round(parseFloat(ppm) || 0)));
    setFaults({ o2LeakPpm: v });
  }
  if (el.faultO2LeakSlider) {
    el.faultO2LeakSlider.addEventListener('input', () => applyO2LeakFromUI(el.faultO2LeakSlider.value));
  }
  if (el.faultO2LeakChips) {
    el.faultO2LeakChips.addEventListener('click', (e) => {
      if (e.target.classList.contains('chip')) applyO2LeakFromUI(e.target.dataset.val);
    });
  }

  // Fault 5 UI listeners
  if (el.faultPcvStuckToggle) {
    el.faultPcvStuckToggle.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chip')) return;
      const stuck = e.target.dataset.val === 'on';
      const openPct = el.faultPcvOpenSlider ? parseFloat(el.faultPcvOpenSlider.value) : 35;
      setFaults({ pcvStuckEnabled: stuck, pcvStuckOpenPct: openPct });
    });
  }
  if (el.faultPcvOpenSlider) {
    el.faultPcvOpenSlider.addEventListener('input', () => {
      const openPct = parseFloat(el.faultPcvOpenSlider.value);
      setFaults({ pcvStuckOpenPct: openPct });
    });
  }

  // Event Listeners — Thermal & RPM
  el.waferTempSlider.addEventListener('input', () => {
    spikeActive = false;
    if (isHeliosChamber()) recipeChart.playbackTime = -1;
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    const v = parseFloat(el.waferTempSlider.value);
    if (isHeliosChamber() && heliosThermalModel) heliosThermalModel.setTargetTemp(v);
    if (isPyraChamber() && pyraThermalModel) pyraThermalModel.setTargetTemp(v);
    setCustomParam({ waferTempC: v });
  });
  el.waferTempInput.addEventListener('change', () => {
    spikeActive = false;
    if (isHeliosChamber()) recipeChart.playbackTime = -1;
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    const isPyraNow = isPyraChamber();
    const isHeliosNow = isHeliosChamber();
    const minT = isPyraNow ? 100 : 200;
    const maxT = isPyraNow ? 550 : (isHeliosNow ? 1300 : 1350);
    const defT = isPyraNow ? 350 : 1050;
    const v = Math.max(minT, Math.min(maxT, parseFloat(el.waferTempInput.value) || defT));
    if (isHeliosNow && heliosThermalModel) heliosThermalModel.setTargetTemp(v);
    if (isPyraNow && pyraThermalModel) pyraThermalModel.setTargetTemp(v);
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
      syncFaultControlsFromModels();
      updateTelemetry();
    });
  }

  el.windowTempSlider.addEventListener('input', () => {
    const v = parseFloat(el.windowTempSlider.value);
    if (isDsaChamber() && dsaThermalModel) dsaThermalModel.setParams({ envTempC: v });
    if (isPyraChamber() && pyraThermalModel) pyraThermalModel.setParams({ showerheadTempC: v });
    if (isHeliosChamber() && heliosThermalModel) heliosThermalModel.setParams({ reflectorTempC: v });
    if (isScreenFlaChamber() && flaThermalModel) flaThermalModel.setParams({ envTempC: v });
    setCustomParam({ windowTempC: v });
  });
  el.windowTempInput.addEventListener('change', () => {
    const v = Math.max(30, Math.min(150, parseFloat(el.windowTempInput.value) || 60));
    if (isDsaChamber() && dsaThermalModel) dsaThermalModel.setParams({ envTempC: v });
    if (isPyraChamber() && pyraThermalModel) pyraThermalModel.setParams({ showerheadTempC: v });
    if (isHeliosChamber() && heliosThermalModel) heliosThermalModel.setParams({ reflectorTempC: v });
    if (isScreenFlaChamber() && flaThermalModel) flaThermalModel.setParams({ envTempC: v });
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

  // Event Listeners — Lift Pins / Ring-Tilt State Toggle (Radiance, Pyra, Astra DSA two-stage lift & Mattson Helios single-side Ring-Tilt)
  function setLiftPinsRaised(raised) {
    const ch = solver.getChamber();
    const nextRaised = !!(ch && (ch.hasLiftPins || ch.hasRingTilt || ch.hasLiftArm) && raised);
    if (isPyraChamber(ch) && pyraThermalModel) {
      pyraThermalModel.setChuckVacClamped(!nextRaised);
    }
    if (isDsaChamber(ch) && dsaThermalModel) {
      dsaThermalModel.setParams({ vacuumChuckClamped: !nextRaised });
    }
    solver.setParams({ liftPinsRaised: nextRaised });
    topSolver.setParams({ liftPinsRaised: nextRaised });
    syncControlsFromSolver();
    renderAll();
  }

  if (el.liftPinsToggle) {
    el.liftPinsToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-val]');
      if (!btn) return;
      setLiftPinsRaised(btn.dataset.val === 'raised');
    });
  }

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
    if (isScreenFlaChamber() && flaThermalModel) {
      flaThermalModel.reset();
    } else if (isHeliosChamber() && heliosThermalModel) {
      heliosThermalModel.reset(solver.params.waferTempC, solver.params.waferTempC);
    } else if (isPyraChamber() && pyraThermalModel) {
      pyraThermalModel.reset(solver.params.waferTempC, solver.params.waferTempC);
    } else if (isDsaChamber() && dsaThermalModel) {
      dsaThermalModel.reset();
    } else if (thermalModel) {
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
      if (bottomChartMode !== 'recipe' && bottomChartMode !== 'transient' && bottomChartMode !== 'dsa_time' && bottomChartMode !== 'fla_time' && bottomChartMode !== 'lsa_time') {
        profileChart.metric = bottomChartMode;
      }
      syncBottomPanelsForMode(isDsaChamber(), isPyraChamber(), isHeliosChamber(), isScreenFlaChamber(), isVeecoLsaChamber());
      renderAll();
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

  // Dynamic Experiment 2: Live Thermal Recipe Curve Execution (plays active preset or Custom Multi-Step Recipe!)
  function applyRecipeStepActuators(sample) {
    const patch = {};
    const ch = solver.getChamber();
    if (typeof sample.carrierFlowSlm === 'number' && Number.isFinite(sample.carrierFlowSlm)) {
      const fClamped = Math.max(0.5, Math.min(100, sample.carrierFlowSlm));
      if (Math.abs(solver.params.carrierFlowSlm - fClamped) > 1e-3) {
        patch.carrierFlowSlm = fClamped;
      }
      if (el.carrierInput) el.carrierInput.value = fClamped;
      if (el.carrierSlider) el.carrierSlider.value = fClamped;
      if (el.carrierChips) updateChipActive(el.carrierChips, fClamped);
    }
    if (typeof sample.rpm === 'number' && Number.isFinite(sample.rpm)) {
      const rClamped = Math.max(0, Math.min(ch.maxRpm || 240, Math.round(sample.rpm)));
      if (Math.abs(solver.params.rpm - rClamped) > 0.5) {
        patch.rpm = rClamped;
      }
      if (el.rpmInput) el.rpmInput.value = rClamped;
      if (el.rpmSlider) el.rpmSlider.value = rClamped;
    }
    const targetHe = (ch.heatingSide === 'bottom' && sample.heQuenchActive) ? (sample.heQuenchSccm || 300) : 0;
    if (Math.abs((solver.params.heQuenchSccm || 0) - targetHe) > 0.5) {
      patch.heQuenchSccm = targetHe;
      if (el.heQuenchSlider) {
        el.heQuenchSlider.value = targetHe;
        el.heQuenchVal.textContent = targetHe > 0 ? `${targetHe} sccm (急冷中)` : '0 sccm (待機)';
        updateChipActive(el.heQuenchChips, targetHe);
      }
    }
    if (Object.keys(patch).length > 0) {
      solver.setParams(patch);
      topSolver.setParams(patch);
    }
    return targetHe;
  }

  function startRecipePlayback() {
    spikeActive = true;
    spikeElapsed = 0;
    activeRecipeStepIdx = 0;
    activeRecipeSpec = resolveActiveRecipeSpec();
    recipeChart.recipe = activeRecipeSpec;
    recipeChart.playbackTime = 0;
    const startSample = C.sampleRecipeTemp(activeRecipeSpec, 0);
    spikeLastTargetC = startSample.tempC;
    solver.params.waferTempC = startSample.tempC;
    topSolver.params.waferTempC = startSample.tempC;
    applyRecipeStepActuators(startSample);
    if (isHeliosChamber() && heliosThermalModel) {
      heliosThermalModel.reset(startSample.tempC, startSample.tempC);
      solver.heliosState = heliosThermalModel.getState();
      if (solver.metrics) solver.metrics.helios = solver.heliosState;
      solver.applyScalarBC();
    } else if (isPyraChamber() && pyraThermalModel) {
      pyraThermalModel.reset(startSample.tempC, startSample.tempC);
      solver.pyraState = pyraThermalModel.getState();
      solver.applyScalarBC();
    } else if (thermalModel) {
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
    if (recipeEditorOpen) renderRecipeEditorTable();
    el.experimentStatus.textContent = `正在執行 ${activeRecipeSpec.patentId} 溫度曲線...`;
  }

  function stopRecipePlayback() {
    spikeActive = false;
    activeRecipeStepIdx = -1;
    recipeChart.playbackTime = -1;
    if (thermalModel) thermalModel.setSetpoint(solver.params.waferTempC, 0);
    el.btnSpikeRun.classList.remove('running');
    if (el.btnRunRecipe) {
      el.btnRunRecipe.classList.remove('running');
      el.btnRunRecipe.textContent = '執行曲線';
    }
    el.experimentStatus.textContent = '已停止 Recipe 溫控循環。';
    if ((solver.params.heQuenchSccm || 0) > 0) setHeQuench(0);
    if (recipeEditorOpen) renderRecipeEditorTable();
  }

  function toggleRecipePlayback() {
    if (!spikeActive) startRecipePlayback();
    else stopRecipePlayback();
  }

  el.btnSpikeRun.addEventListener('click', toggleRecipePlayback);
  if (el.btnRunRecipe) {
    el.btnRunRecipe.addEventListener('click', toggleRecipePlayback);
  }

  /**
   * 依統一物理時間增量 physDt 推進 Recipe 溫度曲線（無任何失真加速；與 CFD、熱模型、O₂ 吹掃共用同一時間軸）。
   * 同步驅動閉迴路熱模型目標溫度、載氣流量（SLM）、磁浮轉速（RPM）與上反射板 He 急冷（sccm）。
   */
  function advanceRecipeByPhysDt(physDt) {
    if (!spikeActive || physDt <= 0) return;
    const rec = activeRecipeSpec || resolveActiveRecipeSpec();
    spikeElapsed += physDt;
    recipeChart.playbackTime = spikeElapsed;

    const sample = C.sampleRecipeTemp(rec, spikeElapsed);
    const targetT = sample.tempC;
    const rampRate = (targetT - spikeLastTargetC) / Math.max(1e-4, physDt);
    spikeLastTargetC = targetT;

    solver.params.waferTempC = targetT;
    if (isHeliosChamber() && heliosThermalModel) {
      heliosThermalModel.setTargetTemp(targetT);
    } else if (isPyraChamber() && pyraThermalModel) {
      pyraThermalModel.setTargetTemp(targetT);
    } else if (thermalModel) {
      thermalModel.setSetpoint(targetT, rampRate);
    }
    if (!thermalModel || thermalModel.controlMode !== 'pid') {
      topSolver.params.waferTempC = targetT;
    }
    el.waferTempInput.value = Math.round(targetT);
    el.waferTempSlider.value = Math.round(targetT);

    // Synchronize Carrier Flow (SLM), RPM, and Vulcan Upper Reflector 2-Hole Micro-He Quench (sccm)
    const targetHe = applyRecipeStepActuators(sample);

    if (typeof sample.stepIndex === 'number' && sample.stepIndex !== activeRecipeStepIdx) {
      activeRecipeStepIdx = sample.stepIndex;
      if (recipeEditorOpen && el.recipeStepsTbody) {
        el.recipeStepsTbody.querySelectorAll('tr').forEach((tr) => {
          tr.classList.toggle('active-step', Number(tr.dataset.stepIndex) === activeRecipeStepIdx);
        });
      }
    }

    if (sample.done) {
      spikeActive = false;
      activeRecipeStepIdx = -1;
      recipeChart.playbackTime = -1;
      if (thermalModel) thermalModel.setSetpoint(targetT, 0);
      if ((solver.params.heQuenchSccm || 0) > 0) setHeQuench(0);
      el.btnSpikeRun.classList.remove('running');
      if (el.btnRunRecipe) {
        el.btnRunRecipe.classList.remove('running');
        el.btnRunRecipe.textContent = '執行曲線';
      }
      if (recipeEditorOpen) renderRecipeEditorTable();
      el.experimentStatus.textContent = `${rec.patentId} 溫度循環完成 (${rec.peakSpec})`;
    } else {
      const heTag = targetHe > 0 ? ` · He ${targetHe} sccm` : '';
      const flowTag = typeof sample.carrierFlowSlm === 'number' ? ` · ${sample.carrierFlowSlm}SLM/${Math.round(sample.rpm || 0)}RPM` : '';
      const actTag = (isHeliosChamber() && solver.metrics.helios)
        ? ` · 實溫 ${Math.round(solver.metrics.helios.waferMeanTempC)}°C`
        : ((isPyraChamber() && solver.metrics.pyra)
          ? ` · 實溫 ${Math.round(solver.metrics.pyra.waferMeanTempC)}°C`
          : ((thermalModel && thermalModel.controlMode === 'pid' && solver.metrics.thermal)
            ? ` · 實溫 ${Math.round(solver.metrics.thermal.meanTempC)}°C`
            : ''));
      el.experimentStatus.textContent = `${rec.patentId} · t=${spikeElapsed.toFixed(1)}s (${timeScale}×) · ${sample.phase}${flowTag}${heTag} (目標 ${Math.round(targetT)}°C${actTag})`;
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
    const vendorPrefix = isVeecoLsaChamber() ? 'Veeco' : (isScreenFlaChamber() ? 'SCREEN' : (isHeliosChamber() ? 'Mattson' : 'AMAT'));
    const exportChamberTag = p.chamberId === 'radiance_300' ? 'Centura_Radiance' : p.chamberId;
    link.download = `${vendorPrefix}_${exportChamberTag}_${perspectiveMode}_${p.pressureTorr}Torr_${p.carrierFlowSlm}SLM_${renderer.viewMode}.png`;
    link.href = dataUrl;
    link.click();
  });

  // Export Wafer Profile + Summary CSV
  el.btnExportCsv.addEventListener('click', () => {
    const p = solver.params;
    const m = solver.metrics;
    const csvHeaderTitle = p.chamberId === 'radiance_300'
      ? '# AMAT Centura® Radiance® 2D CFD Export (Side x-y & Top-Down x-z)'
      : '# AMAT Vantage Vulcan / Radiance RTP & Astra DSA 2D CFD Export (Side x-y & Top-Down x-z)';
    const rows = [
      csvHeaderTitle,
      `# Chamber,${solver.getChamber().shortName}`,
      isDsaChamber()
        ? `# Gas,${p.gasId},AmbientAtm_Torr,${(p.ambientAtmTorr || 760).toFixed(1)},GaugePressure_Torr,${(p.gaugePressureTorr || 2).toFixed(1)},Pressure_Abs_Torr,${p.pressureTorr.toFixed(1)},Carrier_SLM,${p.carrierFlowSlm},O2_Set_ppm,${p.o2SetPpm}`
        : `# Gas,${p.gasId},Pressure_Torr,${p.pressureTorr},Carrier_SLM,${p.carrierFlowSlm},LowerPurge_SLM,${(p.lowerPurgeSlm || 0).toFixed(1)},O2_Set_ppm,${p.o2SetPpm}`,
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
    const vendorPrefixCsv = isVeecoLsaChamber() ? 'Veeco_LSA' : (isScreenFlaChamber() ? 'SCREEN_FLA' : (isHeliosChamber() ? 'Mattson_RTP' : 'AMAT_RTP'));
    link.download = p.chamberId === 'radiance_300'
      ? `AMAT_Centura_Radiance_Profile_${p.pressureTorr}Torr_${p.carrierFlowSlm}SLM.csv`
      : `${vendorPrefixCsv}_${p.chamberId}_Profile_${p.pressureTorr}Torr_${p.carrierFlowSlm}SLM.csv`;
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
    const isHeliosNow = isHeliosChamber();
    const isRadianceNow = solver.params.chamberId === 'radiance_300';
    const isLsaNow = isVeecoLsaChamber();
    const isPyraNow = isPyraChamber();

    if (spikeActive) {
      if (el.simTimeLabel) el.simTimeLabel.textContent = 'Recipe t =';
      el.simTimeDisplay.textContent = `${spikeElapsed.toFixed(2)} s`;
    } else {
      if (el.simTimeLabel) el.simTimeLabel.textContent = 'CFD t =';
      el.simTimeDisplay.textContent = `${solver.simTime.toFixed(2)} s（穩態目標溫）`;
    }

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
    el.kpiPurgeEst.textContent = `<5ppm≈${m.estPurge5ppmSec.toFixed(1)}s · O₂ ${o2Str} ppm`;

    // Uniformity (Helios, Radiance, Veeco LSA & Producer Pyra distinguish convective gas heat-flux 1σ from annealing WiW temperature uniformity)
    const isConvFluxClarified = isHeliosNow || isRadianceNow || isLsaNow || isPyraNow;
    el.kpiNu.textContent = `${m.wiwnuPct.toFixed(1)}%`;
    if (el.kpiNuLabel) {
      el.kpiNuLabel.textContent = isConvFluxClarified ? '氣體對流熱通量 1σ' : '晶圓熱通量均勻性';
    }
    el.kpiHeatFlux.textContent = isConvFluxClarified
      ? '對流熱通量，非退火 WiW 溫度均勻性'
      : `${p.rpm > 0 ? '旋轉1σ' : '靜止1σ'} · ${(m.qMeanFlux / 1000).toFixed(1)}kW/m²`;

    // Pump / Atmospheric Exhaust & PCV (cooled manifold flow + equal-percentage butterfly angle + Stuck PCV alarm)
    const pcvDeg = (m.pcvAngleDeg || m.pcvOpenPct * 0.9).toFixed(0);
    const pAct = Number.isFinite(m.actualPressureTorr) ? m.actualPressureTorr : p.pressureTorr;
    const pActStr = pAct < 20 ? pAct.toFixed(1) : Math.round(pAct).toString();
    const pDrift = Number.isFinite(m.pressureDriftTorr) ? m.pressureDriftTorr : 0;
    const driftSign = pDrift >= 0 ? '+' : '';
    el.kpiPump.textContent = m.qTotalLps < 2 ? `${m.qTotalLps.toFixed(2)} L/s` : `${m.qTotalLps.toFixed(1)} L/s`;
    if (el.kpiPumpLabel) {
      el.kpiPumpLabel.textContent = isHeliosNow ? '常壓排氣 / 背壓控制' : '實際抽氣流量 / PCV';
    }
    el.kpiPcvSub.textContent = isHeliosNow
      ? (m.pcvAlarm
        ? `背壓閥鎖定 ${m.pcvOpenPct.toFixed(0)}% · P ${pActStr}T`
        : `${pActStr}T ATM 背壓控制 (${m.pcvOpenPct.toFixed(0)}%)`)
      : (m.pcvAlarm
        ? `PCV 鎖定 ${m.pcvOpenPct.toFixed(0)}% · P ${pActStr}T`
        : `PCV ${m.pcvOpenPct.toFixed(0)}%(${pcvDeg}°) / ${m.maxPumpLps}L/s`);
    el.kpiPcvSub.className = m.pcvAlarm ? 'kpi-sub mono alert' : 'kpi-sub mono';
    el.pcvPctText.textContent = m.pcvAlarm
      ? `鎖定 ${m.pcvOpenPct.toFixed(0)}% (${pcvDeg}°)`
      : `${m.pcvOpenPct.toFixed(0)}% (${pcvDeg}°)`;
    el.pcvBar.style.width = `${Math.min(100, m.pcvOpenPct).toFixed(1)}%`;
    el.pcvBar.classList.toggle('overload', !!(m.pumpOverloaded || m.pcvAlarm));
    el.pumpWarnBadge.textContent = m.pcvAlarm ? (m.pcvAlarmText || 'PCV 卡滯') : '排氣達上限';
    el.pumpWarnBadge.classList.toggle('hidden', !(m.pumpOverloaded || m.pcvAlarm));

    if (el.actualPressureNote) {
      if (m.pcvAlarm) {
        el.actualPressureNote.classList.remove('hidden', 'off');
        el.actualPressureNote.classList.add('danger');
        el.actualPressureNote.textContent = `實測腔壓 ${pActStr} Torr (目標 ${p.pressureTorr}T · ${driftSign}${pDrift.toFixed(1)}T)`;
      } else {
        el.actualPressureNote.classList.add('hidden');
        el.actualPressureNote.classList.remove('danger');
      }
    }
    if (el.faultPcvDriftInfo) {
      if (m.pcvAlarm) {
        el.faultPcvDriftInfo.classList.remove('off');
        el.faultPcvDriftInfo.classList.add('danger');
        const qInStr = (m.qInflowLps || 0) < 2 ? (m.qInflowLps || 0).toFixed(2) : (m.qInflowLps || 0).toFixed(1);
        const qOutStr = m.qTotalLps < 2 ? m.qTotalLps.toFixed(2) : m.qTotalLps.toFixed(1);
        el.faultPcvDriftInfo.textContent = `P=${pActStr}T (${driftSign}${pDrift.toFixed(1)}T) · 進 ${qInStr}/排 ${qOutStr} L/s`;
      } else {
        el.faultPcvDriftInfo.classList.add('off');
        el.faultPcvDriftInfo.classList.remove('danger');
        el.faultPcvDriftInfo.textContent = '正常閉迴路控壓中（V_eff 12 L 工程可調）';
      }
    }

    // Lower-Cavity Purge Pressure Balance (RTP) OR Differential Gauge Pressure (Astra DSA) OR Vacuum Chuck / Dual-Zone (Pyra) OR DTEC / Ripple™ (Helios) OR FLA Flash Peak (SCREEN) OR Open ATM LSA (Veeco)
    const isDsaNow = isDsaChamber();
    const isFlaNow = isScreenFlaChamber();
    const ambTorr = Number.isFinite(m.ambientAtmTorr) ? m.ambientAtmTorr : (Number.isFinite(p.ambientAtmTorr) ? p.ambientAtmTorr : 760.0);
    const actGaugeTorr = Number.isFinite(m.actualGaugePressureTorr) ? m.actualGaugePressureTorr : (pAct - ambTorr);
    const gaugeSign = actGaugeTorr >= 0 ? '+' : '';

    if (isLsaNow) {
      el.kpiTau.textContent = 'Open ATM';
      el.kpiPurgeEst.textContent = '無氣簾 · 無真空腔 (~760T)';
      el.kpiPump.textContent = '無真空泵';
      el.kpiPcvSub.textContent = '開放常壓環境 · 無節流閥';
      el.kpiPcvSub.className = 'kpi-sub mono';
    }

    if (isDsaNow && el.dsaPressureSummary) {
      el.dsaPressureSummary.classList.toggle('danger', !!m.pcvAlarm);
      el.dsaPressureSummary.textContent = m.pcvAlarm
        ? `實測 ${gaugeSign}${actGaugeTorr.toFixed(1)} Torr (Gauge) · ${pAct.toFixed(1)} Torr Abs`
        : `${(p.gaugePressureTorr || 0) >= 0 ? '+' : ''}${(p.gaugePressureTorr || 0).toFixed(1)} Torr (Gauge) · ${p.pressureTorr.toFixed(1)} Torr Abs`;
    }

    if (el.kpiLowerPurgeCard) {
      if (el.kpiLowerPurgeCard.dataset.defaultTitle === undefined) {
        el.kpiLowerPurgeCard.dataset.defaultTitle = el.kpiLowerPurgeCard.title;
      }
      el.kpiLowerPurgeCard.title = (solver.params.chamberId === 'radiance_300' || solver.params.chamberId === 'vulcan_300')
        ? '封閉隔離腔 · 實機無 Low Purge'
        : el.kpiLowerPurgeCard.dataset.defaultTitle;
    }
    if (el.kpiLowerDp && el.kpiBackstream) {
      if (isLsaNow) {
        const lsaNow = m.lsa || (lsaThermalModel ? lsaThermalModel.getState() : null);
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = 'LSA 雷射尖峰 · Chuck→峰溫';
        el.kpiLowerDp.textContent = lsaNow ? `${Math.round(lsaNow.T_chuck)}→${Math.round(lsaNow.T_peak_surface)}°C` : '400→1300°C';
        el.kpiLowerDp.className = 'kpi-value mono good';
        el.kpiBackstream.textContent = lsaNow
          ? `${lsaNow.dwellTimeMs >= 1 ? lsaNow.dwellTimeMs.toFixed(1) : lsaNow.dwellTimeMs.toFixed(2)}ms · vₓ ${Math.round(lsaNow.scanSpeedMmS)}mm/s · 0 RPM`
          : 'Open ATM ~760T · 0 RPM';
        el.kpiBackstream.className = 'kpi-sub mono good';
      } else if (isFlaNow) {
        const flaNow = m.fla || (flaThermalModel ? flaThermalModel.getState() : null);
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = '兩段式 FLA · 預熱→峰溫';
        el.kpiLowerDp.textContent = flaNow ? `${Math.round(flaNow.T_preheat)}→${Math.round(flaNow.T_peak_surface)}°C` : '450→1150°C';
        el.kpiLowerDp.className = 'kpi-value mono good';
        el.kpiBackstream.textContent = flaNow
          ? `${flaNow.pulseWidthMs.toFixed(1)}ms · ${flaNow.energyDensityJcm2.toFixed(0)}J/cm² · 0 RPM`
          : 'ATM 低氧 N₂ · 0 RPM';
        el.kpiBackstream.className = 'kpi-sub mono good';
      } else if (isHeliosNow) {
        const helNow = m.helios || (heliosThermalModel ? heliosThermalModel.getState() : null);
        const tPct = helNow ? Math.round(helNow.topPowerPct) : Math.round((p.dtecTopRatio || 0.50) * 100);
        const bPct = 100 - tPct;
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = 'DTEC 雙面比 · Ripple™';
        el.kpiLowerDp.textContent = `上 ${tPct}% / 下 ${bPct}%`;
        el.kpiLowerDp.className = 'kpi-value mono good';
        el.kpiBackstream.textContent = helNow
          ? `${helNow.totalPowerKw.toFixed(1)}kW · ΔT ${helNow.radialDeltaTC.toFixed(1)}°C`
          : 'HotShield™ · O₂ < 1 ppm';
        el.kpiBackstream.className = 'kpi-sub mono good';
      } else if (isPyraNow) {
        const pyNow = m.pyra || (pyraThermalModel ? pyraThermalModel.getState() : null);
        const clampedNow = pyNow ? !!pyNow.chuckVacClamped : !solver.liftPinsRaised;
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = '雙區加熱盤 · Chuck Vac';
        el.kpiLowerDp.textContent = clampedNow ? 'Chuck Vac: ON' : 'Chuck Vac: OFF';
        el.kpiLowerDp.className = `kpi-value mono ${clampedNow ? 'good' : 'warn'}`;
        el.kpiBackstream.textContent = pyNow
          ? `內 ${Math.round(pyNow.innerPowerPct)}% / 外 ${Math.round(pyNow.outerPowerPct)}% · ΔT ${pyNow.radialDeltaTC.toFixed(1)}°C`
          : (clampedNow ? 'Clamped · 0 RPM' : 'Released · Pins Up');
        el.kpiBackstream.className = `kpi-sub mono ${clampedNow ? 'good' : 'warn'}`;
      } else if (isDsaNow) {
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = '差壓控壓 · Gauge / Abs';
        const diffAlert = !!m.pcvAlarm && Math.abs(pDrift) > 1.0;
        el.kpiLowerDp.textContent = `${gaugeSign}${actGaugeTorr.toFixed(1)} Torr (Gauge)`;
        el.kpiLowerDp.className = `kpi-value mono ${diffAlert ? 'alert' : 'good'}`;
        el.kpiBackstream.textContent = `${pAct.toFixed(1)} Torr Abs · Atm ${ambTorr.toFixed(1)}`;
        el.kpiBackstream.className = `kpi-sub mono ${diffAlert ? 'alert' : 'good'}`;
      } else if (solver.params.chamberId === 'radiance_300' || solver.params.chamberId === 'vulcan_300') {
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = '下腔狀態（無 Low Purge）';
        el.kpiLowerDp.textContent = '無下腔吹掃';
        el.kpiLowerDp.className = 'kpi-value mono good';
        el.kpiBackstream.textContent = '封閉隔離腔 · 實機無 Low Purge';
        el.kpiBackstream.className = 'kpi-sub mono good';
      } else {
        if (el.kpiLowerPurgeLabel) el.kpiLowerPurgeLabel.textContent = '下腔壓差 / 防倒灌';
        const dpUL = Number.isFinite(m.deltaP_upperLowerPa) ? m.deltaP_upperLowerPa : 0;
        const dpSign = dpUL >= 0 ? '+' : '';
        const dpText = Math.abs(dpUL) >= 10 ? dpUL.toFixed(1) : dpUL.toFixed(2);
        const bsLevel = m.backstreamLevel || 'alert';
        el.kpiLowerDp.textContent = `${dpSign}${dpText} Pa`;
        el.kpiLowerDp.className = `kpi-value mono ${bsLevel}`;
        el.kpiBackstream.textContent = `${m.backstreamStatus || '可能倒灌'} · Purge ${(m.lowerPurgeSlm || 0).toFixed(1)}`;
        el.kpiBackstream.className = `kpi-sub mono ${bsLevel}`;
      }
    }

    // Gas properties & Knudsen
    el.kpiGasProp.textContent = `${m.rho.toFixed(4)} kg/m³`;
    el.kpiKn.textContent = `ν ${(m.nu * 1e6).toFixed(0)} · Kn ${m.Kn.toExponential(1)}`;

    // Astra™ DSA Millisecond Laser KPI Strip Telemetry
    if (isDsaNow && dsaThermalModel) {
      const dsa = m.dsa || dsaThermalModel.getState();
      if (el.dsaKpiDwell) el.dsaKpiDwell.textContent = `${dsa.dwellTimeMs.toFixed(2)} ms`;
      if (el.dsaKpiDwellSub) el.dsaKpiDwellSub.textContent = `寬 ${Math.round(dsa.beamWidthUm)}µm / 速 ${Math.round(dsa.scanSpeedMmS)}mm/s`;
      if (el.dsaKpiPeak) el.dsaKpiPeak.textContent = `${Math.round(dsa.peakTempC)} °C`;
      if (el.dsaKpiPeakSub) el.dsaKpiPeakSub.textContent = `ΔT +${Math.round(dsa.jumpTempC)}°C · 預熱 ${Math.round(dsa.preheatTempC)}°C`;
      if (el.dsaKpiRamp) el.dsaKpiRamp.textContent = `${(dsa.maxRampRateCPerS / 1e6).toFixed(2)} ×10⁶ °C/s`;
      if (el.dsaKpiRampSub) el.dsaKpiRampSub.textContent = `${Math.round(dsa.laserPowerDensityKwCm2)} kW/cm² · α ${dsa.laserAbsorptance.toFixed(2)}`;
      if (el.dsaKpiDepth) el.dsaKpiDepth.textContent = `${dsa.thermalDepthUm.toFixed(0)} µm`;
      if (el.dsaKpiDepthSub) el.dsaKpiDepthSub.textContent = `10%深 ${dsa.thermalDepth10Um.toFixed(0)}µm / 厚 ${Math.round(dsa.waferThickUm)}µm`;
      if (el.dsaKpiShockBadge && dsa.thermalShockRisk) {
        el.dsaKpiShockBadge.textContent = dsa.thermalShockRisk.label;
        el.dsaKpiShockBadge.className = `slip-badge slip-${dsa.thermalShockRisk.level}`;
      }
      if (el.dsaKpiPassText) el.dsaKpiPassText.textContent = `Pass #${dsa.passIndex}`;
      if (el.dsaKpiScanSub) {
        const sx = dsa.scanXMm >= 0 ? `+${Math.round(dsa.scanXMm)}` : `${Math.round(dsa.scanXMm)}`;
        const sz = dsa.scanZMm >= 0 ? `+${Math.round(dsa.scanZMm)}` : `${Math.round(dsa.scanZMm)}`;
        el.dsaKpiScanSub.textContent = `x ${sx} mm · z ${sz} mm`;
      }
      if (el.dsaKpiChuckVac && el.dsaKpiChuckSub) {
        const vacOn = dsa.vacuumChuckClamped !== false;
        el.dsaKpiChuckVac.textContent = vacOn ? 'Chuck Vac: ON' : 'Chuck Vac: OFF';
        el.dsaKpiChuckVac.className = `kpi-value mono ${vacOn ? 'good' : 'warn'}`;
        el.dsaKpiChuckSub.textContent = `${vacOn ? 'Clamped' : 'Unclamped'} · 均勻 ${dsa.chuckBacksideUniformityPct.toFixed(1)}% · h_c ${(dsa.chuckContactConductanceWm2K / 1000).toFixed(1)}`;
        el.dsaKpiChuckSub.className = `kpi-sub mono ${vacOn ? 'good' : 'warn'}`;
      }
      if (el.dsaInfoLine) {
        el.dsaInfoLine.textContent = `Dwell ${dsa.dwellTimeMs.toFixed(2)} ms · T_peak ${Math.round(dsa.peakTempC)}°C · z₅₀ ${dsa.thermalDepthUm.toFixed(0)}µm · ${dsa.vacuumChuckClamped !== false ? 'Vac ON' : 'Vac OFF'} · Pass #${dsa.passIndex}`;
      }
    }

    // Producer® Pyra® Dual-Zone Resistive Heater KPI Strip Telemetry
    if (isPyraNow && pyraThermalModel) {
      const py = m.pyra || pyraThermalModel.getState();
      if (el.pyraKpiInnerPower) el.pyraKpiInnerPower.textContent = `${py.innerPowerPct.toFixed(1)}%`;
      if (el.pyraKpiInnerPedTemp) el.pyraKpiInnerPedTemp.textContent = `盤溫 ${py.pedestalInnerTempC.toFixed(1)}°C · r=0–95mm`;
      if (el.pyraKpiOuterPower) el.pyraKpiOuterPower.textContent = `${py.outerPowerPct.toFixed(1)}%`;
      if (el.pyraKpiOuterPedTemp) el.pyraKpiOuterPedTemp.textContent = `盤溫 ${py.pedestalOuterTempC.toFixed(1)}°C · r=95–155mm`;
      if (el.pyraKpiCenterMid) el.pyraKpiCenterMid.textContent = `${py.waferCenterTempC.toFixed(1)} / ${py.waferMidTempC.toFixed(1)}°C`;
      if (el.pyraKpiCenterMidSub) el.pyraKpiCenterMidSub.textContent = `中心 r=5 · 中環 r=75mm`;
      if (el.pyraKpiDeltaT) el.pyraKpiDeltaT.textContent = `${py.radialDeltaTC.toFixed(1)} °C`;
      if (el.pyraKpiUnifBadge && py.uniformityRisk) {
        el.pyraKpiUnifBadge.textContent = py.uniformityRisk.label;
        el.pyraKpiUnifBadge.className = `slip-badge slip-${py.uniformityRisk.level}`;
      }
      if (el.pyraKpiEdgeSub) el.pyraKpiEdgeSub.textContent = `邊緣 ${py.waferEdgeTempC.toFixed(1)}°C (r=145mm)`;
      if (el.pyraKpiChuckVac && el.pyraKpiChuckSub) {
        const clamped = !!py.chuckVacClamped;
        el.pyraKpiChuckVac.textContent = clamped ? 'Chuck Vac: ON' : 'Chuck Vac: OFF';
        el.pyraKpiChuckVac.className = `kpi-value mono ${clamped ? 'good' : 'warn'}`;
        el.pyraKpiChuckSub.textContent = clamped ? 'Clamped · 雙站 3×Lift Pins 縮回' : 'Released · 雙站 Transfer / Pins Up';
        el.pyraKpiChuckSub.className = `kpi-sub mono ${clamped ? 'good' : 'warn'}`;
      }
    }

    // Mattson Helios® XP Double-Sided Linear Halogen Lamp Telemetry Strip
    if (isHeliosNow && heliosThermalModel) {
      const hel = m.helios || heliosThermalModel.getState();
      const topPct = Math.round(hel.topPowerPct);
      const botPct = 100 - topPct;
      if (el.heliosKpiPower) el.heliosKpiPower.textContent = `${hel.totalPowerKw.toFixed(1)} kW`;
      if (el.heliosKpiDtec) el.heliosKpiDtec.textContent = `上 ${topPct}% (${hel.topPowerKw.toFixed(1)}) / 下 ${botPct}% (${hel.bottomPowerKw.toFixed(1)})`;
      if (el.heliosKpiRippleTemp) el.heliosKpiRippleTemp.textContent = `${hel.rippleCompTempC.toFixed(1)} °C`;
      if (el.heliosKpiRippleSub) {
        const errSign = hel.emissivityCompErrC >= 0 ? '+' : '';
        el.heliosKpiRippleSub.textContent = `${hel.rippleActiveComp ? 'Active' : '固定'} ε ${hel.emissivityEff.toFixed(2)} (${errSign}${hel.emissivityCompErrC.toFixed(1)}°) · MBC`;
      }
      if (el.heliosKpiDeltaT) el.heliosKpiDeltaT.textContent = `${hel.radialDeltaTC.toFixed(1)} °C`;
      if (el.heliosKpiUnifBadge && hel.uniformityRisk) {
        el.heliosKpiUnifBadge.textContent = hel.uniformityRisk.label;
        el.heliosKpiUnifBadge.className = `slip-badge slip-${hel.uniformityRisk.level}`;
      }
      if (el.heliosKpiHotShield) el.heliosKpiHotShield.textContent = `HotShield™ ${Math.round(hel.hotShieldTempC)}°C · 邊緣補償`;
      if (el.heliosKpiAtm) el.heliosKpiAtm.textContent = `${Math.round(pAct)} Torr ATM`;
      if (el.heliosKpiO2) {
        const o2Disp = m.o2MeanPpm < 10 ? m.o2MeanPpm.toFixed(2) : Math.round(m.o2MeanPpm).toString();
        el.heliosKpiO2.textContent = `O₂ ${o2Disp} ppm (< 1 ppm 規格)`;
      }
      const helTilted = !!solver.ringTiltRaised;
      if (el.heliosKpiRpm) el.heliosKpiRpm.textContent = helTilted ? '0 RPM' : `${Math.round(p.rpm)} RPM`;
      if (el.heliosKpiSupport) {
        el.heliosKpiSupport.textContent = helTilted
          ? '傳片停止旋轉 · Tilt Cylinder 下壓 Seesaw ↑'
          : '中心軸承 Tray (22/32) · 200–1300°C';
      }
      if (el.heliosRippleInfo) {
        el.heliosRippleInfo.textContent = `Wafer+Lamp Pyro (安裝位置未揭露) · ${hel.rippleActiveComp ? 'Active' : '固定'} ε_eff ${hel.emissivityEff.toFixed(2)} · 誤差 ${hel.emissivityCompErrC >= 0 ? '+' : ''}${hel.emissivityCompErrC.toFixed(1)}°C · MBC`;
      }
    }

    // Veeco LSA101® Pure Single-Beam Rofin CO2 10.6 µm Laser Spike Anneal KPI Strip Telemetry
    if (isLsaNow && lsaThermalModel) {
      const lsa = m.lsa || lsaThermalModel.getState();
      const dTxt = lsa.dwellTimeMs >= 1 ? lsa.dwellTimeMs.toFixed(1) : lsa.dwellTimeMs.toFixed(2);
      const pTxt = Math.abs(lsa.laserPowerDensityKwCm2 - Math.round(lsa.laserPowerDensityKwCm2)) > 0.05
        ? lsa.laserPowerDensityKwCm2.toFixed(1)
        : String(Math.round(lsa.laserPowerDensityKwCm2));
      const fluTxt = Number.isFinite(lsa.absorbedFluenceJCm2) ? lsa.absorbedFluenceJCm2.toFixed(1) : '0.0';
      if (el.lsaKpiPeak) el.lsaKpiPeak.textContent = `${Math.round(lsa.T_peak_surface)} °C`;
      if (el.lsaKpiChuckSub) {
        el.lsaKpiChuckSub.textContent = `Chuck ${Math.round(lsa.T_chuck)}°C · ΔT +${Math.round(lsa.jumpSurfaceC)}°C`;
      }
      if (el.lsaKpiDwell) el.lsaKpiDwell.textContent = `${dTxt} ms`;
      if (el.lsaKpiSpeedSub) el.lsaKpiSpeedSub.textContent = `vₓ ${Math.round(lsa.scanSpeedMmS)} mm/s · Pass #${lsa.passIndex}`;
      if (el.lsaKpiMode) el.lsaKpiMode.textContent = `${pTxt} kW/cm²`;
      if (el.lsaKpiOpticsSub) el.lsaKpiOpticsSub.textContent = `${pTxt} kW/cm² · ${fluTxt} J/cm² abs`;
      if (el.lsaKpiDepth) el.lsaKpiDepth.textContent = `${lsa.thermalDiffusionLengthUm.toFixed(0)} µm`;
      if (el.lsaKpiDepthSub) el.lsaKpiDepthSub.textContent = `ΔT_FB ${Math.round(lsa.deltaT_front_back)}°C · 10%深 ${lsa.thermalDepth10Um.toFixed(0)}µm`;
      if (el.lsaKpiPyro) el.lsaKpiPyro.textContent = `${Math.round(lsa.pyroTempC)}°C (±10°C)`;
      if (el.lsaKpiAtmSub) el.lsaKpiAtmSub.textContent = 'L1 HgCdTe + L2 PID · ~760T';
      if (el.lsaInfoLine) {
        el.lsaInfoLine.textContent = `Chuck ${Math.round(lsa.T_chuck)}°C → Peak ~${Math.round(lsa.T_peak_surface)}°C · ${pTxt} kW/cm² (${fluTxt} J/cm² abs) · vₓ ${Math.round(lsa.scanSpeedMmS)} mm/s`;
      }
    }

    // SCREEN LA-3000-U Xenon FLA KPI Strip Telemetry
    if (isFlaNow && flaThermalModel) {
      const fla = m.fla || flaThermalModel.getState();
      const armUpKpi = !!solver.liftArmRaised;
      if (el.flaKpiPeak) el.flaKpiPeak.textContent = `${Math.round(fla.T_peak_surface)} °C`;
      if (el.flaKpiPreheatSub) el.flaKpiPreheatSub.textContent = `預熱 ${Math.round(fla.T_preheat)}°C · 溫升 +${Math.round(fla.jumpSurfaceC)}°C`;
      if (el.flaKpiDeltaT) el.flaKpiDeltaT.textContent = `${Math.round(fla.deltaT_front_back)} °C`;
      if (el.flaKpiBacksideSub) el.flaKpiBacksideSub.textContent = `背面 ${Math.round(fla.T_backside_at_peak)}°C · 本體自淬冷`;
      if (el.flaKpiPulse) {
        const modeTag = fla.pulseMode === 'soak'
          ? `Soak · ${fla.pulseWidthMs.toFixed(1)}+${fla.soakDurationMs.toFixed(1)} ms`
          : `${fla.pulseMode === 'long' ? 'Long' : 'Single'} · ${fla.pulseWidthMs.toFixed(1)} ms`;
        el.flaKpiPulse.textContent = modeTag;
      }
      if (el.flaKpiEnergySub) el.flaKpiEnergySub.textContent = `${fla.energyDensityJcm2.toFixed(1)} J/cm² · ${fla.peakFluxKwCm2.toFixed(1)} kW/cm²`;
      if (el.flaKpiDepth) el.flaKpiDepth.textContent = `${fla.thermalDiffusionLengthUm.toFixed(0)} µm`;
      if (el.flaKpiDepthSub) el.flaKpiDepthSub.textContent = `10%深 ${fla.thermalDepth10Um.toFixed(0)}µm / 厚 ${Math.round(fla.waferThickUm)}µm`;
      if (el.flaKpiPhase) {
        el.flaKpiPhase.textContent = armUpKpi
          ? '▲ Lift Arm 傳片'
          : (fla.phaseId === 'flash'
            ? '⚡ Flash Fire'
            : (fla.phaseId === 'quench' ? 'Self-Quench' : 'Preheat Hold'));
        el.flaKpiPhase.className = `kpi-value mono ${armUpKpi ? 'warn' : (fla.phaseId === 'flash' ? 'alert' : 'good')}`;
      }
      const gFlaKpi = Number.isFinite(p.gaugePressureTorr) ? p.gaugePressureTorr : 1.5;
      const kPaKpi = (gFlaKpi * 101.325 / 760.0).toFixed(2);
      if (el.flaKpiAtmSub) el.flaKpiAtmSub.textContent = armUpKpi ? '閃光聯鎖待機 · 12點 Lift Arm ↑' : `+${kPaKpi}kPa (${pAct.toFixed(1)}T) ${p.gasId} · 10點/4點直吹`;
      if (el.flaInfoLine) {
        el.flaInfoLine.textContent = `Preheat ${Math.round(fla.T_preheat)}°C → Peak ${Math.round(fla.T_peak_surface)}°C · 背面 ${Math.round(fla.T_backside_at_peak)}°C · z₅₀ ${fla.thermalDiffusionLengthUm.toFixed(0)}µm`;
      }
    }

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
        const effPwr = z.lampEffectivePowerPct !== undefined ? z.lampEffectivePowerPct : z.lampPowerPct;
        ze.barFill.style.width = `${Math.max(0, Math.min(100, effPwr)).toFixed(0)}%`;
        const hasLampFault = z.lampEfficiencyPct !== undefined && z.lampEfficiencyPct < 99.5;
        ze.pwrSpan.textContent = hasLampFault
          ? `${Math.round(z.lampPowerPct)}%×${Math.round(z.lampEfficiencyPct)}%`
          : `${Math.round(z.lampPowerPct)}%`;
        ze.trueSpan.textContent = Math.abs(z.pyroOffsetC) >= 0.5
          ? `實${Math.round(z.tempTrueC)}°`
          : `r${Math.round(z.rPyroMm)}`;
        ze.cell.title = `${z.id} (r=${z.rPyroMm.toFixed(1)} mm) | T_true=${z.tempTrueC.toFixed(1)}°C, T_pyro=${z.tempPyroC.toFixed(1)}°C (Δ=${z.pyroOffsetC >= 0 ? '+' : ''}${z.pyroOffsetC.toFixed(1)}°C) | Lamp=${z.lampPowerPct.toFixed(0)}% (效${(z.lampEfficiencyPct !== undefined ? z.lampEfficiencyPct : 100).toFixed(0)}%) | q_lamp=${(z.qLampWm2 / 1000).toFixed(1)}, q_rad=${(z.qRadLossWm2 / 1000).toFixed(1)}, q_conv=${(z.qConvWm2 / 1000).toFixed(1)} kW/m²`;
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
    if (isPyraChamber()) {
      topSolver.pcvOpenPct = solver.metrics.pcvOpenPct;
      topSolver.pcvAlarm = !!solver.metrics.pcvAlarm;
    }
    if (perspectiveMode !== 'top') renderer.render();
    if (perspectiveMode !== 'side') topRenderer.render();
    if (bottomChartMode === 'lsa_time' && lsaTimeChart) {
      lsaTimeChart.render();
    } else if (bottomChartMode === 'fla_time' && flaTimeChart) {
      flaTimeChart.render();
    } else if (bottomChartMode === 'dsa_time' && dsaTimeChart) {
      dsaTimeChart.render();
    } else if (bottomChartMode === 'recipe') {
      recipeChart.render();
    } else if (bottomChartMode === 'transient') {
      transientChart.render();
    } else {
      profileChart.render();
    }
    if (isVeecoLsaChamber() && !dsaShowSpecTable && lsaDepthChart) {
      lsaDepthChart.render();
    } else if (isScreenFlaChamber() && !dsaShowSpecTable && flaDepthChart) {
      flaDepthChart.render();
    } else if (isDsaChamber() && !dsaShowSpecTable && dsaDepthChart) {
      dsaDepthChart.render();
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
  // Show Chamber Gallery directly on load/refresh so user can pick a tool immediately
  openToolGallery();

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

  // Expose debug & verification handle
  window.__rtpApp = {
    solver,
    topSolver,
    thermalModel,
    dsaThermalModel,
    pyraThermalModel,
    heliosThermalModel,
    flaThermalModel,
    lsaThermalModel,
    renderer,
    topRenderer,
    applyPreset,
    selectChamber,
    setLiftPinsRaised,
    getLiftPinState: () => solver.getLiftPinState(),
    setDsaDifferentialPressure,
    openToolGallery,
    closeToolGallery,
    setViewMode,
    setPerspective,
    setTimeScale,
    setFaults,
    clearAllFaults,
    getFaultState,
    getCustomRecipeSteps: () => customRecipeSteps.map((s) => Object.assign({}, s)),
    setCustomRecipeSteps,
    applyCustomRecipe,
    startRecipePlayback,
    stopRecipePlayback
  };
})();
