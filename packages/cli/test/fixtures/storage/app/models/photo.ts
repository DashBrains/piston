export class Photo extends ApplicationModel.fields({
  image: file().mime(['image/png', 'image/jpeg']).required(),
}) {}
