"use client"

import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"

import { client, queryClient } from "@/utils/orpc"

export function usePublicKeyActions() {
  const createMutation = useMutation({
    mutationFn: async (input: { label: string; allowedOrigins: string[] }) =>
      client.captureKey.create(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      toast.success("Public key created")
    },
    onError: (error) => {
      toast.error(error.message || "Failed to create public key")
    },
  })

  const updateMutation = useMutation({
    mutationFn: async (input: {
      keyId: string
      label: string
      allowedOrigins: string[]
    }) => client.captureKey.update(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      toast.success("Public key updated")
    },
    onError: (error) => {
      toast.error(error.message || "Failed to update public key")
    },
  })

  const archiveMutation = useMutation({
    mutationFn: async (input: { keyId: string; archive: boolean }) =>
      input.archive
        ? client.captureKey.archive({ keyId: input.keyId })
        : client.captureKey.restore({ keyId: input.keyId }),
    onSuccess: async (_, { archive }) => {
      await queryClient.invalidateQueries()
      toast.success(archive ? "Project archived" : "Project restored")
    },
    onError: (error, { archive }) => {
      toast.error(
        error.message || `Failed to ${archive ? "archive" : "restore"} project`
      )
    },
  })

  const rotateMutation = useMutation({
    mutationFn: async (input: { keyId: string }) =>
      client.captureKey.rotate(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      toast.success("Public key rotated")
    },
    onError: (error) => {
      toast.error(error.message || "Failed to rotate public key")
    },
  })

  const revokeMutation = useMutation({
    mutationFn: async (input: { keyId: string }) =>
      client.captureKey.revoke(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      toast.success("Public key revoked")
    },
    onError: (error) => {
      toast.error(error.message || "Failed to revoke public key")
    },
  })

  return {
    archiveMutation,
    createMutation,
    revokeMutation,
    rotateMutation,
    updateMutation,
  }
}
