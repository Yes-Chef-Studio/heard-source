import {
  formatAttachmentSize,
  isImageAttachment,
} from "@crikket/shared/constants/attachments"
import { cn } from "@crikket/ui/lib/utils"
import { FileText } from "lucide-react"

export interface AttachmentView {
  id: string
  name: string
  contentType: string
  size: number
  url: string
}

// Images as thumbnails, PDFs as a named link. Everything opens full size in a new tab.
export function AttachmentList({
  attachments,
  className,
}: {
  attachments: AttachmentView[]
  className?: string
}) {
  if (attachments.length === 0) return null
  const images = attachments.filter((a) => isImageAttachment(a.contentType))
  const documents = attachments.filter((a) => !isImageAttachment(a.contentType))

  return (
    <div className={cn("min-w-0 space-y-2", className)}>
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {images.map((image) => (
            <a
              className="block size-20 overflow-hidden rounded-md border bg-muted/40 hover:opacity-90"
              href={image.url}
              key={image.id}
              rel="noopener noreferrer"
              target="_blank"
              title={`${image.name} (${formatAttachmentSize(image.size)})`}
            >
              <img
                alt={image.name}
                className="size-full object-cover"
                loading="lazy"
                src={image.url}
              />
            </a>
          ))}
        </div>
      ) : null}
      {documents.length > 0 ? (
        <ul className="min-w-0 space-y-1">
          {documents.map((doc) => (
            <li className="min-w-0" key={doc.id}>
              <a
                className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-md border bg-background px-2 py-1 text-sm hover:bg-muted/50"
                href={doc.url}
                rel="noopener noreferrer"
                target="_blank"
              >
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{doc.name}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  {formatAttachmentSize(doc.size)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
