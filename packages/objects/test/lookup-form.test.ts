import { ApplicationForm, Controller, type Form, routes } from '@pistonjs/core'
import { beforeEach, expect, test } from 'vitest'
import * as z from 'zod'
import { TenantStore } from './inside-fixture.js'
import { resetRegistry } from './registry-storage.js'

beforeEach(resetRegistry)

class SignUpForm extends ApplicationForm.fields({ domain: z.string() }) {}

function signUpView({ form }: { readonly form: Form<SignUpForm> }): string {
  return `value=${String(form.input('domain').value)} errors=${form.errors('domain').join()}`
}

class TenantsController extends Controller {
  new(): Promise<Response> {
    return this.render(signUpView, { form: this.form(SignUpForm) })
  }

  async create(): Promise<Response> {
    const { domain } = await this.params.parse(SignUpForm)
    await TenantStore.create({ domain })

    return this.redirect('/')
  }
}

test('a form shows that the lookup of an object is taken', async () => {
  await TenantStore.create({ domain: 'acme.example' })
  const app = routes((r) => r.resources(TenantsController))

  const response = await app.request('/tenants', {
    method: 'POST',
    headers: { accept: 'text/html' },
    body: new URLSearchParams({ domain: 'acme.example' }),
  })

  expect(response.status).toBe(422)

  expect(await response.text()).toContain(
    'value=acme.example errors=Already taken',
  )
})
