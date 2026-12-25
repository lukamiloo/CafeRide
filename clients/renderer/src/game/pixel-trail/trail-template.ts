// Markup for the Free Ride game card: stage canvas, top/bottom HUD chips,
// elevation panel and finish summary overlay. Kept as one template string so
// CSS selectors, IDs and ARIA labels stay together and unchanged.
import { TRAIL_HEIGHT, TRAIL_WIDTH } from "./scene-planner";
import { CHARACTER_NAME } from "./world";

export function trailTemplate(): string {
  return `
      <div class="trail-stage">
        <canvas id="trail-canvas" class="trail-canvas" width="${TRAIL_WIDTH}" height="${TRAIL_HEIGHT}"
          aria-label="${CHARACTER_NAME}, the coffee-cup rider, pedalling along a pixel trail"></canvas>
        <div class="trail-menubar">
          <button class="trail-menu-btn" id="trail-home-btn" type="button" aria-label="Back to Home">‹ Home</button>
          <button class="trail-menu-btn trail-menu-trails" id="trail-trails-btn" type="button"
            aria-label="Choose another trail">Trails</button>
          <span class="trail-conn" aria-live="polite">
            <i class="trail-conn-dot" id="trail-conn-dot"></i>
            <span class="trail-conn-text" id="trail-conn-text">connecting…</span>
          </span>
          <span class="trail-menu-spacer"></span>
          <span class="trail-hud-slot" id="trail-hud-slot"></span>
        </div>
        <div class="trail-hud-top">
          <div class="trail-chip trail-biome-chip">
            <span class="trail-biome-icon" id="trail-biome-icon"></span>
            <div>
              <div class="trail-chip-kicker" id="trail-biome-kicker">CADE RIDES · MODERATE</div>
              <div class="trail-chip-title" id="trail-biome-name">CITY TRAIL</div>
              <div class="trail-chip-sub">COFFEE BEANS <span class="trail-bean-count" id="trail-bean-count">0</span></div>
            </div>
          </div>
          <div class="trail-chip trail-pass-chip">
            <div class="trail-pass-layout">
              <span class="trail-mug" id="trail-mug" role="img" aria-label="Ride mug progress">
                <span class="trail-mug-steam" aria-hidden="true"></span>
                <span class="trail-mug-cup"><span class="trail-mug-fill" id="trail-mug-fill"></span></span>
                <span class="trail-mug-handle" aria-hidden="true"></span>
              </span>
              <div class="trail-pass-body">
                <div class="trail-pass-top">
                  <span id="trail-pass-title">TRAIL PASS · LV 1</span>
                  <span id="trail-xp-text">0 / 250 XP</span>
                </div>
                <div class="trail-xp-bar"><div id="trail-xp-fill"></div></div>
                <div class="trail-pass-next" id="trail-pass-next">NEXT: MINT HELMET</div>
              </div>
            </div>
          </div>
        </div>
        <div class="trail-toast" id="trail-toast" hidden></div>
        <div class="trail-offline" id="trail-offline" hidden>WAITING FOR TRAINER…</div>
        <div class="trail-elevation" id="trail-elevation" aria-label="Route elevation profile">
          <div class="trail-elev-head">
            <span class="trail-elev-name" id="trail-elev-name">CITY TRAIL</span>
            <span class="trail-elev-meta">
              <b id="trail-elev-km">0.0 / 8.0 KM</b>
              <i id="trail-elev-gain">↑ 0 M</i>
            </span>
          </div>
          <canvas class="trail-elev-canvas" id="trail-elev-canvas" width="320" height="78"
            role="img" aria-label="Elevation profile of the whole route"></canvas>
          <div class="trail-elev-foot">
            <span class="trail-elev-grade" id="trail-elev-grade">FLAT 0.0%</span>
            <span class="trail-elev-next" id="trail-elev-next">NEXT: RIVERSIDE WARM-UP</span>
          </div>
        </div>
        <div class="trail-hud-bottom">
          <div class="trail-erg-slot" id="trail-erg-slot"></div>
          <div class="trail-telemetry" id="trail-telemetry" aria-label="Ride stats">
            <div class="trail-stat power">
              <span class="trail-stat-label">Power</span>
              <div class="trail-stat-read"><b id="trail-stat-power">--</b><i>W</i></div>
              <div class="trail-stat-bar">
                <span id="trail-bar-power"></span>
                <span class="trail-stat-marker" id="trail-bar-target" hidden></span>
              </div>
            </div>
            <div class="trail-stat hr">
              <span class="trail-stat-label">Heart <i class="trail-heart" aria-hidden="true">♥</i></span>
              <div class="trail-stat-read"><b id="trail-stat-hr">--</b><i>bpm</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-hr"></span></div>
            </div>
            <div class="trail-stat cadence">
              <span class="trail-stat-label">Cadence</span>
              <div class="trail-stat-read"><b id="trail-stat-cadence">--</b><i>rpm</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-cadence"></span></div>
            </div>
            <div class="trail-stat speed">
              <span class="trail-stat-label">Speed</span>
              <div class="trail-stat-read"><b id="trail-stat-speed">--</b><i id="trail-speed-unit">km/h</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-speed"></span></div>
            </div>
            <div class="trail-stat dist">
              <span class="trail-stat-label">Distance</span>
              <div class="trail-stat-read"><b id="trail-stat-dist">0.00</b><i id="trail-dist-unit">km</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-dist"></span></div>
            </div>
            <div class="trail-stat grade">
              <span class="trail-stat-label">Grade</span>
              <div class="trail-stat-read"><b id="trail-stat-grade">0.0%</b></div>
              <div class="trail-stat-bar"><span id="trail-bar-grade"></span></div>
            </div>
          </div>
          <div class="trail-postcards-stack">
            <div class="trail-chip trail-stamps-chip">
              <div class="trail-stamps-label">RIDE POSTCARDS · <b id="trail-postcard-count">0</b></div>
              <div class="trail-stamp-row" id="trail-stamp-row"></div>
            </div>
            <div class="trail-chip trail-next-chip">
              <div class="trail-chip-kicker">NEXT POSTCARD</div>
              <div class="trail-chip-title"><b id="trail-next-landmark">1.0 km</b></div>
            </div>
          </div>
        </div>
      </div>
      <div class="trail-caption">
        <div class="trail-legend-item"><span class="trail-legend-dot amber"></span>Coffee bean +25 XP</div>
        <div class="trail-legend-item"><span class="trail-legend-dot teal"></span>1 km landmark → postcard</div>
        <div class="trail-legend-item"><span class="trail-legend-dot coral"></span><span id="trail-finish-chip">FINISH AT 8.0 KM</span></div>
        <span class="trail-legend-spacer"></span>
        <button class="trail-loop-toggle" id="trail-loop-toggle" type="button"
          aria-pressed="false" title="Loop this trail endlessly">LOOP: OFF</button>
        <div class="trail-biome-progress">
          <span>TRAIL</span>
          <div class="trail-biome-bar"><div id="trail-biome-fill"></div></div>
          <span id="trail-biome-pct">0%</span>
        </div>
      </div>
      <div class="trail-finish" id="trail-finish" hidden>
        <div class="trail-finish-card" role="dialog" aria-modal="true" aria-labelledby="trail-finish-name">
          <div class="trail-finish-kicker">TRAIL COMPLETE</div>
          <h2 id="trail-finish-name">London Trail</h2>
          <p class="trail-finish-tagline" id="trail-finish-tagline"></p>
          <div class="trail-finish-stats">
            <div><span>Distance</span><b id="trail-finish-dist">0 km</b></div>
            <div><span>Climbed</span><b id="trail-finish-climb">0 m</b></div>
            <div><span>Time</span><b id="trail-finish-time">0:00</b></div>
            <div><span>Postcards</span><b id="trail-finish-postcards">0</b></div>
          </div>
          <div class="trail-finish-actions">
            <button class="trail-finish-btn" id="trail-finish-loop" type="button">Loop forever</button>
            <button class="trail-finish-btn primary" id="trail-finish-again" type="button">Ride again</button>
            <button class="trail-finish-btn" id="trail-finish-trails" type="button">Choose trail</button>
            <button class="trail-finish-btn" id="trail-finish-home" type="button">Home</button>
          </div>
        </div>
      </div>
    `;
}
