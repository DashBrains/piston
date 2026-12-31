import { Model, type Query } from '../../src/index.js'

export class ApplicationModel extends Model {
  static newest() {
    return this.order('id', 'desc')
  }

  /** Returns records of the model that it is called on. */
  static recent<M extends Model>(
    this: (abstract new (values: never) => M) & Pick<typeof Model, 'order'>,
  ): Query<M> {
    return this.order('createdAt', 'desc')
  }

  age(now: Date): number {
    return now.getTime() - this.createdAt.getTime()
  }

  describe(): string {
    return `${this.constructor.name} ${this.id} from ${this.updatedAt.toISOString()}`
  }
}
