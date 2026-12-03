import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { parseArgs } from '../src/index.js'

describe('one-shot argument parsing', () => {
  test('requires a multi-word prompt to be quoted', () => {
    assert.throws(
      () => parseArgs(['weather', 'in', 'Tokyo']),
      /Prompt must be supplied as a single quoted string/
    )
    assert.deepEqual(parseArgs(['weather in Tokyo']), {
      units: undefined,
      prompt: 'weather in Tokyo'
    })
    assert.deepEqual(parseArgs(['weather in Tokyo', '-u', 'imperial']), {
      units: 'imperial',
      prompt: 'weather in Tokyo'
    })
  })

  test('parses -u / --units as the unit selector', () => {
    assert.equal(parseArgs(['weather in Tokyo', '-u', 'imperial']).units, 'imperial')
    assert.equal(parseArgs(['weather in Tokyo', '--units', 'imperial']).units, 'imperial')
    assert.equal(parseArgs(['weather in Tokyo']).units, undefined)
  })

  test('rejects invalid units choices', () => {
    assert.throws(
      () => parseArgs(['weather in Tokyo', '--units', 'fahrenheit']),
      /Invalid values/
    )
  })

  test('--ai is no longer an option', () => {
    // yargs passes unknown options through, but parseArgs does not expose them.
    assert.equal(parseArgs(['weather in Tokyo', '--ai', 'never']).ai, undefined)
  })
})
