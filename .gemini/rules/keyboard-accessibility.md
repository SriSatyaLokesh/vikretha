---
trigger: always_on
---

# Keyboard Ease of Use

Wherever possible across all UI components, modals, dropdowns, tables, and filters:
1. **Full keyboard reachability:** Every interactive control must be reachable via `Tab` / `Shift+Tab` and operable via `Enter` / `Space` (or `ArrowUp` / `ArrowDown` / `Home` / `End` inside custom menus and lists).
2. **Escape & focus restoration:** Pressing `Escape` must close open popovers/dropdowns/modals and restore focus to the trigger element; clearing or removing a focused control must move focus to a sensible fallback (e.g., the parent trigger) rather than dropping to `<body>`.
3. **Preserve focus on re-render:** When a user toggles a checkbox or interacts with a live-updating control that re-renders its DOM, preserve and restore focus to the same element.
4. **Visible focus indicators:** Provide clear `:focus-visible` / `:focus-within` styles on custom triggers, menu options, and icon buttons.
5. **ARIA attributes:** Keep `aria-expanded`, `aria-haspopup`, and `aria-label` accurate on custom interactive widgets.
