import toWav from 'audiobuffer-to-wav'

export function wavBlob(buf: AudioBuffer) {
  return new Blob([toWav(buf)], { type: 'audio/wav' })
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
