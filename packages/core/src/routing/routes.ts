import { Hono } from 'hono'
import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from '../controllers/controller.js'
import { runAction } from '../controllers/run-action.js'

export interface RouteBuilder {
  /** Answers `GET /` with an action. */
  root<C extends Controller>(
    controllerClass: ControllerClass<C>,
    action: ActionName<C>,
  ): void
}

/** Draws the application's routes and returns the Hono app that serves them. */
export function routes(draw: (r: RouteBuilder) => void): Hono {
  const app = new Hono()

  draw({
    root: (controllerClass, action) => {
      app.get('/', runAction(controllerClass, action))
    },
  })

  return app
}
