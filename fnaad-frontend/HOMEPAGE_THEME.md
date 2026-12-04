# FNAAD homepage theme reference

Documented before the homepage redesign from `context/ThemeContext.tsx`, the
existing gallery UI, and the current app assets.

## Theme tokens

The shared theme exposes one brand accent; it does not define separate
`primary`, `secondary`, or `status` token names.

| Token | Light | Dark |
| --- | --- | --- |
| Brand accent | `#C9A24B` | `#C9A24B` |
| Accent text | `#1A1508` | `#1A1508` |
| Background | `#F7F5F2` | `#0B0A0C` |
| Surface | `#FFFFFF` | `#1A1720` |
| Text | `#1A1720` | `#F0ECE4` |
| Muted text | `#6B6670` | `#9C979E` |
| Border | `#DDD8D0` | `#2A272C` |

Existing UI status colors are used locally rather than being defined as shared
theme tokens: success `#5FA779`, error `#B0524F`, dark-mode error text
`#E7A0A0`, warning `#E8B949`, information `#4A90D9`, and hidden/quiet state
`#7D7880`. Pending uses the existing brand accent `#C9A24B`. The redesign will
use these only for their established semantic purpose and will not introduce a
new brand palette.

## Typography and identity

- Display: Georgia
- Body: System
- Monospace: `monospace`
- Existing logo assets: `assets/logo-icon.png`, `assets/logo-full-transparent.png`,
  and `assets/logo-header.png`
- Existing app icon assets: `assets/app-icon.png`, `assets/icon.png`, and
  `assets/adaptive-icon-foreground.png`

The homepage will continue to use the existing logo assets without recoloring
them and will share the mobile app's theme context.
