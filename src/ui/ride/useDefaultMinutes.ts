// The length "Just ride" starts with.
import { LOOP } from '../../config'
import { useIncludedMinutes } from './useRidePlan'

/** The default length: the pass's included time when it is one of the choices (a free ride), else LOOP.defaultMinutes. */
export function useDefaultMinutes(): number {
  const included = useIncludedMinutes()
  const choices: readonly number[] = LOOP.minuteChoices
  if (included !== null && choices.includes(included)) return included
  // A pass with an odd included time: the longest choice that still fits in it.
  const fits = included !== null ? choices.filter((m) => m <= included).at(-1) : undefined
  return fits ?? LOOP.defaultMinutes
}
