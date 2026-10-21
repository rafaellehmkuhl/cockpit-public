<template>
  <v-dialog v-model="showDialog" max-width="760px" @update:model-value="onVisibilityChange">
    <v-card class="rounded-lg" :style="interfaceStore.globalGlassMenuStyles">
      <v-card-title class="text-center pt-4 pb-0 px-12 whitespace-normal">
        <h2 class="text-xl font-semibold">{{ step === 'review' ? 'Review differences' : 'Import settings' }}</h2>
      </v-card-title>
      <v-btn
        icon="mdi-close"
        size="small"
        variant="text"
        aria-label="Close"
        class="absolute top-2 right-2 text-lg"
        @click="close"
      />

      <v-card-text class="px-6 pb-4 max-h-[70vh] overflow-y-auto">
        <div v-if="parsedFile === undefined" class="flex flex-col items-center gap-y-3 py-6">
          <p class="text-sm text-center">
            Choose a settings file exported from Cockpit. You will pick which users and vehicles receive it, and review
            every setting that differs before anything changes.
          </p>
          <v-btn variant="flat" class="bg-[#FFFFFF22]" prepend-icon="mdi-file-upload-outline" @click="pickFile">
            Choose file
          </v-btn>
        </div>

        <template v-else-if="step === 'targets'">
          <p class="text-sm mb-3">
            {{ fileName }}<template v-if="exportedAtText"> · exported {{ exportedAtText }}</template>
            <template v-if="parsedFile.skippedProfiles > 0">
              · {{ parsedFile.skippedProfiles }} damaged entries were skipped
            </template>
          </p>

          <div
            v-for="(profile, profileIndex) in parsedFile.profiles"
            :key="profileIndex"
            class="rounded-md bg-[#FFFFFF11] px-3 py-2 mb-3"
          >
            <v-checkbox
              v-model="profileImports[profileIndex].include"
              :label="profileTitle(profile)"
              density="compact"
              hide-details
              @update:model-value="(include) => onProfileToggled(profileIndex, include)"
            />
            <template v-if="profileImports[profileIndex].include">
              <p class="text-xs opacity-70 pl-10 mb-2">Apply these settings to:</p>
              <div
                v-for="target in profileImports[profileIndex].targets"
                :key="target.id"
                class="pl-10 mb-2 flex items-start gap-x-2"
              >
                <div class="grid gap-2 grow" :class="interfaceStore.isOnPhoneScreen ? 'grid-cols-1' : 'grid-cols-2'">
                  <div>
                    <v-select
                      v-model="target.user"
                      :items="userOptions(profile)"
                      label="User"
                      density="compact"
                      variant="outlined"
                      hide-details
                      theme="dark"
                    />
                    <v-text-field
                      v-if="target.user === newUserOption"
                      v-model="target.newUsername"
                      label="New user name"
                      density="compact"
                      variant="outlined"
                      class="mt-2"
                      :error-messages="newUserError(target)"
                      :hide-details="!newUserError(target)"
                    />
                  </div>
                  <v-select
                    v-model="target.vehicleId"
                    :items="vehicleOptions(profile)"
                    label="Vehicle"
                    density="compact"
                    variant="outlined"
                    hide-details
                    theme="dark"
                  />
                </div>
                <v-btn
                  icon="mdi-close"
                  size="small"
                  variant="text"
                  aria-label="Remove this destination"
                  :disabled="profileImports[profileIndex].targets.length === 1"
                  @click="removeTarget(profileIndex, target.id)"
                />
              </div>
              <p
                v-for="target in resolvedTargetsOf(profileIndex)"
                :key="target.id"
                class="text-xs pl-10"
                :class="target.current === undefined ? 'text-yellow-200' : 'opacity-70'"
              >
                {{ targetStatusText(target) }}
              </p>
              <v-btn
                size="x-small"
                variant="text"
                prepend-icon="mdi-plus"
                class="ml-8 mt-1"
                @click="addTarget(profileIndex)"
              >
                Add destination
              </v-btn>
            </template>
          </div>

          <div v-if="machineSettingsEntries.length > 0" class="rounded-md bg-[#FFFFFF11] px-3 py-2 mb-3">
            <v-checkbox
              v-model="applyMachineSettings"
              label="Also apply this computer's settings from the file"
              density="compact"
              hide-details
              @update:model-value="onMachineSettingsToggled"
            />
            <p class="text-xs opacity-70 pl-10">
              Replaces this computer's connection and update settings, then restarts Cockpit:
            </p>
            <p v-for="[key, value] in machineSettingsEntries" :key="key" class="text-xs font-mono opacity-70 pl-10">
              {{ key }}: {{ value }}
            </p>
          </div>

          <p v-if="duplicateTargetError" class="text-sm text-yellow-200">{{ duplicateTargetError }}</p>
        </template>

        <template v-else>
          <p class="text-sm mb-3">
            For each setting that differs, choose which version to keep. Settings that are the same are left as they
            are.
          </p>
          <SettingsImportReview
            v-for="(target, index) in targetsToReview"
            :key="target.key"
            v-model="choices[target.key]"
            :title="targetTitle(target)"
            :current="target.current"
            :incoming="target.incoming"
            :comparison="target.comparison"
            :expanded="index === 0"
          />
        </template>
      </v-card-text>

      <div class="flex justify-center w-full px-6 pb-2">
        <v-divider class="opacity-10 border-[#fafafa]" />
      </div>

      <v-card-actions class="px-6 pb-4 justify-space-between">
        <v-btn v-if="step === 'review'" variant="text" @click="goBack">Back</v-btn>
        <v-btn v-else variant="text" @click="close">Cancel</v-btn>
        <v-btn
          v-if="parsedFile !== undefined"
          variant="flat"
          class="bg-[#FFFFFF33] text-white"
          :disabled="!canContinue"
          @click="continueImport"
        >
          {{ step === 'targets' && targetsToReview.length > 0 ? 'Review' : 'Import' }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import slugify from 'slugify'
import { computed, defineModel, ref, shallowRef, watch } from 'vue'

import SettingsImportReview from '@/components/configuration/SettingsImportReview.vue'
import { useSnackbar } from '@/composables/snackbar'
import { settingsManager } from '@/libs/settings-management'
import {
  type ParsedSettingsFile,
  type SettingsComparison,
  buildImportedPackage,
  compareSettings,
  hideFallbackEntry,
  listSettingsPairs,
  parseSettingsFile,
  usernameLabel,
  validateUsername,
  vehicleLabel,
} from '@/libs/settings-transfer'
import { reloadCockpitAndWarnUser } from '@/libs/utils-vue'
import { useAppInterfaceStore } from '@/stores/appInterface'
import {
  type LocalSyncedSettings,
  type SettingsPackage,
  type SettingsPackageWrite,
  fallbackUsername,
  fallbackVehicleId,
} from '@/types/settings-management'

type ParsedProfile = ParsedSettingsFile['profiles'][number]

/**
 * One user and vehicle chosen to receive a profile from the file
 */
interface ImportTarget {
  /**
   * Identifies the row in the list
   */
  id: number
  /**
   * The chosen user, or `newUserOption` when a new one is being named
   */
  user: string
  /**
   * The name typed for a new user
   */
  newUsername: string
  /**
   * The chosen vehicle
   */
  vehicleId: string
}

/**
 * Where one profile of the file goes
 */
interface ProfileImport {
  /**
   * Whether the profile is imported at all
   */
  include: boolean
  /**
   * The users and vehicles that receive it
   */
  targets: ImportTarget[]
}

/**
 * An entry of a select field
 */
interface SelectOption {
  /**
   * The text shown to the user
   */
  title: string
  /**
   * The value the entry stands for
   */
  value: string
}

/**
 * A target resolved against the settings this computer has
 */
interface ResolvedTarget {
  /**
   * The row this target comes from
   */
  id: number
  /**
   * Which profile of the file it receives
   */
  profileIndex: number
  /**
   * Identifies the user and vehicle
   */
  key: string
  /**
   * The user that receives the settings
   */
  user: string
  /**
   * The vehicle that receives the settings
   */
  vehicleId: string
  /**
   * The settings the user and vehicle have on this computer, if any
   */
  current: SettingsPackage | undefined
  /**
   * The settings from the file
   */
  incoming: Record<string, unknown>
  /**
   * How the file's settings differ from the current ones
   */
  comparison: SettingsComparison
}

const newUserOption = '\u0000new-user'

const interfaceStore = useAppInterfaceStore()
const { openSnackbar } = useSnackbar()

const showDialog = defineModel<boolean>({ required: true })

const parsedFile = shallowRef<ParsedSettingsFile | undefined>(undefined)
const fileName = ref('')
const exportedAtText = ref('')
const localSettings = shallowRef<LocalSyncedSettings>({})
const vehicleNames = ref<Record<string, string>>({})
const profileImports = ref<ProfileImport[]>([])
const applyMachineSettings = ref(false)
const step = ref<'targets' | 'review'>('targets')
const choices = ref<Record<string, Record<string, boolean>>>({})
let nextTargetId = 0

const localPairs = computed(() => listSettingsPairs(localSettings.value))
const knownVehicleIds = computed(() => [
  ...new Set([...localPairs.value.map((pair) => pair.vehicleId), ...Object.keys(vehicleNames.value)]),
])
const machineSettingsEntries = computed(() => Object.entries(parsedFile.value?.machineSettings ?? {}))

watch(showDialog, (isOpen) => {
  if (!isOpen) return
  logUserAction('Opened the settings import dialog')
  parsedFile.value = undefined
  step.value = 'targets'
})

const pairKey = (user: string, vehicleId: string): string => JSON.stringify([user, vehicleId])

const resolvedUser = (target: ImportTarget): string => {
  return target.user === newUserOption ? slugify(target.newUsername, { lower: true }) : target.user
}

const newUserError = (target: ImportTarget): string => {
  if (target.user !== newUserOption) return ''
  const validation = validateUsername(resolvedUser(target))
  return validation === true ? '' : validation
}

const profileTitle = (profile: ParsedProfile): string => {
  if (profile.user === undefined || profile.vehicleId === undefined) return 'Settings from an older Cockpit export'
  const names = { ...(profile.vehicleName ? { [profile.vehicleId]: profile.vehicleName } : {}), ...vehicleNames.value }
  return `${usernameLabel(profile.user)} on ${vehicleLabel(profile.vehicleId, names)}`
}

const userOptions = (profile: ParsedProfile): SelectOption[] => {
  const localUsers = Object.keys(localSettings.value)
  const listedUsers = interfaceStore.pirateMode ? localUsers : hideFallbackEntry(localUsers, fallbackUsername)
  const users = [...new Set([...listedUsers, ...(profile.user ? [profile.user] : [])])].sort()
  const options = users.map((user) => {
    const suffix = localUsers.includes(user) ? '' : ' (new on this computer)'
    return { title: `${usernameLabel(user)}${suffix}`, value: user }
  })
  return [...options, { title: 'New user…', value: newUserOption }]
}

const vehicleOptions = (profile: ParsedProfile): SelectOption[] => {
  const known = knownVehicleIds.value
  const listedVehicles = interfaceStore.pirateMode ? known : hideFallbackEntry(known, fallbackVehicleId)
  const ids = [...new Set([...listedVehicles, ...(profile.vehicleId ? [profile.vehicleId] : [])])]
  const names = { ...(profile.vehicleId && profile.vehicleName ? { [profile.vehicleId]: profile.vehicleName } : {}) }
  return ids.map((id) => {
    const suffix = knownVehicleIds.value.includes(id) ? '' : ' (not seen on this computer yet)'
    return { title: `${vehicleLabel(id, { ...names, ...vehicleNames.value })}${suffix}`, value: id }
  })
}

const resolveTarget = (profileIndex: number, target: ImportTarget): ResolvedTarget => {
  const incoming = parsedFile.value!.profiles[profileIndex].settings
  const user = resolvedUser(target)
  const current = localSettings.value[user]?.[target.vehicleId]
  const comparison = compareSettings(current, incoming)
  return {
    id: target.id,
    profileIndex,
    key: pairKey(user, target.vehicleId),
    user,
    vehicleId: target.vehicleId,
    current,
    incoming,
    comparison,
  }
}

// Comparing can mean serializing large settings such as views, so it is done once per change of the choices here.
const resolvedTargets = computed<ResolvedTarget[]>(() => {
  if (parsedFile.value === undefined) return []
  return profileImports.value.flatMap((profileImport, index) => {
    if (!profileImport.include) return []
    return profileImport.targets.map((target) => resolveTarget(index, target))
  })
})

const resolvedTargetsOf = (profileIndex: number): ResolvedTarget[] => {
  return resolvedTargets.value.filter((target) => target.profileIndex === profileIndex)
}

const hasReviewableChanges = (target: ResolvedTarget): boolean => {
  return target.current !== undefined && target.comparison.changed.length + target.comparison.added.length > 0
}

const targetsToReview = computed(() => resolvedTargets.value.filter(hasReviewableChanges))

const duplicateTargetError = computed(() => {
  const keys = resolvedTargets.value.map((target) => target.key)
  if (new Set(keys).size === keys.length) return ''
  return 'The same user and vehicle is chosen more than once. Each one can only receive one set of settings.'
})

const canContinue = computed(() => {
  if (duplicateTargetError.value) return false
  const allTargets = profileImports.value.flatMap((profileImport) =>
    profileImport.include ? profileImport.targets : []
  )
  if (allTargets.some((target) => newUserError(target) !== '')) return false
  return resolvedTargets.value.length > 0 || applyMachineSettings.value
})

const targetTitle = (target: ResolvedTarget): string => {
  return `${usernameLabel(target.user)} on ${vehicleLabel(target.vehicleId, vehicleNames.value)}`
}

const targetStatusText = (target: ResolvedTarget): string => {
  const { added, changed, unchanged } = target.comparison
  if (target.current === undefined) {
    return `${targetTitle(target)}: new on this computer, all ${
      added.length
    } settings will be added. If the vehicle already has settings for this user, these replace them when it next connects.`
  }
  if (changed.length + added.length === 0) return `${targetTitle(target)}: already up to date.`
  return `${targetTitle(target)}: ${changed.length} differ, ${added.length} only in the file, ${
    unchanged.length
  } the same. You will review them next.`
}

const defaultTarget = (profile: ParsedProfile): ImportTarget => ({
  id: nextTargetId++,
  user: profile.user ?? settingsManager.currentUsername,
  newUsername: '',
  vehicleId: profile.vehicleId ?? settingsManager.currentVehicleId,
})

const loadFile = async (file: File): Promise<void> => {
  try {
    const parsed = parseSettingsFile(await file.text())
    localSettings.value = settingsManager.getLocalSettings()
    vehicleNames.value = settingsManager.getVehicleNames()
    profileImports.value = parsed.profiles.map((profile) => ({ include: true, targets: [defaultTarget(profile)] }))
    applyMachineSettings.value = false
    fileName.value = file.name
    exportedAtText.value = parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString() : ''
    parsedFile.value = parsed
    logUserAction(`Chose the settings file '${file.name}' to import`)
  } catch (error) {
    openSnackbar({ message: (error as Error).message, variant: 'error', duration: 6000 })
  }
}

const pickFile = (): void => {
  logUserAction('Opened the file picker to import settings')
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'application/json,.json'
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) loadFile(file)
  }
  input.click()
}

const addTarget = (profileIndex: number): void => {
  logUserAction('Added a destination for imported settings')
  profileImports.value[profileIndex].targets.push(defaultTarget(parsedFile.value!.profiles[profileIndex]))
}

const removeTarget = (profileIndex: number, targetId: number): void => {
  logUserAction('Removed a destination for imported settings')
  const profileImport = profileImports.value[profileIndex]
  profileImport.targets = profileImport.targets.filter((target) => target.id !== targetId)
}

const onProfileToggled = (profileIndex: number, include: boolean | null): void => {
  logUserAction(`${include ? 'Included' : 'Excluded'} profile ${profileIndex + 1} of the settings file`)
}

const onMachineSettingsToggled = (apply: boolean | null): void => {
  logUserAction(`${apply ? 'Chose' : 'Declined'} to apply this computer's settings from the file`)
}

const startReview = (): void => {
  const isLegacy = parsedFile.value?.isLegacy ?? false
  choices.value = Object.fromEntries(
    targetsToReview.value.map((target) => {
      const changed = target.comparison.changed.map((key) => [key, true])
      // An old export can be a dump of all of localStorage, so settings it alone has are opt-in.
      const added = target.comparison.added.map((key) => [key, !isLegacy])
      return [target.key, Object.fromEntries([...changed, ...added])]
    })
  )
  step.value = 'review'
}

const keysToApply = (target: ResolvedTarget): string[] => {
  if (target.current === undefined) return Object.keys(target.incoming)
  return Object.entries(choices.value[target.key] ?? {})
    .filter(([, fromFile]) => fromFile)
    .map(([key]) => key)
}

const applyImport = async (): Promise<void> => {
  const now = Date.now()
  // Re-read the stored settings, so changes made while the dialog was open are not overwritten.
  const latestSettings = settingsManager.getLocalSettings()
  const writes: SettingsPackageWrite[] = []
  let appliedCount = 0
  resolvedTargets.value.forEach((target) => {
    const keys = keysToApply(target)
    if (keys.length === 0) return
    const current = latestSettings[target.user]?.[target.vehicleId]
    writes.push({
      userId: target.user,
      vehicleId: target.vehicleId,
      settings: buildImportedPackage(current, target.incoming, keys, now),
    })
    appliedCount += keys.length
  })
  await settingsManager.writeSettingsPackages(writes)

  const machineEntries = applyMachineSettings.value ? machineSettingsEntries.value : []
  machineEntries.forEach(([key, value]) => localStorage.setItem(key, value))

  logUserAction(`Imported ${appliedCount} settings into ${writes.length} users and vehicles`)
  showDialog.value = false
  if (appliedCount === 0 && machineEntries.length === 0) {
    openSnackbar({ message: 'Nothing to change: the chosen settings were already in place.', variant: 'info' })
    return
  }
  const destinations = `${writes.length} ${writes.length === 1 ? 'user and vehicle' : 'users and vehicles'}`
  const message =
    appliedCount > 0 ? `Applied ${appliedCount} settings to ${destinations}.` : "Applied this computer's settings."
  openSnackbar({ message, variant: 'success', duration: 5000 })
  // Machine settings are read once at startup, so they only take effect after a restart.
  if (machineEntries.length > 0) reloadCockpitAndWarnUser()
}

const continueImport = (): void => {
  if (step.value === 'targets' && targetsToReview.value.length > 0) {
    logUserAction('Moved on to review the imported settings')
    startReview()
    return
  }
  applyImport()
}

const goBack = (): void => {
  logUserAction('Went back to choosing where to import settings')
  step.value = 'targets'
}

const close = (): void => {
  showDialog.value = false
  onVisibilityChange(false)
}

const onVisibilityChange = (isOpen: boolean): void => {
  if (!isOpen) logUserAction('Closed the settings import dialog')
}
</script>
