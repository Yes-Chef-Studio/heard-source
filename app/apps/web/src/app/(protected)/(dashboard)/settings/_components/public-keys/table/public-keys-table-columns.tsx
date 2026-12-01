"use client"

import { Badge } from "@crikket/ui/components/ui/badge"
import type { ColumnDef } from "@tanstack/react-table"

import { CopyValueButton } from "../components/copy-value-button"
import type { PublicKeyItem } from "../types"
import { PublicKeyRowActions } from "./public-key-row-actions"

function formatTimestamp(value: string | Date | null): string {
  if (!value) {
    return "Never"
  }

  const parsed = value instanceof Date ? value : new Date(value)
  return parsed.toLocaleDateString()
}

function formatOriginsPreview(origins: string[]): string {
  if (origins.length === 0) {
    return "No origins"
  }

  if (origins.length === 1) {
    return origins[0] ?? "No origins"
  }

  const firstOrigin = origins[0] ?? "No origins"
  return `${firstOrigin} +${origins.length - 1}`
}

interface CreatePublicKeysTableColumnsInput {
  canManage: boolean
  archivingKeyId: string | null
  revokingKeyId: string | null
  rotatingKeyId: string | null
  onArchive: (input: { keyId: string; archive: boolean }) => Promise<void>
  onEdit: (item: PublicKeyItem) => void
  onRevoke: (input: { keyId: string }) => Promise<void>
  onRotate: (input: { keyId: string }) => Promise<void>
}

export function createPublicKeysTableColumns({
  canManage,
  archivingKeyId,
  revokingKeyId,
  rotatingKeyId,
  onArchive,
  onEdit,
  onRevoke,
  onRotate,
}: CreatePublicKeysTableColumnsInput): ColumnDef<PublicKeyItem>[] {
  return [
    {
      accessorKey: "label",
      header: "Name",
      cell: ({ row }) => (
        <div className="space-y-1">
          <p className="font-medium text-sm">{row.original.label}</p>
          <p className="text-muted-foreground text-xs">
            {formatOriginsPreview(row.original.allowedOrigins)}
          </p>
        </div>
      ),
    },
    {
      accessorKey: "key",
      header: "Public key",
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <code className="max-w-[18rem] truncate font-mono text-xs">
            {row.original.key}
          </code>
          <CopyValueButton
            ariaLabel="Copy public key"
            value={row.original.key}
          />
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.status === "active" && !row.original.archivedAt
              ? "default"
              : "secondary"
          }
        >
          {row.original.archivedAt ? "archived" : row.original.status}
        </Badge>
      ),
    },
    {
      accessorKey: "createdAt",
      header: "Created",
      cell: ({ row }) => formatTimestamp(row.original.createdAt),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex justify-end">
          <PublicKeyRowActions
            canManage={canManage}
            isArchiving={archivingKeyId === row.original.id}
            isRevoking={revokingKeyId === row.original.id}
            isRotating={rotatingKeyId === row.original.id}
            item={row.original}
            onArchive={onArchive}
            onEdit={onEdit}
            onRevoke={onRevoke}
            onRotate={onRotate}
          />
        </div>
      ),
      enableSorting: false,
    },
  ]
}
