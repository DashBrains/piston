const unchanged = new Set([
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

const singulars = new Map(
  Object.entries({
    aliases: 'alias',
    analyses: 'analysis',
    bonuses: 'bonus',
    buses: 'bus',
    caches: 'cache',
    calories: 'calorie',
    campuses: 'campus',
    children: 'child',
    cookies: 'cookie',
    crises: 'crisis',
    data: 'datum',
    feet: 'foot',
    halves: 'half',
    heroes: 'hero',
    indices: 'index',
    knives: 'knife',
    leaves: 'leaf',
    lives: 'life',
    matrices: 'matrix',
    media: 'medium',
    men: 'man',
    mice: 'mouse',
    movies: 'movie',
    people: 'person',
    pies: 'pie',
    potatoes: 'potato',
    quizzes: 'quiz',
    shelves: 'shelf',
    statuses: 'status',
    teeth: 'tooth',
    ties: 'tie',
    tomatoes: 'tomato',
    viruses: 'virus',
    wives: 'wife',
    wolves: 'wolf',
    women: 'woman',
    zombies: 'zombie',
  }),
)

const singularWords = new Set(singulars.values())

const plurals = new Map(
  [...singulars].map(([plural, single]) => [single, plural]),
)

export function resourceName(className: string): string {
  return snakeCase(className.replace(/Controller$/, ''))
}

export function snakeCase(name: string): string {
  return name
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
}

export function singularName(name: string): string {
  const words = name.split('_')
  const last = words.pop() ?? ''

  return [...words, singular(last)].join('_')
}

export function pluralName(name: string): string {
  const words = name.split('_')
  const last = words.pop() ?? ''

  return [...words, plural(last)].join('_')
}

export function parentId(name: string): string {
  const words = name.split(/[_-]+/).filter(Boolean)
  const last = words.pop() ?? ''

  const camel = [...words, singular(last)].map((word, i) =>
    i === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1),
  )

  return `${camel.join('')}Id`
}

function singular(word: string): string {
  if (unchanged.has(word) || singularWords.has(word)) return word

  const irregular = singulars.get(word)

  if (irregular) return irregular
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`
  if (/(ss|x|zz|ch|sh)es$/.test(word)) return word.slice(0, -2)
  if (/[^s]s$/.test(word) && !/(us|is)$/.test(word)) return word.slice(0, -1)

  return word
}

function plural(word: string): string {
  if (unchanged.has(word)) return word

  const irregular = plurals.get(word)

  if (irregular !== undefined) return irregular
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`

  return `${word}s`
}
