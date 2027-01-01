export class Gallery extends ApplicationObject {
  static models = [Photo]
  static lookup = ['name'] as const
}
