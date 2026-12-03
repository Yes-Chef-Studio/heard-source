"use client"

import { Button } from "@crikket/ui/components/ui/button"
import { Textarea } from "@crikket/ui/components/ui/textarea"
import { cn } from "@crikket/ui/lib/utils"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Archive, ArchiveRestore, Loader2 } from "lucide-react"
import { useCallback, useState } from "react"
import { toast } from "sonner"
import { AttachmentList } from "@/components/attachments/attachment-list"
import {
  AttachmentButton,
  AttachmentChips,
  type CreateAttachmentUploads,
  useAttachmentPicker,
} from "@/components/attachments/attachment-picker"
import { LinkifiedText } from "@/components/linkified-text"
import { client, orpc } from "@/utils/orpc"

function formatWhen(iso: string): string {
  const date = new Date(iso)
  const minutes = Math.round((Date.now() - date.getTime()) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`
  return date.toLocaleString()
}

const WHITESPACE = /\s+/

function initials(name: string): string {
  return name
    .split(WHITESPACE)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("")
}

type CommentItemData = Awaited<
  ReturnType<typeof client.bugReport.listComments>
>[number]

function CommentItem({
  comment,
  archiveDisabled,
  onArchiveToggle,
}: {
  comment: CommentItemData
  archiveDisabled: boolean
  onArchiveToggle: () => void
}) {
  return (
    <div className="group flex gap-3">
      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-[11px]">
        {initials(comment.author?.name ?? "?")}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="font-medium text-sm">
            {comment.author?.name ?? "Deleted user"}
          </span>
          <span
            className={`rounded border px-1 py-px text-[10px] uppercase tracking-wide ${comment.source === "client" ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200" : "text-muted-foreground"}`}
          >
            {comment.source === "client" ? "Client" : "Team"}
          </span>
          <span className="text-muted-foreground text-xs">
            {formatWhen(comment.createdAt)}
          </span>
          {comment.isOwn ? (
            <button
              aria-label={
                comment.archivedAt ? "Restore comment" : "Archive comment"
              }
              className="ml-auto text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover:opacity-100"
              disabled={archiveDisabled}
              onClick={onArchiveToggle}
              title={comment.archivedAt ? "Restore" : "Archive"}
              type="button"
            >
              {comment.archivedAt ? (
                <ArchiveRestore className="size-3.5" />
              ) : (
                <Archive className="size-3.5" />
              )}
            </button>
          ) : null}
        </div>
        {comment.source === "client" && comment.author?.email ? (
          <a
            className="text-muted-foreground text-xs underline-offset-2 hover:underline"
            href={`mailto:${comment.author.email}`}
          >
            {comment.author.email}
          </a>
        ) : null}
        {comment.archivedAt ? (
          <p className="text-muted-foreground text-xs">
            Archived. Clients can't see it.
          </p>
        ) : null}
        {comment.body ? (
          <p
            className={cn(
              "whitespace-pre-wrap break-words text-sm leading-relaxed",
              comment.archivedAt && "text-muted-foreground line-through"
            )}
          >
            <LinkifiedText text={comment.body} />
          </p>
        ) : null}
        <AttachmentList
          attachments={comment.attachments}
          className={cn("mt-2", comment.archivedAt && "opacity-50")}
        />
      </div>
    </div>
  )
}

// Team-only conversation on a report. Cmd/Ctrl+Enter posts.
export function CommentsPanel({ bugReportId }: { bugReportId: string }) {
  const [draft, setDraft] = useState("")
  const commentsQuery = useQuery(
    orpc.bugReport.listComments.queryOptions({ input: { bugReportId } })
  )

  const createUploads = useCallback<CreateAttachmentUploads>(
    (files) => client.bugReport.createAttachmentUploads({ bugReportId, files }),
    [bugReportId]
  )
  const attachments = useAttachmentPicker(createUploads)

  const addMutation = useMutation({
    mutationFn: async (body: string) => {
      const attachmentIds = await attachments.upload()
      return client.bugReport.addComment({ bugReportId, body, attachmentIds })
    },
    onSuccess: () => {
      attachments.clear()
      commentsQuery.refetch().catch(() => {
        // The next refetch picks it up.
      })
    },
    onError: (error, body) => {
      // Give the text back unless they've started a new comment.
      setDraft((current) => (current.trim() ? current : body))
      toast.error(error.message || "Couldn't post comment")
    },
  })

  const archiveMutation = useMutation({
    mutationFn: async ({ id, archive }: { id: string; archive: boolean }) =>
      archive
        ? client.bugReport.archiveComment({ id })
        : client.bugReport.restoreComment({ id }),
    onSuccess: async () => {
      await commentsQuery.refetch()
    },
    onError: (error, { archive }) => {
      toast.error(
        error.message || `Couldn't ${archive ? "archive" : "restore"} comment`
      )
    },
  })

  // Takes the text box's current value: a shortcut pressed right after typing can run before
  // React re-renders with the new draft. Clears the box straight away so the next comment can
  // be typed while this one saves.
  const submit = (text: string = draft) => {
    const body = text.trim()
    if (addMutation.isPending) return
    if (body || attachments.picked.length > 0) {
      setDraft("")
      addMutation.mutate(body)
    }
  }

  const comments = commentsQuery.data ?? []

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {commentsQuery.isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : null}
        {!commentsQuery.isLoading && comments.length === 0 ? (
          <p className="py-6 text-center text-muted-foreground text-sm">
            No comments yet. Start the conversation below.
          </p>
        ) : null}
        {comments.map((comment) => (
          <CommentItem
            archiveDisabled={archiveMutation.isPending}
            comment={comment}
            key={comment.id}
            onArchiveToggle={() =>
              archiveMutation.mutate({
                id: comment.id,
                archive: !comment.archivedAt,
              })
            }
          />
        ))}
      </div>
      <form
        className="space-y-2 border-t p-3"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <Textarea
          maxLength={5000}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              submit(event.currentTarget.value)
            }
          }}
          onPaste={(event) => {
            // Pasted screenshots are attached.
            const files = Array.from(event.clipboardData.files)
            if (files.length > 0) {
              event.preventDefault()
              attachments.add(files)
            }
          }}
          placeholder="Write a comment…"
          rows={3}
          value={draft}
        />
        <AttachmentChips
          disabled={addMutation.isPending}
          picker={attachments}
        />
        {/* Buttons on the left: the feedback tab sits on the right edge. */}
        <div className="flex items-center gap-2">
          <Button
            disabled={
              addMutation.isPending ||
              !(draft.trim() || attachments.picked.length > 0)
            }
            size="sm"
            type="submit"
          >
            {addMutation.isPending ? (
              <Loader2 className="animate-spin" />
            ) : null}
            Comment
          </Button>
          <AttachmentButton
            disabled={addMutation.isPending}
            picker={attachments}
          />
          <span className="text-muted-foreground text-xs">
            Clients see these on the share link. Cmd+Enter posts.
          </span>
        </div>
      </form>
    </div>
  )
}
