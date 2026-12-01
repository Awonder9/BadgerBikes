// A panel's title row: Back, the title, and what else belongs there.
import type { ReactNode } from 'react'
import { useT } from '../../i18n/useT'
import { IconButton } from '../primitives/Button'

export function PanelHeader({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  const t = useT()
  return (
    <header className="-ml-2 flex min-h-12 items-center gap-1">
      <IconButton icon="back" label={t.back} onClick={onBack} />
      <h2 className="min-w-0 flex-1 truncate text-xl font-semibold">{title}</h2>
      {children}
    </header>
  )
}
