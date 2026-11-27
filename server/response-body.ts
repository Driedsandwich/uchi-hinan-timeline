export function discardBody(response: Response) {
  void response.body?.cancel().catch(() => {});
}

export async function readLimitedBody(
  response: Response,
  cap: number,
  signal: AbortSignal,
  charge?: (bytes: number) => void
): Promise<Buffer> {
  if (signal.aborted || Number(response.headers.get('content-length')) > cap) {
    discardBody(response);
    signal.throwIfAborted();
    throw new Error('応答が大きすぎます');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('応答が空です');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      charge?.(value.byteLength);
      size += value.byteLength;
      if (size > cap) throw new Error('応答が大きすぎます');
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    void reader.cancel().catch(() => {});
  }
}
