// Limit chunked requests as well. Verify exactly the UTF-8 wire text.
export async function rawBody(request, limit) {
  if (!request.body || request.headers.has('Content-Encoding') ||
      Number(request.headers.get('Content-Length')) > limit) return null
  const reader = request.body.getReader()
  const bytes = new Uint8Array(limit)
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > limit) {
      await reader.cancel()
      return null
    }
    bytes.set(value, size)
    size += value.length
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size))
}
