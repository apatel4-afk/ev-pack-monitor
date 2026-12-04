/**
 * High-DPI Analytical Canvas Charts
 * 1. Live Telemetry Stream (Power kW, SoC %, Voltage V, Pack Temp °C)
 * 2. Analytical Curve View:
 *    - DC Fast Charge Taper Curve (kW vs SoC% with live operating marker & target limit)
 *    - Range Sensitivity Curve (Range vs Speed at current temp vs 20°C reference)
 */
(function (global) {
  'use strict';

  function getThemeColors() {
    const cs = getComputedStyle(document.documentElement);
    return {
      accent: cs.getPropertyValue('--accent-solid').trim() || '#10d9a0',
      textMuted: cs.getPropertyValue('--text-muted').trim() || '#64748b',
      textSecondary: cs.getPropertyValue('--text-secondary').trim() || '#94a3b8',
      textPrimary: cs.getPropertyValue('--text-primary').trim() || '#f1f5f9',
      grid: cs.getPropertyValue('--border-subtle').trim() || 'rgba(255,255,255,0.07)',
      warn: cs.getPropertyValue('--warn').trim() || '#f59e0b',
      cyan: cs.getPropertyValue('--cyan').trim() || '#22d3ee',
    };
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return `rgba(16, 217, 160, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(100, Math.floor(rect.width));
    const height = Math.max(100, Math.floor(rect.height));
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  function drawSmoothLine(ctx, points) {
    if (points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const cx = (p0.x + p1.x) / 2;
      ctx.bezierCurveTo(cx, p0.y, cx, p1.y, p1.x, p1.y);
    }
  }

  class TelemetryChartsController {
    constructor() {
      this.liveCanvas = document.getElementById('live-telemetry-canvas');
      this.liveTooltip = document.getElementById('live-chart-tooltip');
      this.curveCanvas = document.getElementById('analytical-curve-canvas');
      this.curveTooltip = document.getElementById('curve-chart-tooltip');

      this.activeMetric = 'powerKw';
      this.activeCurve = 'charge';

      this.liveHoverIdx = null;
      this.curveHoverX = null;

      this._bindHoverEvents();
    }

    _bindHoverEvents() {
      if (this.liveCanvas) {
        this.liveCanvas.addEventListener('mousemove', (e) => {
          const rect = this.liveCanvas.getBoundingClientRect();
          this.liveHoverRatio = (e.clientX - rect.left) / rect.width;
        });
        this.liveCanvas.addEventListener('mouseleave', () => {
          this.liveHoverRatio = null;
          if (this.liveTooltip) this.liveTooltip.classList.add('hidden');
        });
      }

      if (this.curveCanvas) {
        this.curveCanvas.addEventListener('mousemove', (e) => {
          const rect = this.curveCanvas.getBoundingClientRect();
          this.curveHoverRatio = (e.clientX - rect.left) / rect.width;
        });
        this.curveCanvas.addEventListener('mouseleave', () => {
          this.curveHoverRatio = null;
          if (this.curveTooltip) this.curveTooltip.classList.add('hidden');
        });
      }
    }

    setLiveMetric(metric) {
      this.activeMetric = metric;
    }

    setAnalyticalCurve(curveType) {
      this.activeCurve = curveType;
    }

    render(snapshot, units) {
      this._renderLiveChart(snapshot, units);
      if (this.activeCurve === 'charge') {
        this._renderChargeCurve(snapshot);
      } else if (this.activeCurve === 'range') {
        this._renderRangeCurve(snapshot, units);
      } else {
        this._renderHppcCurve(snapshot);
      }
    }

    _renderLiveChart(snapshot, units) {
      if (!this.liveCanvas) return;
      const { ctx, width, height } = setupCanvas(this.liveCanvas);
      ctx.clearRect(0, 0, width, height);

      const colors = getThemeColors();
      const history = snapshot.history;
      if (!history || history.length < 2) return;

      const pad = { top: 14, right: 16, bottom: 24, left: 58 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;

      const metric = this.activeMetric;
      const values = history.map((pt) => {
        if (metric === 'tempC' && units.temp === 'F') {
          return (pt.tempC * 9) / 5 + 32;
        }
        return pt[metric];
      });

      let minVal = Math.min(...values);
      let maxVal = Math.max(...values);

      if (metric === 'soc') {
        minVal = Math.max(0, Math.floor(minVal - 4));
        maxVal = Math.min(100, Math.ceil(maxVal + 4));
      } else if (metric === 'powerKw') {
        const span = Math.max(12, maxVal - minVal);
        minVal = minVal - span * 0.15;
        maxVal = maxVal + span * 0.15;
      } else {
        const span = Math.max(4, maxVal - minVal);
        minVal = minVal - span * 0.2;
        maxVal = maxVal + span * 0.2;
      }
      if (maxVal - minVal < 1) {
        maxVal += 1;
        minVal -= 1;
      }

      // Grid lines & Y labels
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const yTicks = 4;

      for (let i = 0; i <= yTicks; i++) {
        const t = i / yTicks;
        const y = pad.top + plotH * (1 - t);
        const val = minVal + (maxVal - minVal) * t;

        ctx.strokeStyle = colors.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();

        ctx.fillStyle = colors.textMuted;
        const suffix =
          metric === 'powerKw'
            ? 'kW'
            : metric === 'soc'
            ? '%'
            : metric === 'voltage'
            ? 'V'
            : `°${units.temp}`;
        ctx.fillText(`${val.toFixed(metric === 'soc' ? 0 : 1)}${suffix}`, pad.left - 6, y);
      }

      // Zero line for Power (distinguish discharge vs charge/regen)
      if (metric === 'powerKw' && minVal < 0 && maxVal > 0) {
        const zeroY = pad.top + plotH * (1 - (0 - minVal) / (maxVal - minVal));
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = colors.textMuted;
        ctx.beginPath();
        ctx.moveTo(pad.left, zeroY);
        ctx.lineTo(width - pad.right, zeroY);
        ctx.stroke();
        ctx.restore();
      }

      // Build screen points
      const pts = values.map((v, i) => ({
        x: pad.left + (i / (values.length - 1)) * plotW,
        y: pad.top + plotH * (1 - (v - minVal) / (maxVal - minVal)),
        v,
        t: history[i].t,
      }));

      // Area gradient fill
      const lineColor =
        metric === 'powerKw' && values[values.length - 1] < 0 ? colors.cyan : colors.accent;
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, hexToRgba(lineColor, 0.28));
      grad.addColorStop(1, hexToRgba(lineColor, 0.0));

      drawSmoothLine(ctx, pts);
      ctx.lineTo(pts[pts.length - 1].x, pad.top + plotH);
      ctx.lineTo(pts[0].x, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Primary smooth stroke
      drawSmoothLine(ctx, pts);
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Live terminal dot
      const last = pts[pts.length - 1];
      ctx.beginPath();
      ctx.arc(last.x, last.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.fill();

      // X-axis label
      ctx.fillStyle = colors.textMuted;
      ctx.textAlign = 'left';
      ctx.fillText('Older', pad.left, height - 8);
      ctx.textAlign = 'right';
      ctx.fillText('Live', width - pad.right, height - 8);

      // Hover crosshair & tooltip
      if (this.liveHoverRatio !== null && this.liveHoverRatio !== undefined && this.liveTooltip) {
        const hoverX = this.liveHoverRatio * width;
        if (hoverX >= pad.left && hoverX <= width - pad.right) {
          const norm = (hoverX - pad.left) / plotW;
          const idx = Math.min(pts.length - 1, Math.max(0, Math.round(norm * (pts.length - 1))));
          const pt = pts[idx];

          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = colors.textSecondary;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(pt.x, pad.top);
          ctx.lineTo(pt.x, pad.top + plotH);
          ctx.stroke();
          ctx.restore();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = colors.textPrimary;
          ctx.fill();
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = 2;
          ctx.stroke();

          const unitStr =
            metric === 'powerKw'
              ? ' kW'
              : metric === 'soc'
              ? '%'
              : metric === 'voltage'
              ? ' V'
              : ` °${units.temp}`;
          this.liveTooltip.textContent = `${pt.v.toFixed(1)}${unitStr}`;
          this.liveTooltip.style.left = `${pt.x}px`;
          this.liveTooltip.style.top = `${Math.max(24, pt.y)}px`;
          this.liveTooltip.classList.remove('hidden');
        } else {
          this.liveTooltip.classList.add('hidden');
        }
      }
    }

    _renderChargeCurve(snapshot) {
      if (!this.curveCanvas) return;
      const { ctx, width, height } = setupCanvas(this.curveCanvas);
      ctx.clearRect(0, 0, width, height);

      const colors = getThemeColors();
      const pad = { top: 14, right: 16, bottom: 24, left: 58 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;

      const maxY = Math.ceil((snapshot.profile.maxDcChargeKw * 1.1) / 50) * 50;
      const samples = [];
      for (let s = 0; s <= 100; s += 2) {
        const kw = global.EVTelemetry.getDcChargeCurveKw(
          s,
          snapshot.packTempC,
          snapshot.profile
        );
        samples.push({ soc: s, kw });
      }

      // Grid & Y labels
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const y = pad.top + plotH * (1 - t);
        ctx.strokeStyle = colors.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();
        ctx.fillStyle = colors.textMuted;
        ctx.fillText(`${Math.round(maxY * t)}kW`, pad.left - 6, y);
      }

      // X ticks (0%, 20%, 50%, 80%, 100%)
      ctx.textAlign = 'center';
      [0, 20, 50, 80, 100].forEach((s) => {
        const x = pad.left + (s / 100) * plotW;
        ctx.fillStyle = colors.textMuted;
        ctx.fillText(`${s}%`, x, height - 8);
      });

      const pts = samples.map((p) => ({
        x: pad.left + (p.soc / 100) * plotW,
        y: pad.top + plotH * (1 - p.kw / maxY),
        soc: p.soc,
        kw: p.kw,
      }));

      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, hexToRgba(colors.cyan, 0.25));
      grad.addColorStop(1, hexToRgba(colors.cyan, 0.0));

      drawSmoothLine(ctx, pts);
      ctx.lineTo(pts[pts.length - 1].x, pad.top + plotH);
      ctx.lineTo(pts[0].x, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      drawSmoothLine(ctx, pts);
      ctx.strokeStyle = colors.cyan;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Charge limit vertical marker
      const limitX = pad.left + (snapshot.chargeLimit / 100) * plotW;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = colors.textSecondary;
      ctx.beginPath();
      ctx.moveTo(limitX, pad.top);
      ctx.lineTo(limitX, pad.top + plotH);
      ctx.stroke();
      ctx.restore();

      // Current SoC operating marker on curve
      const curKw = global.EVTelemetry.getDcChargeCurveKw(
        snapshot.soc,
        snapshot.packTempC,
        snapshot.profile
      );
      const curX = pad.left + (snapshot.soc / 100) * plotW;
      const curY = pad.top + plotH * (1 - curKw / maxY);

      ctx.beginPath();
      ctx.arc(curX, curY, 7, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(colors.accent, 0.25);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(curX, curY, 4, 0, Math.PI * 2);
      ctx.fillStyle = colors.accent;
      ctx.fill();

      // Hover tooltip
      if (this.curveHoverRatio !== null && this.curveHoverRatio !== undefined && this.curveTooltip) {
        const hoverX = this.curveHoverRatio * width;
        if (hoverX >= pad.left && hoverX <= width - pad.right) {
          const socHover = Math.max(0, Math.min(100, ((hoverX - pad.left) / plotW) * 100));
          const kwHover = global.EVTelemetry.getDcChargeCurveKw(
            socHover,
            snapshot.packTempC,
            snapshot.profile
          );
          const yHover = pad.top + plotH * (1 - kwHover / maxY);

          ctx.beginPath();
          ctx.arc(hoverX, yHover, 4, 0, Math.PI * 2);
          ctx.fillStyle = colors.textPrimary;
          ctx.fill();

          this.curveTooltip.textContent = `${socHover.toFixed(0)}% SoC → ${kwHover.toFixed(0)} kW`;
          this.curveTooltip.style.left = `${hoverX}px`;
          this.curveTooltip.style.top = `${Math.max(24, yHover)}px`;
          this.curveTooltip.classList.remove('hidden');
        } else {
          this.curveTooltip.classList.add('hidden');
        }
      }
    }

    _renderRangeCurve(snapshot, units) {
      if (!this.curveCanvas) return;
      const { ctx, width, height } = setupCanvas(this.curveCanvas);
      ctx.clearRect(0, 0, width, height);

      const colors = getThemeColors();
      const pad = { top: 14, right: 16, bottom: 24, left: 58 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;

      const distFactor = units.dist === 'mi' ? 0.621371 : 1;
      const speeds = [40, 55, 70, 85, 100, 115, 130, 145];

      const currentTempPts = speeds.map((spd) => ({
        spd,
        range:
          global.EVTelemetry.estimateRangeKm(
            snapshot.soc,
            snapshot.ambientTempC,
            spd,
            snapshot.profile
          ) * distFactor,
      }));
      const idealTempPts = speeds.map((spd) => ({
        spd,
        range:
          global.EVTelemetry.estimateRangeKm(snapshot.soc, 21, spd, snapshot.profile) *
          distFactor,
      }));

      const maxRange = Math.max(
        50,
        ...currentTempPts.map((p) => p.range),
        ...idealTempPts.map((p) => p.range)
      ) * 1.12;

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const y = pad.top + plotH * (1 - t);
        ctx.strokeStyle = colors.grid;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();
        ctx.fillStyle = colors.textMuted;
        ctx.fillText(`${Math.round(maxRange * t)}${units.dist}`, pad.left - 6, y);
      }

      ctx.textAlign = 'center';
      [40, 70, 100, 130].forEach((spd) => {
        const x = pad.left + ((spd - 40) / 105) * plotW;
        const spdDisp = units.dist === 'mi' ? Math.round(spd * 0.621371) : spd;
        const spdUnit = units.dist === 'mi' ? 'mph' : 'km/h';
        ctx.fillStyle = colors.textMuted;
        ctx.fillText(`${spdDisp} ${spdUnit}`, x, height - 8);
      });

      const toScreen = (arr) =>
        arr.map((p) => ({
          x: pad.left + ((p.spd - 40) / 105) * plotW,
          y: pad.top + plotH * (1 - p.range / maxRange),
          spd: p.spd,
          range: p.range,
        }));

      const idealScreen = toScreen(idealTempPts);
      const curScreen = toScreen(currentTempPts);

      // Dashed 21°C baseline reference
      ctx.save();
      ctx.setLineDash([4, 4]);
      drawSmoothLine(ctx, idealScreen);
      ctx.strokeStyle = colors.textMuted;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      // Current ambient temp range curve
      drawSmoothLine(ctx, curScreen);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Hover tooltip
      if (this.curveHoverRatio !== null && this.curveHoverRatio !== undefined && this.curveTooltip) {
        const hoverX = this.curveHoverRatio * width;
        if (hoverX >= pad.left && hoverX <= width - pad.right) {
          const spdHover = 40 + ((hoverX - pad.left) / plotW) * 105;
          const rHover =
            global.EVTelemetry.estimateRangeKm(
              snapshot.soc,
              snapshot.ambientTempC,
              spdHover,
              snapshot.profile
            ) * distFactor;
          const yHover = pad.top + plotH * (1 - rHover / maxRange);

          ctx.beginPath();
          ctx.arc(hoverX, yHover, 4, 0, Math.PI * 2);
          ctx.fillStyle = colors.textPrimary;
          ctx.fill();

          const spdDisp = Math.round(spdHover * distFactor);
          const spdUnit = units.dist === 'mi' ? 'mph' : 'km/h';
          this.curveTooltip.textContent = `${spdDisp} ${spdUnit} → ${Math.round(rHover)} ${units.dist}`;
          this.curveTooltip.style.left = `${hoverX}px`;
          this.curveTooltip.style.top = `${Math.max(24, yHover)}px`;
          this.curveTooltip.classList.remove('hidden');
        } else {
          this.curveTooltip.classList.add('hidden');
        }
      }
    }

    _renderHppcCurve(snapshot) {
      if (!this.curveCanvas) return;
      const { ctx, width, height } = setupCanvas(this.curveCanvas);
      ctx.clearRect(0, 0, width, height);

      const colors = getThemeColors();
      const pad = { top: 14, right: 16, bottom: 24, left: 58 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;

      const maxY = Math.ceil((snapshot.profile.maxDischargeKw * 1.1) / 50) * 50;
      const samples = [];
      for (let s = 0; s <= 100; s += 2) {
        const res = global.EVTelemetry.getHppcPowerLimits(
          s,
          snapshot.packTempC,
          snapshot.profile
        );
        samples.push({
          soc: s,
          instKw: res.instPowerKw,
          pulse10sKw: res.pulse10sPowerKw,
        });
      }

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const y = pad.top + plotH * (1 - t);
        ctx.strokeStyle = colors.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(width - pad.right, y);
        ctx.stroke();
        ctx.fillStyle = colors.textMuted;
        ctx.fillText(`${Math.round(maxY * t)}kW`, pad.left - 6, y);
      }

      ctx.textAlign = 'center';
      [0, 20, 50, 80, 100].forEach((s) => {
        const x = pad.left + (s / 100) * plotW;
        ctx.fillStyle = colors.textMuted;
        ctx.fillText(`${s}%`, x, height - 8);
      });

      const instPts = samples.map((p) => ({
        x: pad.left + (p.soc / 100) * plotW,
        y: pad.top + plotH * (1 - p.instKw / maxY),
      }));
      const pulse10sPts = samples.map((p) => ({
        x: pad.left + (p.soc / 100) * plotW,
        y: pad.top + plotH * (1 - p.pulse10sKw / maxY),
      }));

      // Subtle fill under 10s pulse envelope
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, hexToRgba(colors.cyan, 0.2));
      grad.addColorStop(1, hexToRgba(colors.cyan, 0.0));
      drawSmoothLine(ctx, pulse10sPts);
      ctx.lineTo(pulse10sPts[pulse10sPts.length - 1].x, pad.top + plotH);
      ctx.lineTo(pulse10sPts[0].x, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Solid Instantaneous (0.1s) curve
      drawSmoothLine(ctx, instPts);
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Dashed 10s Pulse (HPPC) curve
      ctx.save();
      ctx.setLineDash([5, 4]);
      drawSmoothLine(ctx, pulse10sPts);
      ctx.strokeStyle = colors.cyan;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // Current SoC live markers
      const curLimits = global.EVTelemetry.getHppcPowerLimits(
        snapshot.soc,
        snapshot.packTempC,
        snapshot.profile
      );
      const curX = pad.left + (snapshot.soc / 100) * plotW;
      const curYInst = pad.top + plotH * (1 - curLimits.instPowerKw / maxY);
      const curY10s = pad.top + plotH * (1 - curLimits.pulse10sPowerKw / maxY);

      ctx.beginPath();
      ctx.arc(curX, curYInst, 4, 0, Math.PI * 2);
      ctx.fillStyle = colors.accent;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(curX, curY10s, 4, 0, Math.PI * 2);
      ctx.fillStyle = colors.cyan;
      ctx.fill();

      if (this.curveHoverRatio !== null && this.curveHoverRatio !== undefined && this.curveTooltip) {
        const hoverX = this.curveHoverRatio * width;
        if (hoverX >= pad.left && hoverX <= width - pad.right) {
          const socHover = Math.max(0, Math.min(100, ((hoverX - pad.left) / plotW) * 100));
          const h = global.EVTelemetry.getHppcPowerLimits(
            socHover,
            snapshot.packTempC,
            snapshot.profile
          );
          const yInst = pad.top + plotH * (1 - h.instPowerKw / maxY);
          const y10s = pad.top + plotH * (1 - h.pulse10sPowerKw / maxY);

          ctx.beginPath();
          ctx.arc(hoverX, yInst, 4, 0, Math.PI * 2);
          ctx.fillStyle = colors.textPrimary;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(hoverX, y10s, 4, 0, Math.PI * 2);
          ctx.fillStyle = colors.textPrimary;
          ctx.fill();

          this.curveTooltip.textContent = `${socHover.toFixed(0)}% SoC → Inst ${Math.round(
            h.instPowerKw
          )} kW · 10s ${Math.round(h.pulse10sPowerKw)} kW`;
          this.curveTooltip.style.left = `${hoverX}px`;
          this.curveTooltip.style.top = `${Math.max(24, yInst)}px`;
          this.curveTooltip.classList.remove('hidden');
        } else {
          this.curveTooltip.classList.add('hidden');
        }
      }
    }
  }

  global.EVCharts = { TelemetryChartsController };
})(window);
