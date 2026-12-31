type Assign = (value: unknown) => void

const loaded = new Map<string, unknown>()
const waiting = new Map<string, Assign[]>()

/**
 * Makes an application class available to the files that use it. The build adds
 * this call to the end of each autoloaded file.
 */
export function define(name: string, value: object): void {
  // The production bundle renames a class when another file uses its name, and
  // Piston derives routes, tables and queues from class names.
  Object.defineProperty(value, 'name', { value: name, configurable: true })

  loaded.set(name, value)
  for (const assign of waiting.get(name) ?? []) assign(value)
}

/**
 * Assigns an application class now, or as soon as its file has loaded. The
 * build uses it for names inside functions, because an import there could close
 * a circle between a base class and its subclass.
 */
export function whenLoaded(name: string, assign: Assign): void {
  if (loaded.has(name)) assign(loaded.get(name))

  const assigns = waiting.get(name)

  if (assigns) assigns.push(assign)
  else waiting.set(name, [assign])
}
