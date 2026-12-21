export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      events: {
        Row: {
          id: string
          title: string
          description: string | null
          start_time: string
          end_time: string
          created_by: string
          status: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          title: string
          description?: string | null
          start_time: string
          end_time: string
          created_by: string
          status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          title?: string
          description?: string | null
          start_time?: string
          end_time?: string
          created_by?: string
          status?: string
          created_at?: string
          updated_at?: string
        }
      }
      user_events: {
        Row: {
          id: string
          user_id: string
          title: string
          description: string | null
          start_time: string
          end_time: string
          status: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          title: string
          description?: string | null
          start_time: string
          end_time: string
          status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          title?: string
          description?: string | null
          start_time?: string
          end_time?: string
          status?: string
          created_at?: string
          updated_at?: string
        }
      }
      calendar_integrations: {
        Row: {
          id: string
          user_email: string | null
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
          provider_metadata: Json | null
          inbox_sync_cursor: string | null
          last_inbox_sync_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_email?: string | null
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
          provider_metadata?: Json | null
          inbox_sync_cursor?: string | null
          last_inbox_sync_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_email?: string | null
          user_id?: string | null
          provider?: 'google' | 'apple' | 'canvas' | 'microsoft' | 'zoom' | 'caldav' | 'calendly'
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
          provider_metadata?: Json | null
          inbox_sync_cursor?: string | null
          last_inbox_sync_at?: string | null
          created_at?: string
          updated_at?: string
        }
      }
      shared_calendars: {
        Row: {
          id: string
          name: string
          owner_id: string
          color: string
          description: string | null
          calendar_type: 'personal' | 'collaborative' | 'work'
          default_member_visibility: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          owner_id: string
          color?: string
          description?: string | null
          calendar_type?: 'personal' | 'collaborative' | 'work'
          default_member_visibility?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          owner_id?: string
          color?: string
          description?: string | null
          calendar_type?: 'personal' | 'collaborative' | 'work'
          default_member_visibility?: boolean
          created_at?: string
          updated_at?: string
        }
      }
      shared_calendar_members: {
        Row: {
          id: string
          calendar_id: string
          user_id: string
          role: 'owner' | 'editor' | 'viewer'
          invited_email: string | null
          accepted_at: string | null
          can_view_owner_calendar: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          calendar_id: string
          user_id: string
          role: 'owner' | 'editor' | 'viewer'
          invited_email?: string | null
          accepted_at?: string | null
          can_view_owner_calendar?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          calendar_id?: string
          user_id?: string
          role?: 'owner' | 'editor' | 'viewer'
          invited_email?: string | null
          accepted_at?: string | null
          can_view_owner_calendar?: boolean
          created_at?: string
          updated_at?: string
        }
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
  }
}
