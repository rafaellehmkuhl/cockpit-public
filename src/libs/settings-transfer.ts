import { fallbackUsername, fallbackVehicleId } from '@/types/settings-management'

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
