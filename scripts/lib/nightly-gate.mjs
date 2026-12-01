// Gate for the scheduled run of `.github/workflows/lexical-loro-stress.yml`.
//
// The stress suite is deterministic: a fixed seed (`DEEP_HISTORY` in
// `packages/lexical-loro/test/stress/deep-move-history.stress.ts`) over a frozen lockfile. So a
// daily run on a commit that already passed proves nothing new. The gate skips the run when
// main's HEAD is EXACTLY the commit of the newest successful run on main (scheduled or manual).
// It is strict on purpose: any new commit runs the suite, because which files reach the stress
// suite through the workspace's dependency graph is not something to guess here.
//
// A skipped run still concludes `success` and so becomes a later baseline. That is sound: a run
// is only skipped when its commit equals a commit that truly passed.
//
// FAIL-OPEN. No baseline, an API error, or any doubt means run the suite. The worst outcome of
// this gate must be a wasted run, never a missed one.

/**
 * @typedef {{ readonly sha: string, readonly runId: number }} Baseline
 * @typedef {{ readonly run: boolean, readonly reason: string }} Decision
 * @typedef {{ readonly head_sha: string, readonly created_at: string, readonly id: number }} RunSummary
 */

/** The workflow whose passing runs count as a baseline. */
const WORKFLOW = 'lexical-loro-stress.yml'

/** Both events run the whole suite on main. */
const EVENTS = /** @type {const} */ (['schedule', 'workflow_dispatch'])

/**
 * The newest passing run, or null when none exists.
 * @param {readonly RunSummary[]} runs
 * @returns {Baseline | null}
 */
export function pickBaseline(runs) {
  /** @type {RunSummary | null} */
  let best = null
  for (const run of runs) {
    if (best === null || Date.parse(run.created_at) > Date.parse(best.created_at)) best = run
  }
  return best === null ? null : { sha: best.head_sha, runId: best.id }
}

/**
 * Pure decision: should today's stress run go ahead?
 * @param {{ readonly headSha: string, readonly baseline: Baseline | null }} input
 * @returns {Decision}
 */
export function decideNightly({ headSha, baseline }) {
  if (baseline === null) return { run: true, reason: 'no earlier passing run on main' }
  if (baseline.sha === headSha) {
    return { run: false, reason: `main is still ${headSha}, which run ${baseline.runId} passed` }
  }
  return { run: true, reason: `main moved from ${baseline.sha} to ${headSha}` }
}

/**
 * The slice of `actions/github-script`'s context this module uses.
 * @typedef {{
 *   readonly github: { readonly rest: { readonly actions: { readonly listWorkflowRuns: (params: {
 *     owner: string, repo: string, workflow_id: string, branch: string, event: string,
 *     status: 'success', per_page: number,
 *   }) => Promise<{ readonly data: { readonly workflow_runs: readonly RunSummary[] } }> } } },
 *   readonly context: { readonly repo: { readonly owner: string, readonly repo: string }, readonly sha: string },
 *   readonly core: {
 *     readonly notice: (message: string) => void,
 *     readonly warning: (message: string) => void,
 *     readonly setOutput: (name: string, value: string) => void,
 *   },
 * }} ScriptContext
 */

/**
 * `actions/github-script` entry point. Sets the `run` output to 'true' or 'false'.
 * @param {ScriptContext} ctx
 * @returns {Promise<void>}
 */
export async function main({ github, context, core }) {
  const { owner, repo } = context.repo
  /** @type {Decision} */
  let decision
  try {
    /** @type {RunSummary[]} */
    const runs = []
    for (const event of EVENTS) {
      const { data } = await github.rest.actions.listWorkflowRuns({
        owner,
        repo,
        workflow_id: WORKFLOW,
        branch: 'main',
        event,
        status: 'success',
        per_page: 1,
      })
      runs.push(...data.workflow_runs)
    }
    decision = decideNightly({ headSha: context.sha, baseline: pickBaseline(runs) })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    core.warning(`Nightly gate could not decide, so the stress suite runs: ${message}`)
    decision = { run: true, reason: 'gate error (fail-open)' }
  }
  core.notice(`Stress suite ${decision.run ? 'RUNS' : 'SKIPPED'}: ${decision.reason}`)
  core.setOutput('run', decision.run ? 'true' : 'false')
}
