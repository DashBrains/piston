import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseEnv } from 'node:util'
import * as z from 'zod'
import { type BuildOutput } from './build-output.js'
import { type Cf } from './cf.js'

const namesSchema = z.array(z.object({ name: z.string() }))
const fileSchema = z.record(z.string(), z.string().nullable())

export async function checkSecrets(
  cf: Cf,
  root: string,
  { worker }: BuildOutput,
  exists: boolean,
  file: string | undefined,
): Promise<string[]> {
  const supplied =
    file === undefined ? new Set<string>() : await namesInFile(root, file)

  const required = Object.entries(worker.env).filter(
    ([, binding]) => binding.type === 'secret',
  )

  if (required.every(([name]) => supplied.has(name))) return []

  const remote = exists
    ? await cf.read(
        'workers secrets list',
        ['--worker', worker.name],
        namesSchema,
      )
    : []

  const available = new Set([...supplied, ...remote.map(({ name }) => name)])

  const missing = required
    .map(([name]) => name)
    .filter((name) => !available.has(name))

  if (missing.length === 0) return []

  const action = exists
    ? `Use cf workers secrets update <name> --worker ${worker.name} --type secret_text or pass --secrets-file <file>.`
    : 'Pass --secrets-file <file> to set secrets on the first deploy.'

  const generateHint = missing.includes('SECRET_KEY')
    ? ' Generate SECRET_KEY with openssl rand -hex 32.'
    : ''

  return [
    `Missing Worker secrets: ${missing.join(', ')}. ${action}${generateHint}`,
  ]
}

async function namesInFile(root: string, file: string): Promise<Set<string>> {
  let source: string

  try {
    source = await readFile(path.resolve(root, file), 'utf8')
  } catch (cause) {
    const reason = cause instanceof Error ? ` ${cause.message}` : ''

    throw new Error(`Cannot read the secrets file ${file}.${reason}`, { cause })
  }

  let raw: unknown

  try {
    raw = JSON.parse(source)
  } catch {
    const names = new Set(Object.keys(parseEnv(source)))

    if (names.size > 0) return names

    throw new Error(
      `The secrets file ${file} must contain a JSON object of strings or dotenv assignments.`,
    )
  }

  const result = fileSchema.safeParse(raw)

  if (!result.success) {
    throw new Error(
      `The secrets file ${file} must contain a JSON object of strings or dotenv assignments.`,
    )
  }

  return new Set(
    Object.keys(result.data).filter((name) => result.data[name] !== null),
  )
}
