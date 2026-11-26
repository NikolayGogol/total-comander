<template>
  <div v-if="transfers.length > 0" class="bg-transfers-dock">
    <div
      v-for="transfer in transfers"
      :key="transfer.operationId"
      class="bg-transfer-card"
      :class="{
        'is-done': transfer.isDone,
        'is-canceled': transfer.canceled,
      }"
      @click="$emit('maximize', transfer.operationId)"
    >
      <!-- Header Row: Action icon, Destination, Actions -->
      <div class="bg-card-header">
        <div class="bg-card-title-wrap">
          <div class="bg-card-icon-wrap" :class="transfer.type">
            <component :is="transfer.type === 'move' ? Move : Copy" :size="13" />
          </div>
          <div class="bg-card-info">
            <div class="bg-card-title">
              <span class="action-word">{{ transfer.type === 'move' ? 'Переміщення' : 'Копіювання' }}</span>
              <span class="dest-arrow">→</span>
              <span class="dest-name" :title="transfer.targetDir">{{ getDestFolderName(transfer.targetDir) }}</span>
            </div>
            <div class="bg-card-file" :title="transfer.data.currentFile">
              {{ transfer.data.currentFile || 'Підготовка списку файлів...' }}
            </div>
          </div>
        </div>

        <div class="bg-card-actions" @click.stop>
          <button
            type="button"
            class="btn-bg-action"
            title="Розгорнути вікно деталей"
            @click.stop="$emit('maximize', transfer.operationId)"
          >
            <Maximize2 :size="12" />
          </button>
          <button
            v-if="!transfer.isDone && !transfer.canceled"
            type="button"
            class="btn-bg-action btn-bg-cancel"
            title="Скасувати операцію"
            @click.stop="$emit('cancel', transfer.operationId)"
          >
            <X :size="12" />
          </button>
          <button
            v-else
            type="button"
            class="btn-bg-action btn-bg-close"
            title="Закрити"
            @click.stop="$emit('close', transfer.operationId)"
          >
            <X :size="12" />
          </button>
        </div>
      </div>

      <!-- Mini Progress Track -->
      <div class="bg-progress-section">
        <div class="bg-progress-track">
          <div
            :ref="(el) => setProgressTrackRef(transfer.operationId, el as HTMLElement)"
            class="bg-progress-fill"
          ></div>
        </div>
      </div>

      <!-- Metrics Row: Speed, ETA / Status, Items & Percent -->
      <div class="bg-card-meta">
        <div class="bg-meta-left">
          <span v-if="!transfer.isDone && !transfer.canceled" class="bg-speed">
            <Zap :size="11" class="speed-icon" />
            {{ formatSpeed(transfer.data.speedBytesPerSec) }}
          </span>
          <span v-if="!transfer.isDone && !transfer.canceled && transfer.data.etaSeconds > 0" class="bg-eta">
            <Clock :size="11" class="eta-icon" />
            {{ formatDuration(transfer.data.etaSeconds) }}
          </span>
          <span v-else-if="transfer.isDone" class="bg-done-label"> <CheckCircle2 :size="11" /> Завершено </span>
          <span v-else-if="transfer.canceled" class="bg-canceled-label"> Скасовано </span>
        </div>
        <div class="bg-meta-right">
          <span class="bg-counter">{{ transfer.data.itemsDone }} / {{ transfer.data.totalItems }}</span>
          <span class="bg-percent">{{ transfer.data.percent }}%</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { watch } from 'vue'
import type { ActiveTransfer } from '@/types'
import { formatBytes, formatDuration } from '@/utils/formatters'
import { Copy, Move, Maximize2, X, Zap, Clock, CheckCircle2 } from 'lucide-vue-next'

const props = defineProps<{
  transfers: ActiveTransfer[]
}>()

defineEmits<{
  (e: 'maximize', opId: string): void
  (e: 'cancel', opId: string): void
  (e: 'close', opId: string): void
}>()

const progressTrackEls = new Map<string, HTMLElement>()

function setProgressTrackRef(opId: string, el: HTMLElement | null) {
  if (el) {
    progressTrackEls.set(opId, el)
    const t = props.transfers.find((item) => item.operationId === opId)
    if (t) {
      const safePct = Math.max(0, Math.min(100, t.data.percent || 0))
      el.style.setProperty('--bg-progress-width', `${safePct}%`)
    }
  } else {
    progressTrackEls.delete(opId)
  }
}

watch(
  () => props.transfers.map((t) => ({ id: t.operationId, pct: t.data.percent })),
  (list) => {
    for (const item of list) {
      const el = progressTrackEls.get(item.id)
      if (el) {
        const safePct = Math.max(0, Math.min(100, item.pct || 0))
        el.style.setProperty('--bg-progress-width', `${safePct}%`)
      }
    }
  },
  { deep: true }
)

function formatSpeed(speed: number): string {
  if (!speed || speed <= 0) return '0 B/с'
  return `${formatBytes(speed)}/с`
}

function getDestFolderName(pathStr: string): string {
  if (!pathStr) return '...'
  const clean = pathStr.replace(/[/\\]+$/, '')
  const parts = clean.split(/[/\\]/)
  return parts[parts.length - 1] || pathStr
}
</script>
