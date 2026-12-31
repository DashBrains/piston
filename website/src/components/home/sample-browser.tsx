import { useState, type ReactElement } from 'react'

import { type HighlightedSample } from '@/lib/samples'

interface SampleBrowserProps {
  readonly samples: readonly HighlightedSample[]
}

function sampleId(sample: HighlightedSample): string {
  return `${sample.folder}/${sample.file}`
}

export function SampleBrowser({ samples }: SampleBrowserProps): ReactElement {
  const [selectedId, setSelectedId] = useState<string>()

  const selected =
    samples.find((sample) => sampleId(sample) === selectedId) ?? samples[0]

  return (
    <div className="grid lg:grid-cols-[15rem_minmax(0,1fr)_20rem]">
      <nav
        aria-label="Example files"
        className="border-enamel-line border-b p-4 font-mono text-[0.8125rem] lg:border-r lg:border-b-0 lg:p-6"
      >
        <p className="text-enamel-soft mb-2 hidden lg:block">app/</p>
        <ul className="flex flex-wrap gap-1 lg:flex-col">
          {samples.map((sample) => {
            const isSelected = sample === selected

            return (
              <li key={sampleId(sample)}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedId(sampleId(sample))}
                  className="text-enamel-soft hover:text-enamel-text focus-visible:outline-marker aria-pressed:border-marker aria-pressed:text-enamel-text w-full cursor-pointer border-l-2 border-transparent py-1.5 pr-2 pl-3 text-left focus-visible:outline-2"
                >
                  {sample.folder}/<wbr />
                  {sample.file}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      {selected && (
        <>
          <div
            className="sample-code min-w-0 overflow-x-auto p-5 lg:min-h-[29rem] lg:p-8"
            // The markup comes from Shiki, run on the samples in this repository.
            dangerouslySetInnerHTML={{ __html: selected.html }}
          />
          <section
            aria-live="polite"
            className="border-enamel-line border-t p-6 lg:border-t-0 lg:border-l lg:p-8"
          >
            <h2 className="mb-4 text-lg font-semibold">Piston sets up</h2>
            <ul className="text-enamel-soft flex flex-col gap-3 text-[0.9375rem] leading-snug">
              {selected.sets.map((item) => (
                <li key={item} className="border-enamel-line border-t pt-3">
                  {item}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
