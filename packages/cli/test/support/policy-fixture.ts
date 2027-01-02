import { writeAuthFixture } from './auth-fixture.js'

export function writePolicyFixture(root: string): void {
  writeAuthFixture(
    root,
    'app/policies/note_access_policy.ts',
    `export class NoteAccessPolicy extends ApplicationPolicy {
  async show(id: string): Promise<boolean> {
    const note = await Note.find(id)
    return new NotePolicy(this.user).update(note)
  }

  hidden(): never {
    throw new RouteNotFound()
  }

  truthy(): boolean {
    return JSON.parse('"yes"')
  }
}
`,
  )

  writeAuthFixture(
    root,
    'app/controllers/note_access_controller.ts',
    `export class NoteAccessController extends ApplicationController {
  async show() {
    await this.authorize(NoteAccessPolicy, 'show', this.params.id)
    return { allowed: true }
  }

  async editability() {
    const note = await Note.find(this.params.id)
    return { canEdit: await this.allows(NotePolicy, 'update', note) }
  }

  async hidden() {
    await this.allows(NoteAccessPolicy, 'hidden')
  }

  async truthy() {
    await this.authorize(NoteAccessPolicy, 'truthy')
  }
}
`,
  )

  writeAuthFixture(
    root,
    'test/policy_integration_test.ts',
    `import { expect, test } from 'vitest'
import { signIn } from './support/sign_in.js'

test('policy rules run for the signed-in user and wait for a database query', async () => {
  const owner = await UserFactory.create()
  const note = await NoteFactory.create({ authorId: owner.id })
  const url = '/check-note/' + note.id

  assertRedirect(await request.get(url), '/sign-in?return_to=' + encodeURIComponent(url), 302)

  const ownerBrowser = await signIn(owner)
  const allowed = await ownerBrowser.json.get(url)
  expect(allowed.status).toBe(200)
  expect(await allowed.json()).toEqual({ allowed: true })

  const visitor = await signIn(await UserFactory.create())
  const page = await visitor.get(url)
  expect(page.status).toBe(403)
  expect(page.headers.get('content-type')).toContain('text/html')
  expect(await page.text()).toContain('You are not allowed to do that.')

  const json = await visitor.json.get(url)
  expect(json.status).toBe(403)
  expect(await json.json()).toEqual({
    error: { code: 'not_allowed', message: 'You are not allowed to do that.' },
  })

  const editability = await visitor.json.get('/editability/' + note.id)
  expect(editability.status).toBe(200)
  expect(await editability.json()).toEqual({ canEdit: false })

  expect((await visitor.json.get('/truthy-rule')).status).toBe(403)

  const hidden = await visitor.json.get('/hidden-note')
  expect(hidden.status).toBe(404)
  expect(await hidden.json()).toEqual({
    error: { code: 'route_not_found', message: 'Not found.' },
  })
})
`,
  )
}
