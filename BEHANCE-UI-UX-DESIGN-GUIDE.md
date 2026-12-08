# GAO RFID Warehouse AIoT redesign guide

Apply Ware Sync’s light navigation, warm surfaces, rounded metric cards, and orange action hierarchy to the GAO RFID telemetry console. Give the dock-door portal and the UHF → BLE → IR → AI decision flow the most space below the metrics. Use GAO RFID branding, existing icons, and the existing portal diagram to give the interface its own identity. [Duolio Agency’s Ware Sync project](https://www.behance.net/gallery/250635005/Warehouse-Management-SaaS-Dashboard-UX-UI-Design) · [Team Overview artwork](https://www.behance.net/gallery/250635005/Warehouse-Management-SaaS-Dashboard-UX-UI-Design/modules/1453302289)

## Current layout at localhost:3000

I inspected the running dashboard in Chrome at desktop and narrow widths. The desktop layout has a 240 px navy sidebar, a pale blue-gray canvas, a sticky header, five KPI cards, and a two-column monitoring area. Dock-Door Portal occupies the left column. Live Movement Flow sits above Recent Events on the right. The header contains the current telemetry mode, warehouse selector, notifications, and profile. The sidebar holds all seven app sections and the Live API / Demo switch. At the narrower width, the sidebar becomes a drawer and the KPIs flow into two columns. The active Demo session displayed a permissions banner with raw diagnostics and horizontal overflow. The other six page designs below are based on the existing React components.

## Behance palette and app color tokens

The reference hex values are visual estimates from the published artwork. The artwork shows vivid orange actions, warm off-white cards, a pale beige active nav item, deep purple detail accents, and distinct green and red status pills. The GAO RFID values below are proposed implementation tokens, with darker foregrounds for readable controls and status text. [Team Overview artwork](https://www.behance.net/gallery/250635005/Warehouse-Management-SaaS-Dashboard-UX-UI-Design/modules/1453302289) · [Zone Overview and Item List artwork](https://www.behance.net/gallery/250635005/Warehouse-Management-SaaS-Dashboard-UX-UI-Design/modules/1453300517)

| Role | Behance visual estimate | GAO RFID token | Apply to |
| --- | --- | --- | --- |
| Brand orange | `#FF5000` | `--ui-brand: #FF5000` | Brand accent, small decorative data marks, and chart highlights |
| Primary action | `#F6530C` | `--ui-action: #C63C00` | Filled buttons with white labels |
| Primary hover | | `--ui-action-hover: #A83200` | Hover and pressed fill |
| Warm canvas | `#FBFAF7` | `--ui-canvas: #FBFAF7` | Page background and sticky header |
| Panel and sidebar | `#FFFFFF` | `--ui-surface: #FFFFFF` | Sidebar, forms, tables, and overlays |
| Warm inset | `#F7F6F2` | `--ui-inset: #F7F6F2` | KPI cards, portal canvas, chart background, and table headers |
| Active navigation | `#F1EFE6` | `--ui-nav-active: #F1EFE6` | Selected sidebar row |
| Panel border | `#ECE9E3` | `--ui-border: #E8E2D9` | Card borders, dividers, and table rows |
| Control boundary | | `--ui-control-border: #8C837B` | Standalone fields and outlined controls that rely on their border for identification |
| Main text | `#1C1B19` | `--ui-text: #231F1B` | Headings, nav labels, and values |
| Secondary text | `#68645F` | `--ui-muted: #57534E` | Descriptions, timestamps, empty-state copy, and axis labels |
| Deep purple / purple tint | `#3B3086` | `--ui-accent: #4F3DA9` / `--ui-accent-tint: #EFEBFF` | Focus ring, AI fusion, and selected or informational controls |
| Positive | `#0CC36A` | `--ui-success: #196441` / `--ui-success-bg: #E8F6EF` | Verified, Online, and Complete |
| Attention | | `--ui-warning: #885000` / `--ui-warning-bg: #FFF2D8` | Uncertain, partial availability, and operator review |
| Critical | `#D93439` | `--ui-danger: #A3232B` / `--ui-danger-bg: #FDEBED` | Failed, Offline, and rejected decisions where the app uses that label |

White on `#C63C00` has a 5.19:1 contrast ratio. The brighter `#FF5000` pairs with dark `#241A16` at 5.18:1. Use text and icons with every status color. Keep stationary reads visually distinct from connection failures so a normal rejection never looks like an outage.

## Layout and navigation

```text
 Desktop
 ┌─────────────────┬─────────────────────────────────────────────┐
 │ GAO RFID        │ Page title + subtitle   Warehouse  Bell  User │
 │                 ├─────────────────────────────────────────────┤
 │ Dashboard       │ Contextual alert, when present               │
 │ Events          │ Reads | Verified | Rejected | Process | Health│
 │ Inventory       ├────────────────────────┬────────────────────┤
 │ Analytics       │ Dock-Door Portal      │ Live Movement Flow │
 │ Devices         │ Diagram + device state├────────────────────┤
 │ AI Model Training│ Portal Topology      │ Recent Events       │
 │ Settings        │                        │ View All           │
 │ Live API / Demo │                        │                    │
 └─────────────────┴────────────────────────┴────────────────────┘
```

- **Sidebar.** Use a 240 px white sidebar with a warm edge divider. Keep the existing GAO mark, names, Lucide icons, and section order. Use 44 px rows with 12 px corners, 18 px icons, and 14 px medium-weight labels. Give the current section a beige fill, semibold dark text, and `aria-current="page"`. Use a lighter warm tint on hover and the purple focus ring for keyboard input. Keep the mode switch in a quiet inset panel at the bottom with a separate connection label. The nav list can scroll inside short viewports.
- **Header.** Align the title and optional existing subtitle on the left. Keep the mode chip, warehouse select, alert bell, and profile on the right. Use the same mode state for the chip and sidebar control. Keep the chip visually quiet and show pending switches visibly wherever the mode appears. Use the existing warehouse context on small screens by moving the selector into a second row as needed. Anchor menus to the trigger, constrain them to the viewport, and return focus to the trigger when they close.
- **Grid.** Keep the main content cap at 1440 px with 24 px desktop gutters and 16 px panel gaps. At widths of 1280 px and up, use five equal KPI tiles and a 7/5 split for Portal and Flow/Recent Events on a 12-column grid. At 1024–1279 px, keep the desktop rail and use three KPI columns with stacked monitoring panels. At 640–1023 px, use a drawer and two KPI columns. Below 640 px, use a single content column and 16 px gutters. Allow long labels and long identifiers to wrap. Keep wide tables in their own horizontal scroll region. The mobile drawer should close on selection, backdrop click, or Escape, trap focus while open, and return it to the menu button.
- **Typography and spacing.** Continue using Plus Jakarta Sans for headings, labels, and body copy. Use IBM Plex Mono for EPCs, device IDs, API values, and timestamps. Use tabular figures for frequently refreshed values. Set page titles at 24–28 px, section titles at 16–18 px, table and control text at 13–14 px, and KPI values at 28–32 px. Use 16–20 px card padding, 16 px card corners, 10–12 px control corners, and subtle borders. Reserve shadows for menus, drawers, and dialogs.

## Buttons, inputs, cards, and status

| Component | Treatment | Existing use |
| --- | --- | --- |
| Primary button | Orange fill, white label, optional leading icon, 40–44 px high. Use one primary per toolbar or form. | Add Tote, Save Tote, Save Device, Save Changes, and the active training step’s submit action |
| Secondary button | White fill, warm control border, dark label, inset hover. | Import, Export, Refresh, and Cancel |
| Tertiary action | Purple text or a quiet icon button. Provide a visible focus ring, a 44 px touch target for icon-only controls on mobile, and an accessible name. | View All, Portal Topology, inspect event, notifications, and profile |
| Segmented control and tabs | Warm track, white or purple-tinted selected surface, with a visible selected label. Preserve the current tab panel and mode behavior. | Live API / Demo, Events tabs, Analytics timeframe, Settings tabs, and Training tabs |
| Search and filters | White 40–44 px controls with a visible label or accessible name, warm borders, and a purple focus ring. Wrap filters above the table at narrow widths. | Tote/EPC search, date range, direction, location, and warehouse selection |
| Metric and content cards | Metric label above the value, small inset icon at the corner, and one supporting line below. Reserve graph space for metrics with actual history. Use white content panels with warm inset visualizations. | Dashboard metrics, Inventory summaries, Analytics, and Training health |
| Status chip | Rounded pale background, dark text, and a label with an optional dot or icon. Use purple for Demo, warm neutral for Awaiting or Stationary, green for Online or Verified, amber for Uncertain or Degraded, and red for Offline or Failed. | Gateway status, alert severity, event decision, and model state |
| Dialog | White surface, named title, labelled fields, and a footer with a quiet Cancel and one commit action. Place approval text and the affected version alongside model deployment or rollback controls. | Add Tote, CSV import, device configuration, and approval workflows |

Preserve each action’s loading, disabled, success, and failure states. When submitting, show the in-progress verb and keep the button width stable. Distinguish an initial load, empty results after filtering, a disconnected source, and failed data loading. In the top-level error banner, show a short message such as “Telemetry couldn’t sync. Check your access or try again.” Offer Retry only when a retry handler exists. Keep diagnostics in an appropriate diagnostic view and give the message room to wrap. Avoid making the entire live dashboard an announcement region. Announce actionable connection changes and user-triggered outcomes separately.

## Screen-by-screen application

| Page and source | Apply the reference to the existing layout |
| --- | --- |
| [Dashboard](src/components/DashboardPage.tsx) | Keep RFID Reads, Verified Movements, Rejected Reads, Avg. Processing, and System Health in that order. Make the portal diagram and its UHF RFID, BLE Gateway, IR Gate, and AI Fusion states one card. Keep Portal Topology in its header. Use purple for the AI step and semantic colors for the decision at the end of the existing flow. Show the tote ID and confidence beside the flow title. Preserve the four most recent rows and the View All link to Events. |
| [Events](src/components/EventsPage.tsx) | Use a single list surface with tabs, timeframe, directional and location filters, and Tote/EPC search. Keep Export outlined and give the inspect action a clear accessible label. Use a warm table header, quiet row dividers, precise numeric alignment, and labeled event outcomes. Apply the same panel styling to event and exception details so the selected event stays recognizable. |
| [Inventory](src/components/InventoryPage.tsx) | Apply Ware Sync’s Item List hierarchy to the existing search, five summary tiles, and tote table. Place the orange Add Tote button first and Import and Export beside it as secondary controls. Keep row selection distinct from hover, allow horizontal scrolling for long IDs, and reuse the same form styles in the add, import, and detail views. Preserve direct navigation from a tote to its events. |
| [Analytics](src/components/AnalyticsPage.tsx) | Keep timeframe and custom date controls above a wide Movement Trend card and a narrower Event Result card. Follow with Key Insights and the AI Sensor Fusion vs Baseline Benchmarks. Use the same Verified and Rejected colors in the trend, donut, legends, and tooltips. Add markers or line styles to distinguish series without color and keep units with ticks and values. |
| [Devices](src/components/DevicesPage.tsx) | Pair Hardware Units with Portal Topology, then place Aperture Gateway diagnostics, per-endpoint cards, and history below. Use semantic state labels on units and a purple selection state on the active endpoint. Keep status, refresh, history, CSV export, and device configuration distinct. On mobile, keep the selected endpoint heading visible above its details. |
| [AI Model Training](src/components/TrainingPage.tsx) | Use a compact summary for authentication, permissions, and the current and deployed model versions. Apply the existing progress order from dataset capture and ground-truth review through training, evaluation, approval, and deployment. Use purple for the current step, green for complete, and neutral text for locked or pending steps. Keep model versions, evaluation results, approval reasons, and training and deployment history legible. |
| [Settings](src/components/SettingsPage.tsx) | Keep the existing tabs. Within each, group warehouse and telemetry preferences, AI thresholds, simulator controls, rules, and gateway URLs into named panels where applicable. Put field labels above controls on narrow screens. Give each form one clear Save action and style refresh, probe, and simulator reset according to their purpose. Show save or validation feedback near the controls that triggered it. |

Keep live and demo values, warehouse scoping, hardware states, event inspection, sign-in, and training permissions connected to their existing handlers during the visual migration.

## Implementation in React and Tailwind

1. **Set shared tokens in [src/index.css](src/index.css).** Add the palette variables to the existing `:root`. Follow the same pattern for spacing, card radius, and focus. Switch the `body` background and color to `var(--ui-canvas)` and `var(--ui-text)`. Add shared styles for repeated buttons, cards, and badges. This example uses the palette above.

   ```css
   @layer components {
     .warehouse-card {
       background: var(--ui-surface);
       border: 1px solid var(--ui-border);
       border-radius: 16px;
     }

     .warehouse-primary {
       min-height: 44px;
       padding-inline: 16px;
       border-radius: 12px;
       background: var(--ui-action);
       color: #FFFFFF;
       font-weight: 600;
     }

     .warehouse-primary:hover:not(:disabled) {
       background: var(--ui-action-hover);
     }

     .warehouse-primary:disabled {
       background: var(--ui-inset);
       color: var(--ui-muted);
       cursor: not-allowed;
     }

     .warehouse-focus:focus-visible {
       outline: 2px solid var(--ui-accent);
       outline-offset: 3px;
     }
   }
   ```

2. **Update the shell in [src/App.tsx](src/App.tsx).** Replace `#0D2144` on the sidebar with the surface token and `#f3f6fb` on the shell and header with the canvas token. Update the active route row, segmented mode control, menus, and alert banners as a set. Keep the nav width and content offset in sync. Use `min-w-0` on flex/grid children that contain tables or long text.
3. **Apply the components to Dashboard and Inventory first.** These cover cards, a live visual, controls, row actions, lists, and dialogs. Migrate the remaining pages using the same primitives. Convert `#1D6FE8` based on its current purpose, using orange for primary actions, purple for focus or selected detail, and semantic colors for outcomes. Update SVG chart strokes, fills, and legends together. Existing Tailwind utilities can consume tokens with explicit syntax such as `bg-[var(--ui-inset)]` and `border-[var(--ui-border)]`.
4. **Review at 1440, 1280, 1024, 768, and 390 px.** Verify that drawers, tables, popovers, long IDs, and the sync banner stay usable without page-wide overflow. Tab through the nav, warehouse selector, mode switch, filters, row actions, and dialogs. Check loading and empty states, failed and recovered connections, Demo and Live API mode changes, event drill-down, Inventory actions, device configuration, and the permission-gated training workflow.
