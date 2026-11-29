// CI gate: the emitted NewsML tree must be sound.
import { validateOutput } from 'newsmlg2-ts'

const errors = validateOutput('dist/newsml', { guidPrefix: 'urn:calconnect:news:' })
if (errors.length) {
  for (const e of errors) console.error(`newsml: ${e}`)
  process.exit(1)
}
console.log('newsml tree OK')
