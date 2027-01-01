import { expect, test } from 'vitest'

test('sample files match the validation signatures and use their format extensions', async () => {
  for (const [type, extension] of [
    ['application/pdf', 'pdf'],
    ['application/x-pdf', 'pdf'],
    ['image/png', 'png'],
    ['image/jpeg', 'jpg'],
    ['image/jpg', 'jpg'],
    ['image/gif', 'gif'],
    ['image/webp', 'webp'],
    ['image/avif', 'avif'],
    ['image/avif-sequence', 'avif'],
    ['image/bmp', 'bmp'],
    ['image/vnd.microsoft.icon', 'ico'],
    ['audio/mp4', 'm4a'],
    ['video/quicktime', 'mov'],
    ['video/mp4', 'mp4'],
    ['video/x-m4v', 'm4v'],
    ['application/mp4', 'mp4'],
    ['audio/webm', 'webm'],
    ['video/webm', 'webm'],
    ['video/x-matroska', 'mkv'],
    ['audio/x-matroska', 'mka'],
    ['application/ogg', 'ogg'],
    ['audio/ogg', 'ogg'],
    ['video/ogg', 'ogv'],
    ['audio/opus', 'opus'],
    ['audio/mpeg', 'mp3'],
    ['audio/wav', 'wav'],
    ['audio/flac', 'flac'],
    ['audio/aac', 'aac'],
    ['audio/aacp', 'aac'],
  ] as const) {
    const sample = sampleFile(type)
    expect(sample.name).toBe(`sample.${extension}`)
    expect(sample.type).toBe(type)
    expect(await file().mime([type]).toZod().parseAsync(sample)).toBe(sample)
  }

  expect(sampleFile().name).toBe('sample.txt')
  expect(await sampleFile().text()).toBe('Sample file\n')
  expect(sampleFile('text/csv').name).toBe('sample.csv')
  expect(sampleFile('text/csv', 'report.csv').name).toBe('report.csv')
})
