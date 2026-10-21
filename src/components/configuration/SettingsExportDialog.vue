<template>
  <v-dialog v-model="showDialog" max-width="560px" @update:model-value="onVisibilityChange">
    <v-card class="rounded-lg" :style="interfaceStore.globalGlassMenuStyles">
      <v-card-title class="text-center pt-4 pb-0 px-12 whitespace-normal">
        <h2 class="text-xl font-semibold">Export settings</h2>
      </v-card-title>
      <v-btn
        icon="mdi-close"
        size="small"
        variant="text"
        aria-label="Close"
        class="absolute top-2 right-2 text-lg"
        @click="close"
      />

      <v-card-text class="px-6 pb-4">
        <p v-if="pairs.length === 0" class="text-sm">There are no settings on this computer yet.</p>
        <template v-else>
          <div class="flex items-center justify-between mb-2">
            <p class="text-sm">Choose which users and vehicles to save to the file.</p>
            <div class="flex gap-x-1">
              <v-btn variant="text" size="x-small" @click="selectAll">All</v-btn>
              <v-btn variant="text" size="x-small" @click="selectNone">None</v-btn>
            </div>
          </div>
          <div class="max-h-[45vh] overflow-y-auto rounded-md bg-[#FFFFFF11] px-3 py-2">
            <div v-for="user in users" :key="user" class="mb-2 last:mb-0">
              <p class="text-sm font-semibold">{{ usernameLabel(user) }}</p>
              <v-checkbox
                v-for="pair in pairsOfUser(user)"
                :key="pairKey(pair)"
                v-model="selectedPairKeys"
                :value="pairKey(pair)"
                :label="pairLabel(pair)"
                density="compact"
                hide-details
              />
            </div>
          </div>
          <v-checkbox
            v-model="includeMachineSettings"
            label="Also include this computer's settings"
            density="compact"
            hide-details
            class="mt-2"
            @update:model-value="onMachineSettingsToggled"
          />
          <p class="text-xs opacity-70 pl-10">
            The vehicle address, custom connection addresses, base station tracking and update preferences. They are
            only applied on another computer if chosen there when importing.
          </p>
        </template>
      </v-card-text>

      <div class="flex justify-center w-full px-6 pb-2">
        <v-divider class="opacity-10 border-[#fafafa]" />
      </div>

      <v-card-actions class="px-6 pb-4 justify-space-between">
        <v-btn variant="text" @click="close">Cancel</v-btn>
        <v-btn variant="flat" class="bg-[#FFFFFF33] text-white" :disabled="!canExport" @click="exportSettings">
          Export
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { saveAs } from 'file-saver'
import { computed, defineModel, ref, shallowRef, watch } from 'vue'

import { useSnackbar } from '@/composables/snackbar'
import { app_version } from '@/libs/cosmos'
import { settingsManager } from '@/libs/settings-management'
import {
  type UserVehiclePair,
  buildSettingsExport,
  hideFallbackEntry,
  listSettingsPairs,
  readMachineSettings,
  usernameLabel,
  vehicleLabel,
} from '@/libs/settings-transfer'
import { useAppInterfaceStore } from '@/stores/appInterface'
import { type LocalSyncedSettings, fallbackUsername, fallbackVehicleId } from '@/types/settings-management'

const interfaceStore = useAppInterfaceStore()
const { openSnackbar } = useSnackbar()

const showDialog = defineModel<boolean>({ required: true })

const localSettings = shallowRef<LocalSyncedSettings>({})
const vehicleNames = ref<Record<string, string>>({})
const selectedPairKeys = ref<string[]>([])
const includeMachineSettings = ref(false)

const pairs = computed(() => {
  const allPairs = listSettingsPairs(localSettings.value)
  if (interfaceStore.pirateMode) return allPairs
  const users = hideFallbackEntry([...new Set(allPairs.map((pair) => pair.user))], fallbackUsername)
  const vehicles = hideFallbackEntry([...new Set(allPairs.map((pair) => pair.vehicleId))], fallbackVehicleId)
  return allPairs.filter((pair) => users.includes(pair.user) && vehicles.includes(pair.vehicleId))
})
const users = computed(() => [...new Set(pairs.value.map((pair) => pair.user))])
const canExport = computed(() => selectedPairKeys.value.length > 0 || includeMachineSettings.value)

const pairKey = (pair: UserVehiclePair): string => JSON.stringify([pair.user, pair.vehicleId])
const pairsOfUser = (user: string): UserVehiclePair[] => pairs.value.filter((pair) => pair.user === user)
const pairLabel = (pair: UserVehiclePair): string => {
  const settingsCount = Object.keys(localSettings.value[pair.user][pair.vehicleId]).length
  return `${vehicleLabel(pair.vehicleId, vehicleNames.value)} (${settingsCount} settings)`
}

watch(showDialog, (isOpen) => {
  if (!isOpen) return
  logUserAction('Opened the settings export dialog')
  localSettings.value = settingsManager.getLocalSettings()
  vehicleNames.value = settingsManager.getVehicleNames()
  const currentPair = { user: settingsManager.currentUsername, vehicleId: settingsManager.currentVehicleId }
  const hasCurrentPair = pairs.value.some((pair) => pairKey(pair) === pairKey(currentPair))
  selectedPairKeys.value = hasCurrentPair ? [pairKey(currentPair)] : []
  includeMachineSettings.value = false
})

const selectAll = (): void => {
  logUserAction('Selected all users and vehicles to export')
  selectedPairKeys.value = pairs.value.map(pairKey)
}

const selectNone = (): void => {
  logUserAction('Cleared the users and vehicles to export')
  selectedPairKeys.value = []
}

const onMachineSettingsToggled = (include: boolean | null): void => {
  logUserAction(`${include ? 'Included' : 'Excluded'} this computer's settings in the export`)
}

const close = (): void => {
  showDialog.value = false
  onVisibilityChange(false)
}

const onVisibilityChange = (isOpen: boolean): void => {
  if (!isOpen) logUserAction('Closed the settings export dialog')
}

const exportSettings = (): void => {
  const selectedPairs = pairs.value.filter((pair) => selectedPairKeys.value.includes(pairKey(pair)))
  const machineSettings = includeMachineSettings.value ? readMachineSettings(localStorage) : undefined
  const file = buildSettingsExport(
    localSettings.value,
    selectedPairs,
    vehicleNames.value,
    app_version.version,
    machineSettings
  )
  const selectedUsers = [...new Set(selectedPairs.map((pair) => pair.user))]
  const fileUser = selectedUsers.length === 1 ? selectedUsers[0] : 'multiple-users'
  const fileName = `cockpit-settings_${fileUser}_${file.exportedAt.slice(0, 10)}.json`
  saveAs(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }), fileName)

  logUserAction(`Exported the settings of ${selectedPairs.length} users and vehicles to a file`)
  const setsText = `${selectedPairs.length} ${selectedPairs.length === 1 ? 'set' : 'sets'} of settings`
  const savedText = selectedPairs.length > 0 ? setsText : "this computer's settings"
  openSnackbar({ message: `Saved ${savedText} to ${fileName}.`, variant: 'success', duration: 5000 })
  showDialog.value = false
}
</script>
