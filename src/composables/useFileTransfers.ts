import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import type { ActiveTransfer, TransferProgressData } from '@/types'

export function useFileTransfers(options: {
  refreshAllPanes: () => Promise<void>
  showToast: (message: string, type?: 'success' | 'error' | 'shortcut') => void
}) {
  const { refreshAllPanes, showToast } = options

  const activeTransfers = reactive<ActiveTransfer[]>([])
  const focusedTransferId = ref<string | null>(null)

  let unsubscribeTransferProgress: (() => void) | null = null

  onMounted(() => {
    if (window.electronAPI && typeof window.electronAPI.onTransferProgress === 'function') {
      unsubscribeTransferProgress = window.electronAPI.onTransferProgress((data: TransferProgressData) => {
        const transfer = activeTransfers.find((t) => t.operationId === data.operationId)
        if (transfer) {
          Object.assign(transfer.data, data)
          if (data.isDone) {
            transfer.isDone = true
          }
          if (data.canceled) {
            transfer.canceled = true
          }
        }
      })
    }
  })

  onUnmounted(() => {
    if (unsubscribeTransferProgress) {
      unsubscribeTransferProgress()
      unsubscribeTransferProgress = null
    }
  })

  // The transfer currently displayed in the full modal dialog (if any is foreground/unminimized)
  const focusedTransfer = computed(() => {
    if (focusedTransferId.value) {
      const match = activeTransfers.find((t) => t.operationId === focusedTransferId.value && !t.minimized)
      if (match) return match
    }
    // Fallback: any unminimized running transfer
    return activeTransfers.find((t) => !t.minimized) || null
  })

  // List of active transfers running in the background (minimized)
  const minimizedTransfers = computed(() => {
    return activeTransfers.filter((t) => t.minimized)
  })

  // Start a new transfer (copies or moves in background, opens modal initially)
  async function runTransferWithProgress(
    type: 'copy' | 'move',
    sources: string[],
    destinationDir: string
  ): Promise<{ success: boolean; canceled?: boolean; error?: string }> {
    const opId = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

    const transferItem: ActiveTransfer = reactive({
      operationId: opId,
      type,
      sources,
      destinationDir,
      targetDir: destinationDir,
      data: {
        operationId: opId,
        type,
        currentFile: 'Підготовка...',
        currentDir: destinationDir,
        itemsDone: 0,
        totalItems: sources.length,
        bytesTransferred: 0,
        totalBytes: 0,
        bytesRemaining: 0,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        elapsedSeconds: 0,
        percent: 0,
        isDone: false,
        canceled: false,
      },
      minimized: false, // Initially open in foreground
      isDone: false,
      canceled: false,
      startTime: Date.now(),
    })

    activeTransfers.push(transferItem)
    focusedTransferId.value = opId

    const startTime = Date.now()

    try {
      const res =
        type === 'copy'
          ? await window.electronAPI.copyPaths(sources, destinationDir, opId)
          : await window.electronAPI.movePaths(sources, destinationDir, opId)

      const elapsed = Date.now() - startTime

      if (res.canceled) {
        transferItem.canceled = true
        transferItem.data.canceled = true
        showToast('Операцію скасовано користувачем', 'error')
        scheduleRemoveTransfer(opId, 1200)
        refreshAllPanes()
        return res
      }

      if (res.success) {
        transferItem.isDone = true
        transferItem.data.isDone = true
        transferItem.data.percent = 100

        const actionText = type === 'copy' ? 'Скопійовано' : 'Переміщено'
        const targetName = destinationDir.split(/[/\\]/).filter(Boolean).pop() || destinationDir

        // If it was minimized in the background, notify user via Toast!
        if (transferItem.minimized) {
          const itemsWord = sources.length === 1 ? 'елемент' : sources.length < 5 ? 'елементи' : 'елементів'
          showToast(`${actionText} ${sources.length} ${itemsWord} у "${targetName}"`, 'success')
        }

        refreshAllPanes()

        // Auto-close/remove after delay
        const delay = transferItem.minimized ? 3500 : elapsed < 400 ? 150 : 400
        scheduleRemoveTransfer(opId, delay)
      } else {
        transferItem.data.error = res.error
        showToast(res.error || `Помилка ${type === 'copy' ? 'копіювання' : 'переміщення'}`, 'error')
        scheduleRemoveTransfer(opId, 2500)
      }

      return res
    } catch (err: any) {
      transferItem.data.error = err.message
      showToast(`Помилка: ${err.message}`, 'error')
      scheduleRemoveTransfer(opId, 2500)
      return { success: false, error: err.message }
    }
  }

  function scheduleRemoveTransfer(operationId: string, delayMs: number) {
    setTimeout(() => {
      const idx = activeTransfers.findIndex((t) => t.operationId === operationId)
      if (idx !== -1) {
        activeTransfers.splice(idx, 1)
        if (focusedTransferId.value === operationId) {
          focusedTransferId.value = null
        }
      }
    }, delayMs)
  }

  function minimizeTransfer(operationId: string) {
    const transfer = activeTransfers.find((t) => t.operationId === operationId)
    if (transfer) {
      transfer.minimized = true
      if (focusedTransferId.value === operationId) {
        focusedTransferId.value = null
      }
    }
  }

  function maximizeTransfer(operationId: string) {
    const transfer = activeTransfers.find((t) => t.operationId === operationId)
    if (transfer) {
      transfer.minimized = false
      focusedTransferId.value = operationId
    }
  }

  async function cancelTransfer(operationId: string) {
    const transfer = activeTransfers.find((t) => t.operationId === operationId)
    if (transfer) {
      transfer.canceled = true
      transfer.data.canceled = true
    }
    if (window.electronAPI && typeof window.electronAPI.cancelTransfer === 'function') {
      await window.electronAPI.cancelTransfer(operationId)
    }
    showToast('Операцію скасовано', 'error')
    scheduleRemoveTransfer(operationId, 1000)
  }

  function closeTransfer(operationId: string) {
    const idx = activeTransfers.findIndex((t) => t.operationId === operationId)
    if (idx !== -1) {
      activeTransfers.splice(idx, 1)
      if (focusedTransferId.value === operationId) {
        focusedTransferId.value = null
      }
    }
  }

  function selectFocusedTransfer(operationId: string) {
    const transfer = activeTransfers.find((t) => t.operationId === operationId)
    if (transfer) {
      transfer.minimized = false
      focusedTransferId.value = operationId
    }
  }

  return {
    activeTransfers,
    focusedTransfer,
    minimizedTransfers,
    runTransferWithProgress,
    minimizeTransfer,
    maximizeTransfer,
    cancelTransfer,
    closeTransfer,
    selectFocusedTransfer,
  }
}
