import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { parseArgs } from '../src/index.js'

describe('argument parsing', () => {
  test('requires a multi-word prompt to be quoted', () => {
    assert.throws(
      () => parseArgs(['weather', 'in', 'Tokyo']),
      /Prompt must be supplied as a single quoted string/
    )
    assert.deepEqual(parseArgs(['weather in Tokyo']), {
      units: undefined,
      prompt: 'weather in Tokyo',
      print: false
    })
    assert.deepEqual(parseArgs(['weather in Tokyo', '-u', 'imperial']), {
      units: 'imperial',
      prompt: 'weather in Tokyo',
      print: false
    })
  })

  test('parses -p / --print as the non-interactive flag', () => {
    assert.equal(parseArgs(['weather in Tokyo', '-p']).print, true)
    assert.equal(parseArgs(['weather in Tokyo', '--print']).print, true)
    assert.equal(parseArgs(['weather in Tokyo']).print, false)
  })

  test('-p keeps a positional prompt', () => {
    assert.deepEqual(parseArgs(['-p', 'weather in Tokyo']), {
      units: undefined,
      prompt: 'weather in Tokyo',
      print: true
    })
  })

  test('-p combines with -u', () => {
    assert.deepEqual(parseArgs(['-p', 'forecast', '-u', 'imperial']), {
      units: 'imperial',
      prompt: 'forecast',
      print: true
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
