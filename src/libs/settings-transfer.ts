import { diffLinesUnified } from 'jest-diff'

import {
  type LocalSyncedSettings,
  type SettingsPackage,
  type SettingsPackageWrite,
  cockpitLastConnectedUserKey,
  cockpitLastConnectedVehicleKey,
  cockpitVehicleNamesKey,
  fallbackUsername,
  fallbackVehicleId,
  localOldStyleSettingsKey,
  localSyncedSettingsKey,
  vehicleIdKey,
} from '@/types/settings-management'

export const settingsExportFormat = 'cockpit-settings'
export const settingsExportVersion = 1

/**
 * Settings that belong to this computer rather than to a user and vehicle. They are only exported, and only
 * applied on import, when the user explicitly asks for it.
 */
export const machineSettingsKeys = [
  'cockpit-vehicle-address',
  'cockpit-vehicle-custom-main-connection-uri',
  'cockpit-vehicle-custom-webrtc-signalling-uri',
  'cockpit-base-station-track-by-gps',
  'cockpit-unmount-hidden-views',
  'cockpit-vehicle-position-max-sampling-ms',
  'cockpit-ignored-update-versions',
  'cockpit-prevent-auto-vehicle-discovery-dialog',
]

// ponytail: hand-kept list of machine-local and internal keys, used to drop them from old flat exports (which can
// be a dump of all of localStorage). A key added to localStorage outside the settings manager must be listed here.
const notSyncedKeys = new Set([
  ...machineSettingsKeys,
  localSyncedSettingsKey,
  localOldStyleSettingsKey,
  vehicleIdKey,
  cockpitLastConnectedVehicleKey,
  cockpitLastConnectedUserKey,
  cockpitVehicleNamesKey,
  'cockpit-base-station-gps-source-id',
  'cockpit-base-station-opencellid-api-key',
  'cockpit-blueos-cloud-tokens',
  'cockpit-blueos-cloud-user',
  'cockpit-last-mission-name',
  'cockpit-last-open',
  'cockpit-last-tutorial-step',
  'cockpit-mission-name',
  'cockpit-mission-name-is-automatic',
  'cockpit-mission-start-time',
  'cockpit-unprocessed-video-info',
  'cockpit-username',
  'cockpit-vehicle-position-history',
])

/**
 * A user and vehicle combination that holds a settings package
 */
export interface UserVehiclePair {
  /**
   * The user ID
   */
  user: string
  /**
   * The vehicle ID
   */
  vehicleId: string
}

/**
 * The settings of one user on one vehicle, as stored in an export file
 */
export interface SettingsExportProfile extends UserVehiclePair {
  /**
   * The vehicle name when it was known at export time
   */
  vehicleName?: string
  /**
   * The setting values, keyed by setting name
   */
  settings: Record<string, unknown>
}

/**
 * The content of a settings export file
 */
export interface SettingsExportFile {
  /**
   * Identifies the file as a Cockpit settings export
   */
  format: typeof settingsExportFormat
  /**
   * Version of the file format
   */
  version: typeof settingsExportVersion
  /**
   * When the file was made, as an ISO date
   */
  exportedAt: string
  /**
   * Version of the Cockpit that made the file
   */
  cockpitVersion: string
  /**
   * The exported users and vehicles
   */
  profiles: SettingsExportProfile[]
  /**
   * Raw stored values of this computer's own settings, only when the user chose to include them
   */
  machineSettings?: Record<string, string>
}

/**
 * Settings read from a file the user picked. Profiles from an old flat export carry no user or vehicle.
 */
export interface ParsedSettingsFile {
  /**
   * The profiles found in the file
   */
  profiles: (Partial<UserVehiclePair> & Pick<SettingsExportProfile, 'vehicleName' | 'settings'>)[]
  /**
   * Machine settings found in the file, limited to the known machine settings
   */
  machineSettings: Record<string, string>
  /**
   * Number of profiles dropped because they were malformed
   */
  skippedProfiles: number
  /**
   * Whether the file came from the old flat export, which has no user or vehicle
   */
  isLegacy: boolean
  /**
   * When the file was made, as an ISO date, if it says
   */
  exportedAt?: string
}

/**
 * How a file's settings relate to the settings a user and vehicle already have
 */
export interface SettingsComparison {
  /**
   * Settings only in the file
   */
  added: string[]
  /**
   * Settings in both, with different values
   */
  changed: string[]
  /**
   * Settings in both, with the same value
   */
  unchanged: string[]
}

/**
 * One line of a setting value diff
 */
export interface SettingDiffLine {
  /**
   * Whether the line is only in the current value, only in the new one, in both, or marks skipped lines
   */
  kind: 'removed' | 'added' | 'same' | 'skipped'
  /**
   * The line text
   */
  text: string
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0

/**
 * Checks a new username against the rules for settings users
 * @param {string} username - The username, already slugified
 * @returns {true | string} True when valid, otherwise the reason it is not, to be shown to the user
 */
export const validateUsername = (username: string): true | string => {
  if (username.includes(' ')) {
    return 'Username cannot contain spaces.'
  } else if (username.toLowerCase().includes('cockpit')) {
    return 'Username cannot contain "cockpit" as it is reserved for internal use.'
  } else if (username.toLowerCase().includes('fallback')) {
    return 'Username cannot contain "fallback" as it is reserved for internal use.'
  } else if (username.length < 3) {
    return 'Username must be at least 3 characters long.'
  } else if (username.length > 16) {
    return 'Username must be at most 16 characters long.'
  } else if (!username.match(/^[a-zA-Z0-9_.-]+$/)) {
    return 'Username can only contain letters, numbers, and the following characters: _ - .'
  } else if (username.toLowerCase() !== username) {
    return 'Username must be lowercase.'
  }
  return true
}

/**
 * Name to show people for a settings user
 * @param {string} user - The user ID
 * @returns {string} The display name
 */
export const usernameLabel = (user: string): string => {
  return user === fallbackUsername ? 'Default user (no name set)' : user
}

/**
 * Name to show people for a settings vehicle, since vehicle IDs are UUIDs
 * @param {string} vehicleId - The vehicle ID
 * @param {Record<string, string>} vehicleNames - Known vehicle names, keyed by vehicle ID
 * @returns {string} The display name
 */
export const vehicleLabel = (vehicleId: string, vehicleNames: Record<string, string>): string => {
  if (vehicleId === fallbackVehicleId) return 'No vehicle connected'
  const shortId = vehicleId.slice(0, 8)
  const name = vehicleNames[vehicleId]
  return name ? `${name} · ${shortId}` : `Unnamed vehicle · ${shortId}`
}

/**
 * Drops the fallback user or vehicle from a list when real ones exist, since it only holds what was set before a
 * user was named or a vehicle connected
 * @param {string[]} ids - User or vehicle IDs
 * @param {string} fallbackId - The fallback user or vehicle ID
 * @returns {string[]} The IDs without the fallback, or all of them when the fallback is the only one
 */
export const hideFallbackEntry = (ids: string[], fallbackId: string): string[] => {
  const realIds = ids.filter((id) => id !== fallbackId)
  return realIds.length > 0 ? realIds : ids
}

/**
 * Lists every user and vehicle combination that has settings on this computer
 * @param {LocalSyncedSettings} local - The local synced settings
 * @returns {UserVehiclePair[]} The combinations, sorted by user then vehicle
 */
export const listSettingsPairs = (local: LocalSyncedSettings): UserVehiclePair[] => {
  return Object.keys(local)
    .sort()
    .flatMap((user) =>
      Object.keys(local[user] ?? {})
        .sort()
        .map((vehicleId) => ({ user, vehicleId }))
    )
}

/**
 * Reads the machine settings that are present in a storage
 * @param {Pick<Storage, 'getItem'>} storage - The storage to read from
 * @returns {Record<string, string>} The raw stored values, keyed by setting name
 */
export const readMachineSettings = (storage: Pick<Storage, 'getItem'>): Record<string, string> => {
  const settings: Record<string, string> = {}
  machineSettingsKeys.forEach((key) => {
    const value = storage.getItem(key)
    if (value !== null) settings[key] = value
  })
  return settings
}

/**
 * Builds the content of a settings export file. Only values are exported: when a setting was last changed is
 * specific to this computer and is decided again on import.
 * @param {LocalSyncedSettings} local - The local synced settings
 * @param {UserVehiclePair[]} pairs - The users and vehicles to export
 * @param {Record<string, string>} vehicleNames - Known vehicle names, keyed by vehicle ID
 * @param {string} cockpitVersion - Version of the running Cockpit
 * @param {Record<string, string>} [machineSettings] - Machine settings to include, if any
 * @param {Date} [now] - The export time
 * @returns {SettingsExportFile} The file content
 */
export const buildSettingsExport = (
  local: LocalSyncedSettings,
  pairs: UserVehiclePair[],
  vehicleNames: Record<string, string>,
  cockpitVersion: string,
  machineSettings?: Record<string, string>,
  now = new Date()
): SettingsExportFile => {
  const profiles = pairs
    .filter(({ user, vehicleId }) => local[user]?.[vehicleId] !== undefined)
    .map(({ user, vehicleId }) => {
      const values = Object.entries(local[user][vehicleId]).map(([key, setting]) => [key, setting.value])
      const vehicleName = vehicleNames[vehicleId]
      return { user, vehicleId, ...(vehicleName ? { vehicleName } : {}), settings: Object.fromEntries(values) }
    })
  return {
    format: settingsExportFormat,
    version: settingsExportVersion,
    exportedAt: now.toISOString(),
    cockpitVersion,
    profiles,
    ...(machineSettings && Object.keys(machineSettings).length > 0 ? { machineSettings } : {}),
  }
}

const parseProfile = (entry: unknown): SettingsExportProfile | undefined => {
  if (!isPlainObject(entry) || !isPlainObject(entry.settings)) return undefined
  if (!isNonEmptyString(entry.user) || !isNonEmptyString(entry.vehicleId)) return undefined
  const vehicleName = isNonEmptyString(entry.vehicleName) ? entry.vehicleName : undefined
  return { user: entry.user, vehicleId: entry.vehicleId, vehicleName, settings: entry.settings }
}

const parseLegacyFile = (data: Record<string, unknown>): ParsedSettingsFile => {
  const settings = Object.fromEntries(
    Object.entries(data).filter(([key]) => key.startsWith('cockpit-') && !notSyncedKeys.has(key))
  )
  if (Object.keys(settings).length === 0) throw new Error('This file does not contain Cockpit settings.')
  return { profiles: [{ settings }], machineSettings: {}, skippedProfiles: 0, isLegacy: true }
}

/**
 * Reads a settings file picked by the user. Accepts the current format and the old flat export.
 * @param {string} text - The file content
 * @returns {ParsedSettingsFile} The settings found in the file
 * @throws {Error} With a message that can be shown to the user, when the file cannot be imported
 */
export const parseSettingsFile = (text: string): ParsedSettingsFile => {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('This file could not be read as a Cockpit settings file.')
  }
  if (!isPlainObject(data)) throw new Error('This file does not contain Cockpit settings.')
  if (data.format !== settingsExportFormat) return parseLegacyFile(data)
  if (typeof data.version === 'number' && data.version > settingsExportVersion) {
    throw new Error('This file was made by a newer version of Cockpit. Update Cockpit to import it.')
  }
  if (data.version !== settingsExportVersion || !Array.isArray(data.profiles)) {
    throw new Error('This settings file is damaged and cannot be imported.')
  }

  const profiles = data.profiles
    .map(parseProfile)
    .filter((profile): profile is SettingsExportProfile => profile !== undefined)
  const machineSettings: Record<string, string> = {}
  if (isPlainObject(data.machineSettings)) {
    Object.entries(data.machineSettings).forEach(([key, value]) => {
      if (machineSettingsKeys.includes(key) && typeof value === 'string') machineSettings[key] = value
    })
  }
  if (profiles.length === 0 && Object.keys(machineSettings).length === 0) {
    throw new Error('This file has no settings to import.')
  }
  const exportedAt = isNonEmptyString(data.exportedAt) ? data.exportedAt : undefined
  const skippedProfiles = data.profiles.length - profiles.length
  return { profiles, machineSettings, skippedProfiles, isLegacy: false, exportedAt }
}

// Key order differs between computers for the same object, so values are compared and diffed with sorted keys.
const canonicalJson = (value: unknown, indent?: number): string => {
  const sortKeys = (_key: string, nested: unknown): unknown => {
    if (!isPlainObject(nested)) return nested
    return Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b)))
  }
  return JSON.stringify(value, sortKeys, indent) ?? 'undefined'
}

/**
 * Compares the settings in a file with the ones a user and vehicle already have
 * @param {SettingsPackage | undefined} current - The settings the user and vehicle have, if any
 * @param {Record<string, unknown>} incoming - The settings from the file
 * @returns {SettingsComparison} The setting names, grouped by how they differ. Settings only in `current` are not
 * listed, since an import never touches them.
 */
export const compareSettings = (
  current: SettingsPackage | undefined,
  incoming: Record<string, unknown>
): SettingsComparison => {
  const comparison: SettingsComparison = { added: [], changed: [], unchanged: [] }
  Object.keys(incoming)
    .sort()
    .forEach((key) => {
      if (current?.[key] === undefined) comparison.added.push(key)
      else if (canonicalJson(current[key].value) === canonicalJson(incoming[key])) comparison.unchanged.push(key)
      else comparison.changed.push(key)
    })
  return comparison
}

/**
 * Line diff between a setting's current value and the one from a file
 * @param {unknown} current - The current value
 * @param {unknown} incoming - The value from the file
 * @returns {SettingDiffLine[]} The diff lines, with unchanged stretches longer than a few lines skipped
 */
export const settingValueDiff = (current: unknown, incoming: unknown): SettingDiffLine[] => {
  const asIs = (text: string): string => text
  const unified = diffLinesUnified(canonicalJson(current, 2).split('\n'), canonicalJson(incoming, 2).split('\n'), {
    aColor: asIs,
    bColor: asIs,
    changeColor: asIs,
    commonColor: asIs,
    patchColor: asIs,
    aIndicator: '-',
    bIndicator: '+',
    commonIndicator: ' ',
    omitAnnotationLines: true,
    expand: false,
    contextLines: 3,
  })
  const kindByIndicator: Record<string, SettingDiffLine['kind']> = { '-': 'removed', '+': 'added', '@': 'skipped' }
  return unified.split('\n').map((line) => ({
    kind: kindByIndicator[line[0]] ?? 'same',
    text: line[0] === '@' ? '…' : line.slice(2),
  }))
}

/**
 * Copies every vehicle's settings of one user to another, keeping when each setting last changed
 * @param {LocalSyncedSettings} local - The local synced settings
 * @param {string} fromUser - The user to copy from
 * @param {string} toUser - The user to copy to
 * @returns {SettingsPackageWrite[]} One write per vehicle the source user has settings for
 */
export const userCopyWrites = (
  local: LocalSyncedSettings,
  fromUser: string,
  toUser: string
): SettingsPackageWrite[] => {
  return Object.entries(local[fromUser] ?? {}).map(([vehicleId, settings]) => ({
    userId: toUser,
    vehicleId,
    settings: { ...settings },
  }))
}

/**
 * Builds the settings a user and vehicle end up with after an import
 * @param {SettingsPackage | undefined} current - The settings the user and vehicle have, if any
 * @param {Record<string, unknown>} incoming - The settings from the file
 * @param {string[]} keysToApply - The settings to take from the file
 * @param {number} now - The import time. Applied settings are stamped with it so they win the next sync with the
 * vehicle.
 * @returns {SettingsPackage} The resulting settings
 */
export const buildImportedPackage = (
  current: SettingsPackage | undefined,
  incoming: Record<string, unknown>,
  keysToApply: string[],
  now: number
): SettingsPackage => {
  const result: SettingsPackage = { ...current }
  keysToApply.forEach((key) => {
    if (!(key in incoming)) return
    result[key] = { epochLastChangedLocally: now, value: incoming[key] ?? null }
  })
  return result
}
