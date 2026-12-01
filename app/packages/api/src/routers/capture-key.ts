import {
  archiveCaptureKey,
  createCaptureKey,
  listCaptureKeys,
  restoreCaptureKey,
  revokeCaptureKey,
  rotateCaptureKey,
  updateCaptureKeyDetails,
  updateCaptureKeyOrigins,
} from "@crikket/bug-reports/procedures/capture-keys"

/**
 * Capture Key Router
 * All logic lives in @crikket/bug-reports package modules
 */
export const captureKeyRouter = {
  list: listCaptureKeys,
  create: createCaptureKey,
  archive: archiveCaptureKey,
  restore: restoreCaptureKey,
  update: updateCaptureKeyDetails,
  updateOrigins: updateCaptureKeyOrigins,
  revoke: revokeCaptureKey,
  rotate: rotateCaptureKey,
}
