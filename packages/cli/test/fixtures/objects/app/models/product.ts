export class Product extends ApplicationModel.fields({
  name: string().required(),
  price: integer().default(0),
  category: belongsTo(() => Category).required(),
}) {
  restock(add: number): Promise<void> {
    return Store.current().transaction(async () => {
      await this.reload()
      await this.update({ price: this.price + add })
    })
  }
}
