// The app loads only the rider's language (src/i18n/useT.ts). A value import of the full table (src/i18n/index.ts, every
// language: the Worker's) anywhere in the app would put all of them back into its startup code.
import { describe, expect, it } from 'vitest'

/** Every source file of the app (tests aside), as text: Vite reads them for the test. */
const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!./index.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/** Each import statement: whether it is `import type`, and its module. (No quotes or dots fit between, so one statement.) */
const IMPORT = /^import\s+(type\s+)?[\w*{}\s,]+?\s+from\s+'([^']+)'/gm
/** The full table, from elsewhere in src. */
const FULL_TABLE = /^(?:\.\.\/)+i18n(?:\/index)?$/

/** Value imports of the full table (type-only ones are erased from the bundle). `inI18n`: a file in src/i18n. */
function fullTableImports(code: string, inI18n: boolean): string[] {
  return [...code.matchAll(IMPORT)].filter(([, type, from]) => !type && (FULL_TABLE.test(from!) || (inI18n && from === './index'))).map(([s]) => s)
}

describe('the app’s languages', () => {
  it('never imports every language at once (only the Worker uses src/i18n/index.ts)', () => {
    const files = Object.entries(SOURCES)
    expect(files.length).toBeGreaterThan(100)
    const offenders = files.flatMap(([path, code]) => fullTableImports(code, path.startsWith('./')).map((s) => `${path}: ${s}`))
    expect(offenders).toEqual([])
  })

  it('tells a value import from a type-only one', () => {
    expect(fullTableImports("import type { Messages } from '../i18n'\nimport { a } from './a'", false)).toEqual([])
    expect(fullTableImports("import { x } from './x'\nimport { MESSAGES } from '../../i18n'", false)).toHaveLength(1)
    expect(fullTableImports("import { MESSAGES } from './index'", true)).toHaveLength(1)
  })
})
