# Settings → Graphics

Settings now opens on **Graphics** as its first/default tab (Graphics → Ride →
Sensors). The old Settings Rider profile panel was removed: rider name, units,
weight and FTP are owned by **Bike Locker → Rider** (with profile sync intact).
Settings → Ride (pop-out HUD options) and Settings → Sensors are unchanged.

## Themes

Graphics preferences live in `UserPreferences` (`clients/renderer/src/app/preferences.ts`)
and are persisted in the existing `caferide.preferences.v1` localStorage entry.
Older saved preferences without graphics fields normalise backward-compatibly
to the defaults below.

| Theme | Id | Look |
| --- | --- | --- |
| **Coffee** (default) | `coffee` | Current warm dark arcade palette. |
| **Daylight** | `daylight` | Light cream/paper palette with dark ink, deeper teal accent and higher-contrast status colours. |
| **High Contrast** | `contrast` | Black surfaces, white text, cyan/yellow accents and stronger borders for maximum legibility. |

Theme tokens and shared overrides live in
`clients/renderer/src/styles/themes.css` (imported by `tokens.css`), using
`<html data-theme="coffee|daylight|contrast">`. Themes cover the dashboard
screens (Home, Settings, Ride/trail picker, Workouts, Bike Locker, Friends),
modals/overlays, the win/loss/backend chrome and the pop-out HUD. The pixel-art
canvases (Pixel Trail, Cade cam, charts) keep their deterministic art; the UI
chrome around them re-themes. Font/wording/unit formatting is unchanged.

## Other graphics preferences

Two additional real, persisted CSS-driven settings ship in the same Graphics tab:

- **Interface density** — `density: "comfortable" | "compact"` (default
  `comfortable`). Compact shrinks the root interface scale for smaller windows
  on both the dashboard and the HUD window (`html[data-density="compact"]`).
- **CRT scanlines** — `crtEffect: boolean` (default `false`). Adds a static
  scanline/vignette overlay (`html[data-crt="on"]`) to the dashboard and inside
  the HUD card (the HUD window stays transparent); the overlay is
  `pointer-events: none` and does not intercept input.

No placeholder/fake controls are present: each control writes a preference that
is applied live and covered by tests.

## UI & accessibility

The Graphics panel (`clients/renderer/src/screens/settings.ts`) contains:

- Theme cards generated from the `THEMES` catalog in `app/graphics.ts`, each
  with four preview swatches, name, short description and `aria-pressed` state.
- Segmented control for interface density (`aria-pressed` buttons).
- A labelled switch for CRT scanlines.

Tabs keep `role="tablist"` / `role="tab"` / `role="tabpanel"` wiring with
`aria-selected`, roving `tabindex`, `aria-controls`/`aria-labelledby`, and
Arrow/Home/End keyboard navigation. Theme cards and controls are keyboard
focusable with visible focus outlines; the panel uses `prefers-reduced-motion`
to disable panel/theme-card transitions and the existing system reduced-motion
rules for canvas/HUD animation remain intact.

## Live application & HUD sync

`clients/renderer/src/app/graphics.ts` holds the pure catalog, id guards,
`ThemeId` / `InterfaceDensity` types and `applyGraphicsPreferences(prefs, root)`
which writes `data-theme`, `data-density` and `data-crt` on `<html>`.

- **Dashboard:** `SettingsScreen` applies the loaded preferences on construction
  and re-applies them from `onPreferencesChange`, so external/profile updates
  or other consumers re-theme the dashboard live.
- **Pop-out HUD:** `HudScreen.applyPreferences()` calls the same helper for its
  own document. Preference saves are already mirrored to the HUD through the
  existing `hud:preferences` JSON bridge / `window.caferideHud.onPreferences`
  payload (no new IPC channels or desktop contract changes required), so the
  HUD re-themes live and hydrates on startup.

## Tests

- `clients/renderer/tests/app/graphics.test.ts` — theme/density catalog, id
  guards and `applyGraphicsPreferences` dataset writes.
- `clients/renderer/tests/app/preferences.test.ts` — new defaults, normalisation
  of theme/density/CRT, known-field filtering, legacy backward compatibility,
  localStorage + HUD JSON round-trip.
- `clients/renderer/tests/app/settings-graphics.test.ts` — jsdom Settings tests:
  Graphics default tab, Rider controls absent, ARIA/keyboard tabs, theme cards
  apply/persist/sync to the HUD bridge, density + CRT persistence, stored
  preferences hydrated on mount, external preference updates synced live, Ride
  controls still working.
- `clients/renderer/tests/app/hud-graphics.test.ts` — HUD preferences JSON
  application path, shared helper wiring in `screens/hud.ts` and `settings.ts`,
  and theme/density/CRT CSS presence.

## Verification notes (2026-12-28)

- Renderer: `npx tsc --noEmit`, `npm test` (full suite), `npm run build`; root
  `npm run protocol:check`. Desktop shell TypeScript build: `npm run build -w
  caferide-desktop` (no desktop source touched).
- Runtime/visual check in headless Firefox via WebDriver against Vite dev
  `:5178` and a mock backend `:9010` with isolated temp HOME/workouts location
  (the Electron binary is not installed in this worktree, so the Electron
  pop-out window itself could not be launched). Verified live theme switching on
  Home/Settings/Workouts/Friends/Ride/Bike Locker, persistence across reload,
  card/control rehydration, no horizontal page overflow at 390px viewport
  (same-origin iframe because headless Firefox clamps window width to 500px),
  HUD startup hydration, HUD live re-theming through the `hud:preferences`
  callback path in an instrumented HUD document, transparent HUD body in every
  theme, CRT overlay presence, reduced-motion disabling Settings/theme motion,
  and no app console errors. Bike Locker → Rider controls remained present and
  functional; no real BLE trainer/HR hardware was tested (mock only).
- Follow-up outside this change's file scope: the Home **Settings** card
  subtitle in `screens/home.ts` still reads “Rider, ride & sensors”; updating
  that shared home copy to match the new Graphics/Ride/Sensors tabs is left to
  the integration commit to avoid touching the parallel agent's shared files.
