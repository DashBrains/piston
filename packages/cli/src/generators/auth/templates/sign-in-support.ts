import { signInSupportPath } from '../../controller-test-client.js'
import { type GeneratedFile } from '../../writer.js'

export const signInSupport: GeneratedFile = {
  path: signInSupportPath,
  content: `import { type TestClient } from '@pistonjs/cli/testing'

/** Returns a browser that is signed in as the user. */
export function signIn(user: User): Promise<TestClient> {
  return request.withCookies((cookies) => Session.start(user, cookies))
}
`,
}
