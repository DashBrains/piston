import * as z from 'zod'
import { type Cf, CfError } from './cf.js'
import { terminal } from './terminal.js'

const accountSchema = z.object({ id: z.string().min(1), name: z.string() })

const identitySchema = z.discriminatedUnion('authenticated', [
  z.object({ authenticated: z.literal(false) }),
  z.object({
    authenticated: z.literal(true),
    tokenValid: z.boolean().nullable().optional(),
    accounts: z.array(accountSchema),
  }),
])

export async function selectAccount(
  cf: Cf,
  fromBuild: string | undefined,
): Promise<string> {
  const configured = process.env.CLOUDFLARE_ACCOUNT_ID || fromBuild

  if (configured !== undefined) return configured

  let accounts = await readAccounts(cf)

  if (accounts === undefined) {
    await signIn(cf)
    accounts = await readAccounts(cf)

    if (accounts === undefined)
      throw new Error(
        'Cloudflare sign-in did not complete. Run cf auth login, then deploy again.',
      )
  }

  const [only] = accounts

  if (only === undefined) {
    throw new Error(
      'Cloudflare returned no accounts. Set CLOUDFLARE_ACCOUNT_ID to an account you can access.',
    )
  }

  if (accounts.length === 1) return only.id

  if (!terminal.interactive) {
    throw new Error(
      'Cloudflare returned several accounts. Set CLOUDFLARE_ACCOUNT_ID to choose one.',
    )
  }

  terminal.write('Choose a Cloudflare account.')

  for (const [index, { name, id }] of accounts.entries()) {
    terminal.write(`  ${index + 1}. ${name} (${id})`)
  }

  const answer = await terminal.ask(
    `Type a number from 1 to ${accounts.length}: `,
  )

  const chosen = /^\d+$/.test(answer) ? accounts[Number(answer) - 1] : undefined

  if (chosen === undefined)
    throw new Error('Deployment cancelled. Choose one of the listed accounts.')

  return chosen.id
}

async function readAccounts(
  cf: Cf,
): Promise<z.infer<typeof accountSchema>[] | undefined> {
  try {
    const identity = await cf.read('auth whoami', ['--json'], identitySchema)

    return identity.authenticated && identity.tokenValid !== false
      ? identity.accounts
      : undefined
  } catch (cause) {
    if (isSignedOut(cause)) return undefined

    throw cause
  }
}

export function isSignedOut(cause: unknown): boolean {
  return (
    cause instanceof CfError &&
    (cause.status === 401 ||
      cause.detail?.startsWith('No authentication token found.') === true)
  )
}

export async function signIn(cf: Cf): Promise<void> {
  // cf prefers this variable, so signing in would not help.
  if (process.env.CLOUDFLARE_API_TOKEN) {
    throw new Error(
      'Cloudflare rejected CLOUDFLARE_API_TOKEN. The token is invalid, disabled or expired.',
    )
  }

  if (!terminal.interactive) {
    throw new Error(
      'Cloudflare authentication is required. Set CLOUDFLARE_API_TOKEN.',
    )
  }

  await cf.inherit('auth login')
}
