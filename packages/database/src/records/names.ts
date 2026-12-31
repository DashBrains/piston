const uncountable = new Set([
  'equipment',
  'fish',
  'information',
  'money',
  'news',
  'police',
  'rice',
  'series',
  'sheep',
  'species',
])

const irregular: Readonly<Record<string, string>> = {
  analysis: 'analyses',
  child: 'children',
  crisis: 'crises',
  datum: 'data',
  foot: 'feet',
  half: 'halves',
  hero: 'heroes',
  index: 'indices',
  knife: 'knives',
  leaf: 'leaves',
  life: 'lives',
  man: 'men',
  matrix: 'matrices',
  medium: 'media',
  mouse: 'mice',
  person: 'people',
  potato: 'potatoes',
  quiz: 'quizzes',
  shelf: 'shelves',
  tomato: 'tomatoes',
  tooth: 'teeth',
  wife: 'wives',
  wolf: 'wolves',
  woman: 'women',
}

/** `publishedAt` becomes `published_at`. */
export function columnName(field: string): string {
  return snakeCase(field)
}

/** The parent `post` has its ID in the field `postId`. */
export function foreignKeyOf(parent: string): string {
  return `${parent}Id`
}

/** `BlogPost` becomes `blog_posts`. */
export function tableName(className: string): string {
  const words = snakeCase(className).split('_')
  const last = words.pop() ?? ''

  return [...words, plural(last)].join('_')
}

function snakeCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}

function plural(word: string): string {
  if (uncountable.has(word)) return word
  if (Object.hasOwn(irregular, word)) return irregular[word] ?? word
  if (/[^aeiou]y$/.test(word)) return word.replace(/y$/, 'ies')
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`

  return `${word}s`
}
