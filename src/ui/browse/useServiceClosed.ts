// Whether the whole bike share looks closed now (src/lib/season.ts).
import { useStationsSnapshot } from '../../data/hooks'
import { serviceClosed } from '../../lib/season'
import { useAppStore } from '../../store/appStore'

export function useServiceClosed(): boolean {
  const systemId = useAppStore((s) => s.systemId)
  const { snapshot } = useStationsSnapshot(systemId)
  return !!snapshot && serviceClosed(snapshot.stations)
}
