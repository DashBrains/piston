import { PlanLimitReached } from './plan_limit_reached.js'

export class BillingUnavailable extends PlanLimitReached {
  static status = 503
}
