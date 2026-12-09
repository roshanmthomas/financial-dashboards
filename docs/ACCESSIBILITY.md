# Accessibility

- **Charts**: `role="img"` with a summary `aria-label`, a legend, and a **View as table** disclosure holding the same numbers.
- **Colour**: gains and losses also carry a sign (+/−) or arrow; nothing is shown by colour alone. Text colours were chosen for WCAG AA contrast in all four themes (not yet measured with a tool); art sits under a veil so it does not lower contrast.
- **Motion**: the system "reduce motion" setting and Preferences → Reduce motion both turn off count-ups, scene drift, parallax and page transitions.
- **Keyboard**: Ctrl+K or "/" focuses search; Tab reaches every control; Enter opens a figure's breakdown and Escape closes it; menus close on Escape.
- **Focus**: a visible champagne focus ring on every control.
- **Art**: decorative images are `aria-hidden` and never carry information.
- **Sign in**: the password field has a show/hide toggle with a label; errors never say whether the password was close or which part was wrong.
- **Phones**: search collapses to an icon and the month picker moves under the header below 560 px.
