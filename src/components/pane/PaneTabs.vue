<template>
  <div class="pane-tabs-bar" @dblclick.self="$emit('new-tab')">
    <div
      v-for="tab in tabs"
      :key="tab.id"
      class="pane-tab"
      :class="{ 'is-active': tab.id === activeTabId }"
      :title="'Вкладка: ' + tab.title + ' (' + tab.path + ')'"
      @click.stop="$emit('switch-tab', tab.id)"
      @click.middle.stop="tabs.length > 1 && $emit('close-tab', tab.id)"
      @contextmenu.prevent.stop="openTabContextMenu($event, tab)"
    >
      <Folder :size="12" class="tab-icon" :title="'Папка: ' + tab.title" />
      <span class="tab-title">{{ tab.title }}</span>
      <span
        v-if="tabs.length > 1"
        class="tab-close"
        title="Закрити вкладку (Ctrl+W)"
        @click.stop="$emit('close-tab', tab.id)"
      >
        <X :size="10" title="Закрити вкладку" />
      </span>
    </div>

    <button class="tab-add-btn" title="Відкрити нову вкладку (Ctrl+T)" @click.stop="$emit('new-tab')">
      <Plus :size="13" title="Нова вкладка (Ctrl+T)" />
    </button>

    <!-- Tab Context Menu -->
    <div
      v-if="tabContextMenu.visible"
      class="context-menu-backdrop"
      @click="closeTabContextMenu"
      @contextmenu.prevent="closeTabContextMenu"
    >
      <div ref="menuRef" class="context-menu" @click.stop>
        <div v-if="tabContextMenu.tab" class="context-menu-header">Вкладка: {{ tabContextMenu.tab.title }}</div>

        <button class="context-menu-item" @click="handleTabAction('new')">
          <Plus :size="14" class="item-icon" />
          <span class="item-label">Нова вкладка</span>
          <span class="item-shortcut">Ctrl+T</span>
        </button>

        <button class="context-menu-item" @click="handleTabAction('duplicate')">
          <Copy :size="14" class="item-icon" />
          <span class="item-label">Дублювати вкладку</span>
        </button>

        <div class="context-menu-separator"></div>

        <button class="context-menu-item" :disabled="tabs.length <= 1" @click="handleTabAction('close')">
          <X :size="14" class="item-icon" />
          <span class="item-label">Закрити вкладку</span>
          <span class="item-shortcut">Ctrl+W</span>
        </button>

        <button class="context-menu-item" :disabled="tabs.length <= 1" @click="handleTabAction('close-others')">
          <XCircle :size="14" class="item-icon" />
          <span class="item-label">Закрити інші вкладки</span>
        </button>

        <button v-if="hasTabsToRight" class="context-menu-item" @click="handleTabAction('close-right')">
          <ArrowRight :size="14" class="item-icon" />
          <span class="item-label">Закрити вкладки праворуч</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick } from 'vue'
import type { TabItem } from '@/types'
import { Folder, Plus, X, Copy, XCircle, ArrowRight } from 'lucide-vue-next'

const props = defineProps<{
  tabs: TabItem[]
  activeTabId: string
}>()

const emit = defineEmits<{
  (e: 'switch-tab', tabId: string): void
  (e: 'close-tab', tabId: string): void
  (e: 'new-tab'): void
  (e: 'duplicate-tab', tabId: string): void
  (e: 'close-other-tabs', tabId: string): void
  (e: 'close-tabs-to-right', tabId: string): void
}>()

const menuRef = ref<HTMLElement | null>(null)
const tabContextMenu = reactive<{
  visible: boolean
  x: number
  y: number
  tab: TabItem | null
}>({
  visible: false,
  x: 0,
  y: 0,
  tab: null,
})

const hasTabsToRight = computed(() => {
  if (!tabContextMenu.tab) return false
  const idx = props.tabs.findIndex((t) => t.id === tabContextMenu.tab?.id)
  return idx !== -1 && idx < props.tabs.length - 1
})

function openTabContextMenu(e: MouseEvent, tab: TabItem) {
  tabContextMenu.tab = tab
  tabContextMenu.x = e.clientX
  tabContextMenu.y = e.clientY
  tabContextMenu.visible = true
}

function closeTabContextMenu() {
  tabContextMenu.visible = false
  tabContextMenu.tab = null
}

function handleTabAction(action: 'new' | 'duplicate' | 'close' | 'close-others' | 'close-right') {
  const tab = tabContextMenu.tab
  closeTabContextMenu()
  if (!tab) return

  switch (action) {
    case 'new':
      emit('new-tab')
      break
    case 'duplicate':
      emit('duplicate-tab', tab.id)
      break
    case 'close':
      emit('close-tab', tab.id)
      break
    case 'close-others':
      emit('close-other-tabs', tab.id)
      break
    case 'close-right':
      emit('close-tabs-to-right', tab.id)
      break
  }
}

watch(
  () => tabContextMenu.visible,
  (val) => {
    if (val) {
      nextTick(() => {
        if (!menuRef.value) return
        const menuWidth = menuRef.value.offsetWidth || 200
        const menuHeight = menuRef.value.offsetHeight || 180
        const clampedX = Math.max(8, Math.min(tabContextMenu.x, window.innerWidth - menuWidth - 8))
        const clampedY = Math.max(8, Math.min(tabContextMenu.y, window.innerHeight - menuHeight - 8))
        menuRef.value.style.setProperty('--pos-x', `${clampedX}px`)
        menuRef.value.style.setProperty('--pos-y', `${clampedY}px`)
      })
    }
  }
)
</script>
