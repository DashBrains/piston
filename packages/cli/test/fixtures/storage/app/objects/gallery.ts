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

  async temporaryImageURL(id: number): Promise<string> {
    return (await this.photo(id)).image.temporaryUrl({
      expiresIn: '15 minutes',
    })
  }

  async undoRemoval(id: number): Promise<void> {
    const undo = new Error('Undo removal')

    try {
      await this.transaction(async () => {
        await (await this.photo(id)).destroy()
        throw undo
      })
    } catch (error) {
      if (error !== undo) throw error
    }
  }

  scheduleRemoval(id: number): Promise<void> {
    return this.laterIn('1 minute', 'undoRemoval', id)
  }
}
