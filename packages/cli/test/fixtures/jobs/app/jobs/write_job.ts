import { env } from 'cloudflare:workers'
import * as z from 'zod'

export class WriteJob extends ApplicationJob.args({
  id: z.int(),
  follow: z.boolean().optional(),
  fail: z.enum(['once', 'always', 'missing']).optional(),
}) {
  static override retries = 1

  async perform(): Promise<void> {
    const { id, follow, fail } = this.args

    if (fail === 'missing') throw new RecordNotFound('JobRun', id)
    if (fail === 'always') throw new Error('The write failed.')

    const entry = await env.DB.prepare(
      'INSERT INTO job_runs (job_id) VALUES (?) RETURNING seq',
    )
      .bind(id)
      .first<{ seq: number }>()

    if (entry === null) throw new Error('The attempt was not recorded.')

    if (fail === 'once') {
      const previous = await env.DB.prepare(
        'SELECT seq FROM job_runs WHERE job_id = ? AND seq < ?',
      )
        .bind(id, entry.seq)
        .first()

      if (previous === null) throw new Error('The first attempt failed.')
    }

    await env.DB.prepare('UPDATE job_runs SET completed = 1 WHERE seq = ?')
      .bind(entry.seq)
      .run()

    if (follow) await WriteJob.later({ id: id + 10 })
  }
}
