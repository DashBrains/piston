type Constructor = new (values: never) => object
type Fields<M extends Constructor> = Extract<
  ConstructorParameters<M>[0],
  object
>
type Overrides<F> = { [K in keyof F]?: F[K] | undefined }
type KnownFields<Value, F> = Value &
  Record<Exclude<keyof Value, keyof F>, never>

interface FactoryContext<F> {
  readonly index: number
  readonly values: Readonly<Overrides<F>>
}

interface Factory<F, Model> {
  create<V extends Overrides<F>>(values?: KnownFields<V, F>): Promise<Model>
  createMany(count: number): Promise<Model[]>
}

/** Creates records with a model's own validations and a fresh index per factory. */
export function factory<M extends Constructor, Defaults extends Fields<M>>(
  model: M & {
    create(values: NoInfer<Fields<M>>): Promise<NoInfer<InstanceType<M>>>
  },
  define: (
    context: FactoryContext<NoInfer<Fields<M>>>,
  ) =>
    | KnownFields<Defaults, Fields<M>>
    | Promise<KnownFields<Defaults, Fields<M>>>,
): Factory<Fields<M>, InstanceType<M>> {
  let index = 0

  async function create(
    supplied: Overrides<Fields<M>> = {},
  ): Promise<InstanceType<M>> {
    const values = { ...supplied }

    for (const field in values) {
      if (values[field] === undefined) delete values[field]
    }

    const defaults = await define({ index: ++index, values })

    return model.create(Object.assign({}, defaults, values))
  }

  async function createMany(count: number): Promise<InstanceType<M>[]> {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError('Give createMany a nonnegative whole number.')
    }

    const records: InstanceType<M>[] = []

    for (let i = 0; i < count; i += 1) records.push(await create())

    return records
  }

  return { create, createMany }
}
