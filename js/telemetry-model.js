/**
 * EV Battery & BMS Physics Simulation Model
 * Pure, framework-free analytical telemetry engine modeling:
 * - Chemistry-specific OCV vs. SoC curves (NMC 811, LFP, 800V Performance)
 * - 2-RC Thevenin ECM transient polarization sag (R0 + R1||C1 + R2||C2)
 * - HPPC instantaneous (0.1s) vs. 10-second pulse power capability mapping
 * - CC-CV DC Fast Charging taper curve & ETA calculations
 * - Regenerative braking derating (cold temp & high SoC limits)
 * - 16-module pack cell voltage & thermal balance simulation
 * - Rolling time-series history buffer & CSV export
 */
(function (global) {
  'use strict';

  const VEHICLE_PROFILES = {
    'long-range-nmc': {
      id: 'long-range-nmc',
      name: '400V NMC 811 (108S)',
      chemistry: 'NMC 811 · 400V',
      nominalCapacityKwh: 82.0,
      usableCapacityKwh: 77.4,
      nominalVoltage: 396,
      maxVoltage: 448,
      minVoltage: 312,
      seriesCells: 108,
      modulesCount: 16,
      baseEfficiencyWhPerKm: 158,
      maxDcChargeKw: 225,
      maxAcChargeKw: 11.0,
      maxDischargeKw: 310,
      baseInternalResistanceOhm: 0.042,
      rc1ResistanceOhm: 0.014,
      tau1Seconds: 2.2,
      rc2ResistanceOhm: 0.022,
      tau2Seconds: 18.0,
      maxPeakCurrentA: 820,
      sohPercent: 97.4,
      cycleCount: 184,
      totalThroughputMwh: 14.2,
      chemistryType: 'nmc',
    },
    'performance-800v': {
      id: 'performance-800v',
      name: '800V High-Power NMC (216S)',
      chemistry: 'NMC High-Power · 800V',
      nominalCapacityKwh: 100.0,
      usableCapacityKwh: 93.7,
      nominalVoltage: 792,
      maxVoltage: 896,
      minVoltage: 624,
      seriesCells: 216,
      modulesCount: 16,
      baseEfficiencyWhPerKm: 184,
      maxDcChargeKw: 320,
      maxAcChargeKw: 22.0,
      maxDischargeKw: 520,
      baseInternalResistanceOhm: 0.068,
      rc1ResistanceOhm: 0.022,
      tau1Seconds: 2.0,
      rc2ResistanceOhm: 0.034,
      tau2Seconds: 16.0,
      maxPeakCurrentA: 720,
      sohPercent: 98.8,
      cycleCount: 92,
      totalThroughputMwh: 8.6,
      chemistryType: 'nmc',
    },
    'urban-lfp': {
      id: 'urban-lfp',
      name: '400V LiFePO4 LFP (115S)',
      chemistry: 'LiFePO4 (LFP) · 400V',
      nominalCapacityKwh: 60.0,
      usableCapacityKwh: 57.5,
      nominalVoltage: 368,
      maxVoltage: 416,
      minVoltage: 292,
      seriesCells: 115,
      modulesCount: 16,
      baseEfficiencyWhPerKm: 142,
      maxDcChargeKw: 170,
      maxAcChargeKw: 11.0,
      maxDischargeKw: 210,
      baseInternalResistanceOhm: 0.051,
      rc1ResistanceOhm: 0.018,
      tau1Seconds: 2.5,
      rc2ResistanceOhm: 0.029,
      tau2Seconds: 20.0,
      maxPeakCurrentA: 640,
      sohPercent: 99.1,
      cycleCount: 140,
      totalThroughputMwh: 7.9,
      chemistryType: 'lfp',
    },
  };

  // Normalized Open-Circuit Cell Voltage curves [SoC 0..100 in 10% steps]
  const OCV_CURVES = {
    nmc: [3.10, 3.44, 3.55, 3.62, 3.68, 3.74, 3.82, 3.92, 4.03, 4.13, 4.21],
    lfp: [2.85, 3.16, 3.23, 3.26, 3.28, 3.29, 3.30, 3.31, 3.33, 3.36, 3.52],
  };

  const OPERATING_MODES = {
    idle: {
      id: 'idle',
      label: 'Standby',
      badge: 'IDLE / PARKED',
      direction: 'idle',
      targetSpeedKmh: 0,
      baseLoadKw: 0.35, // Auxiliary / BMS / cabin standby
    },
    city: {
      id: 'city',
      label: 'City Eco',
      badge: 'DISCHARGING · ECO',
      direction: 'discharge',
      targetSpeedKmh: 48,
      baseLoadKw: 11.5,
    },
    highway: {
      id: 'highway',
      label: 'Highway',
      badge: 'DISCHARGING · CRUISE',
      direction: 'discharge',
      targetSpeedKmh: 112,
      baseLoadKw: 26.8,
    },
    sport: {
      id: 'sport',
      label: 'Sport Load',
      badge: 'HIGH DISCHARGE',
      direction: 'discharge',
      targetSpeedKmh: 145,
      baseLoadKw: 94.0,
    },
    regen: {
      id: 'regen',
      label: 'Regen',
      badge: 'REGEN BRAKING',
      direction: 'regen',
      targetSpeedKmh: 54,
      baseLoadKw: -48.0,
    },
    'ac-charge': {
      id: 'ac-charge',
      label: 'AC L2',
      badge: 'AC CHARGING',
      direction: 'charge',
      targetSpeedKmh: 0,
      baseLoadKw: -11.0,
    },
    'dc-fast': {
      id: 'dc-fast',
      label: 'DC Fast',
      badge: 'DC FAST CHARGING',
      direction: 'charge',
      targetSpeedKmh: 0,
      baseLoadKw: -225.0,
    },
  };

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /**
   * Interpolates single-cell Open-Circuit Voltage from SoC (0..100).
   */
  function getCellOcv(socPercent, chemistryType) {
    const curve = OCV_CURVES[chemistryType] || OCV_CURVES.nmc;
    const clamped = clamp(socPercent, 0, 100);
    const scaled = (clamped / 100) * (curve.length - 1);
    const idx = Math.floor(scaled);
    const frac = scaled - idx;
    if (idx >= curve.length - 1) return curve[curve.length - 1];
    return lerp(curve[idx], curve[idx + 1], frac);
  }

  /**
   * Computes thermal & aging multiplier for internal ohmic resistance (R0).
   * Cold temperatures significantly increase Li-ion internal impedance.
   */
  function getInternalResistanceOhm(profile, packTempC) {
    const sohFactor = 100 / Math.max(profile.sohPercent, 60);
    let tempFactor = 1.0;
    if (packTempC < 25) {
      // Exponential rise below 25°C
      tempFactor = 1 + Math.pow((25 - packTempC) / 18, 1.65) * 0.85;
    } else if (packTempC > 40) {
      tempFactor = 1 + (packTempC - 40) * 0.015;
    }
    return profile.baseInternalResistanceOhm * sohFactor * tempFactor;
  }

  /**
   * Computes 2-RC Thevenin ECM parameters (R0, R1, R2, tau1, tau2) across SoC and pack temp.
   * Diffusion / charge-transfer RC branches exhibit stronger cold-temperature and edge-SoC growth.
   */
  function getEcmParameters(profile, socPercent, packTempC) {
    const r0 = getInternalResistanceOhm(profile, packTempC);
    const sohFactor = 100 / Math.max(profile.sohPercent, 60);
    const soc = clamp(socPercent, 0, 100);

    let rcTempFactor = 1.0;
    if (packTempC < 25) {
      rcTempFactor = 1 + Math.pow((25 - packTempC) / 16, 1.8) * 1.45;
    } else if (packTempC > 42) {
      rcTempFactor = 1 + (packTempC - 42) * 0.02;
    }

    let socEdgeFactor = 1.0;
    if (soc < 20) {
      socEdgeFactor = 1 + ((20 - soc) / 20) * 0.48;
    } else if (soc > 90) {
      socEdgeFactor = 1 + ((soc - 90) / 10) * 0.25;
    }

    return {
      r0,
      r1: (profile.rc1ResistanceOhm || r0 * 0.33) * sohFactor * rcTempFactor * socEdgeFactor,
      r2: (profile.rc2ResistanceOhm || r0 * 0.52) * sohFactor * rcTempFactor * socEdgeFactor,
      tau1: profile.tau1Seconds || 2.2,
      tau2: profile.tau2Seconds || 18.0,
    };
  }

  /**
   * Effective HPPC pulse resistance after pulse duration dtPulse seconds:
   * R_pulse(dt) = R0 + R1*(1 - exp(-dt/tau1)) + R2*(1 - exp(-dt/tau2)).
   */
  function getHppcPulseResistanceOhm(profile, socPercent, packTempC, pulseSeconds) {
    const ecm = getEcmParameters(profile, socPercent, packTempC);
    const dt = Math.max(0, pulseSeconds);
    return (
      ecm.r0 +
      ecm.r1 * (1 - Math.exp(-dt / ecm.tau1)) +
      ecm.r2 * (1 - Math.exp(-dt / ecm.tau2))
    );
  }

  /**
   * Maps HPPC discharge power capability (kW) for instantaneous (0.1s) and 10-second pulses
   * across SoC and pack temperature, respecting cell/pack V_min cutoff and thermal current bounds.
   */
  function getHppcPowerLimits(socPercent, packTempC, profile) {
    const soc = clamp(socPercent, 0, 100);
    const packOcv = getCellOcv(soc, profile.chemistryType) * profile.seriesCells;
    const rInstOhm = getHppcPulseResistanceOhm(profile, soc, packTempC, 0.1);
    const r10sOhm = getHppcPulseResistanceOhm(profile, soc, packTempC, 10.0);
    const voltageHeadroom = Math.max(0, packOcv - profile.minVoltage);

    // Cold and over-temperature current derating
    let thermalCurrentFactor = 1.0;
    if (packTempC < 12) {
      thermalCurrentFactor = clamp(0.35 + ((packTempC + 15) / 27) * 0.65, 0.3, 1.0);
    } else if (packTempC > 48) {
      thermalCurrentFactor = clamp(1.0 - (packTempC - 48) * 0.06, 0.45, 1.0);
    }

    const peakCurrentCap = (profile.maxPeakCurrentA || 750) * thermalCurrentFactor;
    const pulse10sCurrentCap = peakCurrentCap * 0.82;

    const instCurrentA = Math.min(peakCurrentCap, voltageHeadroom / Math.max(rInstOhm, 0.005));
    const pulse10sCurrentA = Math.min(pulse10sCurrentCap, voltageHeadroom / Math.max(r10sOhm, 0.005));

    const vEndInst = Math.max(profile.minVoltage, packOcv - instCurrentA * rInstOhm);
    const vEnd10s = Math.max(profile.minVoltage, packOcv - pulse10sCurrentA * r10sOhm);

    const instPowerKw = Math.min(profile.maxDischargeKw, (vEndInst * instCurrentA) / 1000);
    const pulse10sPowerKw = Math.min(
      profile.maxDischargeKw * 0.85,
      (vEnd10s * pulse10sCurrentA) / 1000
    );

    return {
      r0Ohm: rInstOhm,
      r10sOhm,
      instPowerKw: Math.max(0, instPowerKw),
      pulse10sPowerKw: Math.max(0, Math.min(instPowerKw, pulse10sPowerKw)),
      instCurrentA,
      pulse10sCurrentA,
    };
  }

  /**
   * Computes DC fast charge acceptance curve (kW) as a function of SoC, pack temp, and profile.
   * Models thermal preconditioning, peak plateau, and CC-CV voltage taper above ~50-80%.
   */
  function getDcChargeCurveKw(socPercent, packTempC, profile) {
    const maxKw = profile.maxDcChargeKw;
    const soc = clamp(socPercent, 0, 100);

    // Shape factor across SoC
    let socFactor;
    if (profile.chemistryType === 'lfp') {
      // LFP sustains flat plateau until ~75%, then tapers steeply
      if (soc < 8) socFactor = lerp(0.55, 0.92, soc / 8);
      else if (soc < 72) socFactor = lerp(0.95, 1.0, (soc - 8) / 64);
      else if (soc < 90) socFactor = lerp(1.0, 0.36, (soc - 72) / 18);
      else socFactor = lerp(0.36, 0.05, (soc - 90) / 10);
    } else {
      // NMC peaks 12-45%, progressive taper 45-80%, CV tail 80-100%
      if (soc < 12) socFactor = lerp(0.62, 1.0, soc / 12);
      else if (soc < 46) socFactor = lerp(1.0, 0.94, (soc - 12) / 34);
      else if (soc < 80) socFactor = lerp(0.94, 0.34, (soc - 46) / 34);
      else socFactor = lerp(0.34, 0.04, (soc - 80) / 20);
    }

    // Thermal derating: cold (<15°C) or hot (>48°C) limits charge rate
    let thermalFactor = 1.0;
    if (packTempC < 15) {
      thermalFactor = clamp(0.28 + ((packTempC + 15) / 30) * 0.72, 0.22, 1.0);
    } else if (packTempC > 46) {
      thermalFactor = clamp(1.0 - (packTempC - 46) * 0.08, 0.35, 1.0);
    }

    return Math.max(3.5, maxKw * socFactor * thermalFactor);
  }

  /**
   * Computes remaining charge time in minutes from currentSoC to targetSoC
   * by numerically integrating the charge power curve.
   */
  function estimateChargeMinutes(currentSoC, targetSoC, modeId, packTempC, profile) {
    if (currentSoC >= targetSoC) return 0;
    const effectiveKwh = profile.usableCapacityKwh * (profile.sohPercent / 100);
    const steps = 24;
    const dSoc = (targetSoC - currentSoC) / steps;
    let totalHours = 0;

    for (let i = 0; i < steps; i++) {
      const sampleSoc = currentSoC + (i + 0.5) * dSoc;
      let kw;
      if (modeId === 'ac-charge') {
        kw = sampleSoc > 96 ? profile.maxAcChargeKw * 0.45 : profile.maxAcChargeKw;
      } else {
        kw = getDcChargeCurveKw(sampleSoc, packTempC, profile);
      }
      const stepKwh = (dSoc / 100) * effectiveKwh;
      totalHours += stepKwh / Math.max(kw, 1.0);
    }
    return Math.round(totalHours * 60);
  }

  /**
   * Estimates range (km) accounting for SoC, SoH, speed aero drag, and ambient temperature.
   */
  function estimateRangeKm(socPercent, ambientTempC, speedKmh, profile) {
    const effectiveCapacity =
      profile.usableCapacityKwh * (profile.sohPercent / 100) * (clamp(socPercent, 0, 100) / 100);

    // Ambient HVAC + cold battery penalty
    let tempPenalty = 1.0;
    if (ambientTempC < 20) {
      tempPenalty += Math.pow((20 - ambientTempC) / 25, 1.35) * 0.28;
    } else if (ambientTempC > 26) {
      tempPenalty += ((ambientTempC - 26) / 20) * 0.12;
    }

    // Speed aerodynamic drag factor relative to 70 km/h baseline
    const refSpeed = speedKmh > 5 ? speedKmh : 72;
    const speedFactor = 0.78 + 0.22 * Math.pow(refSpeed / 72, 1.55);

    const whPerKm = profile.baseEfficiencyWhPerKm * tempPenalty * speedFactor;
    return Math.max(0, (effectiveCapacity * 1000) / whPerKm);
  }

  // Compressed mixed city / highway / regen / DC charge trace for drive-cycle replay
  const SAMPLE_DRIVE_CYCLE = [
    { t: 0, soc: 78.0, powerKw: 1.2, tempC: 24.0 },
    { t: 2, soc: 77.6, powerKw: 22.5, tempC: 24.3 },
    { t: 4, soc: 76.9, powerKw: 48.0, tempC: 24.8 },
    { t: 6, soc: 76.4, powerKw: 16.0, tempC: 25.1 },
    { t: 8, soc: 76.7, powerKw: -38.5, tempC: 25.2 },
    { t: 10, soc: 76.2, powerKw: 14.5, tempC: 25.3 },
    { t: 12, soc: 75.0, powerKw: 72.0, tempC: 26.2 },
    { t: 14, soc: 73.6, powerKw: 88.0, tempC: 27.4 },
    { t: 16, soc: 72.5, powerKw: 31.0, tempC: 28.0 },
    { t: 18, soc: 72.0, powerKw: 28.5, tempC: 28.3 },
    { t: 20, soc: 72.6, powerKw: -52.0, tempC: 28.5 },
    { t: 22, soc: 72.8, powerKw: -12.0, tempC: 28.4 },
    { t: 24, soc: 72.5, powerKw: 0.4, tempC: 28.1 },
    { t: 26, soc: 74.2, powerKw: -165.0, tempC: 29.8 },
    { t: 28, soc: 76.8, powerKw: -142.0, tempC: 31.2 },
    { t: 30, soc: 78.9, powerKw: -118.0, tempC: 32.0 },
  ];

  /**
   * Parses exported CSV logs (Elapsed_s,SoC_pct,Power_kW,Pack_Voltage_V,Pack_Temp_C).
   */
  function parseTelemetryCsv(csvText) {
    const lines = String(csvText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      return { ok: false, error: 'CSV requires a header row and at least 1 data row.' };
    }

    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idxT = headers.findIndex((h) => h.includes('elapsed') || h === 't' || h.includes('time'));
    const idxSoc = headers.findIndex((h) => h.includes('soc'));
    const idxPower = headers.findIndex((h) => h.includes('power') || h.includes('kw'));
    const idxTemp = headers.findIndex((h) => h.includes('temp'));
    const idxVolt = headers.findIndex((h) => h.includes('volt'));

    if (idxSoc === -1 || idxPower === -1) {
      return { ok: false, error: 'CSV header must include SoC_pct and Power_kW columns.' };
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => Number(c.trim()));
      const soc = cols[idxSoc];
      const powerKw = cols[idxPower];
      if (!Number.isFinite(soc) || !Number.isFinite(powerKw)) continue;
      rows.push({
        t: idxT !== -1 && Number.isFinite(cols[idxT]) ? cols[idxT] : (i - 1) * 1.0,
        soc: clamp(soc, 0, 100),
        powerKw: clamp(powerKw, -400, 600),
        voltage: idxVolt !== -1 && Number.isFinite(cols[idxVolt]) ? cols[idxVolt] : null,
        tempC: idxTemp !== -1 && Number.isFinite(cols[idxTemp]) ? clamp(cols[idxTemp], -20, 70) : 25,
      });
    }

    if (rows.length < 2) {
      return { ok: false, error: 'CSV contained fewer than 2 valid numeric rows.' };
    }

    // Normalize relative time from 0
    const t0 = rows[0].t;
    rows.forEach((r, idx) => {
      r.t = r.t - t0;
      if (idx > 0 && r.t <= rows[idx - 1].t) {
        r.t = rows[idx - 1].t + 1.0;
      }
    });
    return { ok: true, rows };
  }

  class EVTelemetryEngine {
    constructor() {
      this.profileId = 'long-range-nmc';
      this.modeId = 'city';
      this.soc = 74.2; // %
      this.chargeLimit = 80; // %
      this.ambientTempC = 21; // °C
      this.packTempC = 27.4; // °C
      this.demandScale = 1.0; // 0.3 .. 1.6 slider
      this.timeScale = 1; // 1x, 10x, 60x
      this.paused = false;
      this.simulateImbalance = false;
      this.simulateThermalStress = false;
      this.elapsedSeconds = 0;

      // Instantaneous derived state + 2-RC polarization voltages (Vp1 fast, Vp2 slow)
      this.powerKw = 11.5;
      this.packVoltage = 398.4;
      this.packOcvV = 400.0;
      this.packCurrent = 28.9;
      this.vp1 = 0.25;
      this.vp2 = 0.35;
      this.ohmicSagV = 1.2;
      this.rcSagV = 0.6;
      this.speedKmh = 48;
      this.efficiencyWhKm = 158;
      this.cRate = 0.15;
      this.regenLimitKw = 65;
      this.thermalState = 'OPTIMAL · PASSIVE';

      // Per-module micro-offsets (fixed deterministic seed + thermal drift)
      this.moduleOffsets = Array.from({ length: 16 }, (_, idx) => ({
        id: idx + 1,
        vBias: Math.sin(idx * 1.73) * 0.0045,
        tBias: Math.cos(idx * 1.31) * 0.9,
      }));

      this.modules = [];
      this.history = [];
      this.maxHistoryPoints = 120;
      this._sampleTimer = 0;

      this.replay = {
        active: false,
        label: '',
        rows: [],
        elapsed: 0,
        duration: 0,
      };

      this._seedInitialHistory();
      this.recomputeInstantaneous(0.016);
    }

    get profile() {
      return VEHICLE_PROFILES[this.profileId];
    }

    get mode() {
      return OPERATING_MODES[this.modeId];
    }

    _seedInitialHistory() {
      this.history = [];
      for (let i = 40; i >= 1; i--) {
        const t = -i * 1.5;
        const socSample = clamp(this.soc + i * 0.012, 0, 100);
        const wave = Math.sin(i * 0.35) * 2.2 + Math.cos(i * 0.17) * 1.1;
        const pKw = clamp(11.5 + wave, 2, 45);
        const ocv = getCellOcv(socSample, this.profile.chemistryType) * this.profile.seriesCells;
        const r = getInternalResistanceOhm(this.profile, this.packTempC);
        const curr = (pKw * 1000) / Math.max(ocv, 200);
        this.history.push({
          t,
          soc: socSample,
          powerKw: pKw,
          voltage: ocv - curr * r,
          tempC: this.packTempC - i * 0.01,
        });
      }
    }

    setProfile(profileId) {
      if (!VEHICLE_PROFILES[profileId]) return;
      this.profileId = profileId;
      this.vp1 = 0;
      this.vp2 = 0;
      this.recomputeInstantaneous(0.016, false);
    }

    setMode(modeId) {
      if (!OPERATING_MODES[modeId]) return;
      this.replay.active = false;
      this.modeId = modeId;
      this.recomputeInstantaneous(0.016);
    }

    startReplay(rows, label) {
      if (!rows || rows.length < 2) return;
      this.replay = {
        active: true,
        label: label || 'CSV LOG',
        rows,
        elapsed: 0,
        duration: Math.max(1, rows[rows.length - 1].t),
      };
      this.paused = false;
      this._applyReplayFrame(0);
    }

    startSampleDriveCycle() {
      this.startReplay(SAMPLE_DRIVE_CYCLE, 'SAMPLE DRIVE CYCLE');
    }

    stopReplay() {
      if (!this.replay.active) return;
      this.replay.active = false;
      this.recomputeInstantaneous(0.016);
    }

    _applyReplayFrame(tSec) {
      const rows = this.replay.rows;
      if (!rows.length) return;
      const t = tSec % this.replay.duration;
      let i = 0;
      while (i < rows.length - 2 && rows[i + 1].t < t) i++;
      const a = rows[i];
      const b = rows[i + 1] || a;
      const span = Math.max(0.001, b.t - a.t);
      const frac = clamp((t - a.t) / span, 0, 1);

      this.soc = lerp(a.soc, b.soc, frac);
      this.powerKw = lerp(a.powerKw, b.powerKw, frac);
      this.packTempC = lerp(a.tempC, b.tempC, frac);
      this.speedKmh = this.powerKw > 0.5 ? clamp(Math.abs(this.powerKw) * 1.45, 18, 145) : 0;

      const cellOcv = getCellOcv(this.soc, this.profile.chemistryType);
      const packOcv = cellOcv * this.profile.seriesCells;
      const rInt = getInternalResistanceOhm(this.profile, this.packTempC);
      this.packCurrent = (this.powerKw * 1000) / Math.max(packOcv, 200);
      if (a.voltage != null && b.voltage != null) {
        this.packVoltage = lerp(a.voltage, b.voltage, frac);
      } else {
        this.packVoltage = clamp(
          packOcv - this.packCurrent * rInt,
          this.profile.minVoltage * 0.9,
          this.profile.maxVoltage * 1.03
        );
      }
      const effectiveKwh = this.profile.usableCapacityKwh * (this.profile.sohPercent / 100);
      this.cRate = Math.abs(this.powerKw) / effectiveKwh;
      this.efficiencyWhKm =
        this.speedKmh > 6
          ? clamp((this.powerKw * 1000) / this.speedKmh, -650, 750)
          : this.profile.baseEfficiencyWhPerKm;
      this.thermalState = this.packTempC >= 35 ? 'COOLANT PUMP · LOW' : 'OPTIMAL · PASSIVE';
      this._updateModuleVoltages();
    }

    setSoc(val) {
      this.soc = clamp(Number(val), 0, 100);
      this.recomputeInstantaneous(0.016);
    }

    setChargeLimit(val) {
      this.chargeLimit = clamp(Number(val), 50, 100);
    }

    setAmbientTemp(val) {
      this.ambientTempC = clamp(Number(val), -15, 45);
      this.recomputeInstantaneous(0.016);
    }

    setDemandScale(val) {
      this.demandScale = clamp(Number(val), 0.3, 1.6);
      this.recomputeInstantaneous(0.016);
    }

    reset() {
      this.replay.active = false;
      this.soc = 74.2;
      this.packTempC = clamp(this.ambientTempC + 5.5, 5, 34);
      this.elapsedSeconds = 0;
      this.vp1 = 0.25;
      this.vp2 = 0.35;
      this.simulateImbalance = false;
      this.simulateThermalStress = false;
      this._seedInitialHistory();
      this.recomputeInstantaneous(0.016, false);
    }

    step(dtRealSeconds) {
      if (this.paused) return;
      const dtSim = clamp(dtRealSeconds, 0, 0.1) * this.timeScale;
      this.elapsedSeconds += dtSim;

      if (this.replay.active) {
        this.replay.elapsed += dtRealSeconds * Math.min(this.timeScale, 15);
        this._applyReplayFrame(this.replay.elapsed);
      } else {
        this.recomputeInstantaneous(dtSim, true);

        // Integrate SoC: positive powerKw = discharging, negative = charging/regen
        const effectiveKwh = this.profile.usableCapacityKwh * (this.profile.sohPercent / 100);
        const deltaKwh = (this.powerKw * dtSim) / 3600;
        let nextSoc = this.soc - (deltaKwh / effectiveKwh) * 100;

        // Stop charging at chargeLimit when in AC or DC charge mode
        if (this.mode.direction === 'charge' && nextSoc >= this.chargeLimit) {
          nextSoc = this.chargeLimit;
          this.powerKw = 0.25; // Trickle / cell balancing
        }
        this.soc = clamp(nextSoc, 0, 100);

        // Auto-switch to idle if battery fully depleted
        if (this.soc <= 0.1 && this.mode.direction === 'discharge') {
          this.soc = 0;
          this.modeId = 'idle';
        }

        // Thermal dynamics: I^2 * R heating + ambient & active cooling
        const absCurrent = Math.abs(this.packCurrent);
        const rInt = getInternalResistanceOhm(this.profile, this.packTempC);
        const jouleHeatKw = (absCurrent * absCurrent * rInt) / 1000;
        const targetAmbientEquilibrium = this.ambientTempC + (this.simulateThermalStress ? 24 : 4);
        const coolingPower = this.packTempC > 34 ? (this.packTempC - 30) * 0.045 : 0;
        const dTemp =
          (jouleHeatKw * 0.028 +
            (targetAmbientEquilibrium - this.packTempC) * 0.008 -
            coolingPower) *
          dtSim;
        this.packTempC = clamp(this.packTempC + dTemp, -12, 62);
      }

      // Record telemetry sample ~every 0.6 real seconds
      this._sampleTimer += dtRealSeconds;
      if (this._sampleTimer >= 0.55) {
        this._sampleTimer = 0;
        this.history.push({
          t: this.elapsedSeconds,
          soc: this.soc,
          powerKw: this.powerKw,
          voltage: this.packVoltage,
          tempC: this.packTempC,
        });
        if (this.history.length > this.maxHistoryPoints) {
          this.history.shift();
        }
      }
    }

    recomputeInstantaneous(dtSim, advanceRc = false) {
      const profile = this.profile;
      const mode = this.mode;
      const now = this.elapsedSeconds;

      // Subtle micro-fluctuation for realism
      const microRipple = Math.sin(now * 2.1) * 0.03 + Math.cos(now * 0.9) * 0.02;

      let targetPowerKw = mode.baseLoadKw;
      let targetSpeed = mode.targetSpeedKmh;

      if (mode.direction === 'discharge') {
        targetPowerKw = clamp(
          mode.baseLoadKw * this.demandScale * (1 + microRipple * 1.4),
          0.5,
          profile.maxDischargeKw
        );
        targetSpeed = clamp(mode.targetSpeedKmh * (0.72 + 0.28 * this.demandScale), 0, 220);
      } else if (mode.direction === 'regen') {
        // Regen derates when cold or near full SoC
        let regenCap = 72;
        if (this.soc > 88) regenCap *= clamp((100 - this.soc) / 12, 0.08, 1);
        if (this.packTempC < 10) regenCap *= clamp((this.packTempC + 12) / 22, 0.2, 1);
        this.regenLimitKw = regenCap;
        targetPowerKw = -Math.min(Math.abs(mode.baseLoadKw) * this.demandScale, regenCap);
        targetSpeed = mode.targetSpeedKmh;
      } else if (mode.id === 'dc-fast') {
        if (this.soc >= this.chargeLimit) {
          targetPowerKw = -0.25;
        } else {
          const curveKw = getDcChargeCurveKw(this.soc, this.packTempC, profile);
          targetPowerKw = -curveKw * (1 + microRipple * 0.2);
        }
        targetSpeed = 0;
      } else if (mode.id === 'ac-charge') {
        if (this.soc >= this.chargeLimit) {
          targetPowerKw = -0.15;
        } else {
          const taper = this.soc > 96 ? 0.45 : 1.0;
          targetPowerKw = -profile.maxAcChargeKw * taper;
        }
        targetSpeed = 0;
      } else {
        targetPowerKw = mode.baseLoadKw;
        targetSpeed = 0;
      }

      // Smooth slewing
      const slew = clamp((dtSim || 0.016) * 4.5, 0.08, 1);
      this.powerKw = lerp(this.powerKw, targetPowerKw, slew);
      this.speedKmh = lerp(this.speedKmh, targetSpeed, slew);

      // Compute OCV, 2-RC polarization sag, and terminal pack voltage under load
      const cellOcv = getCellOcv(this.soc, profile.chemistryType);
      const packOcv = cellOcv * profile.seriesCells;
      const ecm = getEcmParameters(profile, this.soc, this.packTempC);
      const approxCurrent = (this.powerKw * 1000) / Math.max(packOcv, 200);
      this.packCurrent = approxCurrent;
      this.packOcvV = packOcv;

      if (advanceRc && dtSim > 0) {
        const a1 = 1 - Math.exp(-dtSim / ecm.tau1);
        const a2 = 1 - Math.exp(-dtSim / ecm.tau2);
        this.vp1 = this.vp1 * (1 - a1) + approxCurrent * ecm.r1 * a1;
        this.vp2 = this.vp2 * (1 - a2) + approxCurrent * ecm.r2 * a2;
      }

      this.ohmicSagV = approxCurrent * ecm.r0;
      this.rcSagV = this.vp1 + this.vp2;
      this.packVoltage = clamp(
        packOcv - this.ohmicSagV - this.rcSagV,
        profile.minVoltage * 0.9,
        profile.maxVoltage * 1.03
      );

      const effectiveKwh = profile.usableCapacityKwh * (profile.sohPercent / 100);
      this.cRate = Math.abs(this.powerKw) / effectiveKwh;

      // Instantaneous efficiency
      if (this.speedKmh > 6) {
        this.efficiencyWhKm = clamp((this.powerKw * 1000) / this.speedKmh, -650, 750);
      } else {
        this.efficiencyWhKm = profile.baseEfficiencyWhPerKm;
      }

      // Thermal management state
      if (this.packTempC >= 43) {
        this.thermalState = 'ACTIVE LIQUID COOLING';
      } else if (this.packTempC <= 8 && mode.direction === 'charge') {
        this.thermalState = 'PACK PRE-HEATING';
      } else if (this.packTempC >= 35) {
        this.thermalState = 'COOLANT PUMP · LOW';
      } else {
        this.thermalState = 'OPTIMAL · PASSIVE';
      }

      this._updateModuleVoltages();
    }

    _updateModuleVoltages() {
      const profile = this.profile;
      const now = this.elapsedSeconds;
      const avgCellV = this.packVoltage / profile.seriesCells;
      const imbalanceAmp = this.simulateImbalance ? 0.055 : 0.003;
      const thermalAmp = this.simulateThermalStress ? 6.5 : 0.7;

      this.modules = this.moduleOffsets.map((m, idx) => {
        const dynamicJitter = Math.sin(now * 1.4 + idx * 0.8) * 0.0012;
        const faultDip =
          this.simulateImbalance && (idx === 5 || idx === 11)
            ? -imbalanceAmp * (idx === 5 ? 1.0 : 0.65)
            : 0;
        const cellVoltage = clamp(avgCellV + m.vBias + dynamicJitter + faultDip, 2.5, 4.35);

        const hotSpot =
          this.simulateThermalStress && (idx === 6 || idx === 7 || idx === 10)
            ? thermalAmp * (idx === 7 ? 1.35 : 0.95)
            : 0;
        const moduleTemp = clamp(this.packTempC + m.tBias * 0.85 + hotSpot, -15, 68);
        const balancing = this.soc > 82 && (m.vBias > 0.002 || faultDip < -0.01);

        return {
          id: m.id,
          label: `M${String(m.id).padStart(2, '0')}`,
          voltage: cellVoltage,
          tempC: moduleTemp,
          balancing,
          status:
            moduleTemp > 46 || Math.abs(cellVoltage - avgCellV) > 0.03
              ? 'warn'
              : balancing
              ? 'balancing'
              : 'nominal',
        };
      });
    }

    getSnapshot() {
      const profile = this.profile;
      const effectiveMode = this.replay.active
        ? {
            id: 'replay',
            label: this.replay.label,
            badge: `REPLAY · ${this.replay.label}`,
            direction:
              this.powerKw < -70
                ? 'charge'
                : this.powerKw < -0.5
                ? 'regen'
                : this.powerKw > 0.5
                ? 'discharge'
                : 'idle',
          }
        : this.mode;
      const effectiveKwh = profile.usableCapacityKwh * (profile.sohPercent / 100);
      const remainingKwh = (this.soc / 100) * effectiveKwh;
      const rangeKm = estimateRangeKm(
        this.soc,
        this.ambientTempC,
        this.speedKmh,
        profile
      );

      let minV = Infinity;
      let maxV = -Infinity;
      let minT = Infinity;
      let maxT = -Infinity;
      for (const m of this.modules) {
        if (m.voltage < minV) minV = m.voltage;
        if (m.voltage > maxV) maxV = m.voltage;
        if (m.tempC < minT) minT = m.tempC;
        if (m.tempC > maxT) maxT = m.tempC;
      }

      const deltaMv = Math.round((maxV - minV) * 1000);
      const deltaTempC = maxT - minT;

      const etaTargetMins =
        effectiveMode.direction === 'charge'
          ? estimateChargeMinutes(
              this.soc,
              this.chargeLimit,
              this.modeId === 'ac-charge' ? 'ac-charge' : 'dc-fast',
              this.packTempC,
              profile
            )
          : null;

      const eta80Mins = estimateChargeMinutes(
        this.soc,
        80,
        this.modeId === 'ac-charge' ? 'ac-charge' : 'dc-fast',
        this.packTempC,
        profile
      );

      // Determine semantic health / alert flags
      const alerts = [];
      if (this.soc < 15) alerts.push({ level: 'critical', text: 'Low State of Charge (<15%)' });
      else if (this.soc < 25) alerts.push({ level: 'warn', text: 'Reserve SoC (<25%)' });
      if (deltaMv > 25) alerts.push({ level: 'warn', text: `Cell Delta Elevated (${deltaMv} mV)` });
      if (maxT > 45) alerts.push({ level: 'critical', text: `Thermal Derating Active (${maxT.toFixed(1)}°C)` });
      else if (this.packTempC < 5) alerts.push({ level: 'warn', text: 'Cold Pack — Regen & DC Rate Limited' });

      const hppc = getHppcPowerLimits(this.soc, this.packTempC, profile);

      return {
        profile,
        mode: effectiveMode,
        replayActive: this.replay.active,
        soc: this.soc,
        chargeLimit: this.chargeLimit,
        effectiveKwh,
        remainingKwh,
        rangeKm,
        powerKw: this.powerKw,
        packVoltage: this.packVoltage,
        packOcvV: this.packOcvV,
        ohmicSagV: this.ohmicSagV,
        rcSagV: this.rcSagV,
        packCurrent: this.packCurrent,
        speedKmh: this.speedKmh,
        efficiencyWhKm: this.efficiencyWhKm,
        cRate: this.cRate,
        packTempC: this.packTempC,
        ambientTempC: this.ambientTempC,
        thermalState: this.thermalState,
        minCellV: minV,
        maxCellV: maxV,
        deltaMv,
        minTempC: minT,
        maxTempC: maxT,
        deltaTempC,
        etaTargetMins,
        eta80Mins,
        modules: this.modules,
        history: this.history,
        alerts,
        internalResistanceMohm: Math.round(hppc.r0Ohm * 1000),
        r0Mohm: Math.round(hppc.r0Ohm * 1000),
        r10sMohm: Math.round(hppc.r10sOhm * 1000),
        pLimitInstKw: hppc.instPowerKw,
        pLimit10sKw: hppc.pulse10sPowerKw,
      };
    }

    exportCsv() {
      const header = 'Elapsed_s,SoC_pct,Power_kW,Pack_Voltage_V,Pack_Temp_C\n';
      const rows = this.history
        .map(
          (p) =>
            `${p.t.toFixed(1)},${p.soc.toFixed(2)},${p.powerKw.toFixed(2)},${p.voltage.toFixed(
              2
            )},${p.tempC.toFixed(2)}`
        )
        .join('\n');
      return header + rows;
    }
  }

  global.EVTelemetry = {
    VEHICLE_PROFILES,
    OPERATING_MODES,
    EVTelemetryEngine,
    getDcChargeCurveKw,
    estimateRangeKm,
    getCellOcv,
    parseTelemetryCsv,
    getEcmParameters,
    getHppcPulseResistanceOhm,
    getHppcPowerLimits,
  };
})(window);
