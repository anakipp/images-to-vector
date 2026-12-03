// End-to-end check: builds nothing itself — run `npm run build` first.
// Serves dist/ with `vite preview`, drives the app in Chromium, downloads every
// format and validates the files. Screenshots go to test-output/.
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { unzipSync } from 'fflate'

const OUT = 'test-output'
const PORT = 4179
// E2E_BASE=/images-to-vector/ serves the build under a sub-path, like GitHub Pages.
const BASE = process.env.E2E_BASE ?? '/'
mkdirSync(OUT, { recursive: true })

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort', '--base', BASE], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && resolve())
  server.on('exit', (code) => reject(new Error(`preview server exited (${code})`)))
  setTimeout(() => reject(new Error('preview server did not start')), 20000)
})

let failures = 0
const check = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures++
}
const has = (bin) => {
  try {
    execFileSync(bin, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))

  await page.goto(`http://localhost:${PORT}${BASE}`)
  await page.screenshot({ path: join(OUT, 'empty.png') })

  // Generate test images in the page: a photo-like scene, a logo with
  // transparency and a line drawing.
  const images = await page.evaluate(async () => {
    const make = async (w, h, draw, type) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      draw(c.getContext('2d'), w, h)
      const blob = await new Promise((r) => c.toBlob(r, type, 0.92))
      return Array.from(new Uint8Array(await blob.arrayBuffer()))
    }
    const photo = await make(1800, 1200, (g, w, h) => {
      const sky = g.createLinearGradient(0, 0, 0, h)
      sky.addColorStop(0, '#5b8fd6')
      sky.addColorStop(0.6, '#f3c27a')
      sky.addColorStop(1, '#3d5a2a')
      g.fillStyle = sky
      g.fillRect(0, 0, w, h)
      const sun = g.createRadialGradient(1300, 420, 10, 1300, 420, 260)
      sun.addColorStop(0, '#fff7d6')
      sun.addColorStop(1, 'rgba(255,200,80,0)')
      g.fillStyle = sun
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#2d4220'
      g.beginPath()
      g.moveTo(0, 900)
      for (let x = 0; x <= w; x += 60) g.lineTo(x, 820 + Math.sin(x / 140) * 70)
      g.lineTo(w, h)
      g.lineTo(0, h)
      g.fill()
      const img = g.getImageData(0, 0, w, h)
      let seed = 7
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        const n = (seed % 25) - 12
        img.data[i] += n
        img.data[i + 1] += n
        img.data[i + 2] += n
      }
      g.putImageData(img, 0, 0)
    }, 'image/jpeg')
    const logo = await make(600, 600, (g) => {
      g.fillStyle = '#e11d48'
      g.beginPath()
      g.arc(300, 300, 220, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#ffffff'
      g.font = 'bold 220px sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText('V', 300, 315)
      g.fillStyle = '#0ea5e9'
      g.fillRect(380, 380, 160, 160)
    }, 'image/png')
    const drawing = await make(800, 500, (g) => {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, 800, 500)
      g.strokeStyle = '#111'
      g.lineWidth = 9
      g.lineCap = 'round'
      g.beginPath()
      g.moveTo(80, 400)
      g.bezierCurveTo(200, 50, 400, 50, 520, 380)
      g.stroke()
      g.beginPath()
      g.ellipse(620, 220, 110, 70, 0.4, 0, Math.PI * 2)
      g.stroke()
    }, 'image/png')
    return { photo, logo, drawing }
  })

  await page.getByTestId('file-input').setInputFiles([
    { name: 'sunset photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(images.photo) },
    { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(images.logo) },
    { name: 'drawing.png', mimeType: 'image/png', buffer: Buffer.from(images.drawing) },
  ])
  await page.getByText('3 images · 3 converted').waitFor({ timeout: 45000 })
  check(true, 'batch of 3 images converted')
  await page.getByTestId('vector-preview').waitFor()
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(OUT, 'photo.png') })

  // Download each format for the selected image and validate.
  const saved = {}
  for (const ext of ['svg', 'pdf', 'ai', 'eps']) {
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: new RegExp(`\\.${ext}\\b`) }).click(),
    ])
    const path = join(OUT, `download.${ext}`)
    await dl.saveAs(path)
    saved[ext] = path
    check(dl.suggestedFilename() === `sunset photo.${ext}`, `download name ${dl.suggestedFilename()}`)
  }
  const svg = readFileSync(saved.svg, 'utf8')
  check(svg.startsWith('<?xml') && svg.includes('<path fill="#'), 'SVG has filled paths')
  for (const ext of ['pdf', 'ai']) {
    const head = readFileSync(saved[ext]).subarray(0, 8).toString('latin1')
    check(head.startsWith('%PDF-1.4'), `${ext.toUpperCase()} is PDF-compatible`)
    if (has('pdfinfo')) {
      const info = execFileSync('pdfinfo', [saved[ext]], { stdio: ['ignore', 'pipe', 'pipe'] }).toString()
      check(/Pages:\s+1/.test(info) && /Page size:\s+1800 x 1200 pts/.test(info), `${ext.toUpperCase()} pdfinfo: 1 page, 1800×1200 pt`)
    }
  }
  if (has('gs')) {
    for (const ext of ['pdf', 'ai', 'eps']) {
      const png = join(OUT, `render-${ext}.png`)
      const args = ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', '-r24', `-sOutputFile=${png}`]
      if (ext === 'eps') args.push('-dEPSCrop')
      try {
        execFileSync('gs', [...args, saved[ext]], { stdio: ['ignore', 'pipe', 'pipe'] })
        check(true, `${ext.toUpperCase()} renders in Ghostscript`)
      } catch (e) {
        check(false, `${ext.toUpperCase()} renders in Ghostscript: ${e.stderr}`)
      }
    }
  }

  // ZIP of everything.
  const [zipDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Download all 3 images/ }).click(),
  ])
  const zipPath = join(OUT, 'vectors.zip')
  await zipDl.saveAs(zipPath)
  const entries = Object.keys(unzipSync(readFileSync(zipPath))).sort()
  check(entries.length === 12, `ZIP has 12 files: ${entries.join(', ')}`)

  // Select the logo and switch presets.
  await page.getByTitle('logo.png').click()
  await page.getByRole('button', { name: 'Logo', exact: true }).click()
  await page.waitForTimeout(800) // let the settings debounce start the re-trace
  await page.getByText('3 images · 3 converted').waitFor({ timeout: 45000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, 'logo.png') })
  check(true, 'logo preset re-converted all images')

  await page.getByTitle('drawing.png').click()
  await page.getByRole('button', { name: 'Line art / B&W' }).click()
  await page.waitForTimeout(800)
  await page.getByText('3 images · 3 converted').waitFor({ timeout: 45000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(OUT, 'lineart.png') })

  // Save a custom setting, tweak output size, reload and check it persisted.
  await page.getByRole('button', { name: 'Save current settings' }).click()
  await page.getByLabel('Setting name').fill('My line art')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('radio', { name: 'Custom width' }).click()
  await page.getByLabel('Output width').fill('100')
  await page.reload()
  const custom = page.getByRole('button', { name: 'My line art', exact: true })
  check((await custom.count()) === 1, 'saved setting survives reload')
  check((await custom.getAttribute('aria-pressed')) === 'true', 'saved setting is still selected')
  check((await page.getByLabel('Output width').inputValue()) === '100', 'output size survives reload')

  // Phone layout.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true })
  const mp = await phone.newPage()
  await mp.goto(`http://localhost:${PORT}${BASE}`)
  await mp.getByTestId('file-input').setInputFiles([
    { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(images.logo) },
  ])
  await mp.getByText('1 image · 1 converted').waitFor({ timeout: 60000 })
  await mp.waitForTimeout(300)
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  check(!overflow, 'no horizontal scroll on a phone')
  await mp.screenshot({ path: join(OUT, 'phone.png') })
  await mp.screenshot({ path: join(OUT, 'phone-full.png'), fullPage: true })
  await phone.close()

  check(errors.length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
  writeFileSync(join(OUT, 'console.txt'), errors.join('\n'))
} finally {
  await browser.close()
  server.kill()
}

if (failures) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll end-to-end checks passed')
process.exit(0)
