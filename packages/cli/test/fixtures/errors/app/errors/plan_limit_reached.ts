export class PlanLimitReached extends ApplicationError {
  static status = 402

  constructor(readonly plan: string) {
    super(`The ${plan} plan is full.`)
  }
}
