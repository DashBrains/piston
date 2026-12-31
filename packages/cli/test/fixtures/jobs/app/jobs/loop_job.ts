export class LoopJob extends ApplicationJob {
  async perform(): Promise<void> {
    await LoopJob.later()
  }
}
