/**
 * INBOX-001 R7 (for W2, ported from ebclub EB-020 and rekeyed for OMC's NAMED
 * templates): staff fill an approved template's body variables. A body names
 * them {{code}}, {{reason}} … (or {{1}}, {{2}} …); each distinct name is one
 * variable, in order of first use. Each value must be non-empty, carry no
 * newline or tab, and have at most 4 consecutive spaces (Meta's own parameter
 * rules, checked here so a refusal names the field instead of failing at Graph).
 */
export const MAX_VARIABLE_LENGTH = 1024

export type VariableError =
  | 'template_variables_count'
  | 'template_variable_empty'
  | 'template_variable_whitespace'
  | 'template_variable_spaces'
  | 'template_variable_too_long'

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g

/** Distinct placeholder names in order of first use. */
export function placeholderNames(bodyText: string): string[] {
  const names: string[] = []
  for (const match of bodyText.matchAll(PLACEHOLDER)) {
    if (!names.includes(match[1])) names.push(match[1])
  }
  return names
}

function valueError(value: string): VariableError | null {
  if (value.trim() === '') return 'template_variable_empty'
  if (/[\n\r\t]/.test(value)) return 'template_variable_whitespace'
  if (/ {5,}/.test(value)) return 'template_variable_spaces'
  if (Array.from(value).length > MAX_VARIABLE_LENGTH) return 'template_variable_too_long'
  return null
}

/** The first problem with the staff's values, or null when they can be sent. Extra or missing names → count. */
export function validateVariables(values: Readonly<Record<string, string>>, bodyText: string): VariableError | null {
  const names = placeholderNames(bodyText)
  const given = Object.keys(values)
  if (given.length !== names.length || !names.every((n) => given.includes(n))) return 'template_variables_count'
  for (const name of names) {
    const error = valueError(values[name])
    if (error) return error
  }
  return null
}

/** The body as the diner will read it; an unfilled placeholder stays as written. */
export function fillTemplate(bodyText: string, values: Readonly<Record<string, string>>): string {
  return bodyText.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole)
}
