// Form controls that look and size the same in every browser (iPhone draws its own select 29 px tall, for one).
import type { InputHTMLAttributes, SelectHTMLAttributes } from 'react'
import { Icon } from './Icon'

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-flex min-w-0 ${className}`}>
      <select className="min-h-11 w-full min-w-0 appearance-none truncate rounded-xl bg-field pl-3 pr-9 text-base text-ink" {...rest}>
        {children}
      </select>
      <Icon name="chevronDown" size={18} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
    </span>
  )
}

/** An on/off setting: a checkbox that looks like a switch. */
export function Switch({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="checkbox"
      className={`relative h-8 w-[3.25rem] shrink-0 cursor-pointer appearance-none rounded-full bg-edge transition-colors before:absolute before:left-1 before:top-1 before:h-6 before:w-6 before:rounded-full before:bg-white before:shadow before:transition-transform before:content-[''] checked:bg-brand-700 checked:before:translate-x-5 ${className}`}
      {...rest}
    />
  )
}
