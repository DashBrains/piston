import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

class AnswerSent extends Error {}

const stateFile = 'account.json'
const workerFile = '.cloudflare/output/v1/workers/default/worker.config.json'
const state = JSON.parse(readFileSync(stateFile, 'utf8'))
const args = process.argv.slice(2)
const account = process.env.CLOUDFLARE_ACCOUNT_ID

state.calls.push({ args, ...(account ? { account } : {}) })
save()

try {
  if (matches('auth', 'whoami', '--json')) {
    answer({
      authenticated: !state.signedOut,
      ...(state.signedOut
        ? {}
        : { tokenValid: true, accounts: state.accounts }),
    })
  } else if (matches('auth', 'login')) {
    state.signedOut = false
    save()
    process.stdout.write('Signed in to Cloudflare.\n')
  } else if (!state.accounts.some(({ id }) => id === account)) {
    fail('Wrong Cloudflare account.', 403)
  } else if (state.signedOut) {
    fail('No authentication token found.', undefined, undefined, process.stdout)
  } else if (matches('workers', 'deployments', 'list', '--worker')) {
    if (state.invalidDeployment) answer({ result: [] })

    const live = workerState(flag('--worker'))

    if (live === undefined) {
      fail('This Worker does not exist on your account.', 404, 10007)
    }

    answer(
      {
        deployments: [
          {
            id: 'deployment',
            versions: state.split
              ? [
                  { version_id: live.id, percentage: 90 },
                  { version_id: 'other-version', percentage: 10 },
                ]
              : [
                  { version_id: 'rolled-back', percentage: 0 },
                  { version_id: live.id, percentage: 100 },
                ],
          },
          {
            id: 'earlier-deployment',
            versions: [{ version_id: 'previous', percentage: 100 }],
          },
        ],
      },
      { page: 1, per_page: 10, total_count: 2, total_pages: 1 },
    )
  } else if (matches('workers', 'versions', 'get') && flag('--worker')) {
    const live = workerState(flag('--worker'))

    if (args[3] === 'other-version' && state.split) answer({ bindings: [] })
    if (args[3] !== live?.id) fail('Wrong version.')

    answer(live)
  } else if (matches('workers', 'secrets', 'list', '--worker')) {
    const worker = flag('--worker')

    const secrets =
      state.workerSecrets && Object.hasOwn(state.workerSecrets, worker)
        ? state.workerSecrets[worker]
        : worker === 'blog'
          ? state.secrets
          : []

    answer(secrets.map((name) => ({ name, type: 'secret_text' })))
  } else if (matches('d1', 'list', '--name')) {
    const matches = state.d1.filter(({ name }) => name.includes(flag('--name')))
    numberPage(matches)
  } else if (matches('d1', 'get')) {
    answer(state.d1.find(({ uuid }) => uuid === args[2]))
  } else if (matches('r2', 'buckets', 'list', '--name-contains')) {
    const matches = state.r2.filter(({ name }) =>
      name.includes(flag('--name-contains')),
    )

    const index = Number(flag('--cursor') ?? 0)
    const cursor = index + 1 < matches.length ? String(index + 1) : undefined

    answer(
      { buckets: matches.slice(index, index + 1) },
      { total_count: matches.length, cursor },
    )
  } else if (matches('kv', 'namespaces', 'list', '--page')) {
    numberPage(state.kv)
  } else if (matches('queues', 'list', '--name')) {
    const queues = state.queues.filter(
      ({ queue_name }) => queue_name === flag('--name'),
    )

    if (flag('--page') === undefined) answer(queues)

    numberPage(queues)
  } else if (matches('queues', 'messages', 'bulk-push', '--queue-id')) {
    const queue = flag('--queue-id')
    const messages = JSON.parse(readFileSync(flag('--messages:file'), 'utf8'))

    if (
      !state.queues.some(({ queue_id }) => queue_id === queue) ||
      messages.length === 0 ||
      messages.length > 100 ||
      messages.some(
        ({ body, content_type }) =>
          content_type !== 'json' || typeof body !== 'object',
      )
    ) {
      fail('Invalid message batch.')
    }

    if (state.pushFailure === messages[0].body.job) fail('Queue push failed.')

    state.sentBatches ??= []
    state.sentBatches.push({ queue, messages })

    if (state.jobsFailAgain) {
      const id = Math.max(...state.failedJobs.map((row) => row.id)) + 1
      state.failedJobs.push({ ...state.failedJobs[0], id })
    }

    save()

    throw new AnswerSent()
  } else if (matches('d1', 'create', '--name')) {
    const name = flag('--name')

    if (state.d1.some((database) => database.name === name)) {
      fail(
        `Database with name: '${name}' already exists`,
        409,
        7502,
        process.stdout,
      )
    }

    const uuid = `11111111-0000-4000-8000-${String(state.d1.length + 1).padStart(12, '0')}`
    add('d1', { name, uuid, jurisdiction: flag('--jurisdiction') ?? null })
  } else if (matches('r2', 'buckets', 'create', '--name')) {
    // R2 blocks a deleted bucket's name for a minute.
    if (state.createFailure) fail('Bucket was deleted.', 409, 10074)

    add('r2', { name: flag('--name') })
  } else if (matches('kv', 'namespaces', 'create', '--title')) {
    add('kv', {
      title: flag('--title'),
      id: `namespace-${state.kv.length + 1}`,
    })
  } else if (matches('queues', 'create', '--queue-name')) {
    add('queues', {
      queue_name: flag('--queue-name'),
      queue_id: `queue-${state.queues.length + 1}`,
    })
  } else if (matches('d1', 'query') && flag('--sql')) {
    const dbId = args[2]
    requireDatabase(dbId)
    const sql = flag('--sql')
    const applied = appliedFor(dbId)

    if (
      sql ===
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'"
    ) {
      answer([
        {
          success: true,
          results: applied ? [{ name: 'd1_migrations' }] : [],
        },
      ])
    }

    if (sql === 'SELECT name FROM d1_migrations ORDER BY id' && applied) {
      answer([{ success: true, results: applied.map((name) => ({ name })) }])
    }

    const registry =
      /^SELECT id, uuid FROM registered_objects WHERE object_class = \? AND state = 'ready' AND id > \? ORDER BY id LIMIT (\d+)$/.exec(
        sql,
      )

    if (registry !== null) {
      if (state.registeredObjects === undefined) {
        fail('no such table: registered_objects: SQLITE_ERROR')
      }

      const [objectClass, after] = args.slice(args.indexOf('--params') + 1)

      const results = state.registeredObjects
        .filter(
          (row) =>
            row.object_class === objectClass &&
            row.state === 'ready' &&
            row.id > Number(after),
        )
        .sort((left, right) => left.id - right.id)
        .slice(0, Number(registry[1]))
        .map(({ id, uuid }) => ({ id, uuid }))

      answer([{ success: true, results }])
    }

    if (sql.includes('failed_jobs')) {
      if (state.missingFailedJobsTable) {
        fail('no such table: failed_jobs: SQLITE_ERROR', 400, 7500)
      }

      const rows = sortedFailedJobs(dbId)

      if (sql === 'SELECT id FROM failed_jobs ORDER BY id') {
        answer([{ success: true, results: rows.map(({ id }) => ({ id })) }])
      }

      const page =
        /^SELECT \* FROM failed_jobs WHERE id IN \(([\d, ]+)\) ORDER BY id$/.exec(
          sql,
        )

      if (page !== null) {
        const ids = page[1].split(', ').map(Number)
        const results = rows.filter(({ id }) => ids.includes(id))

        answer([{ success: true, results }])
      }

      const id = Number(
        /^DELETE FROM failed_jobs WHERE id = (\d+)$/.exec(sql)?.[1],
      )

      if (state.deleteFailure === id) fail('D1 delete failed.', 500)

      removeFailedJob(dbId, id)
      save()
      answer([{ success: true, results: [] }])
    }

    fail('Unexpected SQL.')
  } else if (
    matches('d1', 'migrations', 'apply') &&
    flag('--dir') === 'db/migrate'
  ) {
    const dbId = args[3]
    requireDatabase(dbId)

    if (process.stdin.isTTY) fail('Migrations need non-interactive input.')

    const appliedList = ensureApplied(dbId)
    const applied = []

    for (const name of readdirSync('db/migrate').sort()) {
      if (appliedList.includes(name)) continue

      if (name === state.migrationFailure) {
        save()
        process.stderr.write('? Apply migrations? Using fallback value: yes.\n')

        const body = {
          messages: [],
          result: [],
          success: false,
          errors: [
            {
              code: 7500,
              message: 'no such table: missing_posts: SQLITE_ERROR',
            },
          ],
        }

        fail(`Status code: 400\nBody: ${JSON.stringify(body, null, 2)}`)
      }

      appliedList.push(name)
      applied.push({ name, status: '✅' })
    }

    save()
    answer(applied)
  } else if (matches('deploy', '--prebuilt', '--no-provision')) {
    const settings = JSON.parse(
      readFileSync('.cloudflare/output/v1/config.json', 'utf8'),
    ).settings

    if (settings?.accountId && settings.accountId !== account) {
      fail('The build targets a different Cloudflare account.')
    }

    const config = JSON.parse(readFileSync(workerFile, 'utf8'))

    if (state.publishFailure === 'before') publishFailure()

    if (state.publishFailure === 'declined') {
      process.stdout.write('Deploy complete\n')
      throw new AnswerSent()
    }

    for (const { type, name } of config.triggers ?? []) {
      if (type !== 'queue') continue
      if (state.queues.some(({ queue_name }) => queue_name === name)) continue

      fail(`Queue "${name}" does not exist.`)
    }

    state.published = config

    const deployed = {
      id: `version-${state.calls.length}`,
      exports: config.exports ?? {},
      bindings: Object.entries(config.env ?? {}).map(([name, binding]) => {
        switch (binding.type) {
          case 'd1':
            return { name, type: 'd1', database_id: binding.id, id: binding.id }
          case 'r2':
            return {
              name,
              type: 'r2_bucket',
              bucket_name: binding.name,
              ...(binding.jurisdiction
                ? { jurisdiction: binding.jurisdiction }
                : {}),
            }
          case 'kv':
            return { name, type: 'kv_namespace', namespace_id: binding.id }
          case 'queue':
            return { name, type: 'queue', queue_name: binding.name }
          case 'secret':
            return { name, type: 'secret_text' }
          case 'text':
            return { name, type: 'plain_text', text: binding.value }
          default:
            return { name, type: binding.type }
        }
      }),
    }

    if (config.name === 'blog') {
      state.live = deployed

      if (state.workers && Object.hasOwn(state.workers, 'blog')) {
        state.workers.blog = deployed
      }
    } else {
      state.workers = { ...state.workers, [config.name]: deployed }
    }

    save()

    if (state.publishFailure === 'after') publishFailure()

    process.stdout.write(`https://${config.name}.example.workers.dev\n`)
  } else {
    fail(`Unexpected cf command ${args.join(' ')}.`)
  }
} catch (cause) {
  if (!(cause instanceof AnswerSent)) throw cause
}

function workerState(name) {
  if (name === 'blog') return state.workers?.blog ?? state.live

  return state.workers?.[name]
}

function appliedFor(id) {
  if (state.appliedByDatabase) return state.appliedByDatabase[id]

  return state.applied
}

function ensureApplied(id) {
  if (state.appliedByDatabase) {
    state.appliedByDatabase[id] ??= []

    return state.appliedByDatabase[id]
  }

  state.applied ??= []

  return state.applied
}

function sortedFailedJobs(id) {
  const rows = state.failedJobsByDatabase
    ? (state.failedJobsByDatabase[id] ?? [])
    : (state.failedJobs ?? [])

  return [...rows].sort((left, right) => left.id - right.id)
}

function removeFailedJob(dbId, rowId) {
  if (state.failedJobsByDatabase) {
    state.failedJobsByDatabase[dbId] = (
      state.failedJobsByDatabase[dbId] ?? []
    ).filter((row) => row.id !== rowId)

    return
  }

  state.failedJobs = (state.failedJobs ?? []).filter((row) => row.id !== rowId)
}

function matches(...words) {
  return words.every((word, index) => word === args[index])
}

function flag(name) {
  const index = args.indexOf(name)

  return index === -1 ? undefined : args[index + 1]
}

function save() {
  writeFileSync(stateFile, JSON.stringify(state))
}

function answer(value, metadata) {
  if (metadata)
    process.stderr.write(`result_info: ${JSON.stringify(metadata)}\n`)

  process.stdout.write(`${JSON.stringify(value)}\n`)
  throw new AnswerSent()
}

function fail(message, status, code, stream = process.stderr) {
  stream.write(
    `${JSON.stringify({
      error: {
        kind: status ? 'api' : 'command',
        message,
        status,
        errors: code ? [{ code }] : undefined,
      },
    })}\n`,
  )

  // cf can write a notice after its error.
  stream.write('A notice with a brace }.\n')
  process.exitCode = 1
  throw new AnswerSent()
}

function add(kind, entry) {
  state[kind].push(entry)
  save()
  answer(entry)
}

function numberPage(items) {
  const page = Number(flag('--page'))

  answer(items.slice(page - 1, page), {
    page,
    per_page: 1,
    total_count: items.length,
  })
}

function requireDatabase(id) {
  if (!state.d1.some(({ uuid }) => uuid === id)) fail('Unknown D1 database.')
}

function publishFailure() {
  process.stderr.write('Cloudflare could not finish the deploy.\n')
  process.exitCode = 1
  throw new AnswerSent()
}
