import { createInterface } from 'node:readline/promises'

export const terminal = {
  get interactive(): boolean {
    return Boolean(
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      (!process.env.CI || ['false', '0'].includes(process.env.CI)),
    )
  },
  write(message: string): void {
    process.stdout.write(`${message}\n`)
  },
  async ask(message: string): Promise<string> {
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
      process.stdout.write('\n')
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
