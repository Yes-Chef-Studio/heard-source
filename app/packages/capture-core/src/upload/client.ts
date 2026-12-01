import type { BugReportDebuggerPayload } from "../debugger/types"

export interface DirectUploadTarget {
  headers: Record<string, string>
  method: "PUT"
  url: string
}

export class ArtifactUploadError extends Error {
  // What storage answered, or undefined if it couldn't be reached.
  readonly status: number | undefined

  constructor(message: string, status?: number, cause?: unknown) {
    super(message, { cause })
    this.status = status
  }
}

export async function uploadArtifactToStorage(
  target: DirectUploadTarget,
  blob: Blob,
  options?: { contentEncoding?: string }
): Promise<void> {
  let response: Response

  try {
    response = await fetch(target.url, {
      method: target.method,
      headers: {
        ...target.headers,
        ...(options?.contentEncoding
          ? { "content-encoding": options.contentEncoding }
          : undefined),
      },
      body: blob,
      mode: "cors",
    })
  } catch (error) {
    throw new ArtifactUploadError(
      "Direct upload to storage failed before the server responded. Check storage CORS and network access, then retry.",
      undefined,
      error
    )
  }

  if (!response.ok) {
    throw new ArtifactUploadError(
      `Artifact upload failed with status ${response.status}.`,
      response.status
    )
  }
}

export async function buildDebuggerArtifactForUpload(
  payload: BugReportDebuggerPayload | undefined
): Promise<{ blob: Blob; contentEncoding?: string } | null> {
  if (!payload) {
    return null
  }

  const uncompressedBlob = new Blob([JSON.stringify(payload)], {
    type: "application/json",
  })

  if (typeof CompressionStream !== "function") {
    return {
      blob: uncompressedBlob,
      contentEncoding: undefined,
    }
  }

  const compressedStream = uncompressedBlob
    .stream()
    .pipeThrough(new CompressionStream("gzip"))
  const compressedBlob = await new Response(compressedStream).blob()

  return {
    blob: compressedBlob,
    contentEncoding: "gzip",
  }
}
