"use client"

import type {
  BugReportStatus,
  BugReportVisibility,
} from "@crikket/shared/constants/bug-report"
import type { Category } from "@crikket/shared/constants/categories"
import type { Priority } from "@crikket/shared/constants/priorities"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"

import { client, orpc } from "@/utils/orpc"
import { parseTagInput } from "../_components/bug-reports/utils"

function resolveBulkCategory(
  value: Category | "none" | ""
): Category | null | undefined {
  if (value === "") {
    return
  }
  return value === "none" ? null : value
}

function countTickets(count: number): string {
  return `${count} ${count === 1 ? "ticket" : "tickets"}`
}

interface UseBugReportsActionsInput {
  reportIds: string[]
  refetchAll: () => Promise<void>
}

export function useBugReportsActions({
  reportIds,
  refetchAll,
}: UseBugReportsActionsInput) {
  const queryClient = useQueryClient()
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const [bulkStatus, setBulkStatus] = useState<BugReportStatus | "">("")
  const [bulkPriority, setBulkPriority] = useState<Priority | "">("")
  // "none" clears the category on the selected reports.
  const [bulkCategory, setBulkCategory] = useState<Category | "none" | "">("")
  const [bulkVisibility, setBulkVisibility] = useState<
    BugReportVisibility | ""
  >("")
  const [bulkTagsInput, setBulkTagsInput] = useState("")

  useEffect(() => {
    setSelectedIds((previous) => {
      const availableIds = new Set(reportIds)
      const next = new Set(
        Array.from(previous).filter((id) => availableIds.has(id))
      )
      return next.size === previous.size ? previous : next
    })
  }, [reportIds])

  const selectedIdList = useMemo(() => Array.from(selectedIds), [selectedIds])
  const selectedCount = selectedIds.size

  const resetBulkInputs = () => {
    setBulkStatus("")
    setBulkPriority("")
    setBulkCategory("")
    setBulkVisibility("")
    setBulkTagsInput("")
  }

  // Everything that counts or lists tickets: this list, the filters, project folders, the bell.
  const refreshTickets = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.bugReport.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.project.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.notification.key() }),
    ])

  const deselect = (ids: string[]) => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      for (const id of ids) {
        next.delete(id)
      }
      return next
    })
  }

  const restoreMutation = useMutation({
    mutationFn: async (ids: string[]) => client.bugReport.restore({ ids }),
    onSuccess: async (result, ids) => {
      deselect(ids)
      toast.success(`Restored ${countTickets(result.ids.length)}`)
      await refreshTickets()
    },
    onError: (mutationError) => {
      toast.error(mutationError.message || "Failed to restore")
    },
  })

  // No confirmation: nothing is lost, and the message offers Undo.
  const archiveMutation = useMutation({
    mutationFn: async (ids: string[]) => client.bugReport.archive({ ids }),
    onSuccess: async (result, ids) => {
      deselect(ids)
      toast.success(`Archived ${countTickets(result.ids.length)}`, {
        action: result.ids.length
          ? {
              label: "Undo",
              onClick: () => restoreMutation.mutate(result.ids),
            }
          : undefined,
      })
      await refreshTickets()
    },
    onError: (mutationError) => {
      toast.error(mutationError.message || "Failed to archive")
    },
  })

  const updateMutation = useMutation({
    mutationFn: async (input: {
      id: string
      status?: BugReportStatus
      priority?: Priority
      category?: Category | null
      visibility?: BugReportVisibility
    }) => client.bugReport.update(input),
    onSuccess: async () => {
      await refetchAll()
      toast.success("Report updated")
    },
    onError: (mutationError) => {
      toast.error(mutationError.message || "Failed to update report")
    },
  })

  const bulkUpdateMutation = useMutation({
    mutationFn: async (input: {
      ids: string[]
      status?: BugReportStatus
      priority?: Priority
      category?: Category | null
      visibility?: BugReportVisibility
      tags?: string[]
    }) => client.bugReport.updateBulk(input),
    onSuccess: async (result) => {
      await refetchAll()
      toast.success(`Updated ${result.updatedCount} report(s)`)
      resetBulkInputs()
    },
    onError: (mutationError) => {
      toast.error(mutationError.message || "Failed to update selected reports")
    },
  })

  const retryIngestionMutation = useMutation({
    mutationFn: async (id: string) =>
      client.bugReport.retryDebuggerIngestion({ id }),
    onSuccess: async () => {
      await refetchAll()
      toast.success("Debugger ingestion retried")
    },
    onError: (mutationError) => {
      toast.error(mutationError.message || "Failed to retry debugger ingestion")
    },
  })

  const isMutating =
    archiveMutation.isPending ||
    restoreMutation.isPending ||
    updateMutation.isPending ||
    bulkUpdateMutation.isPending ||
    retryIngestionMutation.isPending

  const toggleSelection = (id: string, checked: boolean) => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (checked) {
        next.add(id)
      } else {
        next.delete(id)
      }
      return next
    })
  }

  const handleBulkUpdate = async () => {
    if (selectedIdList.length < 1) {
      return
    }

    const tags = parseTagInput(bulkTagsInput)
    const hasUpdate =
      Boolean(bulkStatus) ||
      Boolean(bulkPriority) ||
      Boolean(bulkCategory) ||
      Boolean(bulkVisibility) ||
      tags.length > 0

    if (!hasUpdate) {
      toast.error("Select at least one update field")
      return
    }

    await bulkUpdateMutation.mutateAsync({
      ids: selectedIdList,
      status: bulkStatus || undefined,
      priority: bulkPriority || undefined,
      category: resolveBulkCategory(bulkCategory),
      visibility: bulkVisibility || undefined,
      tags: tags.length > 0 ? tags : undefined,
    })
  }

  return {
    selectedIds,
    selectedCount,
    clearSelection: () => setSelectedIds(new Set()),
    toggleSelection,
    selectedIdList,

    bulkStatus,
    setBulkStatus,
    bulkPriority,
    setBulkPriority,
    bulkCategory,
    setBulkCategory,
    bulkVisibility,
    setBulkVisibility,
    bulkTagsInput,
    setBulkTagsInput,

    isMutating,
    updateMutation,
    retryIngestionMutation,
    archiveMutation,
    restoreMutation,
    handleBulkUpdate,
  }
}
