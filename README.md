# EV Pack Monitor — Battery Indicator & BMS Telemetry

An interactive Electric Vehicle Battery Management System (BMS) level indicator and telemetry analyzer built with plain HTML5, CSS3, SVG, and Canvas.

<!-- Add a screenshot after opening index.html in your browser:
![EV Pack Monitor Dashboard](docs/screenshot-dark.png)
-->

## Why I Built This

Most battery indicators on the web are just static percentage bars. In a real EV, State of Charge (SoC) depends on non-linear cell chemistry, pack temperature, internal impedance under load, and charge acceptance tapers. I wanted to build a clean, minimal dashboard that pairs a responsive battery graphic with the underlying electrical and thermal telemetry—without relying on heavy frontend frameworks or charting libraries.

## Core Capabilities

- **Segmented SVG Battery Graphic (`js/battery-graphics.js`)**: 10-block cell mask with 60fps interpolated fill, dynamic semantic colors (Discharge, Regen, Charging, Reserve, Critical), animated charge/regen shimmer, and an adjustable Charge Limit marker.
- **Physics & Pack Model (`js/telemetry-model.js`)**:
  - Three reference pack architectures: **400V NMC 811 (77.4 kWh / 108S)**, **800V High-Power NMC (93.7 kWh / 216S)**, and **400V LiFePO4 LFP (57.5 kWh / 115S)**.
  - Open-Circuit Voltage (OCV) lookup curves paired with a **2-RC Thevenin ECM** ($V_{\text{term}} = V_{\text{ocv}}(\text{SoC}) - I \cdot R_0 - V_{p1} - V_{p2}$) capturing both instantaneous ohmic drop and slower multi-second RC polarization buildup/relaxation.
  - **HPPC Power Capability Mapping**: Computes side-by-side **Instantaneous (0.1s)** and **10-Second Pulse** discharge power limits across SoC and pack temperature ($R_{\text{pulse}}(\Delta t) = R_0 + R_1(1 - e^{-\Delta t / \tau_1}) + R_2(1 - e^{-\Delta t / \tau_2})$).
  - CC–CV DC fast-charging taper curve with numerical ETA integration and cold-pack regenerative braking limits.
  - 16-module voltage and thermal matrix with interactive fault injection (*Cell Imbalance* and *Thermal Stress*).
- **Custom Canvas Charts (`js/charts.js`)**: Rolling time-series telemetry (`Power`, `SoC`, `Voltage`, `Temp`) plus switchable **DC Fast Charge Taper**, **Range vs. Speed**, and **HPPC Power Capability (Inst. vs 10s)** curves with crosshair hover tooltips.
- **CSV Export & Drive-Cycle Replay (`js/app.js`)**: Export recorded telemetry to `.csv`, replay the built-in mixed city/highway/regen/DC-charge trace, or import any exported `.csv` log back into the visualizer.

## Design Decisions & Trade-Offs

- **Zero-dependency browser globals over a bundler:** Keeping `telemetry-model.js`, `battery-graphics.js`, `charts.js`, and `app.js` as clean browser-compatible scripts allows `index.html` to run both over HTTP (e.g., GitHub Pages) and directly via `file://` without CORS module errors or a Node build step.
- **Custom HiDPI Canvas instead of Chart.js:** Scaling `<canvas>` backing stores by `window.devicePixelRatio` and drawing smooth Bezier curves keeps frame times low during 60fps updates and avoids bundle bloat.
- **LFP vs. NMC OCV separation:** The LFP curve intentionally models its flat `~3.28V–3.33V` voltage plateau across the mid-SoC band, illustrating why real LFP battery management systems rely on coulomb counting rather than voltage alone.
- **No layout thrashing:** Numeric telemetry uses `tabular-nums` monospace styling to prevent horizontal jitter, and the 16-module DOM nodes are created once and updated in place.

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / Pause simulation |
| `1` – `7` | Switch mode (`Standby`, `City Eco`, `Highway`, `Sport`, `Regen`, `AC L2`, `DC Fast`) |
| `T` | Toggle Dark / Daylight theme |
| `R` | Reset simulation state |

## Running & Testing

1. **Dashboard:** Open `index.html` directly in any modern browser (Chrome, Edge, Firefox, Safari).
2. **Unit Tests:** Open `tests/test-suite.html` in your browser to run invariant checks for OCV monotonicity, DC charging taper, cold-weather range penalties, fault injection, and CSV round-trip parsing.

## Future Improvements

- Add WebSerial / WebSocket adapter to stream live CAN bus or OBD-II PID frames.
- Implement an Extended Kalman Filter (EKF) mode alongside coulomb counting to compare SoC estimation drift on LFP packs.
