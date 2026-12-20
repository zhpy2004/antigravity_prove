import type { Look } from '../shared/app-settings'

/** Colours Windows paints itself: caption buttons, and the window before the page has drawn. */
export interface WindowColors {
  background: string
  titleBar: string
  symbol: string
}

const COLORS: Record<Look, { dark: WindowColors; light: WindowColors }> = {
  sky: {
    dark: { background: '#070b1c', titleBar: '#0b0a1d', symbol: '#a9a5c8' },
    light: { background: '#dfe0f8', titleBar: '#dce1fb', symbol: '#4a436d' }
  },
  plain: {
    dark: { background: '#1c1c1e', titleBar: '#171719', symbol: '#a9a9b1' },
    light: { background: '#ffffff', titleBar: '#f5f5f6', symbol: '#585860' }
  }
}

/** Keep in step with the title bar in the renderer's design/themes.css. */
export function windowColors(look: Look, dark: boolean): WindowColors {
  return COLORS[look][dark ? 'dark' : 'light']
}
