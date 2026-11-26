import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue'
import type { PaneState, FileItem, SortField } from '@/types'
import { loadSavedSession, saveSessionToStorage, createPaneStateFromSaved } from '@/composables/paneSession'

export function usePanes(options: {
  showToast: (message: string, type?: 'success' | 'error' | 'shortcut') => void
  showShortcutToast: (shortcut: string, message: string) => void
}) {
  const { showToast, showShortcutToast } = options

  const savedSession = loadSavedSession()
  const hasSavedSession = !!savedSession
  const activePaneId = ref<'left' | 'right'>(savedSession?.activePaneId || 'left')
  const showHidden = ref(false)

  const leftPane = reactive<PaneState>(createPaneStateFromSaved(savedSession?.left, 'C:\\'))
  const rightPane = reactive<PaneState>(createPaneStateFromSaved(savedSession?.right, 'C:\\'))

  function saveTabsSession() {
    saveSessionToStorage({
      activePaneId: activePaneId.value,
      left: {
        currentPath: leftPane.currentPath,
        activeTabId: leftPane.activeTabId,
        sortField: leftPane.sortField,
        sortOrder: leftPane.sortOrder,
        tabs: leftPane.tabs.map((t) => ({
          id: t.id,
          title: t.title,
          path: t.path,
          history: t.history.slice(-20),
          historyIndex: t.historyIndex,
        })),
      },
      right: {
        currentPath: rightPane.currentPath,
        activeTabId: rightPane.activeTabId,
        sortField: rightPane.sortField,
        sortOrder: rightPane.sortOrder,
        tabs: rightPane.tabs.map((t) => ({
          id: t.id,
          title: t.title,
          path: t.path,
          history: t.history.slice(-20),
          historyIndex: t.historyIndex,
        })),
      },
    })
  }

  watch(activePaneId, () => {
    saveTabsSession()
  })

  const activePaneState = computed(() => (activePaneId.value === 'left' ? leftPane : rightPane))
  const inactivePaneState = computed(() => (activePaneId.value === 'left' ? rightPane : leftPane))

  const hasActiveCursorItem = computed(() => {
    const p = activePaneState.value
    return p.cursorIndex >= 0 && p.cursorIndex < p.items.length
  })

  function getActiveCursorItem(): FileItem | null {
    const p = activePaneState.value
    if (p.cursorIndex >= 0 && p.cursorIndex < p.items.length) {
      return p.items[p.cursorIndex]
    }
    return null
  }

  function getSelectedOrCursorPaths(): string[] {
    const p = activePaneState.value
    if (p.selectedPaths.size > 0) {
      return Array.from(p.selectedPaths)
    }
    const item = getActiveCursorItem()
    return item ? [item.path] : []
  }

  function sortItems(items: FileItem[], field: SortField, order: 'asc' | 'desc') {
    items.sort((a, b) => {
      if (a.isDirectory && !b.isDirectory) return -1
      if (!a.isDirectory && b.isDirectory) return 1

      let compare = 0
      if (field === 'name') {
        compare = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      } else if (field === 'ext') {
        compare = a.extension.localeCompare(b.extension)
      } else if (field === 'size') {
        compare = a.size - b.size
      } else if (field === 'mtime') {
        compare = a.mtime - b.mtime
      }

      return order === 'asc' ? compare : -compare
    })
  }

  async function loadDirectory(pane: PaneState, dirPath: string, options?: { silent?: boolean }): Promise<void> {
    const silent = !!options?.silent
    if (!silent) {
      pane.loading = true
    }
    pane.error = null

    const prevCursorItem =
      pane.cursorIndex >= 0 && pane.cursorIndex < pane.items.length ? pane.items[pane.cursorIndex].path : null
    const prevSelected = new Set(pane.selectedPaths)

    try {
      const res = await window.electronAPI.readDir(dirPath, showHidden.value)
      if (res.success && res.data) {
        pane.currentPath = dirPath
        const currentTab = pane.tabs.find((t) => t.id === pane.activeTabId)
        if (currentTab) {
          currentTab.path = dirPath
          currentTab.title = dirPath.split(/[/\\]/).filter(Boolean).pop() || dirPath
        }

        sortItems(res.data, pane.sortField, pane.sortOrder)
        pane.items = res.data

        if (silent) {
          // Restore selected items that still exist
          pane.selectedPaths = new Set(
            Array.from(prevSelected).filter((p) => res.data!.some((item) => item.path === p))
          )
          // Restore cursor on same file if it exists, or clamp safely
          if (prevCursorItem) {
            const foundIdx = res.data.findIndex((item) => item.path === prevCursorItem)
            if (foundIdx !== -1) {
              pane.cursorIndex = foundIdx
            } else {
              pane.cursorIndex = Math.min(Math.max(0, pane.cursorIndex), pane.items.length - 1)
            }
          } else {
            pane.cursorIndex = pane.items.length > 0 ? 0 : -1
          }
        } else {
          pane.selectedPaths.clear()
          pane.cursorIndex = pane.items.length > 0 ? 0 : -1
        }

        try {
          const spaceRes = await window.electronAPI.getDiskSpace(dirPath)
          if (spaceRes.success && spaceRes.free !== undefined && spaceRes.total !== undefined) {
            pane.freeSpace = spaceRes.free
            pane.totalSpace = spaceRes.total
          }
        } catch {
          // Non-blocking
        }

        saveTabsSession()
      } else {
        if (!silent) {
          pane.error = res.error || 'Failed to read directory'
          showToast(res.error || 'Failed to open directory', 'error')
        }
      }
    } catch (err: any) {
      if (!silent) {
        pane.error = err.message
        showToast(err.message, 'error')
      }
    } finally {
      if (!silent) {
        pane.loading = false
      }
      syncWatchedDirectories()
    }
  }

  function setSort(paneKey: 'left' | 'right', field: SortField) {
    const p = paneKey === 'left' ? leftPane : rightPane
    if (p.sortField === field) {
      p.sortOrder = p.sortOrder === 'asc' ? 'desc' : 'asc'
    } else {
      p.sortField = field
      p.sortOrder = 'asc'
    }
    sortItems(p.items, p.sortField, p.sortOrder)
    saveTabsSession()
  }

  async function navigatePane(paneKey: 'left' | 'right', targetPath: string): Promise<void> {
    const p = paneKey === 'left' ? leftPane : rightPane
    const tab = p.tabs.find((t) => t.id === p.activeTabId)
    if (tab) {
      if (tab.history[tab.historyIndex] !== targetPath) {
        tab.history = tab.history.slice(0, tab.historyIndex + 1)
        tab.history.push(targetPath)
        tab.historyIndex = tab.history.length - 1
      }
    }
    await loadDirectory(p, targetPath)
  }

  function goUp(paneKey: 'left' | 'right') {
    const p = paneKey === 'left' ? leftPane : rightPane
    const current = p.currentPath.trim()
    if (!current || /^[a-zA-Z]:\\?$/.test(current) || current === '/' || current === '\\') return
    const driveMatch = current.match(/^([a-zA-Z]:)[/\\]?(.*)$/)
    if (driveMatch) {
      const drive = driveMatch[1].toUpperCase()
      const subParts = driveMatch[2].split(/[/\\]/).filter(Boolean)
      subParts.pop()
      const parentPath = subParts.length === 0 ? `${drive}\\` : `${drive}\\${subParts.join('\\')}`
      navigatePane(paneKey, parentPath)
      return
    }
    const parts = current.split(/[/\\]/).filter(Boolean)
    parts.pop()
    const parentPath = parts.length === 0 ? '\\' : '\\' + parts.join('\\')
    navigatePane(paneKey, parentPath)
  }

  function canGoBack(paneKey: 'left' | 'right'): boolean {
    const p = paneKey === 'left' ? leftPane : rightPane
    const tab = p.tabs.find((t) => t.id === p.activeTabId)
    return !!tab && tab.historyIndex > 0
  }

  function canGoForward(paneKey: 'left' | 'right'): boolean {
    const p = paneKey === 'left' ? leftPane : rightPane
    const tab = p.tabs.find((t) => t.id === p.activeTabId)
    return !!tab && tab.historyIndex < tab.history.length - 1
  }

  function goBack(paneKey: 'left' | 'right') {
    const p = paneKey === 'left' ? leftPane : rightPane
    const tab = p.tabs.find((t) => t.id === p.activeTabId)
    if (tab && tab.historyIndex > 0) {
      tab.historyIndex--
      loadDirectory(p, tab.history[tab.historyIndex])
    }
  }

  function goForward(paneKey: 'left' | 'right') {
    const p = paneKey === 'left' ? leftPane : rightPane
    const tab = p.tabs.find((t) => t.id === p.activeTabId)
    if (tab && tab.historyIndex < tab.history.length - 1) {
      tab.historyIndex++
      loadDirectory(p, tab.history[tab.historyIndex])
    }
  }

  function refreshPane(paneKey: 'left' | 'right', options?: { silent?: boolean }) {
    const p = paneKey === 'left' ? leftPane : rightPane
    loadDirectory(p, p.currentPath, options)
  }

  async function refreshAllPanes(options?: { silent?: boolean }): Promise<void> {
    await Promise.all([
      loadDirectory(leftPane, leftPane.currentPath, options),
      loadDirectory(rightPane, rightPane.currentPath, options),
    ])
  }

  function switchTab(paneKey: 'left' | 'right', tabId: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const tab = p.tabs.find((t) => t.id === tabId)
    if (tab) {
      p.activeTabId = tabId
      loadDirectory(p, tab.path)
    }
  }

  function switchNextTab(paneKey: 'left' | 'right', direction: 1 | -1 = 1) {
    const p = paneKey === 'left' ? leftPane : rightPane
    if (p.tabs.length <= 1) return
    const curIdx = p.tabs.findIndex((t) => t.id === p.activeTabId)
    if (curIdx === -1) return
    let nextIdx = (curIdx + direction) % p.tabs.length
    if (nextIdx < 0) nextIdx += p.tabs.length
    switchTab(paneKey, p.tabs[nextIdx].id)
    showShortcutToast('Ctrl + Tab', `Вкладка: ${p.tabs[nextIdx].title}`)
  }

  function newTab(paneKey: 'left' | 'right', customPath?: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const newId = 'tab-' + Math.random().toString(36).substring(2, 9)
    const targetPath = customPath || p.currentPath
    p.tabs.push({
      id: newId,
      title: targetPath.split(/[/\\]/).filter(Boolean).pop() || targetPath,
      path: targetPath,
      history: [targetPath],
      historyIndex: 0,
    })
    p.activeTabId = newId
    if (customPath && customPath !== p.currentPath) {
      loadDirectory(p, customPath)
    } else {
      saveTabsSession()
    }
  }

  function duplicateTab(paneKey: 'left' | 'right', tabId?: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const targetTab = (tabId ? p.tabs.find((t) => t.id === tabId) : null) || p.tabs.find((t) => t.id === p.activeTabId)
    const baseTab = targetTab || {
      path: p.currentPath,
      title: p.currentPath.split(/[/\\]/).filter(Boolean).pop() || p.currentPath,
      history: [p.currentPath],
      historyIndex: 0,
    }
    const newId = 'tab-' + Math.random().toString(36).substring(2, 9)
    p.tabs.push({
      id: newId,
      title: baseTab.title,
      path: baseTab.path,
      history: [...baseTab.history],
      historyIndex: baseTab.historyIndex,
    })
    p.activeTabId = newId
    saveTabsSession()
    showShortcutToast('Ctrl + T', `Дубльовано вкладку: ${baseTab.title}`)
  }

  function closeTab(paneKey: 'left' | 'right', tabId: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    if (p.tabs.length <= 1) return
    const idx = p.tabs.findIndex((t) => t.id === tabId)
    if (idx !== -1) {
      p.tabs.splice(idx, 1)
      if (p.activeTabId === tabId) {
        const nextTab = p.tabs[Math.max(0, idx - 1)]
        p.activeTabId = nextTab.id
        loadDirectory(p, nextTab.path)
      } else {
        saveTabsSession()
      }
    }
  }

  function closeOtherTabs(paneKey: 'left' | 'right', keepTabId: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const keepTab = p.tabs.find((t) => t.id === keepTabId)
    if (!keepTab) return
    p.tabs = [keepTab]
    p.activeTabId = keepTab.id
    if (p.currentPath !== keepTab.path) {
      loadDirectory(p, keepTab.path)
    } else {
      saveTabsSession()
    }
    showToast('Закрито інші вкладки', 'success')
  }

  function closeTabsToRight(paneKey: 'left' | 'right', fromTabId: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const idx = p.tabs.findIndex((t) => t.id === fromTabId)
    if (idx === -1 || idx === p.tabs.length - 1) return

    const keptTabs = p.tabs.slice(0, idx + 1)
    const activeIsRemoved = !keptTabs.some((t) => t.id === p.activeTabId)

    p.tabs = keptTabs
    if (activeIsRemoved) {
      p.activeTabId = fromTabId
      const targetTab = p.tabs[idx]
      loadDirectory(p, targetTab.path)
    } else {
      saveTabsSession()
    }
    showToast('Закрито вкладки праворуч', 'success')
  }

  function updateCursor(paneKey: 'left' | 'right', idx: number) {
    const p = paneKey === 'left' ? leftPane : rightPane
    p.cursorIndex = idx
  }

  function toggleSelect(paneKey: 'left' | 'right', path: string) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const newSet = new Set(p.selectedPaths)
    if (newSet.has(path)) {
      newSet.delete(path)
      showShortcutToast('Space / Ins', 'Знято виділення')
    } else {
      newSet.add(path)
      showShortcutToast('Space / Ins', 'Виділено елемент')
    }
    p.selectedPaths = newSet
  }

  function selectRange(paneKey: 'left' | 'right', from: number, to: number) {
    const p = paneKey === 'left' ? leftPane : rightPane
    const start = Math.min(from, to)
    const end = Math.max(from, to)
    const newSet = new Set(p.selectedPaths)
    for (let i = start; i <= end; i++) {
      if (p.items[i]) {
        newSet.add(p.items[i].path)
      }
    }
    p.selectedPaths = newSet
    p.cursorIndex = to
    showShortcutToast('Shift + Click', `Виділено діапазон (${p.selectedPaths.size} елементів)`)
  }

  function clearSelection(paneKey: 'left' | 'right') {
    const p = paneKey === 'left' ? leftPane : rightPane
    if (p.selectedPaths.size > 0) {
      p.selectedPaths = new Set()
    }
  }

  function selectAllInPane(paneKey: 'left' | 'right') {
    activePaneId.value = paneKey
    const p = paneKey === 'left' ? leftPane : rightPane
    const newSet = new Set<string>()
    for (const item of p.items) {
      newSet.add(item.path)
    }
    p.selectedPaths = newSet
    window.getSelection()?.removeAllRanges()
    showShortcutToast('Ctrl + A', `Виділено всі файли (${newSet.size})`)
  }

  function selectAllInActivePane() {
    selectAllInPane(activePaneId.value)
  }

  function invertSelectionInActivePane() {
    const p = activePaneState.value
    const newSet = new Set<string>()
    for (const item of p.items) {
      if (!p.selectedPaths.has(item.path)) {
        newSet.add(item.path)
      }
    }
    p.selectedPaths = newSet
    showShortcutToast('*', `Інвертовано виділення (${p.selectedPaths.size} вибрано)`)
  }

  function deselectAllInActivePane() {
    const p = activePaneState.value
    p.selectedPaths = new Set()
    showShortcutToast('Esc / -', 'Знято виділення з усіх файлів')
  }

  function toggleHiddenFiles() {
    showHidden.value = !showHidden.value
    refreshAllPanes()
    showShortcutToast('Ctrl + Shift + .', showHidden.value ? 'Показано приховані файли' : 'Сховано приховані файли')
  }

  function swapPanes() {
    const tempTabs = [...leftPane.tabs]
    const tempActiveTabId = leftPane.activeTabId
    const tempPath = leftPane.currentPath
    const tempSortField = leftPane.sortField
    const tempSortOrder = leftPane.sortOrder

    leftPane.tabs = [...rightPane.tabs]
    leftPane.activeTabId = rightPane.activeTabId
    leftPane.currentPath = rightPane.currentPath
    leftPane.sortField = rightPane.sortField
    leftPane.sortOrder = rightPane.sortOrder

    rightPane.tabs = tempTabs
    rightPane.activeTabId = tempActiveTabId
    rightPane.currentPath = tempPath
    rightPane.sortField = tempSortField
    rightPane.sortOrder = tempSortOrder

    loadDirectory(leftPane, leftPane.currentPath)
    loadDirectory(rightPane, rightPane.currentPath)
    saveTabsSession()
    showShortcutToast('Ctrl + U', 'Поміняно ліву і праву панелі місцями')
  }

  function navigateToDrive(path: string) {
    navigatePane(activePaneId.value, path)
  }

  async function initPanes(defaultHomeDir: string): Promise<void> {
    const targetLeft = hasSavedSession ? leftPane.currentPath : defaultHomeDir || 'C:\\'
    const targetRight = hasSavedSession ? rightPane.currentPath : 'C:\\'

    if (!hasSavedSession && defaultHomeDir) {
      leftPane.currentPath = targetLeft
      if (leftPane.tabs[0]) {
        leftPane.tabs[0].path = targetLeft
        leftPane.tabs[0].title = targetLeft.split(/[/\\]/).filter(Boolean).pop() || targetLeft
        leftPane.tabs[0].history = [targetLeft]
        leftPane.tabs[0].historyIndex = 0
      }
    }

    const loadLeft = async () => {
      await loadDirectory(leftPane, targetLeft)
      if (leftPane.error && targetLeft !== defaultHomeDir && targetLeft !== 'C:\\') {
        const fallback = defaultHomeDir || 'C:\\'
        leftPane.currentPath = fallback
        const curTab = leftPane.tabs.find((t) => t.id === leftPane.activeTabId)
        if (curTab) {
          curTab.path = fallback
          curTab.title = fallback.split(/[/\\]/).filter(Boolean).pop() || fallback
        }
        await loadDirectory(leftPane, fallback)
      }
    }

    const loadRight = async () => {
      await loadDirectory(rightPane, targetRight)
      if (rightPane.error && targetRight !== 'C:\\') {
        const fallback = 'C:\\'
        rightPane.currentPath = fallback
        const curTab = rightPane.tabs.find((t) => t.id === rightPane.activeTabId)
        if (curTab) {
          curTab.path = fallback
          curTab.title = fallback.split(/[/\\]/).filter(Boolean).pop() || fallback
        }
        await loadDirectory(rightPane, fallback)
      }
    }

    await Promise.all([loadLeft(), loadRight()])
    saveTabsSession()
  }

  // =========================================================================
  // REAL-TIME DIRECTORY WATCHER (Socket-like reactive file system updates)
  // =========================================================================
  let unsubscribeDirWatcher: (() => void) | null = null

  function normalizeDirPath(p: string): string {
    return (p || '').toLowerCase().replace(/[/\\]+$/, '')
  }

  function syncWatchedDirectories() {
    if (window.electronAPI?.watchDirs) {
      const dirs: string[] = []
      if (leftPane.currentPath) dirs.push(leftPane.currentPath)
      if (rightPane.currentPath && normalizeDirPath(rightPane.currentPath) !== normalizeDirPath(leftPane.currentPath)) {
        dirs.push(rightPane.currentPath)
      }
      window.electronAPI.watchDirs(dirs)
    }
  }

  let dirChangeDebounceTimer: any = null
  function handleWatchedDirChange(changedDir: string) {
    if (!changedDir) return
    const normChanged = normalizeDirPath(changedDir)

    // Debounce to prevent refresh storms on high-speed USB/SSD operations
    if (dirChangeDebounceTimer) {
      clearTimeout(dirChangeDebounceTimer)
    }
    dirChangeDebounceTimer = setTimeout(() => {
      dirChangeDebounceTimer = null
      if (normalizeDirPath(leftPane.currentPath) === normChanged) {
        refreshPane('left', { silent: true })
      }

      if (normalizeDirPath(rightPane.currentPath) === normChanged) {
        refreshPane('right', { silent: true })
      }
    }, 250)
  }

  onMounted(() => {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', saveTabsSession)
    }
    if (window.electronAPI?.onDirChanged) {
      unsubscribeDirWatcher = window.electronAPI.onDirChanged((data) => {
        handleWatchedDirChange(data.dirPath)
      })
    }
  })

  onUnmounted(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', saveTabsSession)
    }
    if (dirChangeDebounceTimer) {
      clearTimeout(dirChangeDebounceTimer)
      dirChangeDebounceTimer = null
    }
    if (unsubscribeDirWatcher) {
      unsubscribeDirWatcher()
      unsubscribeDirWatcher = null
    }
  })

  return {
    activePaneId,
    showHidden,
    leftPane,
    rightPane,
    activePaneState,
    inactivePaneState,
    hasActiveCursorItem,
    getActiveCursorItem,
    getSelectedOrCursorPaths,
    initPanes,
    loadDirectory,
    setSort,
    navigatePane,
    goUp,
    canGoBack,
    canGoForward,
    goBack,
    goForward,
    refreshPane,
    refreshAllPanes,
    switchTab,
    switchNextTab,
    newTab,
    duplicateTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight,
    saveTabsSession,
    updateCursor,
    toggleSelect,
    selectRange,
    clearSelection,
    selectAllInPane,
    selectAllInActivePane,
    invertSelectionInActivePane,
    deselectAllInActivePane,
    toggleHiddenFiles,
    swapPanes,
    navigateToDrive,
  }
}
