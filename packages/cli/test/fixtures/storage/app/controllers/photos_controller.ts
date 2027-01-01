export class PhotosController extends ApplicationController {
  async create() {
    return Photo.create(
      await this.params.permit(Photo, 'image', 'previewImage'),
    )
  }

  async show() {
    const photo = await Photo.find(this.params.id)

    return photo.image
  }

  async destroy() {
    await Gallery.current().transaction(async () => {
      await (await Photo.find(this.params.id)).destroy()
    })
  }
}
