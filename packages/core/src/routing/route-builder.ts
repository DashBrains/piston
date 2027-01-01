import { type Handler, type MiddlewareHandler } from 'hono'
import {
  type ActionName,
  type Controller,
  type ControllerClass,
} from '../controllers/index.js'
import { type InsideChannelClass } from './channel.js'
import { type InsideObjectClass, type InsideSelector } from './inside.js'

type JoinPath<Prefix extends string, Path extends string> = Path extends
  '/' | ''
  ? Prefix extends ''
    ? '/'
    : Prefix
  : Path extends `/${infer Rest}`
    ? `${Prefix}/${Rest}`
    : `${Prefix}/${Path}`

export interface RouteMethod<Prefix extends string = ''> {
  <P extends string>(
    path: P,
    handler: Handler<{ Bindings: Cloudflare.Env }, JoinPath<Prefix, P>>,
  ): void
  <C extends Controller>(
    path: string,
    controllerClass: ControllerClass<C>,
    action: ActionName<NoInfer<C>>,
  ): void
}

export interface ResourceOptions {
  readonly path?: string | undefined
}

export interface RouteBuilder<Prefix extends string = ''> {
  /** Answers `GET /` (or the current prefix) with an action. */
  root<C extends Controller>(
    controllerClass: ControllerClass<C>,
    action: ActionName<NoInfer<C>>,
  ): void
  get: RouteMethod<Prefix>
  post: RouteMethod<Prefix>
  put: RouteMethod<Prefix>
  patch: RouteMethod<Prefix>
  delete: RouteMethod<Prefix>
  use(...handlers: MiddlewareHandler[]): void
  use(path: string, ...handlers: MiddlewareHandler[]): void
  scope<S extends string>(
    path: S,
    draw: (r: RouteBuilder<JoinPath<Prefix, S>>) => void,
  ): void
  /** Runs the routes inside the selected Durable Object instance. */
  inside<O extends InsideObjectClass>(
    objectClass: O,
    selector: InsideSelector<O, Prefix>,
    draw: (r: InsideRouteBuilder<O, Prefix>) => void,
  ): void
  resources(
    controllerClass: ControllerClass<Controller>,
    nested?: (r: RouteBuilder) => void,
  ): void
  resources(
    controllerClass: ControllerClass<Controller>,
    options: ResourceOptions,
    nested?: (r: RouteBuilder) => void,
  ): void
}

export interface InsideRouteBuilder<
  O extends InsideObjectClass,
  Prefix extends string = '',
> extends Omit<RouteBuilder<Prefix>, 'scope' | 'resources'> {
  channel(path: string, channel: InsideChannelClass<O>): void
  scope<S extends string>(
    path: S,
    draw: (r: InsideRouteBuilder<O, JoinPath<Prefix, S>>) => void,
  ): void
  resources(
    controllerClass: ControllerClass<Controller>,
    nested?: (r: InsideRouteBuilder<O>) => void,
  ): void
  resources(
    controllerClass: ControllerClass<Controller>,
    options: ResourceOptions,
    nested?: (r: InsideRouteBuilder<O>) => void,
  ): void
}
