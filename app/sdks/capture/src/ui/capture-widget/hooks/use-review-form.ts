import { useEffect, useMemo, useRef, useState } from "react"
import type { CaptureSubmissionDraft } from "../../../types"
import type { ReviewDraftErrors } from "../utils/review-form-schema"
import {
  trimReviewDraftForSubmission,
  validateReviewDraft,
} from "../utils/review-form-schema"

type ReviewDraftField = keyof CaptureSubmissionDraft
type ReviewDraftTouched = Record<ReviewDraftField, boolean>

const INITIAL_TOUCHED_STATE: ReviewDraftTouched = {
  category: false,
  description: false,
  priority: false,
  reporterEmail: false,
  reporterName: false,
  title: false,
  visibility: false,
}

export function useReviewForm(input: {
  initialDraft: CaptureSubmissionDraft
  // Called after the reviewer changes something.
  onChange: (draft: CaptureSubmissionDraft) => void
  onSubmit: (draft: CaptureSubmissionDraft) => Promise<void> | void
}): {
  draft: CaptureSubmissionDraft
  visibleErrors: ReviewDraftErrors
  setFieldValue: <TField extends ReviewDraftField>(
    field: TField,
    value: CaptureSubmissionDraft[TField]
  ) => void
  touchField: (field: ReviewDraftField) => void
  handleSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  // Empties the form, except for who it is from.
  clear: () => void
} {
  const [draft, setDraft] = useState(input.initialDraft)
  const [touched, setTouched] = useState(INITIAL_TOUCHED_STATE)

  const onChangeRef = useRef(input.onChange)
  onChangeRef.current = input.onChange
  const savedDraftRef = useRef(draft)
  useEffect(() => {
    if (savedDraftRef.current === draft) return
    savedDraftRef.current = draft
    onChangeRef.current(draft)
  }, [draft])

  const errors = useMemo(() => {
    return validateReviewDraft(draft) ?? {}
  }, [draft])

  const visibleErrors = useMemo(() => {
    const nextVisibleErrors: ReviewDraftErrors = {}

    for (const field of Object.keys(touched) as ReviewDraftField[]) {
      if (touched[field] && errors[field]) {
        nextVisibleErrors[field] = errors[field]
      }
    }

    return nextVisibleErrors
  }, [errors, touched])

  const setFieldValue = <TField extends ReviewDraftField>(
    field: TField,
    value: CaptureSubmissionDraft[TField]
  ): void => {
    setDraft((currentDraft) => ({
      ...currentDraft,
      [field]: value,
    }))
  }

  const touchField = (field: ReviewDraftField): void => {
    setTouched((currentTouched) => {
      if (currentTouched[field]) {
        return currentTouched
      }

      return {
        ...currentTouched,
        [field]: true,
      }
    })
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    event.stopPropagation()

    setTouched({
      category: true,
      description: true,
      priority: true,
      reporterEmail: true,
      reporterName: true,
      title: true,
      visibility: true,
    })

    const submitErrors = validateReviewDraft(draft)
    if (submitErrors) {
      return
    }

    input.onSubmit(trimReviewDraftForSubmission(draft))
  }

  const clear = (): void => {
    setDraft((currentDraft) => ({
      ...currentDraft,
      category: "",
      description: "",
      priority: "",
      title: "",
    }))
    setTouched(INITIAL_TOUCHED_STATE)
  }

  return {
    clear,
    draft,
    handleSubmit,
    setFieldValue,
    touchField,
    visibleErrors,
  }
}
