export const signInSupportPath = 'test/support/sign_in.ts'

export function controllerTestClient(signedIn: boolean): {
  readonly client: string
  readonly setup: string
} {
  if (!signedIn) {
    return { client: 'request', setup: "import { expect, test } from 'vitest'" }
  }

  return {
    client: 'browser',
    setup: `import { type TestClient } from '@pistonjs/cli/testing'
import { beforeEach, expect, test } from 'vitest'
import { signIn } from '../support/sign_in.js'

let browser: TestClient

beforeEach(async () => {
  browser = await signIn(await UserFactory.create())
})`,
  }
}
