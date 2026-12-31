import { type Context } from 'hono'
import { type Controller } from '../controllers/index.js'
import { answerRescueFailure } from './answer-error.js'
import { finishResponse, forgetBody } from './finish-response.js'
import { logError } from './log-error.js'

export async function runRescue(
  c: Context,
  error: unknown,
  controller: () => Controller,
): Promise<Response> {
  forgetBody(c)

  try {
    return finishResponse(c, await controller().rescue(error))
  } catch (failure) {
    // The first error may be why rescue failed, and nothing else reports it.
    if (failure !== error) logError(error)

    return finishResponse(c, await answerRescueFailure(failure, c))
  }
}
