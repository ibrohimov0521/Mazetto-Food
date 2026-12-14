/**
 * Resolve from eligible branches only. More than one requires a valid choice.
 * @template {{ id: string }} T
 * @param {readonly T[]} branches
 * @param {string} selectedId
 * @returns {T | undefined}
 */
export function resolveCheckoutBranch(branches, selectedId) {
  if (branches.length === 1) return branches[0];
  return branches.find((branch) => branch.id === selectedId);
}
