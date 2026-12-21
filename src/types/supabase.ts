export type Json = unknown

export type Database = {
  public: {
    Tables: {
      user_events: {
        Row: {
          id: string
          user_id: string
          title: string
          description: string | null
          start_time: string
          end_time: string
          status: string
          location: string | null
          color: string | null
          all_day: boolean
          is_recurring: boolean
          recurrence_rule: string | null
          parent_event_id: string | null
          reminder_time: string | null
          created_at: string
          updated_at: string
          conference_type: 'meet' | 'zoom' | 'teams' | 'none'
          conference_link: string | null
          conference_id: string | null
          conference_host_link: string | null
          conference_metadata: Json
          kind: 'event' | 'task_block'
          task_id: string | null
        }
        Insert: {
          id?: string
          user_id: string
          title: string
          description?: string | null
          start_time: string
          end_time: string
          status?: string
          location?: string | null
          color?: string | null
          all_day?: boolean
          is_recurring?: boolean
          recurrence_rule?: string | null
          parent_event_id?: string | null
          reminder_time?: string | null
          created_at?: string
          updated_at?: string
          conference_type?: 'meet' | 'zoom' | 'teams' | 'none'
          conference_link?: string | null
          conference_id?: string | null
          conference_host_link?: string | null
          conference_metadata?: Json
          kind?: 'event' | 'task_block'
          task_id?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          title?: string
          description?: string | null
          start_time?: string
          end_time?: string
          status?: string
          location?: string | null
          color?: string | null
          all_day?: boolean
          is_recurring?: boolean
          recurrence_rule?: string | null
          parent_event_id?: string | null
          reminder_time?: string | null
          created_at?: string
          updated_at?: string
          conference_type?: 'meet' | 'zoom' | 'teams' | 'none'
          conference_link?: string | null
          conference_id?: string | null
          conference_host_link?: string | null
          conference_metadata?: Json
          kind?: 'event' | 'task_block'
          task_id?: string | null
        }
      }
      tasks: {
        Row: {
          id: string
          user_id: string
          title: string
          notes: string | null
          due_at: string | null
          priority: 'low' | 'medium' | 'high'
          status: 'inbox' | 'ready' | 'scheduled' | 'in_progress' | 'completed' | 'canceled'
          completed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          title: string
          notes?: string | null
          due_at?: string | null
          priority?: 'low' | 'medium' | 'high'
          status?: 'inbox' | 'ready' | 'scheduled' | 'in_progress' | 'completed' | 'canceled'
          completed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          title?: string
          notes?: string | null
          due_at?: string | null
          priority?: 'low' | 'medium' | 'high'
          status?: 'inbox' | 'ready' | 'scheduled' | 'in_progress' | 'completed' | 'canceled'
          completed_at?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      task_blocks: {
        Row: {
          id: string
          task_id: string
          user_event_id: string
          user_id: string
          block_state: 'tentative' | 'confirmed' | 'completed' | 'canceled'
          start_time: string
          end_time: string
          idempotency_key: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          task_id: string
          user_event_id: string
          user_id: string
          block_state?: 'tentative' | 'confirmed' | 'completed' | 'canceled'
          start_time: string
          end_time: string
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          task_id?: string
          user_event_id?: string
          user_id?: string
          block_state?: 'tentative' | 'confirmed' | 'completed' | 'canceled'
          start_time?: string
          end_time?: string
          idempotency_key?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      calendar_integrations: {
        Row: {
          id: string
          user_email: string
          user_id: string | null
          provider: 'google' | 'apple' | 'canvas' | 'microsoft' | 'zoom' | 'caldav' | 'calendly'
          grant_id: string | null
          access_token: string | null
          refresh_token: string | null
          expires_at: string | null
          token_expires_at: string | null
          institution_base_url: string | null
          status: 'active' | 'expired' | 'revoked'
          scopes: string[] | null
          last_sync_error: string | null
          last_sync_at: string | null
          sync_cursor: string | null
          canvas_domain: string | null
          canvas_access_token: string | null
          canvas_token_added_at: string | null
          created_at: string
          updated_at: string
          provider_metadata: Record<string, unknown> | null
        }
        Insert: {
          id?: string
          user_email?: string
          user_id?: string | null
          provider: 'google' | 'apple' | 'canvas' | 'microsoft' | 'zoom' | 'caldav' | 'calendly'
          grant_id?: string | null
          access_token?: string | null
          refresh_token?: string | null
          expires_at?: string | null
          token_expires_at?: string | null
          institution_base_url?: string | null
          status?: 'active' | 'expired' | 'revoked'
          scopes?: string[] | null
          last_sync_error?: string | null
          last_sync_at?: string | null
          sync_cursor?: string | null
          canvas_domain?: string | null
          canvas_access_token?: string | null
          canvas_token_added_at?: string | null
          created_at?: string
          updated_at?: string
          provider_metadata?: Record<string, unknown> | null
        }
        Update: {
          id?: string
          user_email?: string
          user_id?: string | null
          provider?: 'google' | 'apple' | 'canvas' | 'microsoft' | 'zoom'
          grant_id?: string | null
          access_token?: string | null
          refresh_token?: string | null
          expires_at?: string | null
          token_expires_at?: string | null
          institution_base_url?: string | null
          status?: 'active' | 'expired' | 'revoked'
          scopes?: string[] | null
          last_sync_error?: string | null
          last_sync_at?: string | null
          sync_cursor?: string | null
          canvas_domain?: string | null
          canvas_access_token?: string | null
          canvas_token_added_at?: string | null
          created_at?: string
          updated_at?: string
          provider_metadata?: Record<string, unknown> | null
        }
      }
      external_calendars: {
        Row: {
          id: string
          user_id: string
          connection_id: string
          external_id: string
          context_code: string | null
          name: string
          color: string | null
          is_primary: boolean
          is_read_only: boolean
          sync_enabled: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          connection_id: string
          external_id: string
          context_code?: string | null
          name: string
          color?: string | null
          is_primary?: boolean
          is_read_only?: boolean
          sync_enabled?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          connection_id?: string
          external_id?: string
          context_code?: string | null
          name?: string
          color?: string | null
          is_primary?: boolean
          is_read_only?: boolean
          sync_enabled?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      external_events: {
        Row: {
          id: string
          user_id: string
          provider: string
          external_calendar_id: string
          external_event_id: string
          source_type: 'event' | 'assignment'
          title: string
          description: string | null
          location: string | null
          start_time: string
          end_time: string
          all_day: boolean
          timezone: string | null
          status: string | null
          source_metadata: Json
          content_hash: string | null
          last_seen_at: string | null
          is_stale: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          provider: string
          external_calendar_id: string
          external_event_id: string
          source_type?: 'event' | 'assignment'
          title: string
          description?: string | null
          location?: string | null
          start_time: string
          end_time: string
          all_day?: boolean
          timezone?: string | null
          status?: string | null
          source_metadata?: Json
          content_hash?: string | null
          last_seen_at?: string | null
          is_stale?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          provider?: string
          external_calendar_id?: string
          external_event_id?: string
          source_type?: 'event' | 'assignment'
          title?: string
          description?: string | null
          location?: string | null
          start_time?: string
          end_time?: string
          all_day?: boolean
          timezone?: string | null
          status?: string | null
          source_metadata?: Json
          content_hash?: string | null
          last_seen_at?: string | null
          is_stale?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      event_links: {
        Row: {
          id: string
          user_event_id: string
          external_event_id: string
          link_type: 'source' | 'mirror' | 'reference'
          created_at: string
        }
        Insert: {
          id?: string
          user_event_id: string
          external_event_id: string
          link_type?: 'source' | 'mirror' | 'reference'
          created_at?: string
        }
        Update: {
          id?: string
          user_event_id?: string
          external_event_id?: string
          link_type?: 'source' | 'mirror' | 'reference'
          created_at?: string
        }
      }
      sync_runs: {
        Row: {
          id: string
          connection_id: string
          user_id: string
          started_at: string
          ended_at: string | null
          status: 'running' | 'success' | 'partial' | 'failed'
          events_fetched: number
          events_inserted: number
          events_updated: number
          events_staled: number
          error_detail: Json | null
          window_start: string | null
          window_end: string | null
        }
        Insert: {
          id?: string
          connection_id: string
          user_id: string
          started_at?: string
          ended_at?: string | null
          status?: 'running' | 'success' | 'partial' | 'failed'
          events_fetched?: number
          events_inserted?: number
          events_updated?: number
          events_staled?: number
          error_detail?: Json | null
          window_start?: string | null
          window_end?: string | null
        }
        Update: {
          id?: string
          connection_id?: string
          user_id?: string
          started_at?: string
          ended_at?: string | null
          status?: 'running' | 'success' | 'partial' | 'failed'
          events_fetched?: number
          events_inserted?: number
          events_updated?: number
          events_staled?: number
          error_detail?: Json | null
          window_start?: string | null
          window_end?: string | null
        }
      }
      audit_events: {
        Row: {
          id: string
          tenant_id: string | null
          entity_type: string
          entity_id: string
          event_type: string
          actor_type: string
          actor_id: string | null
          payload: Json
          occurred_at: string
          signature: string | null
          user_id: string | null
          subject_id: string | null
          subject_table: string | null
        }
        Insert: {
          id?: string
          tenant_id?: string | null
          entity_type: string
          entity_id: string
          event_type: string
          actor_type: string
          actor_id?: string | null
          payload?: Json
          occurred_at?: string
          signature?: string | null
          user_id?: string | null
          subject_id?: string | null
          subject_table?: string | null
        }
        Update: {
          id?: string
          tenant_id?: string | null
          entity_type?: string
          entity_id?: string
          event_type?: string
          actor_type?: string
          actor_id?: string | null
          payload?: Json
          occurred_at?: string
          signature?: string | null
          user_id?: string | null
          subject_id?: string | null
          subject_table?: string | null
        }
      }
    };
  };
};
