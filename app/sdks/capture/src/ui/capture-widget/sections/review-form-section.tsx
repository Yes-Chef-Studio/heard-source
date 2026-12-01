import { NO_CATEGORY_LABEL } from "@crikket/shared/constants/categories"
import { getPriorityColor } from "@crikket/shared/constants/priorities"
import { useEffect, useRef, useState } from "react"
import type { CaptureSubmissionDraft } from "../../../types"
import type { CaptureReviewSubmitOptions, CaptureUiState } from "../../types"
import { MediaPreview } from "../components/media-preview"
import { Button } from "../components/primitives/button"
import { cn } from "../components/primitives/cn"
import { Field, FieldError } from "../components/primitives/field"
import { FIELD_CLASSES } from "../components/primitives/field-classes"
import { Input } from "../components/primitives/input"
import { Label } from "../components/primitives/label"
import { Textarea } from "../components/primitives/textarea"
import { ScreenshotAnnotationEditor } from "../components/screenshot-annotation-editor"
import { useReviewForm } from "../hooks/use-review-form"
import {
  captureCategoryOptions,
  capturePriorityOptions,
} from "../utils/review-form-schema"
import {
  createAnnotatedScreenshotBlob,
  type ScreenshotAnnotation,
} from "../utils/screenshot-annotations"

interface ReviewFormSectionProps {
  formKey: string
  isSubmitting: boolean
  state: CaptureUiState
  onCancel: () => void
  onDraftChange: (draft: CaptureSubmissionDraft) => void
  onDiscardDraft: () => void
  // Tries the screenshot again after it failed, keeping what's in the form.
  onRetakeScreenshot: () => void
  onSubmit: (
    draft: CaptureSubmissionDraft,
    prepareOptions?: () => Promise<CaptureReviewSubmitOptions | undefined>
  ) => Promise<void>
}

// The left-hand side: the screenshot to mark up (or the placeholder while it is on its way), or
// the recorded video.
function ReviewMedia(props: {
  annotations: ScreenshotAnnotation[]
  disabled: boolean
  onAnnotationsChange: (annotations: ScreenshotAnnotation[]) => void
  onRetakeScreenshot: () => void
  state: CaptureUiState
}): React.JSX.Element {
  const { media, screenshotStatus } = props.state
  if (media?.captureType === "screenshot" || screenshotStatus !== "idle") {
    return (
      <ScreenshotAnnotationEditor
        annotations={props.annotations}
        disabled={props.disabled}
        onChange={props.onAnnotationsChange}
        onRetry={props.onRetakeScreenshot}
        placeholderAspectRatio={props.state.screenshotAspectRatio}
        src={media?.objectUrl ?? null}
        status={media ? "idle" : screenshotStatus}
      />
    )
  }

  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="aspect-video w-full overflow-hidden rounded-xl border border-border/70 bg-black">
        <MediaPreview media={media} />
      </div>
    </div>
  )
}

// Shows the colour the team will see for the chosen priority or category.
function ColorDot(props: {
  color: string | undefined
}): React.JSX.Element | null {
  if (!props.color) {
    return null
  }
  return (
    <span
      aria-hidden="true"
      className="ml-2 inline-block size-2 rounded-full align-middle"
      style={{ backgroundColor: props.color }}
    />
  )
}

// Optional: "No category" is a valid answer and the default.
function CategoryField(props: {
  formKey: string
  onChange: (category: NonNullable<CaptureSubmissionDraft["category"]>) => void
  value: NonNullable<CaptureSubmissionDraft["category"]>
}): React.JSX.Element {
  const id = `${props.formKey}-category`
  const selected = captureCategoryOptions.find(
    (category) => category.value === props.value
  )
  return (
    <Field>
      <Label htmlFor={id}>
        Category{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
        <ColorDot color={selected?.color} />
      </Label>
      <select
        className={cn(
          "h-10 px-3",
          FIELD_CLASSES,
          props.value === "" ? "text-muted-foreground" : null
        )}
        id={id}
        onChange={(event) => {
          props.onChange(
            event.currentTarget.value as NonNullable<
              CaptureSubmissionDraft["category"]
            >
          )
        }}
        value={props.value}
      >
        <option value="">{NO_CATEGORY_LABEL}</option>
        {captureCategoryOptions.map((category) => (
          <option
            className="text-foreground"
            key={category.value}
            value={category.value}
          >
            {category.label}
          </option>
        ))}
      </select>
    </Field>
  )
}

// The form was filled in with what the reviewer wrote earlier and didn't send.
function RestoredDraftNote(props: {
  disabled: boolean
  onClear: () => void
  shown: boolean
}): React.JSX.Element | null {
  if (!props.shown) {
    return null
  }
  return (
    <p className="m-0 text-muted-foreground text-sm">
      We kept what you wrote earlier.{" "}
      <button
        className="text-foreground text-sm underline underline-offset-2 hover:opacity-80"
        disabled={props.disabled}
        onClick={props.onClear}
        type="button"
      >
        Clear it
      </button>
    </p>
  )
}

function RetryingNote(props: { shown: boolean }): React.JSX.Element | null {
  if (!props.shown) {
    return null
  }
  return (
    <output className="block rounded-md border bg-muted px-3 py-2 text-sm">
      Heard isn't answering right now. Keep this page open: we're still trying
      to send your report.
    </output>
  )
}

export function ReviewFormSection({
  formKey,
  isSubmitting,
  state,
  onCancel,
  onDiscardDraft,
  onDraftChange,
  onRetakeScreenshot,
  onSubmit,
}: ReviewFormSectionProps): React.JSX.Element {
  const [annotations, setAnnotations] = useState<ScreenshotAnnotation[]>([])
  const previousMediaObjectUrlRef = useRef(state.media?.objectUrl)

  useEffect(() => {
    if (previousMediaObjectUrlRef.current === state.media?.objectUrl) {
      return
    }

    previousMediaObjectUrlRef.current = state.media?.objectUrl
    setAnnotations([])
  }, [state.media?.objectUrl])

  // Name and email are remembered after the first report; show them as one line until changed.
  const [editingReporter, setEditingReporter] = useState(
    () =>
      !(
        state.reviewDraft.reporterName?.trim() &&
        state.reviewDraft.reporterEmail?.trim()
      )
  )

  const form = useReviewForm({
    initialDraft: state.reviewDraft,
    onChange: onDraftChange,
    onSubmit: (draft) => {
      const media = state.media
      if (media?.captureType !== "screenshot" || annotations.length === 0) {
        return onSubmit(draft)
      }

      // Drawn as part of sending, so that if it fails the reporter is told.
      return onSubmit(draft, async () => {
        const screenshotBlobOverride = await createAnnotatedScreenshotBlob({
          annotations,
          imageUrl: media.objectUrl,
          sourceType: media.blob.type,
        })
        return screenshotBlobOverride ? { screenshotBlobOverride } : undefined
      })
    },
  })

  const showReporterFields =
    editingReporter ||
    Boolean(form.visibleErrors.reporterName || form.visibleErrors.reporterEmail)

  return (
    <section
      className="grid h-full min-h-0 gap-0 lg:grid-cols-[minmax(0,1fr)_340px]"
      key={formKey}
    >
      <div className="flex min-h-[320px] min-w-0 flex-col border-b bg-muted/20 lg:border-r lg:border-b-0">
        <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4 lg:p-5">
          <ReviewMedia
            annotations={annotations}
            disabled={state.busy || isSubmitting}
            onAnnotationsChange={setAnnotations}
            onRetakeScreenshot={onRetakeScreenshot}
            state={state}
          />
        </div>
      </div>

      <div className="min-h-0 overflow-y-auto p-6 pt-7 lg:px-7">
        <div className="grid gap-6">
          <div className="grid gap-1">
            <p className="m-0 pr-10 font-semibold text-lg">Report an issue</p>
            <RestoredDraftNote
              disabled={isSubmitting}
              onClear={() => {
                form.clear()
                onDiscardDraft()
              }}
              shown={state.draftRestored}
            />
          </div>

          <form className="grid gap-6" onSubmit={form.handleSubmit}>
            {showReporterFields ? (
              <div className="grid grid-cols-2 gap-3">
                <Field data-invalid={Boolean(form.visibleErrors.reporterName)}>
                  <Label htmlFor={`${formKey}-reporter-name`}>Your name</Label>
                  <Input
                    aria-invalid={Boolean(form.visibleErrors.reporterName)}
                    autoComplete="name"
                    id={`${formKey}-reporter-name`}
                    maxLength={100}
                    onBlur={() => {
                      form.touchField("reporterName")
                    }}
                    onChange={(event) => {
                      form.setFieldValue(
                        "reporterName",
                        event.currentTarget.value
                      )
                    }}
                    placeholder="Jane Smith"
                    value={form.draft.reporterName ?? ""}
                  />
                  {form.visibleErrors.reporterName ? (
                    <FieldError errors={[form.visibleErrors.reporterName]} />
                  ) : null}
                </Field>
                <Field data-invalid={Boolean(form.visibleErrors.reporterEmail)}>
                  <Label htmlFor={`${formKey}-reporter-email`}>
                    Your email
                  </Label>
                  <Input
                    aria-invalid={Boolean(form.visibleErrors.reporterEmail)}
                    autoComplete="email"
                    id={`${formKey}-reporter-email`}
                    maxLength={200}
                    onBlur={() => {
                      form.touchField("reporterEmail")
                    }}
                    onChange={(event) => {
                      form.setFieldValue(
                        "reporterEmail",
                        event.currentTarget.value
                      )
                    }}
                    placeholder="jane@company.com"
                    type="email"
                    value={form.draft.reporterEmail ?? ""}
                  />
                  {form.visibleErrors.reporterEmail ? (
                    <FieldError errors={[form.visibleErrors.reporterEmail]} />
                  ) : null}
                </Field>
              </div>
            ) : (
              <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm">
                <span className="text-muted-foreground">Sending as</span>
                <span className="font-medium">{form.draft.reporterName}</span>
                <span className="text-muted-foreground">
                  ({form.draft.reporterEmail})
                </span>
                <button
                  className="text-foreground text-sm underline underline-offset-2 hover:opacity-80"
                  onClick={() => setEditingReporter(true)}
                  type="button"
                >
                  Change
                </button>
              </p>
            )}
            <Field data-invalid={Boolean(form.visibleErrors.title)}>
              <Label htmlFor={`${formKey}-title`}>What's the issue?</Label>
              <Input
                aria-invalid={Boolean(form.visibleErrors.title)}
                aria-required="true"
                id={`${formKey}-title`}
                maxLength={200}
                onBlur={() => {
                  form.touchField("title")
                }}
                onChange={(event) => {
                  form.setFieldValue("title", event.currentTarget.value)
                }}
                placeholder="e.g. The button overlaps the text on mobile"
                value={form.draft.title}
              />
              {form.visibleErrors.title ? (
                <FieldError errors={[form.visibleErrors.title]} />
              ) : null}
            </Field>

            <Field data-invalid={Boolean(form.visibleErrors.description)}>
              <Label htmlFor={`${formKey}-description`}>
                Details{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </Label>
              <Textarea
                aria-invalid={Boolean(form.visibleErrors.description)}
                className="min-h-28 resize-y"
                id={`${formKey}-description`}
                maxLength={4000}
                onBlur={() => {
                  form.touchField("description")
                }}
                onChange={(event) => {
                  form.setFieldValue("description", event.currentTarget.value)
                }}
                placeholder="What did you expect to see? Anything else we should know?"
                value={form.draft.description}
              />
              {form.visibleErrors.description ? (
                <FieldError errors={[form.visibleErrors.description]} />
              ) : null}
            </Field>

            <Field data-invalid={Boolean(form.visibleErrors.priority)}>
              <Label htmlFor={`${formKey}-priority`}>
                Priority
                <ColorDot
                  color={
                    form.draft.priority
                      ? getPriorityColor(form.draft.priority)
                      : undefined
                  }
                />
              </Label>
              <select
                aria-invalid={Boolean(form.visibleErrors.priority)}
                aria-required="true"
                className={cn(
                  "h-10 px-3",
                  FIELD_CLASSES,
                  form.draft.priority === "" ? "text-muted-foreground" : null
                )}
                id={`${formKey}-priority`}
                onBlur={() => {
                  form.touchField("priority")
                }}
                onChange={(event) => {
                  form.setFieldValue(
                    "priority",
                    event.currentTarget
                      .value as CaptureSubmissionDraft["priority"]
                  )
                }}
                value={form.draft.priority}
              >
                <option disabled value="">
                  Select priority
                </option>
                {capturePriorityOptions.map((priority) => (
                  <option
                    className="text-foreground"
                    key={priority.value}
                    value={priority.value}
                  >
                    {priority.label}
                  </option>
                ))}
              </select>
              {form.visibleErrors.priority ? (
                <FieldError errors={[form.visibleErrors.priority]} />
              ) : null}
            </Field>

            <CategoryField
              formKey={formKey}
              onChange={(category) => {
                form.setFieldValue("category", category)
              }}
              value={form.draft.category ?? ""}
            />
            <RetryingNote shown={isSubmitting && state.sendRetrying} />
            <div className="grid grid-cols-2 gap-3 pt-1">
              <Button
                className="h-10 w-full"
                disabled={state.busy || isSubmitting}
                type="submit"
              >
                {isSubmitting ? "Sending…" : "Send report"}
              </Button>
              <Button
                className="h-10 w-full"
                disabled={state.busy || isSubmitting}
                onClick={onCancel}
                type="button"
                variant="outline"
              >
                Retake
              </Button>
            </div>
          </form>
        </div>
      </div>
    </section>
  )
}
