import { provideRasterizer, type Rasterizer } from './structureImage'

/** Rasterises through an <img> and a canvas (browser only). */
export const canvasRasterizer: Rasterizer = {
  async png(img, scale) {
    const url = URL.createObjectURL(new Blob([img.svg], { type: 'image/svg+xml' }))
    const el = new Image()
    await new Promise<void>((res, rej) => { el.onload = () => res(); el.onerror = () => rej(new Error('SVG render failed')); el.src = url })
    const c = document.createElement('canvas')
    c.width = Math.ceil(img.width * scale)
    c.height = Math.ceil(img.height * scale)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(el, 0, 0, c.width, c.height)
    URL.revokeObjectURL(url)
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'))
    return new Uint8Array(await blob.arrayBuffer())
  },
}

provideRasterizer(canvasRasterizer)
