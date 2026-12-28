# Text selection

CafeRide is a desktop app, so normal UI text in both the dashboard window and
the pop-out HUD is non-selectable. `clients/renderer/src/styles/base.css` sets
`user-select: none` and `-webkit-user-select: none` on the dashboard `body`, and
`clients/renderer/src/styles/hud.css` sets the same on the HUD `body`.
Because both renderer entry points import these stylesheets, the behaviour
applies equally in Electron windows and in Vite/browser dev builds, including
title bars, modals, settings and HUD cards. Drag regions and button/select
interactions are unchanged.

Editable text remains fully selectable and editable. Both stylesheets override
`user-select: text` and `-webkit-user-select: text` for:

- `input`
- `textarea`
- `[contenteditable="true"]`
- `.selectable` (escape hatch for deliberate copyable UI text)

Existing focus outlines, inputs, copy/paste and keyboard navigation are kept
intact. `tests/app/text-selection.test.ts` checks these rules in both shared
stylesheets and confirms the entry-point imports.
