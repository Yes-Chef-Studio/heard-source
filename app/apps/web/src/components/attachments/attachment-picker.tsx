"use client"

import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_COUNT,
  type AttachmentContentType,
  checkAttachmentFiles,
  formatAttachmentSize,
  resolveAttachmentContentType,
} from "@crikket/shared/constants/attachments"
import { Button } from "@crikket/ui/components/ui/button"
import { Paperclip, X } from "lucide-react"
import { useCallback, useRef, useState } from "react"

export interface AttachmentUploadTarget {
  id: string
  method: "PUT"
  url: string
  headers: Record<string, string>
}

export type CreateAttachmentUploads = (
  files: Array<{
    name: string
    contentType: AttachmentContentType
    size: number
  }>
) => Promise<AttachmentUploadTarget[]>

interface PickedFile {
  key: string
  file: File
  // Set once it is in storage, so posting again doesn't upload it twice.
  uploadedId: string | null
}

let nextKey = 0

// Files picked for the next comment. upload() sends the ones not yet sent, straight to storage,
// and returns every id; the comment is then posted with them.
export function useAttachmentPicker(createUploads: CreateAttachmentUploads) {
  const [picked, setPicked] = useState<PickedFile[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const pickedRef = useRef(picked)
  pickedRef.current = picked

  const add = useCallback((files: File[]) => {
    const { accepted, problem: issue } = checkAttachmentFiles(
      files,
      pickedRef.current.length
    )
    setProblem(issue)
    if (accepted.length === 0) return
    setPicked((current) => [
      ...current,
      ...accepted.map((file) => {
        nextKey += 1
        return { key: String(nextKey), file, uploadedId: null }
      }),
    ])
  }, [])

  const remove = useCallback((key: string) => {
    setPicked((current) => current.filter((item) => item.key !== key))
    setProblem(null)
  }, [])

  const clear = useCallback(() => {
    setPicked([])
    setProblem(null)
  }, [])

  const upload = useCallback(async (): Promise<string[]> => {
    const items = pickedRef.current
    const waiting = items.filter((item) => !item.uploadedId)
    if (waiting.length > 0) {
      const targets = await createUploads(
        waiting.map((item) => ({
          name: item.file.name,
          contentType: resolveAttachmentContentType(
            item.file
          ) as AttachmentContentType,
          size: item.file.size,
        }))
      )
      await Promise.all(
        waiting.map(async (item, index) => {
          const target = targets[index]
          if (!target) throw new Error("Couldn't upload the attachment.")
          const response = await fetch(target.url, {
            method: target.method,
            headers: target.headers,
            body: item.file,
          })
          if (!response.ok) {
            throw new Error(`Couldn't upload ${item.file.name}. Try again.`)
          }
          item.uploadedId = target.id
        })
      )
      setPicked((current) => [...current])
    }
    return items.map((item) => item.uploadedId as string)
  }, [createUploads])

  return { picked, problem, add, remove, clear, upload }
}

export type AttachmentPickerState = ReturnType<typeof useAttachmentPicker>

// The paperclip button. Renders nothing else; see AttachmentChips for the picked files.
export function AttachmentButton({
  picker,
  disabled,
}: {
  picker: AttachmentPickerState
  disabled?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        accept={ATTACHMENT_ACCEPT}
        className="hidden"
        multiple
        onChange={(event) => {
          picker.add(Array.from(event.currentTarget.files ?? []))
          event.currentTarget.value = ""
        }}
        ref={inputRef}
        type="file"
      />
      <Button
        aria-label="Attach images or PDFs"
        disabled={disabled || picker.picked.length >= ATTACHMENT_MAX_COUNT}
        onClick={() => inputRef.current?.click()}
        size="sm"
        title="Attach images or PDFs (up to 5, 10 MB each)"
        type="button"
        variant="outline"
      >
        <Paperclip />
        Attach
      </Button>
    </>
  )
}

export function AttachmentChips({
  picker,
  disabled,
}: {
  picker: AttachmentPickerState
  disabled?: boolean
}) {
  if (picker.picked.length === 0 && !picker.problem) return null
  return (
    <div className="space-y-1.5">
      {picker.picked.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {picker.picked.map((item) => (
            <li
              className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 py-0.5 pr-1 pl-2 text-xs"
              key={item.key}
            >
              <Paperclip className="size-3 shrink-0 text-muted-foreground" />
              <span className="max-w-48 truncate">{item.file.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {formatAttachmentSize(item.file.size)}
              </span>
              <button
                aria-label={`Remove ${item.file.name}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                disabled={disabled}
                onClick={() => picker.remove(item.key)}
                type="button"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {picker.problem ? (
        <p className="text-destructive text-xs" role="alert">
          {picker.problem}
        </p>
      ) : null}
    </div>
  )
}
