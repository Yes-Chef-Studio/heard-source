// Files people attach to a ticket: in the widget when they send it, and to comments (dashboard and
// client link). Images and PDFs only, so they can be shown or opened safely in the browser.
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
export const ATTACHMENT_MAX_COUNT = 5
export const ATTACHMENT_MAX_NAME_LENGTH = 200

export const ATTACHMENT_CONTENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "application/pdf",
] as const

export type AttachmentContentType = (typeof ATTACHMENT_CONTENT_TYPES)[number]

// For <input type="file" accept>. Extensions too: some systems report no type for a file.
export const ATTACHMENT_ACCEPT =
  "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,application/pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,.pdf"

const TYPE_BY_EXTENSION: Record<string, AttachmentContentType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
}

export const EXTENSION_BY_TYPE: Record<AttachmentContentType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
}

export function isAttachmentContentType(
  value: string
): value is AttachmentContentType {
  return (ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(value)
}

// The file's type as Heard will store it, or null if it isn't one Heard takes.
export function resolveAttachmentContentType(file: {
  name: string
  type: string
}): AttachmentContentType | null {
  const declared = file.type.split(";")[0]?.trim().toLowerCase() ?? ""
  if (isAttachmentContentType(declared)) return declared
  const extension = file.name.split(".").pop()?.toLowerCase() ?? ""
  return TYPE_BY_EXTENSION[extension] ?? null
}

export function isImageAttachment(contentType: string): boolean {
  return contentType.startsWith("image/")
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Checks a batch of picked files against what is already attached. Returns the files to add and a
// message for anything left out.
export function checkAttachmentFiles<
  T extends { name: string; type: string; size: number },
>(
  files: T[],
  alreadyAttached: number
): { accepted: T[]; problem: string | null } {
  const accepted: T[] = []
  const problems: string[] = []
  for (const file of files) {
    if (!resolveAttachmentContentType(file)) {
      problems.push(`${file.name} isn't an image or PDF.`)
    } else if (file.size > ATTACHMENT_MAX_BYTES) {
      problems.push(`${file.name} is over 10 MB.`)
    } else if (file.size === 0) {
      problems.push(`${file.name} is empty.`)
    } else if (alreadyAttached + accepted.length >= ATTACHMENT_MAX_COUNT) {
      problems.push(`Up to ${ATTACHMENT_MAX_COUNT} files.`)
      break
    } else {
      accepted.push(file)
    }
  }
  return { accepted, problem: problems.length ? problems.join(" ") : null }
}
