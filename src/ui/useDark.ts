// Whether the app is dark now (the rider's map style, or the phone's setting).
import { useAppStore } from '../store/appStore'
import { isDarkStyle, usePrefersDark } from './useMediaQuery'

export const useDark = (): boolean => isDarkStyle(useAppStore((s) => s.settings.mapStyle), usePrefersDark())
