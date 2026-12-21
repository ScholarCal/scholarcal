import { z } from 'zod'

export const taskPrioritySchema = z.enum(['low', 'medium', 'high'])
export const taskStatusSchema = z.enum(['inbox', 'ready', 'scheduled', 'in_progress', 'completed', 'canceled'])
export const taskBlockStateSchema = z.enum(['tentative', 'confirmed', 'completed', 'canceled'])

export const createTaskSchema = z.object({
  title: z.string().min(1).max(240),
  notes: z.string().max(4000).nullable().optional(),
  due_at: z.string().datetime().nullable().optional(),
  estimated_hours: z.number().min(0.25).max(200).nullable().optional(),
  priority: taskPrioritySchema.optional().default('medium'),
  status: taskStatusSchema.optional(),
})

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(240).optional(),
  notes: z.string().max(4000).nullable().optional(),
  due_at: z.string().datetime().nullable().optional(),
  estimated_hours: z.number().min(0.25).max(200).nullable().optional(),
  priority: taskPrioritySchema.optional(),
  status: taskStatusSchema.optional(),
  completed_at: z.string().datetime().nullable().optional(),
})

export const scheduleTaskSchema = z.object({
  start_time: z.string().datetime(),
  end_time: z.string().datetime(),
  tentative: z.boolean().optional().default(true),
  idempotency_key: z.string().min(8),
})

export const unscheduleTaskSchema = z.object({
  block_id: z.string().uuid().optional(),
  reason: z.string().max(400).optional(),
  idempotency_key: z.string().min(8).optional(),
})

export const completeTaskSchema = z.object({
  completed_at: z.string().datetime().optional(),
  idempotency_key: z.string().min(8).optional(),
})

export type CreateTaskInput = z.infer<typeof createTaskSchema>
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>
export type ScheduleTaskInput = z.infer<typeof scheduleTaskSchema>
export type UnscheduleTaskInput = z.infer<typeof unscheduleTaskSchema>
export type CompleteTaskInput = z.infer<typeof completeTaskSchema>
