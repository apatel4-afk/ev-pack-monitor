/**
 * EV Pack Monitor — Main Application Controller
 * Orchestrates the 60fps simulation loop, DOM telemetry binding,
 * CSV replay, keyboard shortcuts, and unit/theme toggles.
 */
(function () {
  'use strict';

  const KM_TO_MI = 0.621371;

  function toDisplayTemp(c, unit) {
    return unit === 'F' ? (c * 9) / 5 + 32 : c;
  }

  function formatDuration(mins) {
    if (mins === null || mins === undefined) return '—';
    if (mins <= 0) return 'Done';
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const engine = new window.EVTelemetry.EVTelemetryEngine();
    const graphics = new window.EVBatteryGraphics.BatteryGraphicsController();
    const charts = new window.EVCharts.TelemetryChartsController();

    const units = { dist: 'km', temp: 'C' };

    // Cached DOM elements
    const dom = {
      profileSelect: document.getElementById('profile-select'),
      themeToggle: document.getElementById('theme-toggle'),
      iconSun: document.getElementById('theme-icon-sun'),
      iconMoon: document.getElementById('theme-icon-moon'),
      sampleCycleBtn: document.getElementById('sample-cycle-btn'),
      importCsvBtn: document.getElementById('import-csv-btn'),
      csvFileInput: document.getElementById('csv-file-input'),
      exportCsvBtn: document.getElementById('export-csv-btn'),
      replayStatusText: document.getElementById('replay-status-text'),

      modeBadge: document.getElementById('mode-badge'),
      thermalPill: document.getElementById('thermal-pill'),
      alertPill: document.getElementById('alert-pill'),
      socValue: document.getElementById('soc-value'),
      energyRemaining: document.getElementById('energy-remaining'),
      sohReadout: document.getElementById('soh-readout'),
      rangeValue: document.getElementById('range-value'),
      rangeUnit: document.getElementById('range-unit'),

      netPowerReadout: document.getElementById('net-power-readout'),
      crateReadout: document.getElementById('crate-readout'),
      etaLabel: document.getElementById('eta-label'),
      etaReadout: document.getElementById('eta-readout'),
      pLimitInst: document.getElementById('p-limit-inst'),
      pLimit10s: document.getElementById('p-limit-10s'),
      rcSagReadout: document.getElementById('rc-sag-readout'),

      deltaMv: document.getElementById('delta-mv'),
      rintMohm: document.getElementById('rint-mohm'),
      minCellV: document.getElementById('min-cell-v'),
      maxCellV: document.getElementById('max-cell-v'),
      tempSpread: document.getElementById('temp-spread'),
      cycleCount: document.getElementById('cycle-count'),

      packVoltage: document.getElementById('pack-voltage'),
      packVoltageSub: document.getElementById('pack-voltage-sub'),
      packCurrent: document.getElementById('pack-current'),
      packCurrentSub: document.getElementById('pack-current-sub'),
      packTemp: document.getElementById('pack-temp'),
      packTempUnit: document.getElementById('pack-temp-unit'),
      ambientTempFoot: document.getElementById('ambient-temp-foot'),
      efficiencyVal: document.getElementById('efficiency-val'),
      efficiencyUnit: document.getElementById('efficiency-unit'),
      speedFoot: document.getElementById('speed-foot'),

      curveTitle: document.getElementById('curve-chart-title'),
      curveSub: document.getElementById('curve-chart-sub'),

      ctrlSoc: document.getElementById('ctrl-soc'),
      ctrlSocVal: document.getElementById('ctrl-soc-val'),
      ctrlLimit: document.getElementById('ctrl-limit'),
      ctrlLimitVal: document.getElementById('ctrl-limit-val'),
      ctrlTemp: document.getElementById('ctrl-temp'),
      ctrlTempVal: document.getElementById('ctrl-temp-val'),
      ctrlDemand: document.getElementById('ctrl-demand'),
      ctrlDemandVal: document.getElementById('ctrl-demand-val'),

      playPauseBtn: document.getElementById('play-pause-btn'),
      playPauseText: document.getElementById('play-pause-text'),
      resetBtn: document.getElementById('reset-btn'),
      faultImbalanceBtn: document.getElementById('fault-imbalance-btn'),
      faultThermalBtn: document.getElementById('fault-thermal-btn'),
    };

    let isDraggingSoc = false;
    let csvErrorMessage = '';

    // Bind Topbar Controls
    dom.profileSelect.addEventListener('change', (e) => {
      engine.setProfile(e.target.value);
    });

    document.querySelectorAll('[data-unit-dist]').forEach((btn) => {
      btn.addEventListener('click', () => {
        units.dist = btn.dataset.unitDist;
        document
          .querySelectorAll('[data-unit-dist]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    document.querySelectorAll('[data-unit-temp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        units.temp = btn.dataset.unitTemp;
        document
          .querySelectorAll('[data-unit-temp]')
          .forEach((b) => b.classList.toggle('active', b === btn));
        updateSliderLabels();
      });
    });

    function toggleTheme() {
      const root = document.documentElement;
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      dom.iconSun.classList.toggle('hidden', next === 'light');
      dom.iconMoon.classList.toggle('hidden', next === 'dark');
    }

    dom.themeToggle.addEventListener('click', toggleTheme);

    dom.sampleCycleBtn.addEventListener('click', () => {
      csvErrorMessage = '';
      if (engine.replay.active && engine.replay.label === 'SAMPLE DRIVE CYCLE') {
        engine.stopReplay();
      } else {
        engine.startSampleDriveCycle();
      }
      dom.playPauseText.textContent = engine.paused ? 'Resume' : 'Pause';
      syncModeButtons();
    });

    dom.importCsvBtn.addEventListener('click', () => {
      dom.csvFileInput.click();
    });

    dom.csvFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const res = window.EVTelemetry.parseTelemetryCsv(reader.result);
        if (!res.ok) {
          csvErrorMessage = res.error;
          syncModeButtons();
          return;
        }
        csvErrorMessage = '';
        const label = file.name.replace(/\.csv$/i, '').toUpperCase().slice(0, 20);
        engine.startReplay(res.rows, label);
        dom.playPauseText.textContent = 'Pause';
        syncModeButtons();
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    dom.exportCsvBtn.addEventListener('click', () => {
      const csv = engine.exportCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ev-bms-telemetry-${engine.profileId}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    // Chart Tabs
    document.querySelectorAll('#live-metric-tabs .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        charts.setLiveMetric(btn.dataset.metric);
        document
          .querySelectorAll('#live-metric-tabs .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    document.querySelectorAll('#curve-mode-tabs .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.curve;
        charts.setAnalyticalCurve(type);
        document
          .querySelectorAll('#curve-mode-tabs .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));

        if (type === 'charge') {
          dom.curveTitle.textContent = 'DC Fast Charge Taper Curve';
          dom.curveSub.textContent = 'CC-CV power envelope vs. SoC at current pack temperature';
        } else if (type === 'range') {
          dom.curveTitle.textContent = 'Range Sensitivity vs. Speed';
          dom.curveSub.textContent = 'Solid: current ambient temp · Dashed: 21°C reference';
        } else {
          dom.curveTitle.textContent = 'HPPC Power Capability (Inst. vs 10s)';
          dom.curveSub.textContent = 'Solid: Instantaneous (0.1s) · Dashed: 10s pulse limit at pack temp';
        }
      });
    });

    // Operating Mode Selector
    document.querySelectorAll('#mode-selector .mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        csvErrorMessage = '';
        engine.setMode(btn.dataset.mode);
        syncModeButtons();
      });
    });

    function syncModeButtons() {
      document.querySelectorAll('#mode-selector .mode-btn').forEach((b) => {
        b.classList.toggle('active', !engine.replay.active && b.dataset.mode === engine.modeId);
      });
      dom.sampleCycleBtn.classList.toggle(
        'active',
        engine.replay.active && engine.replay.label === 'SAMPLE DRIVE CYCLE'
      );
      if (engine.replay.active) {
        const cur = (engine.replay.elapsed % engine.replay.duration).toFixed(1);
        dom.replayStatusText.textContent = `Replaying ${engine.replay.label} (${cur}s / ${engine.replay.duration.toFixed(0)}s)`;
        dom.replayStatusText.classList.remove('hidden');
      } else if (csvErrorMessage) {
        dom.replayStatusText.textContent = csvErrorMessage;
        dom.replayStatusText.classList.remove('hidden');
      } else {
        dom.replayStatusText.classList.add('hidden');
      }
    }

    function togglePause() {
      engine.paused = !engine.paused;
      dom.playPauseText.textContent = engine.paused ? 'Resume' : 'Pause';
    }

    function resetSimulation() {
      csvErrorMessage = '';
      engine.reset();
      dom.ctrlSoc.value = engine.soc;
      dom.faultImbalanceBtn.classList.remove('active');
      dom.faultThermalBtn.classList.remove('active');
      dom.playPauseText.textContent = engine.paused ? 'Resume' : 'Pause';
      updateSliderLabels();
      syncModeButtons();
    }

    // Playback Controls
    dom.playPauseBtn.addEventListener('click', togglePause);

    document.querySelectorAll('#speed-selector .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.timeScale = Number(btn.dataset.speed);
        document
          .querySelectorAll('#speed-selector .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    dom.resetBtn.addEventListener('click', resetSimulation);

    // Keyboard Shortcuts: Space (Play/Pause), 1-7 (Modes), T (Theme), R (Reset)
    const MODE_SHORTCUTS = ['idle', 'city', 'highway', 'sport', 'regen', 'ac-charge', 'dc-fast'];
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePause();
      } else if (e.key >= '1' && e.key <= '7') {
        const modeId = MODE_SHORTCUTS[Number(e.key) - 1];
        if (modeId) {
          engine.setMode(modeId);
          syncModeButtons();
        }
      } else if (e.key === 't' || e.key === 'T') {
        toggleTheme();
      } else if (e.key === 'r' || e.key === 'R') {
        resetSimulation();
      }
    });

    // Sliders
    dom.ctrlSoc.addEventListener('pointerdown', () => {
      isDraggingSoc = true;
    });
    window.addEventListener('pointerup', () => {
      isDraggingSoc = false;
    });
    dom.ctrlSoc.addEventListener('input', (e) => {
      engine.setSoc(e.target.value);
      updateSliderLabels();
    });

    dom.ctrlLimit.addEventListener('input', (e) => {
      engine.setChargeLimit(e.target.value);
      updateSliderLabels();
    });

    dom.ctrlTemp.addEventListener('input', (e) => {
      engine.setAmbientTemp(e.target.value);
      updateSliderLabels();
    });

    dom.ctrlDemand.addEventListener('input', (e) => {
      engine.setDemandScale(e.target.value);
      updateSliderLabels();
    });

    // Fault Injection Toggles
    dom.faultImbalanceBtn.addEventListener('click', () => {
      engine.simulateImbalance = !engine.simulateImbalance;
      dom.faultImbalanceBtn.classList.toggle('active', engine.simulateImbalance);
      engine.recomputeInstantaneous(0.016);
    });

    dom.faultThermalBtn.addEventListener('click', () => {
      engine.simulateThermalStress = !engine.simulateThermalStress;
      dom.faultThermalBtn.classList.toggle('active', engine.simulateThermalStress);
      engine.recomputeInstantaneous(0.016);
    });

    function updateSliderLabels() {
      dom.ctrlSocVal.textContent = `${engine.soc.toFixed(1)}%`;
      dom.ctrlLimitVal.textContent = `${engine.chargeLimit}%`;
      const tAmb = toDisplayTemp(engine.ambientTempC, units.temp);
      dom.ctrlTempVal.textContent = `${Math.round(tAmb)}°${units.temp}`;
      dom.ctrlDemandVal.textContent = `${engine.demandScale.toFixed(2)}×`;
    }

    function renderTelemetryUI(snap) {
      dom.modeBadge.textContent = snap.mode.badge;
      dom.thermalPill.textContent = snap.thermalState;

      if (snap.alerts.length > 0) {
        const topAlert = snap.alerts[0];
        dom.alertPill.textContent = topAlert.text;
        dom.alertPill.classList.remove('hidden');
        dom.alertPill.classList.toggle('critical', topAlert.level === 'critical');
      } else {
        dom.alertPill.classList.add('hidden');
      }

      dom.socValue.textContent = snap.soc.toFixed(1);
      dom.energyRemaining.textContent = `${snap.remainingKwh.toFixed(1)} / ${snap.effectiveKwh.toFixed(1)} kWh`;
      dom.sohReadout.textContent = `SoH ${snap.profile.sohPercent.toFixed(1)}%`;

      const rangeDisp = units.dist === 'mi' ? snap.rangeKm * KM_TO_MI : snap.rangeKm;
      dom.rangeValue.textContent = Math.round(rangeDisp);
      dom.rangeUnit.textContent = units.dist;

      const pSign = snap.powerKw > 0.05 ? '+' : '';
      dom.netPowerReadout.textContent = `${pSign}${snap.powerKw.toFixed(1)} kW`;
      dom.crateReadout.textContent = `${snap.cRate.toFixed(2)}C`;

      if (snap.mode.direction === 'charge') {
        dom.etaLabel.textContent = `ETA to ${snap.chargeLimit}%`;
        dom.etaReadout.textContent = formatDuration(snap.etaTargetMins);
      } else {
        dom.etaLabel.textContent = 'Est. 80% DC Time';
        dom.etaReadout.textContent = formatDuration(snap.eta80Mins);
      }

      dom.pLimitInst.textContent = `${Math.round(snap.pLimitInstKw)} kW`;
      dom.pLimit10s.textContent = `${Math.round(snap.pLimit10sKw)} kW`;
      const sagSigned = snap.rcSagV >= 0 ? -snap.rcSagV : Math.abs(snap.rcSagV);
      const sagPrefix = sagSigned > 0.05 ? '+' : '';
      dom.rcSagReadout.textContent = `${sagPrefix}${sagSigned.toFixed(1)} V`;

      // Module Matrix stats
      dom.deltaMv.textContent = `${snap.deltaMv} mV`;
      dom.rintMohm.textContent = `${snap.r0Mohm} / ${snap.r10sMohm} mΩ`;
      dom.minCellV.textContent = `${snap.minCellV.toFixed(3)} V`;
      dom.maxCellV.textContent = `${snap.maxCellV.toFixed(3)} V`;

      const minT = toDisplayTemp(snap.minTempC, units.temp);
      const maxT = toDisplayTemp(snap.maxTempC, units.temp);
      dom.tempSpread.textContent = `${minT.toFixed(1)} – ${maxT.toFixed(1)} °${units.temp}`;
      dom.cycleCount.textContent = `${snap.profile.cycleCount} · ${snap.profile.totalThroughputMwh.toFixed(1)} MWh`;

      // 4-Tile Telemetry Strip
      dom.packVoltage.textContent = snap.packVoltage.toFixed(1);
      dom.packVoltageSub.textContent = `OCV ${snap.packOcvV.toFixed(1)}V · ${snap.profile.seriesCells}S`;

      const cSign = snap.packCurrent > 0.1 ? '+' : '';
      dom.packCurrent.textContent = `${cSign}${snap.packCurrent.toFixed(1)}`;
      dom.packCurrentSub.textContent =
        snap.mode.direction === 'charge'
          ? 'Charging Pack'
          : snap.mode.direction === 'regen'
          ? 'Regenerative Recovery'
          : snap.mode.id === 'idle'
          ? 'Auxiliary Standby'
          : 'Discharging to Inverter';

      const packT = toDisplayTemp(snap.packTempC, units.temp);
      const ambT = toDisplayTemp(snap.ambientTempC, units.temp);
      dom.packTemp.textContent = packT.toFixed(1);
      dom.packTempUnit.textContent = `°${units.temp}`;
      dom.ambientTempFoot.textContent = `Ambient ${Math.round(ambT)}°${units.temp}`;

      if (units.dist === 'mi') {
        const whPerMi = snap.efficiencyWhKm / KM_TO_MI;
        dom.efficiencyVal.textContent = Math.round(whPerMi);
        dom.efficiencyUnit.textContent = 'Wh/mi';
        dom.speedFoot.textContent =
          snap.speedKmh < 1
            ? 'Stationary · Rated Baseline'
            : `Speed ${Math.round(snap.speedKmh * KM_TO_MI)} mph`;
      } else {
        dom.efficiencyVal.textContent = Math.round(snap.efficiencyWhKm);
        dom.efficiencyUnit.textContent = 'Wh/km';
        dom.speedFoot.textContent =
          snap.speedKmh < 1
            ? 'Stationary · Rated Baseline'
            : `Speed ${Math.round(snap.speedKmh)} km/h`;
      }

      if (!isDraggingSoc) {
        dom.ctrlSoc.value = snap.soc.toFixed(1);
        dom.ctrlSocVal.textContent = `${snap.soc.toFixed(1)}%`;
      }
      syncModeButtons();
    }

    // Main 60fps Loop
    let lastTs = performance.now();
    let chartDrawCounter = 0;

    function frame(ts) {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      engine.step(dt);
      const snapshot = engine.getSnapshot();

      graphics.update(snapshot, dt, units.temp);
      renderTelemetryUI(snapshot);

      // Render canvas charts at ~30fps or immediately on hover for crispness
      chartDrawCounter++;
      if (chartDrawCounter % 2 === 0 || charts.liveHoverRatio != null || charts.curveHoverRatio != null) {
        charts.render(snapshot, units);
      }

      requestAnimationFrame(frame);
    }

    updateSliderLabels();
    requestAnimationFrame(frame);
  });
})();
