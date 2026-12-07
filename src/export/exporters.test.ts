import { afterEach, describe, expect, it } from 'vitest'
import { EXPORTERS } from './exporters'
import { provideRasterizer, svgToPng } from './structureImage'
import { defaultOptions } from './tables'
import { loadExample } from '../model/examples/load'

describe('exporters', () => {
  afterEach(() => provideRasterizer(null))
  it('the registry offers each format once, and the web page builds from the example', async () => {
    expect(new Set(EXPORTERS.map((x) => x.id)).size).toBe(EXPORTERS.length)
    const html = await EXPORTERS.find((x) => x.id === 'html')!.build(loadExample('pump'), defaultOptions())
    expect(String(html)).toContain('<html')
  })
  it('images become PNG through the provided rasterizer only', async () => {
    const img = { svg: '<svg/>', width: 1, height: 1 }
    await expect(svgToPng(img)).rejects.toThrow('No rasterizer')
    provideRasterizer({ png: async (_i, scale) => new Uint8Array([scale]) })
    expect([...(await svgToPng(img, 3))]).toEqual([3])
  })
})
