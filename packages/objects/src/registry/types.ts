import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { type ObjectStub } from '../rpc/client.js'

export type RegisteredClass<
  T extends DurableObject<unknown> = DurableObject<unknown>,
> = ObjectClass<T> & { readonly lookup: readonly string[] }

export type UnregisteredClass<T extends DurableObject<unknown>> =
  ObjectClass<T> & { readonly lookup?: undefined }

export type LookupValues<Keys extends readonly string[]> = Readonly<
  Record<Keys[number], string>
>

export type LookupInput<
  Keys extends readonly string[],
  Input extends LookupValues<Keys>,
> = Input & Record<Exclude<keyof Input, Keys[number]>, never>

export type CreateArguments<
  Keys extends readonly string[],
  Input extends LookupValues<Keys>,
> = number extends Keys['length']
  ? [lookup: 'Declare static lookup with as const.']
  : Keys extends readonly []
    ? []
    : [lookup: LookupInput<Keys, Input>]

export type AddressedObject<T extends DurableObject<unknown>> =
  ObjectStub<T> & { readonly id: string }

export type RegisteredObjectHandle<
  T extends DurableObject<unknown>,
  Keys extends readonly string[],
> = AddressedObject<T> & {
  readonly lookup: LookupValues<Keys>
  rename<const Input extends LookupValues<Keys>>(
    lookup: number extends Keys['length']
      ? 'Declare static lookup with as const.'
      : Keys extends readonly []
        ? never
        : LookupInput<Keys, Input>,
  ): Promise<RegisteredObjectHandle<T, Keys>>
  destroy(): Promise<void>
}
