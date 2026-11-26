import type { PaneState, TabItem, SortField, SortOrder } from '@/types'

export const TABS_STORAGE_KEY = 'tc-tabs-session-v1'

export interface SavedTabItem {
  id: string
  title: string
  path: string
  history: string[]
  historyIndex: number
}

export interface SavedPaneState {
  currentPath: string
  activeTabId: string
  sortField?: SortField
  sortOrder?: SortOrder
  tabs: SavedTabItem[]
}

export interface SavedSession {
  activePaneId: 'left' | 'right'
  left: SavedPaneState
  right: SavedPaneState
}

export function loadSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(TABS_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as SavedSession
    if (!parsed || typeof parsed !== 'object') return null
    if (!parsed.left || !Array.isArray(parsed.left.tabs) || parsed.left.tabs.length === 0) return null
    if (!parsed.right || !Array.isArray(parsed.right.tabs) || parsed.right.tabs.length === 0) return null
    return parsed
  } catch (e) {
    console.warn('[paneSession] Failed to load saved session:', e)
    return null
  }
}

export function saveSessionToStorage(session: SavedSession): void {
  try {
    localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(session))
  } catch (e) {
    console.warn('[paneSession] Failed to save tabs session:', e)
  }
}

export function createDefaultPaneState(initialPath: string): PaneState {
  const tabId = 'tab-' + Math.random().toString(36).substring(2, 9)
  const normPath = initialPath.trim() || 'C:\\'
  const title = normPath.split(/[/\\]/).filter(Boolean).pop() || normPath
  return {
    currentPath: normPath,
    items: [],
    loading: false,
    error: null,
    cursorIndex: -1,
    selectedPaths: new Set(),
    sortField: 'name',
    sortOrder: 'asc',
    filterText: '',
    showHidden: false,
    tabs: [
      {
        id: tabId,
        title,
        path: normPath,
        history: [normPath],
        historyIndex: 0,
      },
    ],
    activeTabId: tabId,
  }
}

export function createPaneStateFromSaved(savedPane: SavedPaneState | undefined, defaultPath: string): PaneState {
  if (savedPane && Array.isArray(savedPane.tabs) && savedPane.tabs.length > 0) {
    const validTabs: TabItem[] = savedPane.tabs
      .filter((t) => t && typeof t.path === 'string' && t.path.trim().length > 0)
      .map((t) => {
        const p = t.path.trim()
        const id = t.id || 'tab-' + Math.random().toString(36).substring(2, 9)
        const title = t.title || p.split(/[/\\]/).filter(Boolean).pop() || p
        const history = Array.isArray(t.history) && t.history.length > 0 ? t.history : [p]
        const historyIndex =
          typeof t.historyIndex === 'number' && t.historyIndex >= 0 && t.historyIndex < history.length
            ? t.historyIndex
            : history.length - 1
        return { id, title, path: p, history, historyIndex }
      })

    if (validTabs.length > 0) {
      const activeTabId =
        savedPane.activeTabId && validTabs.some((t) => t.id === savedPane.activeTabId)
          ? savedPane.activeTabId
          : validTabs[0].id
      const activeTab = validTabs.find((t) => t.id === activeTabId) || validTabs[0]
      const currentPath = activeTab.path || defaultPath

      return {
        currentPath,
        items: [],
        loading: false,
        error: null,
        cursorIndex: -1,
        selectedPaths: new Set(),
        sortField: savedPane.sortField || 'name',
        sortOrder: savedPane.sortOrder || 'asc',
        filterText: '',
        showHidden: false,
        tabs: validTabs,
        activeTabId,
      }
    }
  }

  return createDefaultPaneState(defaultPath)
}
