import { expect, test } from 'vitest'

test('two models that refer to each other load their records', async () => {
  const author = await Author.create({ name: 'Ada' })
  const first = await Book.create({ title: 'First', authorId: author.id })
  await Book.create({ title: 'Second', authorId: author.id })
  await author.update({ bestBookId: first.id })

  const found = await Author.include('books', 'bestBook').find(author.id)
  expect(found.books.map(({ title }) => title)).toEqual(['First', 'Second'])
  expect(found.bestBook?.title).toBe('First')

  const books = await Book.byAge()
    .where({ authorId: author.id })
    .include('author')

  expect(books.map((book) => book.author.name)).toEqual(['Ada', 'Ada'])
  expect((await first.author).name).toBe('Ada')
})

test('the migrated tables reject what the models refuse', async () => {
  const author = await Author.create({ name: 'Ada' })
  const isbn = '9780000000001'
  await Book.create({ title: 'First', isbn, authorId: author.id })

  await expect(
    Book.create({ title: 'Second', isbn, authorId: author.id }),
  ).rejects.toMatchObject({ errors: { isbn: ['Already taken'] } })

  await expect(
    Book.create({ title: 'Third', authorId: 99 }),
  ).rejects.toMatchObject({ errors: { authorId: ['Does not exist'] } })

  await expect(
    Book.create({ title: '', authorId: author.id, isbn: '1' }),
  ).rejects.toBeInstanceOf(RecordInvalid)

  await expect(author.destroy()).rejects.toBeInstanceOf(RecordHasChildren)
})
