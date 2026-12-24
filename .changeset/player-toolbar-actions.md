---
"rrweb-player": minor
---

Add the `actions` prop to the compact toolbar: the host's own buttons, placed before Fullscreen and folded into the More replay controls menu with the other controls when the row runs out of space. Each action's `onActivate` receives the element to anchor the host's popup to, either its button or the More replay controls button, and `expanded` reports whether that popup is open.
