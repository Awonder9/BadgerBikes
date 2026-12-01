// Shared by the two ways a search is shown: under its field (SearchBox.tsx), or on a screen of its own (SearchScreen.tsx).
import type { Place } from '../../types'
import { Icon } from '../primitives/Icon'
import { optionId, type PlaceOption } from './usePlaceOptions'

export interface SearchBoxProps {
  label: string
  placeholder?: string
  initialValue?: string
  autoFocus?: boolean
  onSelect: (place: Place) => void
  onCancel?: () => void
}

/** What was found. `active`: the one Enter takes (-1: none); the field it belongs to keeps the focus and handles the keys. */
export function OptionList({ id, label, options, active, onChoose, className, rowClassName }: { id: string; label: string; options: readonly PlaceOption[]; active: number; onChoose: (o: PlaceOption) => void; className?: string; rowClassName: string }) {
  return (
    <ul id={id} role="listbox" aria-label={label} className={className}>
      {options.map((o, i) => (
        <li
          key={o.key}
          id={optionId(id, i)}
          role="option"
          aria-selected={i === active}
          className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${rowClassName} ${i === active ? 'bg-field' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChoose(o)}
        >
          <Icon name={o.icon} size={20} className="shrink-0 text-muted" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{o.title}</span>
            {o.detail && <span className="block truncate text-sm text-muted">{o.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}
