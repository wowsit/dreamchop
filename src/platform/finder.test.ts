import { afterEach, describe, expect, it, vi } from 'vitest'
import { archiveQuery, licenseName, pickFiles, search, seconds } from './finder'

afterEach(() => vi.unstubAllGlobals())

describe('licenses', () => {
  it('keeps only those that allow making something new', () => {
    expect(licenseName('http://creativecommons.org/publicdomain/zero/1.0/')).toBe('Free')
    expect(licenseName('http://creativecommons.org/licenses/publicdomain/')).toBe('Free')
    expect(licenseName('https://creativecommons.org/licenses/by-nc-sa/3.0/')).toBe('CC BY-NC-SA')
    expect(licenseName('https://creativecommons.org/licenses/by-nc-nd/3.0/')).toBeNull()
    expect(licenseName(undefined)).toBeNull()
  })
})

describe('the Archive search', () => {
  it('typed signs never reach the search language', () => {
    expect(archiveQuery('soul") OR title:(x', 'songs')).toMatch(/title:\(soul\).* AND \(title:\(or\).* AND \(title:\(title\).* AND \(title:\(x\) OR creator:\(x\) OR subject:\(x\)\)$/)
    expect(archiveQuery('  ', 'drums')).not.toContain('creator:')
  })
  it('drops results without a usable license and reads lists', async () => {
    const docs = [
      { identifier: 'a', title: 'A', creator: ['Ann', 'Bo'], licenseurl: 'https://creativecommons.org/licenses/by/4.0/' },
      { identifier: 'b', title: 'B', licenseurl: 'https://creativecommons.org/licenses/by-nd/4.0/' },
    ]
    vi.stubGlobal('fetch', async () => Response.json({ response: { docs } }))
    expect(await search('archive', 'songs', 'x')).toEqual([{ id: 'a', url: 'https://archive.org/details/a', title: 'A', by: 'Ann', license: 'CC BY' }])
  })
  it('says what to start when the server is missing', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }))
    await expect(search('youtube', 'songs', 'x')).rejects.toThrow('stems server')
  })
})

describe('the sounds of a result', () => {
  const wav = { name: 'Kit/Kicks/Kick #1.wav', source: 'original', size: '500000', length: '0.5' }
  const mp3 = { name: 'Kit/Kicks/Kick #1.mp3', source: 'derivative', original: wav.name, size: '9000', length: '00:00' }
  it('each sound once: the original to add, the small one to listen to', () => {
    const [f, ...rest] = pickFiles('id', [mp3, wav, { name: 'cover.png', size: '1' }], 'drums')
    expect(rest).toEqual([])
    expect(f).toMatchObject({ path: wav.name, name: 'Kick #1', group: 'Kicks', length: 0.5 })
    expect(f.url).toBe('https://archive.org/cors/id/Kit/Kicks/Kick%20%231.wav')
    expect(f.listen).toMatch(/\.mp3$/)
  })
  it('takes a smaller version when the original is too big, or the browser cannot read it', () => {
    expect(pickFiles('id', [{ ...wav, size: '9000000' }, mp3], 'drums')[0].path).toBe(mp3.name)
    expect(pickFiles('id', [{ name: 'a.aiff', size: '9' }, { ...mp3, original: 'a.aiff' }], 'songs')[0].path).toBe(mp3.name)
  })
  it('a pack that is only a zip', () => {
    const zip = { name: 'DR 660.zip', source: 'original', size: '20000000' }
    expect(pickFiles('id', [zip], 'drums')).toMatchObject([{ zip: true, name: 'DR 660' }])
    expect(pickFiles('id', [zip], 'songs')).toEqual([])
  })
  it('reads both ways of writing a length', () => {
    expect([seconds('04:29'), seconds('264.71'), seconds('00:00'), seconds(undefined)]).toEqual([269, 264.71, undefined, undefined])
  })
})
