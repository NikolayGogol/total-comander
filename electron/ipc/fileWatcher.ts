import { ipcMain, type BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'

interface WatcherEntry {
  watcher: fs.FSWatcher
  path: string
}

const activeWatchers = new Map<string, WatcherEntry>()
const debounceTimers = new Map<string, NodeJS.Timeout>()
let getTargetWindow: () => BrowserWindow | null = () => null

function normalizeDir(dir: string): string {
  try {
    return path
      .resolve(dir)
      .toLowerCase()
      .replace(/[/\\]+$/, '')
  } catch {
    return dir.toLowerCase().replace(/[/\\]+$/, '')
  }
}

export function isDriveRoot(dirPath: string): boolean {
  return /^[a-zA-Z]:[/\\]*$/.test(dirPath.trim())
}

export function setWatcherTargetWindow(getter: () => BrowserWindow | null): void {
  getTargetWindow = getter
}

export function notifyDirChanged(dirPath: string): void {
  if (!dirPath) return
  broadcastDirChanged(dirPath)
}

function broadcastDirChanged(dirPath: string, eventType = 'change', filename = ''): void {
  const norm = normalizeDir(dirPath)
  const existingTimer = debounceTimers.get(norm)
  if (existingTimer) {
    clearTimeout(existingTimer)
  }

  debounceTimers.set(
    norm,
    setTimeout(() => {
      debounceTimers.delete(norm)
      try {
        const win = getTargetWindow()
        if (win && !win.isDestroyed()) {
          win.webContents.send('fs:dirChanged', {
            dirPath,
            eventType,
            filename,
          })
        }
      } catch {
        // Window might have been closed
      }
    }, 200)
  )
}

export function registerFileWatcherIpc(getWindow: () => BrowserWindow | null): void {
  setWatcherTargetWindow(getWindow)

  ipcMain.on('fs:watchDirs', (event, dirs: string[]) => {
    if (!Array.isArray(dirs)) return
    const sender = event.sender
    if (sender.isDestroyed()) return

    const neededDirs = new Map<string, string>()
    for (const d of dirs) {
      if (typeof d === 'string' && d.trim()) {
        try {
          const resolved = path.resolve(d.trim())
          // Never attach OS-level fs.watch directly to volume roots (e.g. C:\, D:\, E:\).
          // On Windows, ReadDirectoryChangesW on drive roots locks the filesystem volume table,
          // blocking mkdir, rename, and file operations on external USB SSDs and causing deadlocks.
          if (!isDriveRoot(resolved) && fs.existsSync(resolved)) {
            neededDirs.set(normalizeDir(resolved), resolved)
          }
        } catch {}
      }
    }

    // Close watchers that are no longer in the active list
    for (const [norm, entry] of activeWatchers.entries()) {
      if (!neededDirs.has(norm)) {
        try {
          entry.watcher.close()
        } catch {}
        activeWatchers.delete(norm)
      }
    }

    // Open watchers for new directories
    for (const [norm, actualPath] of neededDirs.entries()) {
      if (!activeWatchers.has(norm)) {
        try {
          const watcher = fs.watch(actualPath, { persistent: false, recursive: false }, (eventType, filename) => {
            broadcastDirChanged(actualPath, eventType, filename ? String(filename) : '')
          })

          watcher.on('error', () => {
            try {
              watcher.close()
            } catch {}
            activeWatchers.delete(norm)
          })

          activeWatchers.set(norm, { watcher, path: actualPath })
        } catch {
          // If directory is inaccessible (e.g. unmounted volume or system folder)
        }
      }
    }
  })
}

export function closeAllWatchers(): void {
  for (const timer of debounceTimers.values()) {
    clearTimeout(timer)
  }
  debounceTimers.clear()

  for (const entry of activeWatchers.values()) {
    try {
      entry.watcher.close()
    } catch {}
  }
  activeWatchers.clear()
}
