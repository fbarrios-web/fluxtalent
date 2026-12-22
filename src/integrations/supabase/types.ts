export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      activity_events: {
        Row: {
          created_at: string
          event_type: string
          id: string
          metadata: NonNullable<Json>
          org_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          metadata?: NonNullable<Json>
          org_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          metadata?: NonNullable<Json>
          org_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "activity_events_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage_log: {
        Row: {
          completion_tokens: number
          created_at: string
          feature: string
          id: string
          model: string
          org_id: string | null
          prompt_tokens: number
        }
        ComputedFields: never
        Insert: {
          completion_tokens?: number
          created_at?: string
          feature: string
          id?: string
          model: string
          org_id?: string | null
          prompt_tokens?: number
        }
        Update: {
          completion_tokens?: number
          created_at?: string
          feature?: string
          id?: string
          model?: string
          org_id?: string | null
          prompt_tokens?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      application_events: {
        Row: {
          actor_id: string | null
          application_id: string
          created_at: string
          id: string
          payload: Json | null
          type: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          application_id: string
          created_at?: string
          id?: string
          payload?: Json | null
          type: string
        }
        Update: {
          actor_id?: string | null
          application_id?: string
          created_at?: string
          id?: string
          payload?: Json | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "application_events_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
        ]
      }
      applications: {
        Row: {
          ai_attempts: number
          ai_last_error: string | null
          ai_next_attempt_at: string | null
          ai_status: string | null
          ai_summary: string | null
          branch_id: string | null
          category: string | null
          created_at: string
          cv_text: string | null
          cv_url: string | null
          email: string
          first_name: string
          gaps: string[] | null
          id: string
          last_name: string
          linkedin: string | null
          match_breakdown: Json | null
          match_score: number | null
          org_id: string
          parsed_data: Json | null
          phone: string | null
          recruiter_notes: string | null
          red_flags: string[] | null
          rejection_email_due_at: string | null
          rejection_email_sender_id: string | null
          screening_answers: Json | null
          sensitive_answers: NonNullable<Json>
          source: string | null
          stage: Database["public"]["Enums"]["pipeline_stage"]
          strengths: string[] | null
          updated_at: string
          vacancy_id: string
        }
        ComputedFields: never
        Insert: {
          ai_attempts?: number
          ai_last_error?: string | null
          ai_next_attempt_at?: string | null
          ai_status?: string | null
          ai_summary?: string | null
          branch_id?: string | null
          category?: string | null
          created_at?: string
          cv_text?: string | null
          cv_url?: string | null
          email: string
          first_name: string
          gaps?: string[] | null
          id?: string
          last_name: string
          linkedin?: string | null
          match_breakdown?: Json | null
          match_score?: number | null
          org_id: string
          parsed_data?: Json | null
          phone?: string | null
          recruiter_notes?: string | null
          red_flags?: string[] | null
          rejection_email_due_at?: string | null
          rejection_email_sender_id?: string | null
          screening_answers?: Json | null
          sensitive_answers?: NonNullable<Json>
          source?: string | null
          stage?: Database["public"]["Enums"]["pipeline_stage"]
          strengths?: string[] | null
          updated_at?: string
          vacancy_id: string
        }
        Update: {
          ai_attempts?: number
          ai_last_error?: string | null
          ai_next_attempt_at?: string | null
          ai_status?: string | null
          ai_summary?: string | null
          branch_id?: string | null
          category?: string | null
          created_at?: string
          cv_text?: string | null
          cv_url?: string | null
          email?: string
          first_name?: string
          gaps?: string[] | null
          id?: string
          last_name?: string
          linkedin?: string | null
          match_breakdown?: Json | null
          match_score?: number | null
          org_id?: string
          parsed_data?: Json | null
          phone?: string | null
          recruiter_notes?: string | null
          red_flags?: string[] | null
          rejection_email_due_at?: string | null
          rejection_email_sender_id?: string | null
          screening_answers?: Json | null
          sensitive_answers?: NonNullable<Json>
          source?: string | null
          stage?: Database["public"]["Enums"]["pipeline_stage"]
          strengths?: string[] | null
          updated_at?: string
          vacancy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "applications_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "org_branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "applications_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_rules: {
        Row: {
          created_at: string
          effective_from: string | null
          effective_until: string | null
          end_time: string
          id: string
          org_id: string
          stage: string
          start_time: string
          vacancy_id: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          effective_from?: string | null
          effective_until?: string | null
          end_time: string
          id?: string
          org_id: string
          stage?: string
          start_time: string
          vacancy_id: string
          weekday: number
        }
        Update: {
          created_at?: string
          effective_from?: string | null
          effective_until?: string | null
          end_time?: string
          id?: string
          org_id?: string
          stage?: string
          start_time?: string
          vacancy_id?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "availability_rules_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_rules_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_slots: {
        Row: {
          booked_count: number
          branch_id: string | null
          capacity: number
          created_at: string
          end_at: string
          id: string
          location: string | null
          location_url: string | null
          meet_link: string | null
          org_id: string
          source: string
          stage: string
          start_at: string
          status: string
          vacancy_id: string
        }
        ComputedFields: never
        Insert: {
          booked_count?: number
          branch_id?: string | null
          capacity?: number
          created_at?: string
          end_at: string
          id?: string
          location?: string | null
          location_url?: string | null
          meet_link?: string | null
          org_id: string
          source?: string
          stage?: string
          start_at: string
          status?: string
          vacancy_id: string
        }
        Update: {
          booked_count?: number
          branch_id?: string | null
          capacity?: number
          created_at?: string
          end_at?: string
          id?: string
          location?: string | null
          location_url?: string | null
          meet_link?: string | null
          org_id?: string
          source?: string
          stage?: string
          start_at?: string
          status?: string
          vacancy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "availability_slots_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "org_branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_slots_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_slots_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_clients: {
        Row: {
          company: string
          country: string
          created_at: string
          email: string
          id: string
          name: string
          owner_name: string
          phone: string
          source: string
          stage: string
          summary: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company?: string
          country?: string
          created_at?: string
          email?: string
          id?: string
          name: string
          owner_name?: string
          phone?: string
          source?: string
          stage?: string
          summary?: string
          updated_at?: string
        }
        Update: {
          company?: string
          country?: string
          created_at?: string
          email?: string
          id?: string
          name?: string
          owner_name?: string
          phone?: string
          source?: string
          stage?: string
          summary?: string
          updated_at?: string
        }
        Relationships: []
      }
      crm_records: {
        Row: {
          calendar_error: string | null
          calendar_event_id: string | null
          calendar_profile_id: string | null
          calendar_status: string
          client_id: string
          completed_at: string | null
          content: string
          created_at: string
          created_by: string | null
          due_date: string | null
          id: string
          kind: string
          minutes: string
          minutes_error: string | null
          minutes_status: string
          occurs_at: string | null
          responsible: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          calendar_error?: string | null
          calendar_event_id?: string | null
          calendar_profile_id?: string | null
          calendar_status?: string
          client_id: string
          completed_at?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          id?: string
          kind: string
          minutes?: string
          minutes_error?: string | null
          minutes_status?: string
          occurs_at?: string | null
          responsible?: string
          title: string
          updated_at?: string
        }
        Update: {
          calendar_error?: string | null
          calendar_event_id?: string | null
          calendar_profile_id?: string | null
          calendar_status?: string
          client_id?: string
          completed_at?: string | null
          content?: string
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          id?: string
          kind?: string
          minutes?: string
          minutes_error?: string | null
          minutes_status?: string
          occurs_at?: string | null
          responsible?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_records_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "crm_clients"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_availability_rules: {
        Row: {
          created_at: string
          effective_from: string | null
          effective_until: string | null
          end_time: string
          id: string
          start_time: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          effective_from?: string | null
          effective_until?: string | null
          end_time: string
          id?: string
          start_time: string
          weekday: number
        }
        Update: {
          created_at?: string
          effective_from?: string | null
          effective_until?: string | null
          end_time?: string
          id?: string
          start_time?: string
          weekday?: number
        }
        Relationships: []
      }
      demo_blocked_periods: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          reason: string | null
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          reason?: string | null
          starts_at: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          reason?: string | null
          starts_at?: string
        }
        Relationships: []
      }
      demo_bookings: {
        Row: {
          created_at: string
          crm_client_id: string | null
          email: string
          first_name: string
          google_event_id: string | null
          id: string
          last_name: string
          meet_link: string | null
          phone: string
          slot_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          crm_client_id?: string | null
          email: string
          first_name: string
          google_event_id?: string | null
          id?: string
          last_name: string
          meet_link?: string | null
          phone: string
          slot_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          crm_client_id?: string | null
          email?: string
          first_name?: string
          google_event_id?: string | null
          id?: string
          last_name?: string
          meet_link?: string | null
          phone?: string
          slot_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demo_bookings_crm_client_id_fkey"
            columns: ["crm_client_id"]
            isOneToOne: false
            referencedRelation: "crm_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "demo_bookings_slot_id_fkey"
            columns: ["slot_id"]
            isOneToOne: true
            referencedRelation: "demo_slots"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_scheduling_config: {
        Row: {
          duration_minutes: number
          enabled: boolean
          id: boolean
          organizer_id: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          duration_minutes?: number
          enabled?: boolean
          id?: boolean
          organizer_id: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          duration_minutes?: number
          enabled?: boolean
          id?: boolean
          organizer_id?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demo_scheduling_config_organizer_id_fkey"
            columns: ["organizer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_slots: {
        Row: {
          created_at: string
          end_at: string
          id: string
          source: string
          start_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_at: string
          id?: string
          source?: string
          start_at: string
          status?: string
        }
        Update: {
          created_at?: string
          end_at?: string
          id?: string
          source?: string
          start_at?: string
          status?: string
        }
        Relationships: []
      }
      email_send_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          message_id: string | null
          metadata: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email?: string
          status?: string
          template_name?: string
        }
        Relationships: []
      }
      email_send_state: {
        Row: {
          auth_email_ttl_minutes: number
          batch_size: number
          id: number
          retry_after_until: string | null
          send_delay_ms: number
          transactional_email_ttl_minutes: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_templates: {
        Row: {
          body: string
          id: string
          key: string
          org_id: string
          subject: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          id?: string
          key: string
          org_id: string
          subject: string
          updated_at?: string
        }
        Update: {
          body?: string
          id?: string
          key?: string
          org_id?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_templates_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      email_unsubscribe_tokens: {
        Row: {
          created_at: string
          email: string
          id: string
          token: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      interview_bookings: {
        Row: {
          application_id: string
          booking_token: string
          created_at: string
          duration_minutes: number | null
          google_event_id: string | null
          id: string
          meet_link: string | null
          org_id: string
          recruiter_id: string | null
          scheduled_at: string | null
          slot_id: string | null
          stage: string
          status: string
          updated_at: string
          vacancy_id: string
        }
        ComputedFields: never
        Insert: {
          application_id: string
          booking_token?: string
          created_at?: string
          duration_minutes?: number | null
          google_event_id?: string | null
          id?: string
          meet_link?: string | null
          org_id: string
          recruiter_id?: string | null
          scheduled_at?: string | null
          slot_id?: string | null
          stage: string
          status?: string
          updated_at?: string
          vacancy_id: string
        }
        Update: {
          application_id?: string
          booking_token?: string
          created_at?: string
          duration_minutes?: number | null
          google_event_id?: string | null
          id?: string
          meet_link?: string | null
          org_id?: string
          recruiter_id?: string | null
          scheduled_at?: string | null
          slot_id?: string | null
          stage?: string
          status?: string
          updated_at?: string
          vacancy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "interview_bookings_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interview_bookings_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interview_bookings_slot_id_fkey"
            columns: ["slot_id"]
            isOneToOne: false
            referencedRelation: "availability_slots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "interview_bookings_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_requests: {
        Row: {
          address: string | null
          amount_ars: number | null
          business_name: string
          created_at: string
          cuit_or_dni: string
          email: string
          id: string
          invoice_type: string
          notes: string | null
          org_id: string
          phone: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          amount_ars?: number | null
          business_name: string
          created_at?: string
          cuit_or_dni: string
          email: string
          id?: string
          invoice_type?: string
          notes?: string | null
          org_id: string
          phone?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          address?: string | null
          amount_ars?: number | null
          business_name?: string
          created_at?: string
          cuit_or_dni?: string
          email?: string
          id?: string
          invoice_type?: string
          notes?: string | null
          org_id?: string
          phone?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      org_branches: {
        Row: {
          address: string | null
          created_at: string
          id: string
          location_url: string | null
          name: string
          org_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          location_url?: string | null
          name: string
          org_id: string
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          location_url?: string | null
          name?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_branches_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      org_member_access: {
        Row: {
          all_vacancies: boolean
          created_at: string
          org_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          all_vacancies?: boolean
          created_at?: string
          org_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          all_vacancies?: boolean
          created_at?: string
          org_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_member_access_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          archived_at: string | null
          brand_color: string | null
          consultancy_name: string | null
          contact_email: string | null
          created_at: string
          current_period_end: string | null
          custom_features: NonNullable<Json>
          cv_limit_override: number | null
          grace_until: string | null
          id: string
          is_unlimited: boolean
          last_payment_at: string | null
          logo_url: string | null
          mp_preapproval_id: string | null
          mp_renewal_checked_at: string | null
          name: string
          paddle_customer_id: string | null
          paddle_subscription_id: string | null
          parent_org_id: string | null
          paypal_subscription_id: string | null
          plan_currency: string
          plan_price_ars: number
          promo_ack_at: string | null
          promo_ends_at: string | null
          promo_plan_id: string | null
          promo_started_at: string | null
          sender_email: string | null
          sensitive_fields: NonNullable<Json>
          signature_html: string | null
          signature_image_url: string | null
          subdomain: string | null
          subscription_status: Database["public"]["Enums"]["subscription_status"]
          timezone: string
          trial_ends_at: string
          usage_cycle_start: string | null
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          brand_color?: string | null
          consultancy_name?: string | null
          contact_email?: string | null
          created_at?: string
          current_period_end?: string | null
          custom_features?: NonNullable<Json>
          cv_limit_override?: number | null
          grace_until?: string | null
          id?: string
          is_unlimited?: boolean
          last_payment_at?: string | null
          logo_url?: string | null
          mp_preapproval_id?: string | null
          mp_renewal_checked_at?: string | null
          name: string
          paddle_customer_id?: string | null
          paddle_subscription_id?: string | null
          parent_org_id?: string | null
          paypal_subscription_id?: string | null
          plan_currency?: string
          plan_price_ars?: number
          promo_ack_at?: string | null
          promo_ends_at?: string | null
          promo_plan_id?: string | null
          promo_started_at?: string | null
          sender_email?: string | null
          sensitive_fields?: NonNullable<Json>
          signature_html?: string | null
          signature_image_url?: string | null
          subdomain?: string | null
          subscription_status?: Database["public"]["Enums"]["subscription_status"]
          timezone?: string
          trial_ends_at?: string
          usage_cycle_start?: string | null
        }
        Update: {
          archived_at?: string | null
          brand_color?: string | null
          consultancy_name?: string | null
          contact_email?: string | null
          created_at?: string
          current_period_end?: string | null
          custom_features?: NonNullable<Json>
          cv_limit_override?: number | null
          grace_until?: string | null
          id?: string
          is_unlimited?: boolean
          last_payment_at?: string | null
          logo_url?: string | null
          mp_preapproval_id?: string | null
          mp_renewal_checked_at?: string | null
          name?: string
          paddle_customer_id?: string | null
          paddle_subscription_id?: string | null
          parent_org_id?: string | null
          paypal_subscription_id?: string | null
          plan_currency?: string
          plan_price_ars?: number
          promo_ack_at?: string | null
          promo_ends_at?: string | null
          promo_plan_id?: string | null
          promo_started_at?: string | null
          sender_email?: string | null
          sensitive_fields?: NonNullable<Json>
          signature_html?: string | null
          signature_image_url?: string | null
          subdomain?: string | null
          subscription_status?: Database["public"]["Enums"]["subscription_status"]
          timezone?: string
          trial_ends_at?: string
          usage_cycle_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organizations_parent_org_id_fkey"
            columns: ["parent_org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_ars: number
          created_at: string
          currency: string
          id: string
          org_id: string
          paid_at: string | null
          provider: string
          provider_payment_id: string | null
          raw: Json | null
          status: string
        }
        ComputedFields: never
        Insert: {
          amount_ars: number
          created_at?: string
          currency?: string
          id?: string
          org_id: string
          paid_at?: string | null
          provider?: string
          provider_payment_id?: string | null
          raw?: Json | null
          status: string
        }
        Update: {
          amount_ars?: number
          created_at?: string
          currency?: string
          id?: string
          org_id?: string
          paid_at?: string | null
          provider?: string
          provider_payment_id?: string | null
          raw?: Json | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_pricing: {
        Row: {
          base_price_ars: number
          discount_pct: number
          plan_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_price_ars: number
          discount_pct?: number
          plan_id: string
          updated_at?: string
        }
        Update: {
          base_price_ars?: number
          discount_pct?: number
          plan_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          birth_date: string | null
          country: string | null
          created_at: string
          display_name: string | null
          dni: string | null
          full_name: string | null
          google_connected_at: string | null
          google_email: string | null
          google_refresh_token: string | null
          id: string
          microsoft_connected_at: string | null
          microsoft_email: string | null
          microsoft_refresh_token: string | null
          org_id: string | null
          phone: string | null
          province: string | null
          setup_completed_at: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          birth_date?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          dni?: string | null
          full_name?: string | null
          google_connected_at?: string | null
          google_email?: string | null
          google_refresh_token?: string | null
          id: string
          microsoft_connected_at?: string | null
          microsoft_email?: string | null
          microsoft_refresh_token?: string | null
          org_id?: string | null
          phone?: string | null
          province?: string | null
          setup_completed_at?: string | null
        }
        Update: {
          avatar_url?: string | null
          birth_date?: string | null
          country?: string | null
          created_at?: string
          display_name?: string | null
          dni?: string | null
          full_name?: string | null
          google_connected_at?: string | null
          google_email?: string | null
          google_refresh_token?: string | null
          id?: string
          microsoft_connected_at?: string | null
          microsoft_email?: string | null
          microsoft_refresh_token?: string | null
          org_id?: string | null
          phone?: string | null
          province?: string | null
          setup_completed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      satisfaction_surveys: {
        Row: {
          bucket: number
          comments: string | null
          created_at: string
          id: string
          nps: number
          org_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bucket: number
          comments?: string | null
          created_at?: string
          id?: string
          nps: number
          org_id?: string | null
          user_id: string
        }
        Update: {
          bucket?: number
          comments?: string | null
          created_at?: string
          id?: string
          nps?: number
          org_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "satisfaction_surveys_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      scorecards: {
        Row: {
          application_id: string
          created_at: string
          id: string
          interviewer_id: string | null
          notes: string | null
          overall: number | null
          ratings: NonNullable<Json>
          recommendation: string | null
          stage: Database["public"]["Enums"]["pipeline_stage"]
        }
        ComputedFields: never
        Insert: {
          application_id: string
          created_at?: string
          id?: string
          interviewer_id?: string | null
          notes?: string | null
          overall?: number | null
          ratings: NonNullable<Json>
          recommendation?: string | null
          stage: Database["public"]["Enums"]["pipeline_stage"]
        }
        Update: {
          application_id?: string
          created_at?: string
          id?: string
          interviewer_id?: string | null
          notes?: string | null
          overall?: number | null
          ratings?: NonNullable<Json>
          recommendation?: string | null
          stage?: Database["public"]["Enums"]["pipeline_stage"]
        }
        Relationships: [
          {
            foreignKeyName: "scorecards_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "applications"
            referencedColumns: ["id"]
          },
        ]
      }
      screening_questions: {
        Row: {
          id: string
          options: NonNullable<Json>
          position: number
          qtype: string
          question: string
          required: boolean
          vacancy_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          options?: NonNullable<Json>
          position?: number
          qtype?: string
          question: string
          required?: boolean
          vacancy_id: string
        }
        Update: {
          id?: string
          options?: NonNullable<Json>
          position?: number
          qtype?: string
          question?: string
          required?: boolean
          vacancy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "screening_questions_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean | null
          created_at: string | null
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          id: string
          org_id: string
          paddle_customer_id: string
          paddle_subscription_id: string
          price_id: string
          product_id: string
          status: string
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          org_id: string
          paddle_customer_id: string
          paddle_subscription_id: string
          price_id: string
          product_id: string
          status?: string
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          cancel_at_period_end?: boolean | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          org_id?: string
          paddle_customer_id?: string
          paddle_subscription_id?: string
          price_id?: string
          product_id?: string
          status?: string
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      suppressed_emails: {
        Row: {
          created_at: string
          email: string
          id: string
          metadata: Json | null
          reason: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          metadata?: Json | null
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          metadata?: Json | null
          reason?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      vacancies: {
        Row: {
          area: string | null
          competencies: string[] | null
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          image_url: string | null
          location: string | null
          min_match: number
          modality: Database["public"]["Enums"]["modality"] | null
          nice_to_have: string | null
          org_id: string
          public_host: string | null
          public_slug: string
          rejection_email_disabled: boolean
          requirements: string | null
          responsibilities: string | null
          seniority: Database["public"]["Enums"]["seniority"] | null
          sensitive_field_ids: NonNullable<Json>
          status: Database["public"]["Enums"]["vacancy_status"]
          title: string
          updated_at: string
          work_schedule: string | null
        }
        ComputedFields: never
        Insert: {
          area?: string | null
          competencies?: string[] | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          image_url?: string | null
          location?: string | null
          min_match?: number
          modality?: Database["public"]["Enums"]["modality"] | null
          nice_to_have?: string | null
          org_id: string
          public_host?: string | null
          public_slug?: string
          rejection_email_disabled?: boolean
          requirements?: string | null
          responsibilities?: string | null
          seniority?: Database["public"]["Enums"]["seniority"] | null
          sensitive_field_ids?: NonNullable<Json>
          status?: Database["public"]["Enums"]["vacancy_status"]
          title: string
          updated_at?: string
          work_schedule?: string | null
        }
        Update: {
          area?: string | null
          competencies?: string[] | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          image_url?: string | null
          location?: string | null
          min_match?: number
          modality?: Database["public"]["Enums"]["modality"] | null
          nice_to_have?: string | null
          org_id?: string
          public_host?: string | null
          public_slug?: string
          rejection_email_disabled?: boolean
          requirements?: string | null
          responsibilities?: string | null
          seniority?: Database["public"]["Enums"]["seniority"] | null
          sensitive_field_ids?: NonNullable<Json>
          status?: Database["public"]["Enums"]["vacancy_status"]
          title?: string
          updated_at?: string
          work_schedule?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vacancies_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      vacancy_assignees: {
        Row: {
          created_at: string
          id: string
          user_id: string
          vacancy_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          user_id: string
          vacancy_id: string
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
          vacancy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vacancy_assignees_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      vacancy_scheduling: {
        Row: {
          created_at: string
          duration_minutes: number
          enabled: boolean
          extra_invitees: NonNullable<Json>
          format: string | null
          instructions: string | null
          interviewer_email: string | null
          mode: string | null
          multi_branch: boolean
          org_id: string
          recruiter_id: string
          stage: string
          updated_at: string
          vacancy_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          duration_minutes?: number
          enabled?: boolean
          extra_invitees?: NonNullable<Json>
          format?: string | null
          instructions?: string | null
          interviewer_email?: string | null
          mode?: string | null
          multi_branch?: boolean
          org_id: string
          recruiter_id: string
          stage?: string
          updated_at?: string
          vacancy_id: string
        }
        Update: {
          created_at?: string
          duration_minutes?: number
          enabled?: boolean
          extra_invitees?: NonNullable<Json>
          format?: string | null
          instructions?: string | null
          interviewer_email?: string | null
          mode?: string | null
          multi_branch?: boolean
          org_id?: string
          recruiter_id?: string
          stage?: string
          updated_at?: string
          vacancy_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vacancy_scheduling_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vacancy_scheduling_vacancy_id_fkey"
            columns: ["vacancy_id"]
            isOneToOne: false
            referencedRelation: "vacancies"
            referencedColumns: ["id"]
          },
        ]
      }
      web_events: {
        Row: {
          created_at: string
          event_type: string
          id: string
          metadata: NonNullable<Json>
          name: string | null
          path: string | null
          session_key: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          metadata?: NonNullable<Json>
          name?: string | null
          path?: string | null
          session_key: string
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          metadata?: NonNullable<Json>
          name?: string | null
          path?: string | null
          session_key?: string
        }
        Relationships: []
      }
      web_sessions: {
        Row: {
          browser: string | null
          country: string | null
          device_type: string | null
          first_seen: string
          id: string
          landing_path: string | null
          language: string | null
          last_seen: string
          os: string | null
          page_views: number
          referrer: string | null
          referrer_host: string | null
          session_key: string
          signed_up: boolean
          user_id: string | null
          utm_campaign: string | null
          utm_content: string | null
          utm_medium: string | null
          utm_source: string | null
          utm_term: string | null
        }
        ComputedFields: never
        Insert: {
          browser?: string | null
          country?: string | null
          device_type?: string | null
          first_seen?: string
          id?: string
          landing_path?: string | null
          language?: string | null
          last_seen?: string
          os?: string | null
          page_views?: number
          referrer?: string | null
          referrer_host?: string | null
          session_key: string
          signed_up?: boolean
          user_id?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
        }
        Update: {
          browser?: string | null
          country?: string | null
          device_type?: string | null
          first_seen?: string
          id?: string
          landing_path?: string | null
          language?: string | null
          last_seen?: string
          os?: string | null
          page_views?: number
          referrer?: string | null
          referrer_host?: string | null
          session_key?: string
          signed_up?: boolean
          user_id?: string | null
          utm_campaign?: string | null
          utm_content?: string | null
          utm_medium?: string | null
          utm_source?: string | null
          utm_term?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_delete_org: { Args: { _org_id: string }; Returns: undefined }
      application_identity_key: {
        Args: { screening: Json; sensitive: Json }
        Returns: string
      }
      apply_verified_payment: {
        Args: {
          _amount: number
          _currency?: string
          _next_payment_date?: string
          _org_id: string
          _paid_at: string
          _payment_id: string
          _preapproval_id?: string
          _price?: number
          _provider: string
          _raw?: Json
        }
        Returns: Json
      }
      can_access_vacancy: { Args: { _vacancy_id: string }; Returns: boolean }
      claim_mp_renewal_checks: {
        Args: { _limit?: number }
        Returns: {
          org_id: string
        }[]
      }
      claim_pending_ai_analyses: {
        Args: { _limit?: number; _stale_seconds?: number }
        Returns: {
          application_id: string
        }[]
      }
      current_org_id: { Args: Record<PropertyKey, never>; Returns: string }
      get_booking_by_token: { Args: { _token: string }; Returns: Json }
      get_public_demo_slots: { Args: Record<PropertyKey, never>; Returns: Json }
      get_public_vacancies_board: {
        Args: { _subdomain: string }
        Returns: {
          org_brand_color: string
          org_logo_url: string
          org_name: string
          vacancies: Json
        }[]
      }
      get_public_vacancy_by_slug: {
        Args: { _slug: string }
        Returns: {
          area: string
          description: string
          id: string
          location: string
          modality: string
          nice_to_have: string
          org_brand_color: string
          org_id: string
          org_logo_url: string
          org_name: string
          org_subdomain: string
          requirements: string
          responsibilities: string
          screening_questions: Json
          seniority: string
          sensitive_fields: Json
          status: string
          title: string
          work_schedule: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      identity_exists: {
        Args: { _birth_date: string; _dni: string; _full_name: string }
        Returns: boolean
      }
      is_restricted_member: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_subscription_active: { Args: { _org_id: string }; Returns: boolean }
      release_demo_slot: { Args: { _booking_id: string }; Returns: undefined }
      release_slot: { Args: { _slot_id: string }; Returns: undefined }
      reserve_demo_slot: {
        Args: {
          _email: string
          _first_name: string
          _last_name: string
          _phone: string
          _slot_id: string
        }
        Returns: Json
      }
      reserve_slot: {
        Args: { _slot_id: string; _token: string }
        Returns: Json
      }
      root_org_id: { Args: { _org_id: string }; Returns: string }
      verify_cv_queue_secret: { Args: { _secret: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "recruiter"
      modality: "remote" | "hybrid" | "onsite"
      pipeline_stage:
        | "received"
        | "read"
        | "shortlisted"
        | "interview_1"
        | "interview_2"
        | "interview_3"
        | "offer"
        | "hired"
        | "rejected"
        | "standby"
      seniority:
        | "intern"
        | "junior"
        | "mid"
        | "senior"
        | "lead"
        | "manager"
        | "director"
      subscription_status: "trialing" | "active" | "past_due" | "canceled"
      vacancy_status: "draft" | "active" | "paused" | "closed"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "recruiter"],
      modality: ["remote", "hybrid", "onsite"],
      pipeline_stage: [
        "received",
        "read",
        "shortlisted",
        "interview_1",
        "interview_2",
        "interview_3",
        "offer",
        "hired",
        "rejected",
        "standby",
      ],
      seniority: [
        "intern",
        "junior",
        "mid",
        "senior",
        "lead",
        "manager",
        "director",
      ],
      subscription_status: ["trialing", "active", "past_due", "canceled"],
      vacancy_status: ["draft", "active", "paused", "closed"],
    },
  },
} as const
