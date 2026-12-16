import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'

GlobalWorkerOptions.workerSrc = '/write/pdf.worker.min.mjs'

const maxCanvasPixels = 16_000_000
const maxCanvasDimension = 8_192

export function createPreview(container, onPages) {
  let loadingTask
  let pdf
  let canvas
  let render
  let number = 1
  let zoom = 100
  let trim = true
  let resetScroll = false
  let destroyed = false
  let displayedPage

  function reportPages() {
    onPages({ number, count: pdf.numPages, zoom, trim })
  }

  function cancelRender() {
    render?.task?.cancel()
    render = undefined
  }

  function releaseCanvas(element) {
    if (!element) return
    element.remove()
    element.width = 0
    element.height = 0
  }

  async function draw() {
    if (!pdf || !container.clientWidth) return
    const style = getComputedStyle(container)
    const availableWidth = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    if (availableWidth <= 0) return

    const cssWidth = Math.max(1, Math.floor(availableWidth * zoom / 100))
    const density = Math.min(2, window.devicePixelRatio || 1)
    if (render?.number === number && render.trim === trim && render.cssWidth === cssWidth && render.density === density) {
      return render.promise
    }

    cancelRender()
    const next = { number, cssWidth, density, trim }
    render = next
    next.promise = paint(next, pdf)
    return next.promise
  }

  async function paint(next, documentProxy) {
    let pageCanvas
    try {
      const page = await documentProxy.getPage(next.number)
      if (render !== next) return
      const base = page.getViewport({ scale: 1 })
      const scale = next.cssWidth / base.width
      const cssHeight = base.height * scale
      const density = Math.min(
        next.density * (next.trim ? 1.55 : 1),
        Math.sqrt(maxCanvasPixels / (next.cssWidth * cssHeight)),
        maxCanvasDimension / Math.max(next.cssWidth, cssHeight),
      )
      const viewport = page.getViewport({ scale: scale * density })
      pageCanvas = container.ownerDocument.createElement('canvas')
      pageCanvas.className = 'paperharbor-pdf-page'
      pageCanvas.setAttribute('role', 'img')
      pageCanvas.setAttribute('aria-label', `PDF page ${next.number} of ${documentProxy.numPages}`)
      pageCanvas.width = Math.max(1, Math.ceil(viewport.width))
      pageCanvas.height = Math.max(1, Math.ceil(viewport.height))
      next.task = page.render({ canvas: pageCanvas, viewport })
      await next.task.promise

      if (render !== next) return
      // Fit visible ink, with a small border. Measure a small offscreen render so
      // that charts and equations count too. The PDF bytes are never changed.
      if(next.trim) fitInk(pageCanvas)
      const top = container.scrollTop
      const left = container.scrollLeft
      if (displayedPage !== next.number) pageCanvas.classList.add('page-arrival')
      displayedPage = next.number
      // Keep the old page fitted until the final, crisp replacement is ready.
      pageCanvas.style.width = zoom + '%'
      if (canvas) canvas.replaceWith(pageCanvas)
      else container.append(pageCanvas)
      releaseCanvas(canvas)
      canvas = pageCanvas
      container.scrollTop = resetScroll ? 0 : top
      container.scrollLeft = left
      resetScroll = false
    } catch (error) {
      if (render !== next) return
      render = undefined
      throw error
    } finally {
      next.task = undefined
      if (pageCanvas !== canvas) releaseCanvas(pageCanvas)
    }
  }

  function redraw() {
    // Scale the current canvas during a drag. Rasterize once at the final width.
    if (canvas && document.documentElement.classList.contains('resizing')) return
    void draw().catch(() => {})
  }
  const observer = new ResizeObserver(redraw)
  container.addEventListener('splitterend', redraw)
  observer.observe(container)

  function unload() {
    cancelRender()
    const previous = loadingTask
    loadingTask = undefined
    pdf = undefined
    void previous?.destroy().catch(() => {})
  }

  return {
    async show(data) {
      if (destroyed) return
      unload()
      // PDF.js transfers ownership of these bytes to its worker.
      const task = getDocument({ data: new Uint8Array(data), isEvalSupported: false, useWasm: false })
      loadingTask = task
      try {
        const loaded = await task.promise
        if (loadingTask !== task) return
        pdf = loaded
        const previousPage = number
        number = Math.min(number, pdf.numPages)
        resetScroll ||= number !== previousPage
        reportPages()
        await draw()
      } catch (error) {
        if (loadingTask !== task) return
        unload()
        throw error
      }
    },

    async page(delta) {
      if (!pdf) return
      const target = Math.min(pdf.numPages, Math.max(1, number + delta))
      if (target === number) return
      number = target
      resetScroll = true
      reportPages()
      await draw()
    },

    async fit() {
      if(!pdf) return
      trim=zoom===100 ? !trim : true
      zoom=100
      resetScroll=true
      reportPages()
      await draw()
    },
    async zoom(delta) {
      if (!pdf) return
      const target = Math.max(50, Math.min(200, zoom + 10 * delta))
      if (target === zoom) return
      zoom = target
      reportPages()
      await draw()
    },

    destroy() {
      destroyed = true
      observer.disconnect()
      container.removeEventListener('splitterend', redraw)
      unload()
      releaseCanvas(canvas)
      canvas = undefined
    },
  }
}

// Trim only blank margins, retaining an option to see the full original page.
function fitInk(canvas){
  const small=document.createElement('canvas')
  small.width=224
  small.height=Math.min(740,Math.max(1,Math.round(224*canvas.height/canvas.width)))
  const ctx=small.getContext('2d',{willReadFrequently:true})
  ctx.drawImage(canvas,0,0,small.width,small.height)
  const data=ctx.getImageData(0,0,small.width,small.height).data
  let side=48,top=66,end=0
  for(let i=0;i<data.length;i+=4){
    if(data[i]>=249&&data[i+1]>=249&&data[i+2]>=249)continue
    const x=i/4%small.width,y=Math.floor(i/4/small.width)
    side=Math.min(side,x,small.width-1-x)
    top=Math.min(top,y)
    end=Math.max(end,y)
  }
  if(!end)return
  const sx=Math.floor(canvas.width*Math.max(0,side-6)/small.width)
  const sy=Math.floor(canvas.height*Math.max(0,top-10)/small.height)
  if(sx===0&&sy===0)return
  const clipped=document.createElement('canvas')
  clipped.width=canvas.width-2*sx
  clipped.height=canvas.height-sy
  clipped.getContext('2d').drawImage(canvas,-sx,-sy)
  canvas.width=clipped.width
  canvas.height=clipped.height
  canvas.getContext('2d').drawImage(clipped,0,0)
  clipped.width=clipped.height=0
}
