/**
 * EV Battery Visual Graphics & 16-Module Matrix Renderer
 * - Smooth 60fps SVG battery pack level indicator with 10-cell segment mask
 * - Dynamic semantic palette shifts (Charging / Regen / Nominal / Reserve / Critical)
 * - Animated energy shimmer wave during charging or regen
 * - Interactive 16-module cell voltage & thermal balance grid
 */
(function (global) {
  'use strict';

  const CHAMBER_X = 20;
  const CHAMBER_WIDTH = 576;

  const PALETTES = {
    charging: {
      start: '#06b6d4',
      end: '#10d9a0',
      solid: '#22d3ee',
      glow: 'rgba(34, 211, 238, 0.24)',
    },
    regen: {
      start: '#10b981',
      end: '#22d3ee',
      solid: '#34d399',
      glow: 'rgba(52, 211, 153, 0.22)',
    },
    nominal: {
      start: '#10d9a0',
      end: '#0ea5e9',
      solid: '#10d9a0',
      glow: 'rgba(16, 217, 160, 0.20)',
    },
    warn: {
      start: '#f59e0b',
      end: '#fbbf24',
      solid: '#f59e0b',
      glow: 'rgba(245, 158, 11, 0.22)',
    },
    critical: {
      start: '#ef4444',
      end: '#f97316',
      solid: '#ef4444',
      glow: 'rgba(239, 68, 68, 0.25)',
    },
  };

  class BatteryGraphicsController {
    constructor() {
      this.fillRect = document.getElementById('battery-fill-rect');
      this.fillGlow = document.getElementById('battery-fill-glow');
      this.shimmerRect = document.getElementById('battery-charge-shimmer');
      this.limitMarker = document.getElementById('charge-limit-marker');
      this.limitLabel = document.getElementById('limit-marker-label');
      this.moduleGrid = document.getElementById('module-grid');
      this.matrixHoverInfo = document.getElementById('matrix-hover-info');

      this.visualSoc = 74.2;
      this.shimmerPhase = 0;
      this.selectedModuleId = null;
      this.pinnedModuleId = null;
      this.moduleElements = [];
      this.currentPaletteKey = null;

      this._initModuleGrid();
    }

    _initModuleGrid() {
      if (!this.moduleGrid) return;
      this.moduleGrid.innerHTML = '';
      this.moduleElements = [];

      for (let i = 1; i <= 16; i++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'module-cell';
        cell.dataset.moduleId = String(i);
        cell.setAttribute('role', 'listitem');
        cell.setAttribute('aria-label', `Module ${i}`);

        cell.innerHTML = `
          <span class="module-id">M${String(i).padStart(2, '0')}</span>
          <div class="module-bar-track">
            <div class="module-bar-fill" style="height: 65%"></div>
          </div>
          <span class="module-v tabular">3.90V</span>
          <span class="module-t tabular">27°C</span>
        `;

        cell.addEventListener('mouseenter', () => {
          if (!this.pinnedModuleId) {
            this.selectedModuleId = i;
            this._highlightSelected();
          }
        });
        cell.addEventListener('click', () => {
          this.pinnedModuleId = this.pinnedModuleId === i ? null : i;
          this.selectedModuleId = this.pinnedModuleId;
          this._highlightSelected();
        });

        this.moduleGrid.appendChild(cell);
        this.moduleElements.push({
          root: cell,
          bar: cell.querySelector('.module-bar-fill'),
          vEl: cell.querySelector('.module-v'),
          tEl: cell.querySelector('.module-t'),
        });
      }

      this.moduleGrid.addEventListener('mouseleave', () => {
        if (!this.pinnedModuleId) {
          this.selectedModuleId = null;
          this._highlightSelected();
        }
      });
    }

    _highlightSelected() {
      this.moduleElements.forEach((el, idx) => {
        el.root.classList.toggle('selected', idx + 1 === this.selectedModuleId);
      });
    }

    _resolvePaletteKey(snapshot) {
      if (snapshot.mode.direction === 'charge') return 'charging';
      if (snapshot.mode.direction === 'regen') return 'regen';
      if (snapshot.soc < 20) return 'critical';
      if (snapshot.soc < 42) return 'warn';
      return 'nominal';
    }

    _applyPalette(key) {
      if (key === this.currentPaletteKey) return;
      this.currentPaletteKey = key;
      const p = PALETTES[key];
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--accent-start', p.start);
      rootStyle.setProperty('--accent-end', p.end);
      rootStyle.setProperty('--accent-solid', p.solid);
      rootStyle.setProperty('--accent-glow', p.glow);
    }

    update(snapshot, dtSeconds, tempUnit) {
      // Smooth spring-like SoC visual easing
      const diff = snapshot.soc - this.visualSoc;
      const alpha = Math.min(1, dtSeconds * 10);
      this.visualSoc += diff * alpha;

      const paletteKey = this._resolvePaletteKey(snapshot);
      this._applyPalette(paletteKey);

      // Update SVG fill width
      const clampedVisual = Math.max(0, Math.min(100, this.visualSoc));
      const fillWidth = Math.max(0, (clampedVisual / 100) * CHAMBER_WIDTH);
      if (this.fillRect) {
        this.fillRect.setAttribute('width', fillWidth.toFixed(2));
      }
      if (this.fillGlow) {
        this.fillGlow.setAttribute('width', fillWidth.toFixed(2));
      }

      // Shimmer wave when charging or regenerating
      if (this.shimmerRect) {
        const isChargingOrRegen =
          snapshot.mode.direction === 'charge' || snapshot.mode.direction === 'regen';
        if (isChargingOrRegen && fillWidth > 10) {
          const speed = snapshot.mode.id === 'dc-fast' ? 1.15 : 0.65;
          this.shimmerPhase = (this.shimmerPhase + dtSeconds * speed) % 1;
          const shimmerX = CHAMBER_X - 180 + this.shimmerPhase * (fillWidth + 200);
          this.shimmerRect.setAttribute('x', shimmerX.toFixed(1));
          this.shimmerRect.setAttribute('opacity', '0.85');
        } else {
          this.shimmerRect.setAttribute('opacity', '0');
        }
      }

      // Charge limit marker position
      if (this.limitMarker && this.limitLabel) {
        const limitX = CHAMBER_X + (snapshot.chargeLimit / 100) * CHAMBER_WIDTH;
        this.limitMarker.setAttribute('transform', `translate(${limitX.toFixed(2)}, 0)`);
        this.limitLabel.textContent = `LIMIT ${snapshot.chargeLimit}%`;
      }

      // Update 16-module cell balance matrix
      this._updateModules(snapshot, tempUnit);
    }

    _updateModules(snapshot, tempUnit) {
      const isLfp = snapshot.profile.chemistryType === 'lfp';
      const vMinScale = isLfp ? 2.85 : 3.1;
      const vMaxScale = isLfp ? 3.55 : 4.25;

      snapshot.modules.forEach((mod, idx) => {
        const el = this.moduleElements[idx];
        if (!el) return;

        const pct = Math.max(
          8,
          Math.min(100, ((mod.voltage - vMinScale) / (vMaxScale - vMinScale)) * 100)
        );
        el.bar.style.height = `${pct.toFixed(1)}%`;
        el.vEl.textContent = `${mod.voltage.toFixed(3)}V`;

        const tDisp = tempUnit === 'F' ? (mod.tempC * 9) / 5 + 32 : mod.tempC;
        el.tEl.textContent = `${tDisp.toFixed(0)}°${tempUnit}`;

        el.root.classList.toggle('warn', mod.status === 'warn');
        el.root.classList.toggle('balancing', mod.status === 'balancing');

        if (this.selectedModuleId === mod.id && this.matrixHoverInfo) {
          const stateStr =
            mod.status === 'warn'
              ? 'Anomaly / Thermal Alert'
              : mod.status === 'balancing'
              ? 'Active Cell Balancing'
              : 'Nominal';
          this.matrixHoverInfo.textContent = `Module ${mod.label}: ${mod.voltage.toFixed(
            3
          )} V · ${tDisp.toFixed(1)}°${tempUnit} · ${stateStr}`;
        }
      });

      if (!this.selectedModuleId && this.matrixHoverInfo) {
        this.matrixHoverInfo.textContent =
          '16 Series Modules · Hover or tap a module to inspect cell telemetry';
      }
    }
  }

  global.EVBatteryGraphics = { BatteryGraphicsController };
})(window);
