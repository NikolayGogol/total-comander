import fs from 'fs'
import fsPromises from 'fs/promises'
import path from 'path'
import { pipeline } from 'stream/promises'
import { safeEnsureDir } from '../utils'
import { notifyDirChanged } from './fileWatcher'

export interface TransferProgressData {
  operationId: string
  type: 'copy' | 'move'
  currentFile: string
  currentDir: string
  itemsDone: number
  totalItems: number
  bytesTransferred: number
  totalBytes: number
  bytesRemaining: number
  speedBytesPerSec: number
  etaSeconds: number
  elapsedSeconds: number
  percent: number
  isDone?: boolean
  error?: string
  canceled?: boolean
}

interface TransferItem {
  src: string
  dest: string
  relPath: string
  isDirectory: boolean
  size: number
}

// Active controllers to support cancellation
const activeTransfers = new Map<string, AbortController>()

export function cancelTransfer(operationId: string): boolean {
  const controller = activeTransfers.get(operationId)
  if (controller) {
    controller.abort()
    activeTransfers.delete(operationId)
    return true
  }
  return false
}

// Helper to yield to Node event loop so UI / IPC is never starved
function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

async function collectItems(
  srcPath: string,
  destBasePath: string,
  relPath = '',
  signal?: AbortSignal,
  onScanProgress?: (count: number, currentName: string) => void,
  counter = { count: 0 }
): Promise<TransferItem[]> {
  if (signal?.aborted) return []
  const items: TransferItem[] = []
  const stat = await fsPromises.stat(srcPath)

  counter.count++
  if (counter.count % 50 === 0) {
    onScanProgress?.(counter.count, path.basename(srcPath))
    await yieldEventLoop()
  }

  if (stat.isDirectory()) {
    items.push({
      src: srcPath,
      dest: path.join(destBasePath, relPath),
      relPath,
      isDirectory: true,
      size: 0,
    })

    const entries = await fsPromises.readdir(srcPath, { withFileTypes: true })
    for (const entry of entries) {
      if (signal?.aborted) break
      const childSrc = path.join(srcPath, entry.name)
      const childRel = relPath ? path.join(relPath, entry.name) : entry.name
      const childItems = await collectItems(childSrc, destBasePath, childRel, signal, onScanProgress, counter)
      items.push(...childItems)
    }
  } else {
    items.push({
      src: srcPath,
      dest: path.join(destBasePath, relPath),
      relPath,
      isDirectory: false,
      size: stat.size,
    })
  }

  return items
}

// Recursive directory move helper for same drive when destination folder already exists
async function moveDirectoryContentsSameDrive(
  srcDir: string,
  destDir: string,
  signal: AbortSignal,
  onFileMoved: (name: string, size: number) => void
): Promise<void> {
  await safeEnsureDir(destDir)
  const entries = await fsPromises.readdir(srcDir, { withFileTypes: true })

  for (const entry of entries) {
    if (signal.aborted) return
    const srcChild = path.join(srcDir, entry.name)
    const destChild = path.join(destDir, entry.name)

    if (entry.isDirectory()) {
      try {
        await fsPromises.rename(srcChild, destChild)
        onFileMoved(entry.name, 0)
      } catch (err: any) {
        if (err.code === 'EEXIST' || err.code === 'EPERM') {
          // Folder already exists: merge children recursively
          await moveDirectoryContentsSameDrive(srcChild, destChild, signal, onFileMoved)
        } else {
          throw err
        }
      }
    } else {
      try {
        await fsPromises.rename(srcChild, destChild)
      } catch (err: any) {
        if (err.code === 'EEXIST' || err.code === 'EPERM') {
          await fsPromises.unlink(destChild).catch(() => {})
          await fsPromises.rename(srcChild, destChild)
        } else {
          throw err
        }
      }
      const stat = await fsPromises.stat(destChild).catch(() => ({ size: 0 }))
      onFileMoved(entry.name, stat.size)
    }
  }

  // Remove empty source directory
  try {
    await fsPromises.rm(srcDir, { recursive: true, force: true })
  } catch {}
}

export async function executeCopyMove(options: {
  operationId: string
  type: 'copy' | 'move'
  sources: string[]
  destinationDir: string
  onProgress: (data: TransferProgressData) => void
}): Promise<{ success: boolean; canceled?: boolean; error?: string }> {
  const { operationId, type, sources, destinationDir, onProgress } = options

  const abortController = new AbortController()
  activeTransfers.set(operationId, abortController)
  const { signal } = abortController

  // Track directories to notify on finish
  const affectedDirs = new Set<string>()
  affectedDirs.add(destinationDir)
  for (const s of sources) {
    affectedDirs.add(path.dirname(s))
  }

  try {
    await safeEnsureDir(destinationDir)

    // =========================================================================
    // FAST PATH: SAME-DRIVE MOVE (Instant O(1) rename for files and folders)
    // =========================================================================
    const isSameDrive =
      type === 'move' &&
      sources.every(
        (src) =>
          path.parse(src).root.toLowerCase() === path.parse(destinationDir).root.toLowerCase() &&
          path.dirname(src).toLowerCase() !== destinationDir.toLowerCase()
      )

    if (isSameDrive) {
      let itemsDone = 0
      const totalItems = sources.length
      const startTime = Date.now()

      onProgress({
        operationId,
        type,
        currentFile: 'Переміщення...',
        currentDir: destinationDir,
        itemsDone: 0,
        totalItems,
        bytesTransferred: 0,
        totalBytes: 0,
        bytesRemaining: 0,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        elapsedSeconds: 0,
        percent: 0,
        isDone: false,
      })

      for (const src of sources) {
        if (signal.aborted) {
          onProgress({
            operationId,
            type,
            currentFile: '',
            currentDir: destinationDir,
            itemsDone,
            totalItems,
            bytesTransferred: 0,
            totalBytes: 0,
            bytesRemaining: 0,
            speedBytesPerSec: 0,
            etaSeconds: 0,
            elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
            percent: Math.round((itemsDone / totalItems) * 100),
            canceled: true,
          })
          return { success: false, canceled: true }
        }

        const baseName = path.basename(src)
        const targetPath = path.join(destinationDir, baseName)

        onProgress({
          operationId,
          type,
          currentFile: baseName,
          currentDir: destinationDir,
          itemsDone,
          totalItems,
          bytesTransferred: 0,
          totalBytes: 0,
          bytesRemaining: 0,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
          percent: Math.round((itemsDone / totalItems) * 100),
          isDone: false,
        })

        try {
          // Direct atomic move
          await fsPromises.rename(src, targetPath)
          itemsDone++
        } catch (renameErr: any) {
          if (renameErr.code === 'EEXIST' || renameErr.code === 'EPERM') {
            // Target exists: check if both are directories
            const srcStat = await fsPromises.stat(src).catch(() => null)
            const destStat = await fsPromises.stat(targetPath).catch(() => null)

            if (srcStat?.isDirectory() && destStat?.isDirectory()) {
              await moveDirectoryContentsSameDrive(src, targetPath, signal, (movedName) => {
                onProgress({
                  operationId,
                  type,
                  currentFile: movedName,
                  currentDir: destinationDir,
                  itemsDone,
                  totalItems,
                  bytesTransferred: 0,
                  totalBytes: 0,
                  bytesRemaining: 0,
                  speedBytesPerSec: 0,
                  etaSeconds: 0,
                  elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
                  percent: Math.round((itemsDone / totalItems) * 100),
                  isDone: false,
                })
              })
              itemsDone++
            } else {
              // Overwrite target file
              await fsPromises.unlink(targetPath).catch(() => {})
              await fsPromises.rename(src, targetPath)
              itemsDone++
            }
          } else {
            throw renameErr
          }
        }
        await yieldEventLoop()
      }

      onProgress({
        operationId,
        type,
        currentFile: 'Готово',
        currentDir: destinationDir,
        itemsDone: totalItems,
        totalItems,
        bytesTransferred: 0,
        totalBytes: 0,
        bytesRemaining: 0,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        elapsedSeconds: Math.round((Date.now() - startTime) / 1000),
        percent: 100,
        isDone: true,
      })

      // Notify directory watcher
      for (const d of affectedDirs) {
        notifyDirChanged(d)
      }

      return { success: true }
    }

    // =========================================================================
    // STANDARD STREAMING PATH (Cross-drive move or file copy)
    // =========================================================================
    const allItems: TransferItem[] = []

    onProgress({
      operationId,
      type,
      currentFile: 'Підготовка списку файлів...',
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
    })

    for (const src of sources) {
      if (signal.aborted) break
      try {
        const baseName = path.basename(src)
        let destTargetName = baseName

        // If copying into same directory, append "- Копія"
        if (path.dirname(src).toLowerCase() === destinationDir.toLowerCase()) {
          const ext = path.extname(baseName)
          const nameWithoutExt = path.basename(baseName, ext)
          destTargetName = `${nameWithoutExt} - Копія${ext}`
        }

        const items = await collectItems(src, path.join(destinationDir, destTargetName), '', signal, (count, name) => {
          onProgress({
            operationId,
            type,
            currentFile: `Сканування (${count}): ${name}`,
            currentDir: destinationDir,
            itemsDone: 0,
            totalItems: Math.max(sources.length, count),
            bytesTransferred: 0,
            totalBytes: 0,
            bytesRemaining: 0,
            speedBytesPerSec: 0,
            etaSeconds: -1,
            elapsedSeconds: 0,
            percent: 0,
            isDone: false,
          })
        })
        allItems.push(...items)
      } catch (err: any) {
        return { success: false, error: `Помилка доступу до "${src}": ${err.message}` }
      }
    }

    if (signal.aborted) {
      return { success: false, canceled: true }
    }

    const totalFiles = allItems.filter((i) => !i.isDirectory).length
    const totalItems = allItems.length
    const totalBytes = allItems.reduce((acc, it) => acc + (it.isDirectory ? 0 : it.size), 0)

    let itemsDone = 0
    let bytesTransferred = 0
    let currentFileName = allItems[0] ? path.basename(allItems[0].src) : ''
    const startTime = Date.now()
    let lastEtaUpdateTime = 0
    let smoothedSpeed = 0
    let smoothedEtaSeconds = -1

    interface SpeedSample {
      time: number
      bytes: number
    }
    const speedSamples: SpeedSample[] = [{ time: startTime, bytes: 0 }]
    const SPEED_WINDOW_MS = 2500
    const ETA_UPDATE_INTERVAL_MS = 1000

    function updateSpeedAndEta(now: number, isDone = false) {
      if (isDone) {
        smoothedSpeed = 0
        smoothedEtaSeconds = 0
        return
      }

      speedSamples.push({ time: now, bytes: bytesTransferred })
      const cutoff = now - SPEED_WINDOW_MS
      while (speedSamples.length > 2 && speedSamples[0].time < cutoff) {
        speedSamples.shift()
      }

      if (speedSamples.length >= 2) {
        const oldest = speedSamples[0]
        const dt = (now - oldest.time) / 1000
        const db = bytesTransferred - oldest.bytes
        if (dt >= 0.25) {
          const windowSpeed = db / dt
          smoothedSpeed = smoothedSpeed === 0 ? windowSpeed : smoothedSpeed * 0.75 + windowSpeed * 0.25
        }
      }

      const elapsedSinceStart = (now - startTime) / 1000
      const bytesRemaining = Math.max(0, totalBytes - bytesTransferred)

      if (elapsedSinceStart >= 1.0 && smoothedSpeed > 1024) {
        if (now - lastEtaUpdateTime >= ETA_UPDATE_INTERVAL_MS) {
          const rawEta = Math.ceil(bytesRemaining / smoothedSpeed)
          if (smoothedEtaSeconds <= 0) {
            smoothedEtaSeconds = rawEta
          } else {
            const diff = Math.abs(rawEta - smoothedEtaSeconds)
            if (diff <= 3) {
              smoothedEtaSeconds = Math.max(1, smoothedEtaSeconds - 1)
            } else if (diff < 20) {
              smoothedEtaSeconds = Math.round(smoothedEtaSeconds * 0.8 + rawEta * 0.2)
            } else {
              smoothedEtaSeconds = Math.round(smoothedEtaSeconds * 0.6 + rawEta * 0.4)
            }
          }
          lastEtaUpdateTime = now
        }
      } else if (elapsedSinceStart >= 1.0 && smoothedEtaSeconds > 0) {
        if (now - lastEtaUpdateTime >= ETA_UPDATE_INTERVAL_MS) {
          smoothedEtaSeconds = Math.min(smoothedEtaSeconds + 1, 86400)
          lastEtaUpdateTime = now
        }
      } else {
        smoothedEtaSeconds = -1
      }
    }

    function emitProgressSnapshot(isDone = false, error?: string, canceled = false) {
      const now = Date.now()
      updateSpeedAndEta(now, isDone)

      const elapsedSeconds = Math.max(0, Math.round((now - startTime) / 1000))
      const bytesRemaining = Math.max(0, totalBytes - bytesTransferred)
      const percent =
        totalBytes > 0
          ? Math.min(100, Math.round((bytesTransferred / totalBytes) * 100))
          : totalItems > 0
            ? Math.min(100, Math.round((itemsDone / totalItems) * 100))
            : 100

      onProgress({
        operationId,
        type,
        currentFile: currentFileName,
        currentDir: destinationDir,
        itemsDone,
        totalItems: totalFiles > 0 ? totalFiles : totalItems,
        bytesTransferred,
        totalBytes,
        bytesRemaining,
        speedBytesPerSec: isDone ? 0 : Math.round(smoothedSpeed),
        etaSeconds: isDone ? 0 : smoothedEtaSeconds,
        elapsedSeconds,
        percent: isDone ? 100 : percent,
        isDone,
        error,
        canceled,
      })
    }

    // Initial snapshot
    emitProgressSnapshot(false)

    // Decoupled timer for high-performance non-blocking UI updates (every 140ms)
    const progressTimer = setInterval(() => {
      emitProgressSnapshot(false)
    }, 140)

    try {
      let loopCounter = 0
      for (const item of allItems) {
        if (signal.aborted) {
          clearInterval(progressTimer)
          emitProgressSnapshot(false, undefined, true)
          return { success: false, canceled: true }
        }

        loopCounter++
        if (loopCounter % 25 === 0) {
          await yieldEventLoop()
        }

        if (item.isDirectory) {
          await safeEnsureDir(item.dest)
          continue
        }

        currentFileName = path.basename(item.src)
        await safeEnsureDir(path.dirname(item.dest))

        // Try quick rename if same drive during move
        let renamed = false
        if (type === 'move' && path.parse(item.src).root.toLowerCase() === path.parse(item.dest).root.toLowerCase()) {
          try {
            await fsPromises.rename(item.src, item.dest)
            renamed = true
            bytesTransferred += item.size
            itemsDone++
          } catch {
            renamed = false
          }
        }

        // Stream copy if not renamed
        if (!renamed) {
          let currentDestFile: string | null = item.dest
          try {
            // Optimal buffer size for Windows 10/11 NVMe/SSD/HDD
            const bufferSize = item.size > 20 * 1024 * 1024 ? 1024 * 1024 : 512 * 1024
            const readStream = fs.createReadStream(item.src, { highWaterMark: bufferSize })
            const writeStream = fs.createWriteStream(item.dest, { highWaterMark: bufferSize })

            // Pure in-memory accumulator - NO IPC flooding
            readStream.on('data', (chunk: Buffer | string) => {
              bytesTransferred += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length
            })

            await pipeline(readStream, writeStream, { signal })
            currentDestFile = null

            if (type === 'move') {
              await fsPromises.unlink(item.src).catch(() => {})
            }

            itemsDone++
          } catch (streamErr: any) {
            if (currentDestFile && fs.existsSync(currentDestFile)) {
              await fsPromises.unlink(currentDestFile).catch(() => {})
            }
            if (signal.aborted || streamErr.name === 'AbortError') {
              clearInterval(progressTimer)
              emitProgressSnapshot(false, undefined, true)
              return { success: false, canceled: true }
            }
            throw streamErr
          }
        }
      }

      // Clean up empty directories in reverse order for move
      if (type === 'move') {
        const dirs = allItems.filter((i) => i.isDirectory).reverse()
        for (const d of dirs) {
          try {
            await fsPromises.rm(d.src, { recursive: true, force: true })
          } catch {}
        }
      }
    } finally {
      clearInterval(progressTimer)
    }

    bytesTransferred = totalBytes
    currentFileName = 'Готово'
    emitProgressSnapshot(true)

    // Notify directory watcher so both panels auto-refresh instantly
    for (const d of affectedDirs) {
      notifyDirChanged(d)
    }

    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message || 'Помилка копіювання / переміщення' }
  } finally {
    activeTransfers.delete(operationId)
  }
}
