import {
  type Context,
  type ExecutionContext,
  type Hono,
  type MiddlewareHandler,
} from 'hono'

/** Runs a POST form as the PATCH, PUT or DELETE that its `_method` names. */
export function formMethod(app: Hono): MiddlewareHandler {
  return async (c, next) => {
    const method = await methodOf(c)

    if (method !== 'PATCH' && method !== 'PUT' && method !== 'DELETE') {
      return next()
    }

    // Hono's own override accepts any HTTP verb and rebuilds the form body.
    return app.fetch(
      new Request(c.req.raw, { method }),
      c.env,
      executionContext(c),
    )
  }
}

async function methodOf(c: Context): Promise<unknown> {
  const [type = ''] = (c.req.header('content-type') ?? '').split(';')

  switch (type.trim().toLowerCase()) {
    case 'application/x-www-form-urlencoded':
      return new URLSearchParams(await c.req.raw.clone().text()).get('_method')
    // Finding a field would hold an upload in memory before any action runs.
    case 'multipart/form-data':
      return c.req.query('_method')
    default:
      return undefined
  }
}

function executionContext(c: Context): ExecutionContext | undefined {
  // Hono's app.request() also works without a Worker execution context.
  try {
    return c.executionCtx
  } catch {
    return undefined
  }
}
