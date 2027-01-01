interface Signature {
  readonly types: readonly [string, ...string[]]
  readonly description: string
  readonly matches: (bytes: Uint8Array) => boolean
  /** Other files can start with these bytes, so they only confirm a claim. */
  readonly isWeak?: true
}

const prefixBytes = 64

const signatures: readonly Signature[] = [
  {
    types: ['image/png', 'image/x-png'],
    description: 'PNG image',
    matches: magic(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  },
  {
    types: ['image/jpeg', 'image/jpg', 'image/pjpeg'],
    description: 'JPEG image',
    matches: magic(0xff, 0xd8, 0xff),
  },
  {
    types: ['image/gif'],
    description: 'GIF image',
    matches: (bytes) => ascii(bytes, 'GIF87a') || ascii(bytes, 'GIF89a'),
  },
  {
    types: ['image/webp'],
    description: 'WebP image',
    matches: (bytes) => riff(bytes, 'WEBP'),
  },
  {
    types: ['image/avif', 'image/avif-sequence'],
    description: 'AVIF image',
    matches: (bytes) => brands(bytes, 'avif', 'avis'),
  },
  {
    types: ['image/bmp', 'image/x-bmp', 'image/x-ms-bmp'],
    description: 'BMP image',
    isWeak: true,
    matches: (bytes) => ascii(bytes, 'BM'),
  },
  {
    types: ['image/vnd.microsoft.icon', 'image/x-icon'],
    description: 'ICO image',
    isWeak: true,
    matches: magic(0, 0, 1, 0),
  },
  {
    types: ['application/pdf', 'application/x-pdf'],
    description: 'PDF file',
    matches: (bytes) => ascii(bytes, '%PDF-'),
  },
  {
    types: ['audio/mp4', 'audio/m4a', 'audio/x-m4a'],
    description: 'M4A audio file',
    matches: (bytes) => brands(bytes, 'M4A ', 'M4B ', 'M4P '),
  },
  {
    types: ['video/quicktime', 'video/mov'],
    description: 'QuickTime video',
    matches: (bytes) => brands(bytes, 'qt  '),
  },
  {
    types: [
      'video/mp4',
      'video/x-m4v',
      'application/mp4',
      'audio/mp4',
      'audio/m4a',
      'audio/x-m4a',
      'video/quicktime',
      'video/mov',
    ],
    description: 'MP4 file',
    isWeak: true,
    matches: (bytes) => ascii(bytes, 'ftyp', 4),
  },
  {
    types: ['video/webm', 'audio/webm', 'video/x-matroska', 'audio/x-matroska'],
    description: 'WebM or Matroska file',
    matches: magic(0x1a, 0x45, 0xdf, 0xa3),
  },
  {
    types: ['application/ogg', 'audio/ogg', 'video/ogg', 'audio/opus'],
    description: 'Ogg file',
    matches: (bytes) => ascii(bytes, 'OggS'),
  },
  {
    types: ['audio/mpeg', 'audio/mp3', 'audio/x-mp3', 'audio/mpeg3'],
    description: 'MP3 audio file',
    isWeak: true,
    matches: (bytes) =>
      ascii(bytes, 'ID3') ||
      (bytes.length >= 4 &&
        bytes[0] === 0xff &&
        ((bytes[1] ?? 0) & 0xe0) === 0xe0 &&
        ((bytes[1] ?? 0) & 0x06) !== 0 &&
        ((bytes[2] ?? 0) & 0xf0) !== 0xf0 &&
        ((bytes[2] ?? 0) & 0x0c) !== 0x0c),
  },
  {
    types: ['audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave'],
    description: 'WAV audio file',
    matches: (bytes) => riff(bytes, 'WAVE'),
  },
  {
    types: ['audio/flac', 'audio/x-flac'],
    description: 'FLAC audio file',
    matches: (bytes) => ascii(bytes, 'fLaC'),
  },
  {
    types: ['audio/aac', 'audio/aacp', 'audio/x-aac'],
    description: 'AAC audio file',
    isWeak: true,
    matches: (bytes) =>
      ascii(bytes, 'ADIF') ||
      (bytes.length >= 7 &&
        bytes[0] === 0xff &&
        ((bytes[1] ?? 0) & 0xf6) === 0xf0),
  },
]

const inlineTypes = new Set(signatures.flatMap(({ types }) => types))

export function canOpenInline(type: string): boolean {
  return inlineTypes.has(type)
}

export function normalizedType(type: string): string {
  return (
    type.split(';', 1)[0]?.trim().toLowerCase() || 'application/octet-stream'
  )
}

export type MediaType = { type: string } | { error: string }

export async function detectType(file: File): Promise<MediaType> {
  const claimed = normalizedType(file.type)
  const prefix = new Uint8Array(await file.slice(0, prefixBytes).arrayBuffer())
  const found = signatures.filter(({ matches }) => matches(prefix))

  if (found.some(({ types }) => types.includes(claimed))) {
    return { type: claimed }
  }

  const detected = found.find(({ isWeak }) => isWeak !== true)

  if (detected !== undefined) return { type: detected.types[0] }

  const expected = signatures.find(({ types }) => types.includes(claimed))

  return expected === undefined
    ? { type: claimed }
    : { error: `Is not a valid ${expected.description}` }
}

function magic(...signature: number[]): Signature['matches'] {
  return (bytes) => signature.every((byte, i) => byte === bytes[i])
}

function ascii(bytes: Uint8Array, text: string, offset = 0): boolean {
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false
  }

  return true
}

function riff(bytes: Uint8Array, format: string): boolean {
  return ascii(bytes, 'RIFF') && ascii(bytes, format, 8)
}

function brands(bytes: Uint8Array, ...types: string[]): boolean {
  if (bytes.length < 16 || !ascii(bytes, 'ftyp', 4)) return false
  if (types.some((type) => ascii(bytes, type, 8))) return true

  // Major brand at offset 8; compatible brands follow the minor version.
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
  const end = Math.min(size, bytes.length)

  for (let offset = 16; offset + 4 <= end; offset += 4) {
    if (types.some((type) => ascii(bytes, type, offset))) return true
  }

  return false
}
