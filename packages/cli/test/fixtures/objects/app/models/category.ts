export class Category extends ApplicationModel.fields({
  name: string().required().unique(),
}) {
  products = hasMany(() => Product, { onDelete: 'delete' })
}
