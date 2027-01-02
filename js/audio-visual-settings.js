'use strict';

// Shared schema for the visualization settings panel and the main-process
// settings allowlist. Keeping the allowed styles, controls and defaults here
// stops the panel, persistence and backups from drifting apart.
(function (root) {
  const styles = ['spectrum', 'spectrogram', 'waveform', 'envelope', 'meter', 'radial',
    'particles', 'aurora', 'tunnel', 'terrain', 'helix', 'spiral', 'grid', 'prism', 'off'];
  const selects = {
    spectrum: [{
      key: 'peaks', label: 'audio_visual_setting_spectrum_peaks', fallback: 'show',
      values: ['show', 'hide'], labels: { show: 'audio_visual_show', hide: 'audio_visual_hide' }
    }],
    spectrogram: [{
      key: 'speed', label: 'audio_visual_setting_spectrogram_speed', fallback: 'normal',
      values: ['slow', 'normal', 'fast'],
      labels: { slow: 'audio_visual_slow', normal: 'audio_visual_normal', fast: 'audio_visual_fast' }
    }],
    waveform: [{
      key: 'gain', label: 'audio_visual_setting_waveform_gain', fallback: 'normal',
      values: ['low', 'normal', 'high'],
      labels: { low: 'audio_visual_low', normal: 'audio_visual_normal', high: 'audio_visual_high' }
    }],
    envelope: [{
      key: 'height', label: 'audio_visual_setting_envelope_height', fallback: 'normal',
      values: ['compact', 'normal', 'tall'],
      labels: { compact: 'audio_visual_compact', normal: 'audio_visual_normal', tall: 'audio_visual_tall' }
    }],
    meter: [{
      key: 'hold', label: 'audio_visual_setting_meter_hold', fallback: 'normal',
      values: ['short', 'normal', 'long'],
      labels: { short: 'audio_visual_short', normal: 'audio_visual_normal', long: 'audio_visual_long' }
    }],
    radial: [{
      key: 'orbits', label: 'audio_visual_setting_radial_orbits', fallback: 'show',
      values: ['show', 'hide'], labels: { show: 'audio_visual_show', hide: 'audio_visual_hide' }
    }],
    particles: [{
      key: 'links', label: 'audio_visual_setting_particles_links', fallback: 'show',
      values: ['show', 'hide'], labels: { show: 'audio_visual_show', hide: 'audio_visual_hide' }
    }],
    aurora: [{
      key: 'layers', label: 'audio_visual_setting_aurora_layers', fallback: '3',
      values: ['1', '2', '3'],
      labels: { 1: 'audio_visual_layers_1', 2: 'audio_visual_layers_2', 3: 'audio_visual_layers_3' }
    }],
    tunnel: [{
      key: 'speed', label: 'audio_visual_setting_tunnel_speed', fallback: 'normal',
      values: ['slow', 'normal', 'fast'],
      labels: { slow: 'audio_visual_slow', normal: 'audio_visual_normal', fast: 'audio_visual_fast' }
    }],
    terrain: [{
      key: 'rows', label: 'audio_visual_setting_terrain_rows', fallback: '7',
      values: ['3', '5', '7'],
      labels: { 3: 'audio_visual_rows_3', 5: 'audio_visual_rows_5', 7: 'audio_visual_rows_7' }
    }],
    helix: [{
      key: 'amplitude', label: 'audio_visual_setting_helix_amplitude', fallback: 'normal',
      values: ['low', 'normal', 'high'],
      labels: { low: 'audio_visual_low', normal: 'audio_visual_normal', high: 'audio_visual_high' }
    }],
    spiral: [{
      key: 'style', label: 'audio_visual_setting_spiral_style', fallback: 'trio',
      values: ['calm', 'duo', 'trio', 'quad'],
      labels: { calm: 'audio_spiral_calm', duo: 'audio_spiral_duo', trio: 'audio_spiral_trio', quad: 'audio_spiral_quad' }
    }],
    grid: [{
      key: 'resolution', label: 'audio_visual_setting_grid_resolution', fallback: 'normal',
      values: ['coarse', 'normal', 'fine'],
      labels: { coarse: 'audio_visual_coarse', normal: 'audio_visual_normal', fine: 'audio_visual_fine' }
    }],
    prism: [{
      key: 'spread', label: 'audio_visual_setting_prism_spread', fallback: 'normal',
      values: ['narrow', 'normal', 'wide'],
      labels: { narrow: 'audio_visual_narrow', normal: 'audio_visual_normal', wide: 'audio_visual_wide' }
    }]
  };

  function defaults() {
    const settings = {};
    for (const style of Object.keys(selects)) {
      settings[style] = {};
      for (const control of selects[style]) settings[style][control.key] = control.fallback;
    }
    return { style: 'spectrum', settings };
  }

  function normalize(value) {
    const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const style = styles.includes(input.style) ? input.style : 'spectrum';
    const source = input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings)
      ? input.settings : {};
    const settings = {};
    for (const styleId of Object.keys(selects)) {
      const styleInput = source[styleId] && typeof source[styleId] === 'object' &&
        !Array.isArray(source[styleId]) ? source[styleId] : {};
      settings[styleId] = {};
      for (const control of selects[styleId]) {
        const raw = styleInput[control.key];
        const candidate = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
        settings[styleId][control.key] = control.values.includes(candidate) ? candidate : control.fallback;
      }
    }
    return { style, settings };
  }

  function controlsFor(style) {
    return selects[style] || [];
  }

  function applyProfileOverrides(overrides) {
    const settings = defaults().settings;
    for (const style of Object.keys(overrides)) {
      for (const [key, value] of Object.entries(overrides[style])) {
        if (settings[style] && Object.prototype.hasOwnProperty.call(settings[style], key)) {
          settings[style][key] = value;
        }
      }
    }
    return settings;
  }

  // Ready-made combinations of an active style and every style's settings.
  // Balanced mirrors the defaults, Calm keeps motion and density low, and
  // Energetic pushes speed, contrast and layering up.
  const profiles = [
    {
      id: 'balanced',
      label: 'audio_visual_profile_balanced',
      style: 'spectrum',
      settings: applyProfileOverrides({})
    },
    {
      id: 'sober',
      label: 'audio_visual_profile_sober',
      style: 'waveform',
      settings: applyProfileOverrides({
        spectrum: { peaks: 'hide' },
        spectrogram: { speed: 'slow' },
        waveform: { gain: 'low' },
        envelope: { height: 'compact' },
        meter: { hold: 'short' },
        radial: { orbits: 'hide' },
        particles: { links: 'hide' },
        aurora: { layers: '1' },
        tunnel: { speed: 'slow' },
        terrain: { rows: '3' },
        helix: { amplitude: 'low' },
        spiral: { style: 'calm' },
        grid: { resolution: 'coarse' },
        prism: { spread: 'narrow' }
      })
    },
    {
      id: 'energetic',
      label: 'audio_visual_profile_energetic',
      style: 'prism',
      settings: applyProfileOverrides({
        spectrum: { peaks: 'show' },
        spectrogram: { speed: 'fast' },
        waveform: { gain: 'high' },
        envelope: { height: 'tall' },
        meter: { hold: 'long' },
        radial: { orbits: 'show' },
        particles: { links: 'show' },
        aurora: { layers: '3' },
        tunnel: { speed: 'fast' },
        terrain: { rows: '7' },
        helix: { amplitude: 'high' },
        spiral: { style: 'quad' },
        grid: { resolution: 'fine' },
        prism: { spread: 'wide' }
      })
    }
  ];

  function profileFor(value) {
    const normalized = normalize(value);
    for (const profile of profiles) {
      if (profile.style !== normalized.style) continue;
      let matches = true;
      for (const style of Object.keys(selects)) {
        for (const control of selects[style]) {
          if (profile.settings[style][control.key] !== normalized.settings[style][control.key]) {
            matches = false;
            break;
          }
        }
        if (!matches) break;
      }
      if (matches) return profile.id;
    }
    return 'custom';
  }

  const api = { styles, defaults, normalize, controlsFor, profiles, profileFor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CVAudioVisualSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
