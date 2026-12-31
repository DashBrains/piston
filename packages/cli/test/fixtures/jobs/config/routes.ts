export default routes((r) => {
  r.post('/jobs/:id', async (c) => {
    await c.env.DB.exec(
      'CREATE TABLE IF NOT EXISTS job_runs (seq INTEGER PRIMARY KEY, job_id INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0);',
    )

    const id = Number(c.req.param('id'))

    if (c.req.query('background')) {
      c.executionCtx.waitUntil(
        scheduler.wait(20).then(() => WriteJob.later({ id })),
      )

      return c.body(null, 202)
    }

    if (c.req.query('retry')) await WriteJob.later({ id, fail: 'once' })
    else await WriteJob.later({ id, follow: true })

    return c.body(null, 202)
  })

  r.get('/jobs', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT job_id, completed FROM job_runs ORDER BY seq',
    ).all()

    return c.json(results)
  })
})
