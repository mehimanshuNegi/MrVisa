/**
 * Translates structured photograph upload errors into safe, customer-friendly messages
 * without exposing storage keys, stack traces, or internal server details.
 */
export function getSafePhotoUploadErrorMessage(
  err,
  { hostedTestingEnabled = false, hostedTestingUnlocked = false } = {}
) {
  const status = typeof err?.status === 'number' ? err.status : null;
  const rawMsg = String(err?.data?.message || err?.response?.data?.message || err?.message || '').trim();

  // Preserve clear quality rejection feedback when surfaced via error path
  if (/blur/i.test(rawMsg)) {
    return 'Your photograph appears blurry. Please upload a clearer image.';
  }
  if (/too dark/i.test(rawMsg)) {
    return 'Your photograph appears too dark. Please upload a clearer image.';
  }
  if (/washed out|overexposed/i.test(rawMsg)) {
    return 'Your photograph appears washed out. Please upload a clearer image.';
  }
  if (/resolution is too low/i.test(rawMsg)) {
    return 'This photograph resolution is too low to be used. Please upload a clearer image.';
  }

  if (status === 401 || /session has expired/i.test(rawMsg)) {
    return 'Your session has expired. Please sign in again.';
  }

  if (status === 403) {
    if (
      /restricted.*testing|testing mode|hosted test/i.test(rawMsg) ||
      (hostedTestingEnabled &&
        !hostedTestingUnlocked &&
        !/upload session|checkout context|different checkout|replace|staged document|expired for/i.test(rawMsg))
    ) {
      return 'Uploads are currently restricted to authorized testing sessions. Please unlock testing access and try again.';
    }
    if (/upload session|checkout context|different checkout|replace|staged document|expired for|another session/i.test(rawMsg)) {
      return 'Your upload session expired or no longer matches this application tab. Please refresh the page and retry.';
    }
    return 'Photograph upload is not authorized for this session. Please refresh and try again.';
  }

  if (status === 408 || /timed out|timeout/i.test(rawMsg)) {
    return 'Photograph upload timed out. Please check your connection and try again.';
  }

  if (status === 413) {
    return 'Photograph exceeds the allowed file size limit. Please upload an image under 10 MB.';
  }

  if (status === 429) {
    return 'Too many upload requests. Please wait a moment and retry.';
  }

  if (status === 400) {
    if (/10\s*mb|exceeds|file size|too large/i.test(rawMsg)) {
      return 'Photograph exceeds the 10 MB maximum file size. Please upload a smaller JPG, PNG, or WEBP image.';
    }
    if (/too many files/i.test(rawMsg)) {
      return 'Please upload one photograph at a time.';
    }
    if (/signature|malicious|corrupt|supported file format|valid image|unreadable/i.test(rawMsg)) {
      return 'Unable to read this photograph. Please upload a valid JPG, PNG, or WEBP image.';
    }
    return 'Please upload a valid JPG, PNG, or WEBP photograph within the allowed file size.';
  }

  if (status === 503) {
    return 'Photograph processing or secure storage is temporarily unavailable. Please try again.';
  }

  if (status === 500) {
    return 'Temporary server error while processing your photograph. Please try again.';
  }

  if (status === 0 || /failed to fetch|networkerror|network error|load failed|connection/i.test(rawMsg)) {
    return 'Connection interrupted. Please check your network and retry.';
  }

  if (/signature|invalid|read|format|corrupt/i.test(rawMsg)) {
    return 'Unable to read this photograph. Please upload a valid image.';
  }

  return 'Unable to upload photograph right now. Please try again.';
}

export default getSafePhotoUploadErrorMessage;
