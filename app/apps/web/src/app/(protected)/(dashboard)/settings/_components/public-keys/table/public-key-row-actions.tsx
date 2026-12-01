"use client"

import { env } from "@crikket/env/web"
import { ConfirmationDialog } from "@crikket/ui/components/dialogs/confirmation-dialog"
import { Button } from "@crikket/ui/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@crikket/ui/components/ui/dropdown-menu"
import {
  Archive,
  ArchiveRestore,
  Copy,
  Edit3,
  MoreVertical,
  RefreshCcw,
  ShieldOff,
} from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import type { PublicKeyItem } from "../types"

interface PublicKeyRowActionsProps {
  canManage: boolean
  isArchiving: boolean
  isRevoking: boolean
  isRotating: boolean
  item: PublicKeyItem
  onArchive: (input: { keyId: string; archive: boolean }) => Promise<void>
  onEdit: (item: PublicKeyItem) => void
  onRevoke: (input: { keyId: string }) => Promise<void>
  onRotate: (input: { keyId: string }) => Promise<void>
}

// Paste into the site's custom code (in Webflow: Site settings, Custom code, Footer code).
// The widget only appears on the sites listed on this key.
function buildEmbedSnippet(input: { host: string; key: string }): string {
  const widgetUrl = `${window.location.origin}/widget.js`
  // Added after the page has loaded, so it can't hold the page up, even if Heard is down.
  return [
    "<script>",
    "  (function () {",
    "    function addHeard() {",
    '      var s = document.createElement("script")',
    `      s.src = "${widgetUrl}"`,
    "      s.onload = function () {",
    `        window.Heard.init({ key: "${input.key}", host: "${input.host}" })`,
    "      }",
    "      document.head.appendChild(s)",
    "    }",
    '    if (document.readyState === "complete") addHeard()',
    '    else window.addEventListener("load", addHeard)',
    "  })()",
    "</script>",
  ].join("\n")
}

export function PublicKeyRowActions({
  canManage,
  isArchiving,
  isRevoking,
  isRotating,
  item,
  onArchive,
  onEdit,
  onRevoke,
  onRotate,
}: PublicKeyRowActionsProps) {
  const [isArchiveDialogOpen, setIsArchiveDialogOpen] = useState(false)
  const [isRevokeDialogOpen, setIsRevokeDialogOpen] = useState(false)

  const copyValue = async (value: string, kind: "key" | "snippet") => {
    await navigator.clipboard.writeText(value)
    toast.success(kind === "key" ? "Public key copied" : "Embed snippet copied")
  }

  if (item.archivedAt) {
    return (
      <Button
        disabled={!canManage || isArchiving}
        onClick={() => {
          // Errors are shown by the mutation.
          onArchive({ keyId: item.id, archive: false }).catch(() => undefined)
        }}
        size="sm"
        variant="outline"
      >
        <ArchiveRestore />
        Restore
      </Button>
    )
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="Public key actions"
              disabled={!canManage}
              size="icon-sm"
              variant="outline"
            />
          }
        >
          <MoreVertical />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            onClick={() =>
              copyValue(
                buildEmbedSnippet({
                  host: env.NEXT_PUBLIC_SERVER_URL,
                  key: item.key,
                }),
                "snippet"
              )
            }
          >
            <Copy />
            Copy embed snippet
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => onEdit(item)}>
            <Edit3 />
            Edit details
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={isRotating}
            onClick={() => onRotate({ keyId: item.id })}
          >
            <RefreshCcw />
            {isRotating ? "Rotating..." : "Rotate key"}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={item.status === "revoked" || isRevoking}
            onClick={() => setIsRevokeDialogOpen(true)}
            variant="destructive"
          >
            <ShieldOff />
            {isRevoking ? "Revoking..." : "Revoke key"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={isArchiving}
            onClick={() => setIsArchiveDialogOpen(true)}
          >
            <Archive />
            {isArchiving ? "Archiving..." : "Archive project"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmationDialog
        confirmText="Revoke key"
        description="This key will stop accepting widget submissions until it is rotated or replaced."
        isLoading={isRevoking}
        onConfirm={async () => {
          await onRevoke({ keyId: item.id })
        }}
        onOpenChange={setIsRevokeDialogOpen}
        open={isRevokeDialogOpen}
        title="Revoke public key?"
        variant="destructive"
      />

      <ConfirmationDialog
        confirmText="Archive project"
        description="Its widget and client link stop working within a few minutes. The tickets stay in the project, and you can restore it here at any time."
        isLoading={isArchiving}
        onConfirm={async () => {
          await onArchive({ keyId: item.id, archive: true })
        }}
        onOpenChange={setIsArchiveDialogOpen}
        open={isArchiveDialogOpen}
        title={`Archive ${item.label}?`}
      />
    </>
  )
}
