export class Photo extends ApplicationModel.fields({
  previewImage: file().mime(['image/png']).public(),
  image: file().mime(['image/png', 'image/jpeg']).required(),
}) {}
