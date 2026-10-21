import { describe, expect, test } from 'vitest'

import {
  buildImportedPackage,
  buildSettingsExport,
  compareSettings,
  hideFallbackEntry,
  parseSettingsFile,
  settingValueDiff,
  userCopyWrites,
} from '@/libs/settings-transfer'
import type { LocalSyncedSettings } from '@/types/settings-management'

const local: LocalSyncedSettings = {
  rafael: {
    'vehicle-a': {
      'cockpit-alert-volume': { epochLastChangedLocally: 10, value: 0.5 },
      'cockpit-map-zoom': { epochLastChangedLocally: 0, value: 15 },
    },
  },
}

describe('buildSettingsExport', () => {
  test('exports only the values of the chosen pairs that exist', () => {
    const file = buildSettingsExport(
      local,
      [
        { user: 'rafael', vehicleId: 'vehicle-a' },
        { user: 'rafael', vehicleId: 'vehicle-missing' },
      ],
      { 'vehicle-a': 'Boat A' },
      '1.2.3',
      undefined,
      new Date('2026-10-21T00:00:00.000Z')
    )

    expect(file).toEqual({
      format: 'cockpit-settings',
      version: 1,
      exportedAt: '2026-10-21T00:00:00.000Z',
      cockpitVersion: '1.2.3',
      profiles: [
        {
          user: 'rafael',
          vehicleId: 'vehicle-a',
          vehicleName: 'Boat A',
          settings: { 'cockpit-alert-volume': 0.5, 'cockpit-map-zoom': 15 },
        },
      ],
    })
  })

  test('round-trips through parseSettingsFile', () => {
    const machineSettings = { 'cockpit-vehicle-address': '192.168.2.2' }
    const file = buildSettingsExport(local, [{ user: 'rafael', vehicleId: 'vehicle-a' }], {}, '1.2.3', machineSettings)

    const parsed = parseSettingsFile(JSON.stringify(file))

    expect(parsed.isLegacy).toBe(false)
    expect(parsed.skippedProfiles).toBe(0)
    expect(parsed.machineSettings).toEqual(machineSettings)
    expect(parsed.profiles).toEqual([
      {
        user: 'rafael',
        vehicleId: 'vehicle-a',
        vehicleName: undefined,
        settings: { 'cockpit-alert-volume': 0.5, 'cockpit-map-zoom': 15 },
      },
    ])
  })
})

describe('parseSettingsFile', () => {
  test('rejects content that is not a settings file', () => {
    expect(() => parseSettingsFile('not json')).toThrow('could not be read')
    expect(() => parseSettingsFile('[1, 2]')).toThrow('does not contain Cockpit settings')
    expect(() => parseSettingsFile('{"foo": 1}')).toThrow('does not contain Cockpit settings')
  })

  test('asks for an update on files from a newer format', () => {
    expect(() => parseSettingsFile('{"format": "cockpit-settings", "version": 2, "profiles": []}')).toThrow('newer')
  })

  test('skips malformed profiles and unknown machine settings', () => {
    const parsed = parseSettingsFile(
      JSON.stringify({
        format: 'cockpit-settings',
        version: 1,
        profiles: [
          { user: 'rafael', vehicleId: 'vehicle-a', settings: { 'cockpit-alert-volume': 1 } },
          { user: '', vehicleId: 'vehicle-a', settings: {} },
          { user: 'joao', vehicleId: 'vehicle-a', settings: [] },
          'garbage',
        ],
        machineSettings: { 'cockpit-vehicle-address': '10.0.0.1', 'cockpit-blueos-cloud-tokens': 'secret' },
      })
    )

    expect(parsed.profiles.map((profile) => profile.user)).toEqual(['rafael'])
    expect(parsed.skippedProfiles).toBe(3)
    expect(parsed.machineSettings).toEqual({ 'cockpit-vehicle-address': '10.0.0.1' })
  })

  test('rejects a current-format file with nothing to import', () => {
    const file = { format: 'cockpit-settings', version: 1, profiles: [{ user: 'x' }] }
    expect(() => parseSettingsFile(JSON.stringify(file))).toThrow('no settings')
  })

  test('reads an old flat export as one profile without a user or vehicle, dropping non-synced keys', () => {
    const parsed = parseSettingsFile(
      JSON.stringify({
        'cockpit-alert-volume': 1,
        'cockpit-vehicle-address': '192.168.2.2',
        'cockpit-settings-v2': {},
        'cockpit-blueos-cloud-tokens': 'secret',
        'jwt': 'token',
        '__vue-devtools-theme__': 'auto',
      })
    )

    expect(parsed.isLegacy).toBe(true)
    expect(parsed.machineSettings).toEqual({})
    expect(parsed.profiles).toEqual([{ settings: { 'cockpit-alert-volume': 1 } }])
  })
})

describe('compareSettings', () => {
  test('groups the file settings by how they differ, ignoring object key order', () => {
    const current = {
      'cockpit-same': { epochLastChangedLocally: 1, value: { a: 1, b: [1, 2] } },
      'cockpit-changed': { epochLastChangedLocally: 1, value: 1 },
      'cockpit-only-here': { epochLastChangedLocally: 1, value: true },
    }
    const incoming = { 'cockpit-same': { b: [1, 2], a: 1 }, 'cockpit-changed': 2, 'cockpit-new': 'x' }

    expect(compareSettings(current, incoming)).toEqual({
      added: ['cockpit-new'],
      changed: ['cockpit-changed'],
      unchanged: ['cockpit-same'],
    })
  })

  test('treats every setting as added when the pair has no settings', () => {
    expect(compareSettings(undefined, { 'cockpit-a': 1 })).toEqual({ added: ['cockpit-a'], changed: [], unchanged: [] })
  })
})

describe('settingValueDiff', () => {
  test('diffs primitives as one removed and one added line', () => {
    expect(settingValueDiff(0.95, 1)).toEqual([
      { kind: 'removed', text: '0.95' },
      { kind: 'added', text: '1' },
    ])
  })

  test('diffs objects line by line with plain text', () => {
    const lines = settingValueDiff({ volume: 1, name: 'a' }, { name: 'a', volume: 2 })

    expect(lines).toContainEqual({ kind: 'removed', text: '  "volume": 1' })
    expect(lines).toContainEqual({ kind: 'added', text: '  "volume": 2' })
    expect(lines).toContainEqual({ kind: 'same', text: '  "name": "a",' })
    // eslint-disable-next-line no-control-regex
    expect(lines.every((line) => !/\u001b/.test(line.text))).toBe(true)
  })

  test('skips long unchanged stretches', () => {
    const before = Array.from({ length: 30 }, (_, index) => index)
    const after = [...before.slice(0, 29), 99]

    const kinds = settingValueDiff(before, after).map((line) => line.kind)

    expect(kinds[0]).toBe('skipped')
    expect(kinds.filter((kind) => kind === 'same').length).toBeLessThan(10)
  })
})

describe('buildImportedPackage', () => {
  test('stamps only the chosen settings and keeps the rest', () => {
    const current = {
      'cockpit-keep': { epochLastChangedLocally: 5, value: 'mine' },
      'cockpit-replace': { epochLastChangedLocally: 5, value: 'old' },
    }
    const incoming = { 'cockpit-keep': 'theirs', 'cockpit-replace': 'new', 'cockpit-new': null }

    expect(buildImportedPackage(current, incoming, ['cockpit-replace', 'cockpit-new', 'cockpit-absent'], 100)).toEqual({
      'cockpit-keep': { epochLastChangedLocally: 5, value: 'mine' },
      'cockpit-replace': { epochLastChangedLocally: 100, value: 'new' },
      'cockpit-new': { epochLastChangedLocally: 100, value: null },
    })
  })
})

describe('userCopyWrites', () => {
  test('copies every vehicle of the source user, keeping timestamps, without sharing objects', () => {
    const writes = userCopyWrites(local, 'rafael', 'joao')

    expect(writes).toEqual([{ userId: 'joao', vehicleId: 'vehicle-a', settings: local.rafael['vehicle-a'] }])
    expect(writes[0].settings).not.toBe(local.rafael['vehicle-a'])
    expect(userCopyWrites(local, 'nobody', 'joao')).toEqual([])
  })
})

describe('hideFallbackEntry', () => {
  test('drops the fallback only when real entries exist', () => {
    expect(hideFallbackEntry(['fallback-vehicle', 'vehicle-a'], 'fallback-vehicle')).toEqual(['vehicle-a'])
    expect(hideFallbackEntry(['fallback-vehicle'], 'fallback-vehicle')).toEqual(['fallback-vehicle'])
  })
})
