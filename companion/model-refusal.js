// Provider model errors have specific codes or wording. Keep sign-in, quota,
// transport and general job failures on the normal error path.
const MODEL_ERROR_CODE = /\b(?:model_not_found|invalid_model|unsupported_model|model_not_available|model_access_denied)\b/i
const MODEL_ERROR_MESSAGE = /(?:\b(?:unknown|unsupported|invalid) model\b|\bissue with the selected model\b|\bmodel\b[^\r\n]{0,120}\b(?:not supported|not available|not found|does not exist|could not be found|do not have access|don't have access)\b|\b(?:do not have access|don't have access) to (?:the |this )?model\b)/i

function modelRefusal(...diagnostics) {
  for (const diagnostic of diagnostics) {
    if (typeof diagnostic === 'string' && (MODEL_ERROR_CODE.test(diagnostic) || MODEL_ERROR_MESSAGE.test(diagnostic))) {
      return {
        text: diagnostic.trim().slice(0, 600),
        model: diagnostic.match(/["']([A-Za-z0-9][A-Za-z0-9._:/-]{0,127})["']\s+model\b/i)?.[1]
          ?? diagnostic.match(/\bmodel\s*\(([A-Za-z0-9][A-Za-z0-9._:/-]{0,127})\)/i)?.[1],
      }
    }
  }
  return null
}

module.exports = { modelRefusal }
