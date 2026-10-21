import { onUnmounted } from 'vue'

import { openSnackbar } from '@/composables/snackbar'
import { getSettingsUsernamesFromBlueOS } from '@/libs/blueos'
import { settingsManager } from '@/libs/settings-management'
import { useMissionStore } from '@/stores/mission'
import { type VehicleSyncCompleteEvent, fallbackUsername } from '@/types/settings-management'

/**
 * Once per launch, after the first successful settings sync, asks someone who never set a username for one when
 * the fallback user is the only user on this computer and on the vehicle. The username prompt copies the fallback
 * user's settings to the new name by default.
 */
export const useUnnamedUserReminder = (): void => {
  const missionStore = useMissionStore()
  let wasEvaluated = false

  const isOnlyUserTheFallback = async (vehicleAddress: string): Promise<boolean> => {
    const vehicleUsers = await getSettingsUsernamesFromBlueOS(vehicleAddress)
    const users = [...Object.keys(settingsManager.getLocalSettings()), ...vehicleUsers]
    return users.every((user) => user === fallbackUsername)
  }

  const handleSyncComplete = async (event: VehicleSyncCompleteEvent): Promise<void> => {
    if (wasEvaluated || !event.detail.succeeded || missionStore.username !== fallbackUsername) return
    wasEvaluated = true
    try {
      if (!(await isOnlyUserTheFallback(event.detail.vehicleAddress))) return
    } catch (error) {
      console.warn('Could not check whether this vehicle has named users.', error)
      return
    }
    openSnackbar({
      message: "Your settings are saved under an unnamed user. Tell Cockpit your name so they're kept as yours.",
      variant: 'info',
      persistent: true,
      action: {
        label: 'Set name',
        handler: () => {
          logUserAction('Opened the username prompt from the unnamed user reminder')
          missionStore.changeUsername()
        },
      },
    })
  }

  window.addEventListener('vehicle-sync-complete', handleSyncComplete)
  onUnmounted(() => window.removeEventListener('vehicle-sync-complete', handleSyncComplete))
}
