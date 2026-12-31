export class Product extends ApplicationModel.fields({
  name: string().required(),
  price: integer().default(0),
  category: belongsTo(() => Category).required(),
}) {}
