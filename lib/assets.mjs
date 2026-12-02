import sharp from 'sharp'
import { AppError } from './providers.mjs'

export async function prepareImages(bytes, shape) {
  try {
    const source = sharp(bytes, { limitInputPixels: 25000000 })
    const metadata = await source.metadata()
    if (!['png', 'jpeg', 'webp', 'avif'].includes(metadata.format) || (metadata.pages ?? 1) > 1) throw new Error()
    if (shape !== 'sheet') {
      const [width, height] = shape === 'cover' ? [768, 1024] : [1200, 900]
      return [await source.autoOrient().resize(width, height, { fit: 'cover' }).webp({ quality: 87 }).toBuffer()]
    }
    const side = 3 * Math.floor(Math.min(metadata.width, metadata.height, 1536) / 3)
    if (side < 300) throw new Error()
    const image = source.autoOrient().resize(side, side, { fit: 'cover' })
    const master = await image.webp({ quality: 90 }).toBuffer()
    const tile = side / 3
    const tiles = await Promise.all(Array.from({ length: 9 }, (_, index) => sharp(master).extract({
      left: (index % 3) * tile, top: Math.floor(index / 3) * tile, width: tile, height: tile,
    }).webp({ quality: 92 }).toBuffer()))
    return [master, ...tiles]
  } catch {
    throw new AppError(502, '返回的图片无法处理。请使用静态 JPG、PNG 或 WebP。九宫格边长需要至少 300 像素。')
  }
}
