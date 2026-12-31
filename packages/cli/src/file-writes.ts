import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'

export interface FileWrite {
  readonly path: string
  readonly content: string
  readonly previous: string | undefined
}

/** Writes related files, or none of them when one fails. */
export async function writeFiles(
  root: string,
  changes: readonly FileWrite[],
): Promise<void> {
  const written: FileWrite[] = []

  try {
    for (const change of changes) {
      await requireUnchanged(root, change.path, change.previous)
      await replaceFile(path.join(root, change.path), change.content)
      written.push(change)
    }
  } catch (error) {
    for (const { path: file, previous } of written.reverse()) {
      const target = path.join(root, file)

      if (previous === undefined) await rm(target)
      else await replaceFile(target, previous)
    }

    throw error
  }
}

/** Renames a finished copy into place, so a failed write leaves the old file. */
async function replaceFile(target: string, content: string): Promise<void> {
  const copy = `${target}.piston-tmp`
  await mkdir(path.dirname(target), { recursive: true })

  try {
    await writeFile(copy, content)
    await rename(copy, target)
  } finally {
    await rm(copy, { force: true })
  }
}

export async function requireUnchanged(
  root: string,
  file: string,
  previous: string | undefined,
): Promise<void> {
  if ((await readTarget(root, file)) !== previous) {
    throw new Error(`${file} changed during generation. Run the command again.`)
  }
}

export async function readTarget(
  root: string,
  file: string,
): Promise<string | undefined> {
  const parts = file.split('/')

  if (
    parts.some(
      (part) =>
        part === '' || part === '.' || part === '..' || part.includes('\\'),
    ) ||
    path.isAbsolute(file)
  ) {
    throw new Error(`${file}: Choose a path inside the application.`)
  }

  let target = await realpath(root)

  for (const [index, part] of parts.entries()) {
    target = path.join(target, part)

    try {
      const info = await lstat(target)

      if (info.isSymbolicLink())
        throw new Error(`${file}: Piston cannot write through a symbolic link.`)

      if (index === parts.length - 1 && !info.isFile()) {
        throw new Error(`${file}: Piston can only replace a regular file.`)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined

      throw error
    }
  }

  return readFile(target, 'utf8')
}
