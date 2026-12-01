// Text with every odd part emphasized: button names inside instructions, a dock's name inside a sentence.
export function Emphasized({ parts, strong = false }: { parts: readonly string[]; strong?: boolean }) {
  return <>{parts.map((p, i) => (i % 2 ? strong ? <b key={i} className="font-semibold text-ink">{p}</b> : <em key={i}>{p}</em> : p))}</>
}

/**
 * A control's short visible label inside its full spoken name ("Walk" in "Step 1: Walk to Main St in Google Maps"): what
 * is read out always contains what is seen, so voice control finds it by either.
 */
export function NamedText({ name, label, className }: { name: string; label: string; className?: string }) {
  const at = name.toLowerCase().indexOf(label.toLowerCase())
  if (at < 0)
    return (
      <>
        <span className={className}>{label}</span>
        <span className="sr-only">: {name}</span>
      </>
    )
  return (
    <>
      {at > 0 && <span className="sr-only">{name.slice(0, at)}</span>}
      <span className={className}>{label}</span>
      <span className="sr-only">{name.slice(at + label.length)}</span>
    </>
  )
}
