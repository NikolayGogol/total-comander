<template>
  <div class="modal-overlay" @click.self="$emit('cancel')">
    <div class="modal-card op-card">
      <div class="modal-header">
        <div class="modal-title">
          <component :is="modalIcon" :size="16" :class="modalIconClass" :title="modalTitle" />
          <span>{{ modalTitle }}</span>
        </div>
        <button class="modal-close-btn" title="Cancel (Esc)" @click="$emit('cancel')">
          <X :size="15" title="Close" />
        </button>
      </div>

      <div class="modal-body">
        <!-- New Folder (F7) -->
        <div v-if="opType === 'mkdir'">
          <label class="op-label"
            >Створити папку в: <code>{{ targetDir }}</code></label
          >
          <input
            ref="inputRef"
            v-model="inputText"
            type="text"
            class="form-input"
            placeholder="Назва нової папки"
            @keydown.enter="submit"
          />
        </div>

        <!-- New File -->
        <div v-else-if="opType === 'newfile'">
          <label class="op-label"
            >Створити новий файл у: <code>{{ targetDir }}</code></label
          >
          <input
            ref="inputRef"
            v-model="inputText"
            type="text"
            class="form-input"
            placeholder="наприклад, notes.txt або script.bat"
            @keydown.enter="submit"
          />
        </div>

        <!-- Rename (F2) -->
        <div v-else-if="opType === 'rename'">
          <label class="op-label"
            >Перейменувати: <code>{{ sourceItems[0] }}</code></label
          >
          <input
            ref="inputRef"
            v-model="inputText"
            type="text"
            class="form-input"
            placeholder="Нова назва"
            @keydown.enter="submit"
          />
        </div>

        <!-- Copy (F5) -->
        <div v-else-if="opType === 'copy'">
          <label class="op-label">Копіювати {{ sourceItems.length }} елемент(ів) у цільову папку:</label>
          <input
            ref="inputRef"
            v-model="inputText"
            type="text"
            class="form-input"
            placeholder="Цільова папка"
            @keydown.enter="submit"
          />
          <div class="items-preview-list">
            <div v-for="item in sourceItems.slice(0, 5)" :key="item" class="item-preview">
              {{ item }}
            </div>
            <div v-if="sourceItems.length > 5" class="item-preview-more">
              + {{ sourceItems.length - 5 }} more item(s)
            </div>
          </div>
        </div>

        <!-- Move (F6) -->
        <div v-else-if="opType === 'move'">
          <label class="op-label">Перемістити {{ sourceItems.length }} елемент(ів) у цільову папку:</label>
          <input
            ref="inputRef"
            v-model="inputText"
            type="text"
            class="form-input"
            placeholder="Цільова папка"
            @keydown.enter="submit"
          />
          <div class="items-preview-list">
            <div v-for="item in sourceItems.slice(0, 5)" :key="item" class="item-preview">
              {{ item }}
            </div>
            <div v-if="sourceItems.length > 5" class="item-preview-more">
              + {{ sourceItems.length - 5 }} more item(s)
            </div>
          </div>
        </div>

        <!-- Delete (F8 / Shift+Delete) -->
        <div v-else-if="opType === 'delete'">
          <p class="delete-warning">
            <span v-if="targetDir === 'PERMANENT'">
              УВАГА! Ви дійсно бажаєте <strong>БЕЗПОВОРОТНО ВИДАЛИТИ {{ sourceItems.length }} елемент(ів)</strong> без
              можливості відновлення з Кошика?
            </span>
            <span v-else>
              Ви впевнені, що хочете перемістити <strong>{{ sourceItems.length }} елемент(ів)</strong> у Кошик Windows?
            </span>
          </p>
          <div class="items-preview-list">
            <div v-for="item in sourceItems.slice(0, 6)" :key="item" class="item-preview">
              {{ item }}
            </div>
            <div v-if="sourceItems.length > 6" class="item-preview-more">
              + {{ sourceItems.length - 6 }} more item(s)
            </div>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn-secondary" @click="$emit('cancel')">Скасувати (Esc)</button>
        <button
          v-if="opType === 'delete'"
          ref="confirmBtnRef"
          :class="targetDir === 'PERMANENT' ? 'btn-danger' : 'btn-primary'"
          :disabled="isProcessing"
          @click="submit"
        >
          {{
            isProcessing
              ? 'Видалення...'
              : targetDir === 'PERMANENT'
                ? 'Безповоротно видалити (Shift+Del)'
                : 'Перемістити у Кошик (Enter)'
          }}
        </button>
        <button
          v-else
          ref="confirmBtnRef"
          class="btn-primary"
          :disabled="isProcessing || (opType !== 'delete' && !inputText.trim())"
          @click="submit"
        >
          {{ isProcessing ? 'Обробка...' : 'Підтвердити (Enter)' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { FolderPlus, FilePlus, Copy, Move, Trash2, Edit3, X } from 'lucide-vue-next'

const props = defineProps<{
  opType: 'copy' | 'move' | 'mkdir' | 'newfile' | 'delete' | 'rename'
  sourceItems: string[]
  targetDir: string
}>()

const emit = defineEmits<{
  (e: 'confirm', payload: { opType: string; target: string }): void
  (e: 'cancel'): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const confirmBtnRef = ref<HTMLButtonElement | null>(null)
const inputText = ref('')
const isProcessing = ref(false)

const TITLE_MAP: Record<string, string> = {
  mkdir: 'Створити папку (F7)',
  newfile: 'Створити файл (Shift+F4)',
  copy: 'Копіювати файли (F5)',
  move: 'Перемістити / Перейменувати (F6)',
  rename: 'Перейменувати (F2)',
}

const modalTitle = computed(() => {
  if (props.opType === 'delete') {
    return props.targetDir === 'PERMANENT' ? 'Безповоротне видалення (Shift+Del)' : 'Видалення у Кошик (F8 / Delete)'
  }
  return TITLE_MAP[props.opType] || 'Операція'
})

const ICON_MAP: Record<string, any> = {
  mkdir: FolderPlus,
  newfile: FilePlus,
  copy: Copy,
  move: Move,
  delete: Trash2,
  rename: Edit3,
}

const modalIcon = computed(() => ICON_MAP[props.opType] || FolderPlus)

const CLASS_MAP: Record<string, string> = {
  mkdir: 'icon-emerald',
  newfile: 'icon-cyan',
  copy: 'icon-blue',
  move: 'icon-amber',
  delete: 'icon-rose',
  rename: 'icon-cyan',
}

const modalIconClass = computed(() => CLASS_MAP[props.opType] || 'icon-blue')

function submit() {
  if (isProcessing.value) return
  if (props.opType !== 'delete' && !inputText.value.trim()) return
  isProcessing.value = true
  emit('confirm', {
    opType: props.opType,
    target: inputText.value.trim(),
  })
}

function handleModalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    submit()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    emit('cancel')
  }
}

onMounted(() => {
  if (props.opType === 'mkdir') {
    inputText.value = 'Нова папка'
  } else if (props.opType === 'newfile') {
    inputText.value = 'новий_файл.txt'
  } else if (props.opType === 'copy' || props.opType === 'move') {
    inputText.value = props.targetDir
  } else if (props.opType === 'rename' && props.sourceItems[0]) {
    inputText.value = props.sourceItems[0].split(/[/\\]/).filter(Boolean).pop() || ''
  }

  nextTick(() => {
    if (props.opType === 'delete') {
      confirmBtnRef.value?.focus()
    } else {
      inputRef.value?.focus()
      inputRef.value?.select()
    }
  })

  window.addEventListener('keydown', handleModalKeyDown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleModalKeyDown)
})
</script>
