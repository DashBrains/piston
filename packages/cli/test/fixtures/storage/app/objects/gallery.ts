export class Gallery extends ApplicationObject {
  static models = [Photo]
  static lookup = ['name'] as const

  photo(id: number) {
    return Photo.find(id)
  }

  async photos() {
    return await Photo.order('id')
  }

  async image(id: number) {
    return (await this.photo(id)).image
  }

  async previewURL(id: number) {
    return (await this.photo(id)).previewImage?.url()
  }

  async undoRemoval(id: number): Promise<void> {
    await this.ctx.storage.transaction(async (txn) => {
      await (await this.photo(id)).destroy()
      txn.rollback()
    })
  }

  scheduleRemoval(id: number): Promise<void> {
    return this.laterIn('1 minute', 'undoRemoval', id)
  }
}
