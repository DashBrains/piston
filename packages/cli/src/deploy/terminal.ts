import { createInterface } from 'node:readline/promises'

export interface DeployTerminal {
  readonly interactive: boolean
  write(message: string): void
  ask(message: string): Promise<string>
}

export const terminal: DeployTerminal = {
  get interactive() {
    return Boolean(
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      (!process.env.CI || ['false', '0'].includes(process.env.CI)),
    )
  },
  write(message) {
    process.stdout.write(`${message}\n`)
  },
  async ask(message) {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    })

    try {
      return (
        await prompt.question(message, {
          signal: closedSignal(prompt),
        })
      ).trim()
    } catch (cause) {
      throw new Error('Deployment cancelled.', { cause })
    } finally {
      prompt.close()
    }
  },
}

function closedSignal(prompt: ReturnType<typeof createInterface>): AbortSignal {
  const controller = new AbortController()
  prompt.once('close', () => controller.abort())

  return controller.signal
}
