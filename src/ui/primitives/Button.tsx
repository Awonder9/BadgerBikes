// Shared controls: every button in the app is one of these, so size, color, press feedback and focus are set once.
// They are at least 44 px tall; main actions are 48 px (size="lg") or 56 px ("nav").
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** primary: the one thing to do here; tonal: the other main choice; secondary: the rest; danger: ends or deletes
 *  (dangerQuiet: the same, not yet asked for); inverse / glass: the main and other action on a brand-colored or dark
 *  card; starred: a favorite; google: "Sign in with Google" (Google's own button colors, its branding rules); bare: the colors around it. Colors come from here, never from className: of two color utilities on one element the
 *  one later in the stylesheet wins, whatever their order in the list. */
type Variant = 'primary' | 'tonal' | 'secondary' | 'ghost' | 'danger' | 'dangerQuiet' | 'inverse' | 'glass' | 'starred' | 'google' | 'bare'
type Size = 'sm' | 'md' | 'lg' | 'nav'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-900 disabled:bg-field disabled:text-muted',
  tonal: 'bg-tint text-on-tint hover:bg-tint-press active:bg-tint-press',
  secondary: 'bg-field text-ink hover:bg-field-press active:bg-field-press',
  ghost: 'bg-transparent text-ink hover:bg-field active:bg-field-press',
  danger: 'bg-red-700 text-white hover:bg-red-800 active:bg-red-900',
  dangerQuiet: 'bg-field text-danger hover:bg-field-press active:bg-field-press',
  inverse: 'bg-white text-brand-900 hover:bg-white/90 active:bg-white/80 disabled:bg-white/20 disabled:text-white',
  glass: 'bg-white/20 text-white hover:bg-white/30 active:bg-white/40',
  starred: 'bg-transparent text-amber-600 hover:bg-field active:bg-field-press dark:text-amber-400 [&_path]:fill-current',
  google: 'border border-[#747775] bg-white text-[#1f1f1f] hover:bg-[#f2f2f2] active:bg-[#e8e8e8] dark:border-[#8e918f] dark:bg-[#131314] dark:text-[#e3e3e3] dark:hover:bg-[#1f1f20] dark:active:bg-[#2a2a2b]',
  bare: 'bg-transparent hover:bg-current/10 active:bg-current/15',
}

const SIZES: Record<Size, string> = {
  sm: 'min-h-11 px-3 text-sm gap-1.5 rounded-xl',
  md: 'min-h-11 px-4 text-base gap-2 rounded-xl',
  lg: 'min-h-12 px-4 text-base font-semibold gap-2 rounded-2xl',
  nav: 'min-h-14 px-4 text-base font-semibold gap-2 rounded-2xl',
}

const BASE = 'inline-flex select-none items-center justify-center font-medium transition duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100'

const classes = (variant: Variant, size: Size, extra: string) => `${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${extra}`
const iconSize = (size: Size) => (size === 'nav' ? 22 : size === 'sm' ? 18 : 20)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: IconName
  iconRight?: IconName
  block?: boolean
  children?: ReactNode
}

export function Button({ variant = 'primary', size = 'md', icon, iconRight, block, className = '', children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={classes(variant, size, `${block ? 'w-full' : ''} ${className}`)} {...rest}>
      {icon && <Icon name={icon} size={iconSize(size)} className="shrink-0" />}
      {children}
      {iconRight && <Icon name={iconRight} size={iconSize(size)} className="shrink-0" />}
    </button>
  )
}

export interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string
  variant?: Variant
  size?: Size
  icon?: IconName
}

/** A link to another site or app (Google Maps) that looks like Button; it opens beside the app. */
export function ButtonLink({ variant = 'primary', size = 'md', icon, className = '', children, ...rest }: ButtonLinkProps) {
  return (
    <a {...rest} target="_blank" rel="noopener noreferrer" className={classes(variant, size, className)}>
      {icon && <Icon name={icon} size={iconSize(size)} className="shrink-0" />}
      {children}
    </a>
  )
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName
  /** Accessible name (required — icon-only buttons need one). */
  label: string
  variant?: Variant
  size?: 'md' | 'lg' | 'nav'
  pressed?: boolean
  /** Over the map: an opaque disc with a shadow. Inside a panel it has neither. */
  floating?: boolean
}

const ICON_SIZES = { md: 'h-11 w-11', lg: 'h-12 w-12', nav: 'h-14 w-14' }

export function IconButton({ icon, label, variant = 'ghost', size = 'md', pressed, floating, className = '', type = 'button', ...rest }: IconButtonProps) {
  const look = floating ? 'bg-raised text-ink shadow-md hover:bg-field active:bg-field-press' : VARIANTS[variant]
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={`inline-flex shrink-0 items-center justify-center rounded-full transition duration-150 active:scale-95 disabled:opacity-40 ${look} ${ICON_SIZES[size]} ${className}`}
      {...rest}
    >
      <Icon name={icon} size={size === 'nav' ? 26 : 22} />
    </button>
  )
}

const TEXT_TONES = { accent: 'text-accent', muted: 'text-muted', danger: 'text-danger', starred: 'text-amber-700 dark:text-amber-400 [&_path]:fill-current' }

export interface TextButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName
  iconRight?: IconName
  tone?: keyof typeof TEXT_TONES
  pressed?: boolean
  children?: ReactNode
}

/** A quiet action in running text or at a row's end ("Change", "Show more"): no background until pressed. */
export function TextButton({ icon, iconRight, tone = 'accent', pressed, className = '', children, type = 'button', ...rest }: TextButtonProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium transition-colors active:bg-field disabled:opacity-50 ${TEXT_TONES[tone]} ${className}`}
      {...rest}
    >
      {icon && <Icon name={icon} size={18} className="shrink-0" />}
      {children}
      {iconRight && <Icon name={iconRight} size={18} className="shrink-0" />}
    </button>
  )
}

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName
  /** A choice among others (aria-pressed); without it, a plain one-tap shortcut. */
  pressed?: boolean
  children?: ReactNode
}

/** A small rounded choice or shortcut. */
export function Chip({ icon, pressed, className = '', children, type = 'button', ...rest }: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={pressed}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition duration-150 active:scale-[0.98] disabled:opacity-60 ${pressed ? 'bg-brand-700 text-white' : 'bg-field text-ink hover:bg-field-press'} ${className}`}
      {...rest}
    >
      {icon && <Icon name={icon} size={17} className="shrink-0" />}
      {children}
    </button>
  )
}

export interface SegmentedProps<T extends string> {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  onChange: (value: T) => void
  disabled?: boolean
  /** On a brand-colored card instead of the panel. */
  onBrand?: boolean
  className?: string
}

/** One choice of two or three, side by side. */
export function Segmented<T extends string>({ label, value, options, onChange, disabled, onBrand, className = '' }: SegmentedProps<T>) {
  const on = onBrand ? 'bg-white text-brand-800' : 'bg-raised text-ink shadow-sm'
  const off = onBrand ? 'text-white' : 'text-muted'
  return (
    <div role="radiogroup" aria-label={label} className={`grid auto-cols-fr grid-flow-col gap-1 rounded-xl p-1 ${onBrand ? 'bg-white/15' : 'bg-field'} ${className}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={disabled}
          onClick={() => o.value !== value && onChange(o.value)}
          className={`min-h-11 rounded-lg px-2 text-sm font-semibold transition-colors disabled:opacity-60 ${o.value === value ? on : off}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const TILE = 'flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-xs font-medium transition duration-150 active:scale-[0.97]'
const tileLook = (on?: boolean) => (on ? 'bg-brand-700 text-white' : 'bg-field text-ink hover:bg-field-press')

/** One of a row of small actions: icon over a word. */
export function ActionTile({ icon, pressed, className = '', children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; pressed?: boolean }) {
  return (
    <button type={type} aria-pressed={pressed} className={`${TILE} ${tileLook(pressed)} disabled:opacity-40 ${className}`} {...rest}>
      <Icon name={icon} size={20} className="shrink-0" />
      <span className="max-w-full truncate">{children}</span>
    </button>
  )
}

/** ActionTile that leaves for another site or app. */
export function ActionTileLink({ icon, className = '', children, href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { icon: IconName; href: string }) {
  // Other apps' own links (intent://, itms-apps://) are followed in place; web pages open beside the app.
  const beside = href.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {}
  return (
    <a href={href} {...beside} className={`${TILE} ${tileLook()} ${className}`} {...rest}>
      <Icon name={icon} size={20} className="shrink-0" />
      <span className="max-w-full truncate">{children}</span>
    </a>
  )
}
