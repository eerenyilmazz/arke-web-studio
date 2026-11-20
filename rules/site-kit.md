# The factory's site kit

Three files every custom site gets (`rules/site-kit/`, copied into the site). They are provided by the factory: never
rewrite them; use them as described here.

## `css/base.css`: the base layer

Link it before `css/site.css` on every page. It is brand-neutral: colours and fonts come from these variables, which
`css/site.css` sets:

```
--c-bg --c-surface --c-ink --c-muted --c-line --c-accent --c-accent-ink --font-heading --font-body --wrap
```

It holds:

- **Layout:** `.wrap` (page width `--wrap`), `.section` spacing, `.grid` (auto-fit columns, minimum `--min`), `.stack`
  and `.cluster` (spacing `--space`), `.full-bleed`.
- **Accessibility:** visible focus rings, `.skip-link`, `.sr-only`.
- **Controls:** `.btn`, `.btn--ghost`, form fields and labels (44px touch targets); the brand restyles them in
  `site.css`.
- **The parts driven by `js/kit.js`:** the theme toggle shows the icon of the theme a press switches to; the phone menu
  folds the nav into its button below 48rem.
- A fixed button (WhatsApp, booking) never covers the end of the page.
- Decoration stays inside its section: no sideways scroll, no shapes over the next block.
- **Motion kit start states:** elements with `data-reveal` or `data-split` are hidden only while scripts run and motion
  is allowed, so a page without JavaScript still shows everything; a safety animation shows anything the script has
  not revealed within 3 seconds.
- **Motion safety:** everything calms down for visitors who ask for less motion (`prefers-reduced-motion`).
- Easing presets as variables: `--ease-out`, `--ease-in-out`, `--ease-spring`.

## `js/kit.js`: theme toggle and phone menu

Load it on every page:

```html
<script src="/js/kit.js" defer></script>
```

Two tested parts, so no site hand-rolls them:

- **Theme toggle:** `<button type="button" class="theme-toggle" data-theme-toggle data-label-dark="…"
  data-label-light="…">` with the two icons inside (markup in `rules/custom-site.md`). It remembers the choice;
  otherwise it follows the system. The button's label says what a press does: switch to the other theme.
- **Phone menu:** `<button type="button" class="nav-toggle" data-nav-toggle aria-controls="site-nav"
  aria-expanded="false">` and `<nav id="site-nav" data-nav>`. Below 48rem the nav folds into the button; Escape or a
  link closes it.

## `js/motion.js`: the motion kit

Tested parts to compose the signature motion and the supporting animations from, instead of writing them anew. Load it
where motion is used:

```html
<script src="/js/motion.js" defer></script>
```

`brand/signature.html` may load this file too (the only script file it may use; everything else is inline).

Call it from your own script after the kit has loaded:

```js
document.addEventListener("DOMContentLoaded", function () { ArkeMotion.sequence([...]); });
```

### `ArkeMotion.sequence(steps, root?)`

Plays a storyboard with the Web Animations API, beat by beat like the design plan:

```js
ArkeMotion.sequence([
  { target: ".mark-base", keyframes: [{ transform: "scaleY(0)" }, { transform: "none" }], at: 0, duration: 500, easing: ArkeMotion.ease.out },
  { target: ".mark-line", draw: true, at: 300, duration: 700 },
  { target: ".headline .word", keyframes: [{ opacity: 0, transform: "translateY(0.6em)" }, { opacity: 1, transform: "none" }], at: 700, duration: 450, stagger: 60 },
]);
```

- `target` is a selector (all matches) or an element; `draw: true` draws an SVG stroke; `stagger` delays each match.
- It returns a Promise that resolves when the last beat ends. Under reduced motion every target jumps to its end.

### Declarative parts

They start when the element comes into view.

| Attribute | What it does |
| --- | --- |
| `data-reveal="up\|down\|left\|right\|fade\|scale\|clip"` | Reveals the element; `data-delay="ms"`. A parent with `data-stagger="ms"` spaces its children. |
| `data-draw` | On an SVG path, line, polyline, circle or rect: draws the stroke; `data-duration`, `data-delay`. |
| `data-split="words\|chars"` | Splits the text and reveals it in order; `data-stagger`. |
| `data-scene` | Sets `--p` from 0 to 1 while the element crosses the screen; use it in CSS, e.g. `transform: translateY(calc((1 - var(--p)) * 40px)) rotate(calc(var(--p) * 8deg));` |
| `data-count="1250"` | Counts up to the number (only for real figures); `data-duration`. |

Easing presets: `ArkeMotion.ease.out`, `.inOut`, `.spring` (also the CSS variables in `base.css`).
