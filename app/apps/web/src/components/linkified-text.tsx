import { cn } from "@crikket/ui/lib/utils"
import type { ReactNode } from "react"

// Web addresses in text people typed (comments, descriptions, the page URL) become links that
// open in a new tab. Only http(s) and www. addresses: nothing else (javascript:, data:, mailto:)
// is ever turned into a link.
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi
// Punctuation that usually ends the sentence rather than the address.
const TRAILING_PUNCTUATION = /[.,;:!?'")\]}>]+$/
const WWW_PREFIX = /^www\./i
const OPEN_PAREN = /\(/g
const CLOSE_PAREN = /\)/g

function trimTrailing(match: string): string {
  let url = match.replace(TRAILING_PUNCTUATION, "")
  // Keep a closing bracket that belongs to the address, as in a Wikipedia link: (...)
  const tail = match.slice(url.length)
  if (tail.startsWith(")")) {
    const opens = (url.match(OPEN_PAREN) ?? []).length
    const closes = (url.match(CLOSE_PAREN) ?? []).length
    if (opens > closes) url += ")"
  }
  return url
}

export function toHref(text: string): string | null {
  const href = WWW_PREFIX.test(text) ? `https://${text}` : text
  try {
    const parsed = new URL(href)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : null
  } catch {
    return null
  }
}

export function linkify(text: string, linkClassName?: string): ReactNode[] {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0
    const url = trimTrailing(match[0])
    const href = toHref(url)
    if (!href) continue
    if (start > last) parts.push(text.slice(last, start))
    parts.push(
      <a
        className={cn(
          "break-all text-primary underline underline-offset-2 hover:opacity-80",
          linkClassName
        )}
        href={href}
        key={`${start}-${url}`}
        rel="noopener noreferrer nofollow"
        target="_blank"
      >
        {url}
      </a>
    )
    last = start + url.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

export function LinkifiedText({
  text,
  className,
  linkClassName,
}: {
  text: string
  className?: string
  linkClassName?: string
}) {
  return <span className={className}>{linkify(text, linkClassName)}</span>
}
