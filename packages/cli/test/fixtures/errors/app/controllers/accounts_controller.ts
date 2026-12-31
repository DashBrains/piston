export class AccountsController extends ApplicationController {
  static before: Before<AccountsController> = [
    [
      () => {
        throw new PlanLimitReached('hook')
      },
      { only: ['hookError'] },
    ],
  ]

  rescue(error: unknown): Response | Promise<Response> {
    this.c.header('x-account-rescue', 'ran')

    if (error instanceof PlanLimitReached && error.plan === 'redirect') {
      return this.redirect('/billing')
    }

    if (error instanceof PlanLimitReached && error.plan === 'cookies') {
      this.c.header('set-cookie', 'context=1')

      return new Response('Upgrade first.', {
        status: 402,
        headers: { 'set-cookie': 'rescue=2', 'x-account-rescue': 'replaced' },
      })
    }

    if (
      error instanceof ApplicationError &&
      error.message === 'Break rescue.'
    ) {
      return Promise.reject(new Error('Rescue failed.'))
    }

    return super.rescue(error)
  }

  show(): void {}

  plan() {
    throw new PlanLimitReached(this.c.req.param('plan') ?? 'starter')
  }

  hookError(): void {}

  viewError(): Promise<Response> {
    return this.render(FailedView)
  }

  invalid() {
    throw new InvalidInput({ email: ['Enter an email address.'] })
  }

  badRescue() {
    throw new ApplicationError('Break rescue.')
  }

  crash() {
    throw new TypeError('Private crash details.', {
      cause: new Error('Private cause <script>.'),
    })
  }

  thrownValue() {
    throw 'A thrown value.'
  }
}

function FailedView(): never {
  throw new PlanLimitReached('view')
}
