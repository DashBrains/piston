export class ValidRescue extends Controller {
  rescue(error: unknown) {
    return super.rescue(error)
  }
}

export class MissingReturn extends Controller {
  // @ts-expect-error An override must return the response.
  rescue(error: unknown) {
    super.rescue(error)
  }
}

export class MissingAsyncReturn extends Controller {
  // @ts-expect-error An async override must also return the response.
  async rescue(error: unknown) {
    await super.rescue(error)
  }
}
