import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { confirmStep, runWorkflow, skipStep, resolveConflictStep } from '@/lib/workflows/orchestrator'
import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import {
  claimWorkflowDispatchJobs,
  completeWorkflowDispatchJob,
  failWorkflowDispatchJob,
  type WorkflowDispatchJob,
} from '@/lib/workflows/dispatchQueue'

export const dynamic = 'force-dynamic'

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service role is not configured')
  return createClient(url, key)
}

function hasWorkerAuth(request: Request): boolean {
  const authHeader = request.headers.get('Authorization')
  if (!authHeader) return false

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const cronSecret = process.env.CRON_SECRET

  return Boolean(
    (serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`)
      || (cronSecret && authHeader === `Bearer ${cronSecret}`)
  )
}

async function processJob(
  supabase: ReturnType<typeof getServiceSupabase>,
  job: WorkflowDispatchJob
) {
  switch (job.action) {
    case 'run':
      return runWorkflow(supabase as never, job.user_id, job.workflow_id)
    case 'confirm':
      if (!job.step_id) throw new Error('Confirm dispatch job is missing step_id')
      // A confirm sent with an API key is an agent pressing the button, not
      // the owner (SEC-014): its step runs as agent access and any email it
      // sends waits for the owner's Send click.
      if (job.payload.confirmed_by === 'api_key') {
        return runAsAgent('public_api_agent', () => confirmStep(supabase as never, job.user_id, job.workflow_id, job.step_id!))
      }
      return confirmStep(supabase as never, job.user_id, job.workflow_id, job.step_id)
    case 'skip':
      if (!job.step_id) throw new Error('Skip dispatch job is missing step_id')
      return skipStep(supabase as never, job.user_id, job.workflow_id, job.step_id)
    case 'resolve_conflict': {
      if (!job.step_id) throw new Error('Resolve-conflict dispatch job is missing step_id')
      const resolution = job.payload.resolution
      if (resolution !== 'use_suggested' && resolution !== 'force' && resolution !== 'skip') {
        throw new Error('Resolve-conflict dispatch job is missing a valid resolution')
      }
      return resolveConflictStep(supabase as never, job.user_id, job.workflow_id, job.step_id, resolution)
    }
    default:
      throw new Error(`Unsupported workflow dispatch action: ${job.action}`)
  }
}

// Vercel Cron sends GET — proxy to shared handler with defaults
export async function GET(request: Request) {
  if (!hasWorkerAuth(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return handleProcess(10)
}

export async function POST(request: Request) {
  if (!hasWorkerAuth(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: { limit?: number } = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const limit = Number.isFinite(Number(body.limit)) ? Math.min(25, Math.max(1, Math.floor(Number(body.limit)))) : 10
  return handleProcess(limit)
}

async function handleProcess(limit: number) {
  const workerId = `assistant-workflow:${crypto.randomUUID()}`
  const supabase = getServiceSupabase()

  const jobs = await claimWorkflowDispatchJobs(supabase, limit, workerId)
  const results: Array<Record<string, unknown>> = []

  for (const job of jobs) {
    try {
      const result = await processJob(supabase, job)
      await completeWorkflowDispatchJob(supabase, job.id)
      results.push({
        job_id: job.id,
        workflow_id: job.workflow_id,
        action: job.action,
        status: result.status,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Workflow dispatch failed'
      const nextStatus = await failWorkflowDispatchJob(supabase, job, message)

      if (nextStatus === 'dead_letter') {
        // Never record a failure over a workflow the owner already cancelled.
        await supabase
          .from('workflows')
          .update({ status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', job.workflow_id)
          .eq('user_id', job.user_id)
          .neq('status', 'cancelled')

        await supabase
          .from('workflow_steps')
          .update({ status: 'failed', error: message, completed_at: new Date().toISOString() })
          .eq('workflow_id', job.workflow_id)
          .eq('status', 'running')
      }

      results.push({
        job_id: job.id,
        workflow_id: job.workflow_id,
        action: job.action,
        status: nextStatus,
        error: message,
      })
    }
  }

  return NextResponse.json({
    processed: jobs.length,
    results,
  })
}
