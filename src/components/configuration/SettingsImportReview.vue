<template>
  <ExpansiblePanel compact no-top-divider :is-expanded="expanded">
    <template #title>{{ title }}</template>
    <template #subtitle>{{ summary }}</template>
    <template #content>
      <div class="flex flex-wrap justify-end gap-2 mb-2">
        <v-btn size="x-small" variant="flat" class="bg-[#FFFFFF22]" @click="chooseAll(false)">
          Keep all from this computer
        </v-btn>
        <v-btn size="x-small" variant="flat" class="bg-[#FFFFFF22]" @click="chooseAll(true)">Use all from file</v-btn>
      </div>

      <div v-for="key in comparison.changed" :key="key" class="rounded-md bg-[#FFFFFF11] px-3 py-2 mb-2">
        <div class="flex items-center justify-between gap-x-3">
          <div class="min-w-0">
            <p class="text-sm font-semibold break-all">{{ key }}</p>
            <p v-if="isShortChange(key)" class="text-xs font-mono opacity-80 break-all">
              {{ shortValue(current?.[key]?.value) }} → {{ shortValue(incoming[key]) }}
            </p>
            <v-btn
              v-else
              size="x-small"
              variant="text"
              class="-ml-2"
              :append-icon="expandedDiffs.includes(key) ? 'mdi-chevron-up' : 'mdi-chevron-down'"
              @click="toggleDiff(key)"
            >
              {{ expandedDiffs.includes(key) ? 'Hide differences' : 'Show differences' }}
            </v-btn>
          </div>
          <v-btn-toggle v-model="choices[key]" mandatory density="compact" variant="outlined" divided class="shrink-0">
            <v-btn :value="false" size="x-small">This computer</v-btn>
            <v-btn :value="true" size="x-small">From file</v-btn>
          </v-btn-toggle>
        </div>
        <div
          v-if="expandedDiffs.includes(key)"
          class="mt-2 max-h-[300px] overflow-auto rounded bg-[#00000033] p-2 font-mono text-xs leading-5"
        >
          <div
            v-for="(line, index) in diffOf(key)"
            :key="index"
            class="whitespace-pre"
            :class="diffLineClasses[line.kind]"
            v-text="diffLinePrefixes[line.kind] + line.text"
          />
        </div>
      </div>

      <template v-if="comparison.added.length > 0">
        <p class="text-sm font-semibold mt-3 mb-1">Only in the file</p>
        <div class="rounded-md bg-[#FFFFFF11] px-3 py-1">
          <v-checkbox
            v-for="key in comparison.added"
            :key="key"
            v-model="choices[key]"
            :label="key"
            density="compact"
            hide-details
          />
        </div>
      </template>
    </template>
  </ExpansiblePanel>
</template>

<script setup lang="ts">
import { computed, defineModel, ref } from 'vue'

import ExpansiblePanel from '@/components/ExpansiblePanel.vue'
import { type SettingDiffLine, type SettingsComparison, settingValueDiff } from '@/libs/settings-transfer'
import type { SettingsPackage } from '@/types/settings-management'

const props = defineProps<{
  /**
   * The user and vehicle being reviewed, as shown to people
   */
  title: string
  /**
   * The settings the user and vehicle have on this computer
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
  /**
   * Whether the panel starts expanded
   */
  expanded?: boolean
}>()

// Whether each changed or added setting is taken from the file, keyed by setting name.
const choices = defineModel<Record<string, boolean>>({ required: true })

const expandedDiffs = ref<string[]>([])
// Values such as views and missions can be large, so each diff is only built when it is first shown.
const diffCache = new Map<string, SettingDiffLine[]>()

const diffLinePrefixes: Record<SettingDiffLine['kind'], string> = {
  removed: '- ',
  added: '+ ',
  same: '  ',
  skipped: '',
}
const diffLineClasses: Record<SettingDiffLine['kind'], string> = {
  removed: 'bg-[#ef444433] text-red-200',
  added: 'bg-[#22c55e33] text-green-200',
  same: 'opacity-70',
  skipped: 'opacity-50 text-center',
}

const summary = computed(() => {
  const fromFile = Object.values(choices.value).filter(Boolean).length
  const unchanged = props.comparison.unchanged.length
  return `${fromFile} of ${Object.keys(choices.value).length} taken from the file · ${unchanged} already the same`
})

const isPrimitive = (value: unknown): boolean => value === null || typeof value !== 'object'

const shortValue = (value: unknown): string => JSON.stringify(value) ?? 'nothing'

const isShortChange = (key: string): boolean => {
  const values = [props.current?.[key]?.value, props.incoming[key]]
  return values.every((value) => isPrimitive(value) && shortValue(value).length <= 40)
}

const diffOf = (key: string): SettingDiffLine[] => {
  if (!diffCache.has(key)) diffCache.set(key, settingValueDiff(props.current?.[key]?.value, props.incoming[key]))
  return diffCache.get(key)!
}

const toggleDiff = (key: string): void => {
  const isExpanded = expandedDiffs.value.includes(key)
  expandedDiffs.value = isExpanded
    ? expandedDiffs.value.filter((other) => other !== key)
    : [...expandedDiffs.value, key]
}

const chooseAll = (fromFile: boolean): void => {
  logUserAction(
    `Chose to ${fromFile ? 'use all settings from the file' : 'keep all current settings'} for ${props.title}`
  )
  choices.value = Object.fromEntries(Object.keys(choices.value).map((key) => [key, fromFile]))
}
</script>
