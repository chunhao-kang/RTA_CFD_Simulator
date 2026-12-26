/**
 * Scientific perceptual colormaps (256-entry RGBA lookup tables)
 * for CFD field visualization: Turbo, Inferno, RdBu (diverging), O2-Log, Viridis.
 */
(function (global) {
  'use strict';

  function buildLUT(stops) {
    const lut = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) {
          s0 = stops[k];
          s1 = stops[k + 1];
          break;
        }
      }
      const span = Math.max(1e-6, s1[0] - s0[0]);
      const f = (t - s0[0]) / span;
      lut[i * 4 + 0] = Math.round(s0[1] + (s1[1] - s0[1]) * f);
      lut[i * 4 + 1] = Math.round(s0[2] + (s1[2] - s0[2]) * f);
      lut[i * 4 + 2] = Math.round(s0[3] + (s1[3] - s0[3]) * f);
      lut[i * 4 + 3] = 255;
    }
    return lut;
  }

  // Google Turbo (high-contrast perceptual rainbow for Velocity)
  const TURBO = buildLUT([
    [0.00,  48,  18,  59],
    [0.12,  65,  69, 171],
    [0.25,  42, 138, 224],
    [0.38,  30, 198, 200],
    [0.50,  82, 232, 129],
    [0.62, 176, 241,  65],
    [0.75, 242, 194,  48],
    [0.88, 234, 102,  35],
    [1.00, 148,  18,  20]
  ]);

  // Inferno (thermal blackbody-inspired for Temperature)
  const INFERNO = buildLUT([
    [0.00,   8,   6,  24],
    [0.18,  56,  15, 110],
    [0.36, 124,  29, 129],
    [0.54, 190,  57,  82],
    [0.72, 238, 118,  35],
    [0.88, 251, 193,  52],
    [1.00, 252, 254, 176]
  ]);

  // Diverging Cool-Warm / RdBu (for Pressure deltaP & Vorticity)
  const DIVERGING = buildLUT([
    [0.00,  22,  62, 168],
    [0.20,  56, 134, 218],
    [0.38, 140, 200, 240],
    [0.50,  28,  38,  54],
    [0.62, 242, 174, 128],
    [0.80, 224,  90,  62],
    [1.00, 165,  15,  32]
  ]);

  // Emerald -> Cyan -> Amber -> Crimson (for O2 concentration log ppm)
  const O2_SCALE = buildLUT([
    [0.00,  10,  26,  34],
    [0.20,  12,  92,  84],
    [0.40,  24, 168, 122],
    [0.60, 178, 212,  58],
    [0.80, 245, 142,  34],
    [1.00, 220,  38,  56]
  ]);

  // Deep-Ocean Cyan-Gold (for Residence / Stagnation Zones)
  const STAGNATION = buildLUT([
    [0.00,  14,  28,  48],
    [0.25,  22,  82, 126],
    [0.50,  32, 152, 168],
    [0.75, 240, 178,  46],
    [1.00, 236,  64,  58]
  ]);

  const MAPS = {
    velocity: { lut: TURBO, label: '流速 |V| (m/s)', unit: 'm/s' },
    temperature: { lut: INFERNO, label: '氣體溫度 T (°C)', unit: '°C' },
    pressure: { lut: DIVERGING, label: '壓差 ΔP (Pa)', unit: 'Pa' },
    o2: { lut: O2_SCALE, label: 'O₂ 濃度 (ppm, log)', unit: 'ppm' },
    vorticity: { lut: DIVERGING, label: '渦度 ω (1/s)', unit: '1/s' },
    stagnation: { lut: STAGNATION, label: '滯留／低速區指標', unit: '' }
  };

  function sampleRGB(mapKey, normVal) {
    const entry = MAPS[mapKey] || MAPS.velocity;
    const idx = Math.max(0, Math.min(255, Math.round(normVal * 255))) * 4;
    return [entry.lut[idx], entry.lut[idx + 1], entry.lut[idx + 2]];
  }

  function cssGradient(mapKey) {
    const stops = [];
    for (let i = 0; i <= 10; i++) {
      const f = i / 10;
      const [r, g, b] = sampleRGB(mapKey, f);
      stops.push(`rgb(${r},${g},${b}) ${Math.round(f * 100)}%`);
    }
    return `linear-gradient(to right, ${stops.join(', ')})`;
  }

  global.RTPColormaps = {
    MAPS,
    sampleRGB,
    cssGradient
  };
})(window);
