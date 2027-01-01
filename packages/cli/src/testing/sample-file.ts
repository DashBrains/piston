type Sample = readonly [
  extension: string,
  contents: string | Uint8Array<ArrayBuffer>,
]

const images = {
  'image/png': [
    'png',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
  ],
  'image/jpeg': [
    'jpg',
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==',
  ],
  'image/gif': [
    'gif',
    'R0lGODdhAQABAIAAAAAAAAAAACH5BAQAAAAALAAAAAABAAEAAAICRAEAOw==',
  ],
  'image/webp': ['webp', 'UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAAcQEf0PRET/Aw=='],
} as const

const samples = new Map<string, Sample>([
  ...Object.entries(images).map(
    ([type, [extension, base64]]): [string, Sample] => [
      type,
      [
        extension,
        Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)),
      ],
    ],
  ),
  ['application/pdf', ['pdf', blankPDF()]],
  ['image/avif', ['avif', '\x00\x00\x00\x10ftypavif\x00\x00\x00\x00']],
  ['image/avif-sequence', ['avif', '\x00\x00\x00\x10ftypavis\x00\x00\x00\x00']],
  ['image/bmp', ['bmp', 'BM']],
  ['image/vnd.microsoft.icon', ['ico', '\x00\x00\x01\x00']],
  ['audio/mp4', ['m4a', '\x00\x00\x00\x10ftypM4A \x00\x00\x00\x00']],
  ['video/quicktime', ['mov', '\x00\x00\x00\x10ftypqt  \x00\x00\x00\x00']],
  ['video/mp4', ['mp4', '\x00\x00\x00\x10ftypisom\x00\x00\x00\x00']],
  ['video/x-m4v', ['m4v', '\x00\x00\x00\x10ftypisom\x00\x00\x00\x00']],
  ['application/mp4', ['mp4', '\x00\x00\x00\x10ftypisom\x00\x00\x00\x00']],
  ['video/webm', ['webm', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])]],
  ['audio/webm', ['webm', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])]],
  ['video/x-matroska', ['mkv', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])]],
  ['audio/x-matroska', ['mka', new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])]],
  ['application/ogg', ['ogg', 'OggS']],
  ['audio/ogg', ['ogg', 'OggS']],
  ['video/ogg', ['ogv', 'OggS']],
  ['audio/opus', ['opus', 'OggS']],
  ['audio/mpeg', ['mp3', 'ID3']],
  ['audio/wav', ['wav', 'RIFF\x00\x00\x00\x00WAVE']],
  ['audio/flac', ['flac', 'fLaC']],
  ['audio/aac', ['aac', 'ADIF']],
  ['audio/aacp', ['aac', 'ADIF']],
])

const aliases = new Map([
  ['image/x-png', 'image/png'],
  ['image/jpg', 'image/jpeg'],
  ['image/pjpeg', 'image/jpeg'],
  ['image/x-bmp', 'image/bmp'],
  ['image/x-ms-bmp', 'image/bmp'],
  ['image/x-icon', 'image/vnd.microsoft.icon'],
  ['application/x-pdf', 'application/pdf'],
  ['audio/m4a', 'audio/mp4'],
  ['audio/x-m4a', 'audio/mp4'],
  ['video/mov', 'video/quicktime'],
  ['audio/mp3', 'audio/mpeg'],
  ['audio/x-mp3', 'audio/mpeg'],
  ['audio/mpeg3', 'audio/mpeg'],
  ['audio/wave', 'audio/wav'],
  ['audio/x-wav', 'audio/wav'],
  ['audio/vnd.wave', 'audio/wav'],
  ['audio/x-flac', 'audio/flac'],
  ['audio/x-aac', 'audio/aac'],
])

export const sampleSignatureTypes: readonly string[] = [
  ...samples.keys(),
  ...aliases.keys(),
]

const textExtensions = new Map([
  ['application/json', 'json'],
  ['application/xml', 'xml'],
  ['image/svg+xml', 'svg'],
  ['text/csv', 'csv'],
  ['text/css', 'css'],
  ['text/html', 'html'],
  ['text/javascript', 'js'],
  ['text/markdown', 'md'],
  ['text/xml', 'xml'],
])

/** Makes a small upload fixture with the requested content type. */
export function sampleFile(
  type: `${string}/${string}` = 'text/plain',
  name?: string,
): File {
  const mediaType = type.split(';', 1)[0]?.trim().toLowerCase() ?? ''

  if (!/^[!#$%&'*+.^_`|~0-9a-z-]+\/[!#$%&'*+.^_`|~0-9a-z-]+$/.test(mediaType)) {
    throw new TypeError(
      "Give sampleFile() a MIME type such as sampleFile('image/png').",
    )
  }

  if (name?.trim() === '') {
    throw new TypeError('Give sampleFile() a non-empty name or omit it.')
  }

  const sample = samples.get(aliases.get(mediaType) ?? mediaType)

  const [extension, contents] = sample ?? [
    textExtensions.get(mediaType) ?? 'txt',
    'Sample file\n',
  ]

  return new File([contents], name ?? `sample.${extension}`, { type })
}

function blankPDF(): string {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1 1] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]

  let pdf = '%PDF-1.4\n'
  const entries = ['0000000000 65535 f \n']

  for (const [index, object] of objects.entries()) {
    entries.push(`${String(pdf.length).padStart(10, '0')} 00000 n \n`)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }

  return (
    pdf +
    `xref\n0 ${entries.length}\n${entries.join('')}` +
    `trailer\n<< /Size ${entries.length} /Root 1 0 R >>\n` +
    `startxref\n${pdf.length}\n%%EOF\n`
  )
}
