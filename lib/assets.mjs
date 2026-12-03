import sharp from 'sharp'
import { AppError } from './providers.mjs'

export async function spriteTile(image) {
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const queue = new Uint32Array(width * height)
  let count = 0
  const visit = pixel => {
    const offset = pixel * 4
    const green = data[offset + 1]
    if (!data[offset + 3] || green < 120 || green - Math.max(data[offset], data[offset + 2]) < 65) return
    data[offset + 3] = 0
    queue[count++] = pixel
  }
  for (let col = 0; col < width; col++) { visit(col); visit((height - 1) * width + col) }
  for (let row = 0; row < height; row++) { visit(row * width); visit(row * width + width - 1) }
  for (let index = 0; index < count; index++) {
    const pixel = queue[index]
    if (pixel % width) visit(pixel - 1)
    if (pixel % width < width - 1) visit(pixel + 1)
    if (pixel >= width) visit(pixel - width)
    if (pixel < width * (height - 1)) visit(pixel + width)
  }
  return sharp(data, { raw: { width, height, channels: 4 } }).webp({ quality: 93 }).toBuffer()
}

export async function prepareImages(bytes, shape, requireAlpha = false) {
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
    const rgba = await source.autoOrient().resize(side, side, { fit: 'cover' }).toColourspace('srgb').ensureAlpha().raw().toBuffer()
    const image = sharp(rgba, { raw: { width: side, height: side, channels: 4 } })
    let hasAlpha = false
    for (let offset = 3; offset < rgba.length; offset += 4) {
      if (rgba[offset] !== 255) { hasAlpha = true; break }
    }
    if (requireAlpha && !hasAlpha) throw new AppError(502, '已请求透明立绘，但供应商返回了完全不透明的图片。未自动重试，请先核对本次用量。')
    const master = await image.clone().webp({ quality: 90 }).toBuffer()
    const tile = side / 3
    const tiles = await Promise.all(Array.from({ length: 9 }, (_, index) => {
      const crop = image.clone().extract({ left: index % 3 * tile, top: Math.floor(index / 3) * tile, width: tile, height: tile })
      return hasAlpha ? crop.webp({ quality: 93 }).toBuffer() : spriteTile(crop)
    }))
    return [master, ...tiles]
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError(502, '返回的图片无法处理。请使用静态 JPG、PNG 或 WebP。九宫格边长需要至少 300 像素。')
  }
}
