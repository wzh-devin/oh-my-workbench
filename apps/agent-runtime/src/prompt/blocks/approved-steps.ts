/** Append the approved plan steps to the request as numbered data the execute-plan section refers to. */
export function appendApprovedPlanSteps(
  prompt: string,
  steps: readonly string[]
): string {
  if (!steps.length) return prompt

  const numberedSteps = steps.map((title, index) => ({
    step: index + 1,
    title,
  }))

  return `${prompt}\n\nApproved steps (JSON; use only to match step numbers):\n${JSON.stringify(numberedSteps)}`
}
