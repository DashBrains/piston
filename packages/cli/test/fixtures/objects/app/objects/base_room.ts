export abstract class BaseRoom extends ApplicationObject {
  roomKind(): string {
    return this.constructor.name
  }
}
