import path from 'path'
import fs from 'fs'
import fsPromises from 'fs/promises'
import { exec, execSync } from 'child_process'
import { shell } from 'electron'

export function formatPermissions(mode: number, isDirectory: boolean): string {
  const type = isDirectory ? 'd' : '-'
  const perms = [
    mode & 0o400 ? 'r' : '-',
    mode & 0o200 ? 'w' : '-',
    mode & 0o100 ? 'x' : '-',
    mode & 0o040 ? 'r' : '-',
    mode & 0o020 ? 'w' : '-',
    mode & 0o010 ? 'x' : '-',
    mode & 0o004 ? 'r' : '-',
    mode & 0o002 ? 'w' : '-',
    mode & 0o001 ? 'x' : '-',
  ].join('')
  return type + perms
}

/**
 * Auto-converts Windows-forbidden characters to visual Unicode homoglyphs,
 * allowing users to freely name folders/files with '?', ':', '*', '"', '/', '\', '|', '<', '>'
 * without triggering Win32 ERROR_INVALID_NAME.
 */
export function sanitizeWindowsFileName(name: string): string {
  if (!name) return ''
  return name
    .replace(/\?/g, '？') // Fullwidth Question Mark
    .replace(/:/g, '꞉') // Modifier Letter Colon
    .replace(/\*/g, '✱') // Heavy Asterisk
    .replace(/"/g, '”') // Right Double Quotation Mark
    .replace(/\//g, '⁄') // Fraction Slash
    .replace(/\\/g, '＼') // Fullwidth Reverse Solidus
    .replace(/\|/g, '│') // Box Drawings Light Vertical
    .replace(/</g, '‹') // Single Left-Pointing Angle Quotation Mark
    .replace(/>/g, '›') // Single Right-Pointing Angle Quotation Mark
    .trim()
}

export function runPowerShell(script: string): Promise<{ stdout: string; stderr: string; error?: string }> {
  return new Promise((resolve) => {
    const defaultPs = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    )
    const psExe = fs.existsSync(defaultPs) ? `"${defaultPs}"` : 'powershell.exe'
    const buffer = Buffer.from(script, 'utf16le')
    const base64Script = buffer.toString('base64')
    const cmd = `${psExe} -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${base64Script}`

    exec(cmd, { windowsHide: true, timeout: 8000 }, (error, stdout, stderr) => {
      resolve({
        stdout: stdout || '',
        stderr: stderr || (error ? error.message : ''),
        error: error ? error.message : undefined,
      })
    })
  })
}

export async function sendToRecycleBin(targetPath: string): Promise<void> {
  const normalized = path.resolve(targetPath)

  // 1. First attempt: Electron native shell.trashItem
  try {
    await shell.trashItem(normalized)
    return
  } catch (err: any) {
    console.warn(
      `[sendToRecycleBin] shell.trashItem failed for "${normalized}": ${err?.message}. Attempting Win32 VisualBasic fallback...`
    )
  }

  // 2. Second attempt: Win32 Microsoft.VisualBasic.FileIO.FileSystem SendToRecycleBin
  if (process.platform === 'win32') {
    const escaped = normalized.replace(/'/g, "''")
    const script = `
Add-Type -AssemblyName Microsoft.VisualBasic
$p = '${escaped}'
if (Test-Path -LiteralPath $p -PathType Container) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
} elseif (Test-Path -LiteralPath $p -PathType Leaf) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
} else {
  throw "Елемент не знайдено: $p"
}
`
    const { error, stderr } = await runPowerShell(script)
    if (error || stderr) {
      throw new Error(`Не вдалося перемістити у Кошик: ${stderr || error}`)
    }
    return
  }

  throw new Error(`Не вдалося перемістити "${normalized}" у Кошик`)
}

export function getAppIcon(): string | undefined {
  const possiblePaths = [
    path.join(__dirname, '../build/icon.ico'),
    path.join(__dirname, '../public/icon.ico'),
    path.join(process.env.DIST || '', 'icon.ico'),
    path.join(__dirname, 'icon.ico'),
    path.join(process.resourcesPath || '', 'build/icon.ico'),
    path.join(process.resourcesPath || '', 'icon.ico'),
  ]
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p
  }
  return undefined
}

export function get7zPath(): string | null {
  const possiblePaths = [
    path.join(__dirname, '../bin/7za.exe'),
    path.join(process.resourcesPath || '', 'bin/7za.exe'),
    path.join(process.resourcesPath || '', '7za.exe'),
    path.join(__dirname, '7za.exe'),
    path.join(process.cwd(), 'bin/7za.exe'),
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  ]
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p
  }
  return null
}

export function getRarPath(): string | null {
  const possiblePaths = [
    path.join(__dirname, '../bin/rar.exe'),
    path.join(process.resourcesPath || '', 'bin/rar.exe'),
    path.join(process.resourcesPath || '', 'rar.exe'),
    path.join(process.cwd(), 'bin/rar.exe'),
    'C:\\Program Files\\WinRAR\\rar.exe',
    'C:\\Program Files (x86)\\WinRAR\\rar.exe',
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WinRAR', 'rar.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'WinRAR', 'rar.exe'),
  ]
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p
  }
  return null
}

export function getUnrarPath(): string | null {
  const possiblePaths = [
    path.join(__dirname, '../bin/unrar.exe'),
    path.join(process.resourcesPath || '', 'bin/unrar.exe'),
    path.join(process.resourcesPath || '', 'unrar.exe'),
    path.join(process.cwd(), 'bin/unrar.exe'),
    'C:\\Program Files\\WinRAR\\UnRAR.exe',
    'C:\\Program Files (x86)\\WinRAR\\UnRAR.exe',
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WinRAR', 'UnRAR.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'WinRAR', 'UnRAR.exe'),
  ]
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p
  }
  return null
}

export function getWindowsLockedFiles(driveRoot: string): Array<{
  path: string
  name: string
  size: number
  mtime: number
  extension: string
  dir: string
}> {
  const list: Array<{
    path: string
    name: string
    size: number
    mtime: number
    extension: string
    dir: string
  }> = []
  if (process.platform !== 'win32') return list

  const cleanRoot = driveRoot.replace(/[/\\]+$/, '') + '\\'
  const lockedCandidates = ['hiberfil.sys', 'pagefile.sys', 'swapfile.sys', 'MEMORY.DMP']

  for (const fileName of lockedCandidates) {
    const full = path.join(cleanRoot, fileName)
    try {
      const out = execSync(`cmd /c dir /-c /a "${full}"`, { encoding: 'utf8', timeout: 800 })
      const match = out.match(/File\(s\)\s+(\d+)\s+bytes/i)
      if (match) {
        const sz = parseInt(match[1], 10)
        if (sz > 0) {
          list.push({
            path: full,
            name: fileName,
            size: sz,
            mtime: Date.now(),
            extension: fileName.split('.').pop() || 'sys',
            dir: cleanRoot,
          })
        }
      }
    } catch {}
  }
  return list
}

export async function safeEnsureDir(dirPath: string): Promise<void> {
  if (!dirPath) return
  const clean = dirPath.trim()
  if (/^[a-zA-Z]:[/\\]?$/.test(clean) || clean === '/' || clean === '\\') return
  if (!fs.existsSync(clean)) {
    try {
      await fsPromises.mkdir(clean, { recursive: true })
    } catch (e: any) {
      if (e.code !== 'EEXIST') throw e
    }
  }
}
