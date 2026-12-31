// @ts-check
/** @satisfies {import('shiki/core').ThemeRegistration} */
export const piston = {
  name: 'piston',
  type: 'dark',
  colors: {
    'editor.background': '#230c0e',
    'editor.foreground': '#f4e9e7',
  },
  tokenColors: [
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: '#b79c99' },
    },
    {
      scope: ['keyword', 'storage', 'variable.language', 'constant.language'],
      settings: { foreground: '#ff9a4d' },
    },
    {
      scope: ['keyword.operator', 'storage.type.function.arrow'],
      settings: { foreground: '#f4e9e7' },
    },
    {
      scope: [
        'string',
        'punctuation.definition.string',
        'constant.other.symbol',
      ],
      settings: { foreground: '#a9cddd' },
    },
    {
      scope: ['constant.numeric', 'entity.name.tag', 'support.class.component'],
      settings: { foreground: '#ffffff' },
    },
  ],
}
