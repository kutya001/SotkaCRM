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
      client_maintenance: {
        Row: {
          accrual_month: string
          accrued_at: string
          accrued_by: string | null
          connection_id: string
          maintenance_amount: number
          maintenance_id: string
          maintenance_percent: number
          manager_id: string
          plan_id: string | null
          plan_price: number
          seller_phone: string
          status: Database["public"]["Enums"]["maintenance_status"]
        }
        Insert: {
          accrual_month: string
          accrued_at?: string
          accrued_by?: string | null
          connection_id: string
          maintenance_amount: number
          maintenance_id?: string
          maintenance_percent?: number
          manager_id: string
          plan_id?: string | null
          plan_price: number
          seller_phone: string
          status?: Database["public"]["Enums"]["maintenance_status"]
        }
        Update: {
          accrual_month?: string
          accrued_at?: string
          accrued_by?: string | null
          connection_id?: string
          maintenance_amount?: number
          maintenance_id?: string
          maintenance_percent?: number
          manager_id?: string
          plan_id?: string | null
          plan_price?: number
          seller_phone?: string
          status?: Database["public"]["Enums"]["maintenance_status"]
        }
        Relationships: [
          {
            foreignKeyName: "client_maintenance_accrued_by_fkey"
            columns: ["accrued_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "client_maintenance_accrued_by_fkey"
            columns: ["accrued_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "client_maintenance_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "connections"
            referencedColumns: ["connection_id"]
          },
          {
            foreignKeyName: "client_maintenance_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "client_maintenance_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "client_maintenance_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["plan_id"]
          },
          {
            foreignKeyName: "client_maintenance_seller_phone_fkey"
            columns: ["seller_phone"]
            isOneToOne: false
            referencedRelation: "sellers"
            referencedColumns: ["seller_phone"]
          },
        ]
      }
      connection_accruals: {
        Row: {
          id: string
          connection_id: string
          seller_phone: string
          employee_id: string
          accrual_type: "connection" | "maintenance"
          settlement_month: string
          amount: number
          is_paid: boolean
          payout_id: string | null
          paid_at: string | null
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          connection_id: string
          seller_phone: string
          employee_id: string
          accrual_type: "connection" | "maintenance"
          settlement_month: string
          amount?: number
          is_paid?: boolean
          payout_id?: string | null
          paid_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          connection_id?: string
          seller_phone?: string
          employee_id?: string
          accrual_type?: "connection" | "maintenance"
          settlement_month?: string
          amount?: number
          is_paid?: boolean
          payout_id?: string | null
          paid_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "connection_accruals_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "connections"
            referencedColumns: ["connection_id"]
          },
          {
            foreignKeyName: "connection_accruals_seller_phone_fkey"
            columns: ["seller_phone"]
            isOneToOne: false
            referencedRelation: "sellers"
            referencedColumns: ["seller_phone"]
          },
          {
            foreignKeyName: "connection_accruals_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          }
        ]
      }
      connections: {
        Row: {
          accrual_month: string
          assigned_at: string
          assigned_by: string
          client_status: Database["public"]["Enums"]["client_lifecycle_status"]
          connection_fee: number
          connection_fee_amount: number
          connection_fee_percent: number
          connection_id: string
          maintenance_fee_monthly: number
          maintenance_month_start: string | null
          maintenance_months_accrued: number
          maintenance_months_limit: number
          maintenance_months_total: number
          manager_id: string
          plan_id: string | null
          plan_price: number
          seller_name: string
          seller_phone: string
          status: string
          store: string
          seller_id: string | null
          confirmation_status: Database["public"]["Enums"]["connection_confirmation_status"]
          confirmed_by: string | null
          confirmed_at: string | null
          rejection_reason: string | null
          updated_at: string
        }
        Insert: {
          accrual_month: string
          assigned_at?: string
          assigned_by: string
          client_status?: Database["public"]["Enums"]["client_lifecycle_status"]
          connection_fee?: number
          connection_fee_amount?: number
          connection_fee_percent?: number
          connection_id?: string
          maintenance_fee_monthly?: number
          maintenance_month_start?: string | null
          maintenance_months_accrued?: number
          maintenance_months_limit?: number
          maintenance_months_total?: number
          manager_id: string
          plan_id?: string | null
          plan_price?: number
          seller_name: string
          seller_phone: string
          status?: string
          store: string
          seller_id?: string | null
          confirmation_status?: Database["public"]["Enums"]["connection_confirmation_status"]
          confirmed_by?: string | null
          confirmed_at?: string | null
          rejection_reason?: string | null
          updated_at?: string
        }
        Update: {
          accrual_month?: string
          assigned_at?: string
          assigned_by?: string
          client_status?: Database["public"]["Enums"]["client_lifecycle_status"]
          connection_fee?: number
          connection_fee_amount?: number
          connection_fee_percent?: number
          connection_id?: string
          maintenance_fee_monthly?: number
          maintenance_month_start?: string | null
          maintenance_months_accrued?: number
          maintenance_months_limit?: number
          maintenance_months_total?: number
          manager_id?: string
          plan_id?: string | null
          plan_price?: number
          seller_name?: string
          seller_phone?: string
          status?: string
          store?: string
          seller_id?: string | null
          confirmation_status?: Database["public"]["Enums"]["connection_confirmation_status"]
          confirmed_by?: string | null
          confirmed_at?: string | null
          rejection_reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "connections_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "connections_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "connections_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "connections_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "connections_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["plan_id"]
          },
          {
            foreignKeyName: "connections_seller_phone_fkey"
            columns: ["seller_phone"]
            isOneToOne: false
            referencedRelation: "sellers"
            referencedColumns: ["seller_phone"]
          },
        ]
      }
      employee_payouts: {
        Row: {
          accrual_month: string
          actual_date: string
          amount: number
          comment: string | null
          connection_id: string | null
          created_at: string
          created_by: string
          description: string | null
          employee_id: string | null
          note: string | null
          operation_sign: "+" | "-"
          operation_type:
            | "accrual_connection"
            | "accrual_maintenance"
            | "salary_base"
            | "bonus_other"
            | "deduction"
            | "fine"
            | "payout"
            | "advance"
          payment_method: string | null
          payout_category: Database["public"]["Enums"]["payout_category_type"]
          payout_date: string
          payout_id: string
          seller_phone: string | null
          settlement_month: string
          status: string
          user_id: string
        }
        Insert: {
          accrual_month?: string
          actual_date?: string
          amount: number
          comment?: string | null
          connection_id?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          employee_id?: string | null
          note?: string | null
          operation_sign?: "+" | "-"
          operation_type?:
            | "accrual_connection"
            | "accrual_maintenance"
            | "salary_base"
            | "bonus_other"
            | "deduction"
            | "fine"
            | "payout"
            | "advance"
          payment_method?: string | null
          payout_category?: Database["public"]["Enums"]["payout_category_type"]
          payout_date?: string
          payout_id?: string
          seller_phone?: string | null
          settlement_month?: string
          status?: string
          user_id: string
        }
        Update: {
          accrual_month?: string
          actual_date?: string
          amount?: number
          comment?: string | null
          connection_id?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          employee_id?: string | null
          note?: string | null
          operation_sign?: "+" | "-"
          operation_type?:
            | "accrual_connection"
            | "accrual_maintenance"
            | "salary_base"
            | "bonus_other"
            | "deduction"
            | "fine"
            | "payout"
            | "advance"
          payment_method?: string | null
          payout_category?: Database["public"]["Enums"]["payout_category_type"]
          payout_date?: string
          payout_id?: string
          seller_phone?: string | null
          settlement_month?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_payouts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "employee_payouts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "employee_payouts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "employee_payouts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
        ]
      }
      employee_rates: {
        Row: {
          connection_percent: number
          created_at: string
          created_by: string
          effective_from: string
          maintenance_percent: number
          rate_id: string
          user_id: string
        }
        Insert: {
          connection_percent?: number
          created_at?: string
          created_by: string
          effective_from: string
          maintenance_percent?: number
          rate_id?: string
          user_id: string
        }
        Update: {
          connection_percent?: number
          created_at?: string
          created_by?: string
          effective_from?: string
          maintenance_percent?: number
          rate_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_rates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "employee_rates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "employee_rates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "employee_rates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
        ]
      }
      leads: {
        Row: {
          assigned_to: string | null
          client_name: string
          comment: string | null
          country_code: string
          created_at: string
          created_by: string
          instagram: string | null
          lead_id: string
          linked_at: string | null
          phone: string
          seller_id?: string | null
          seller_phone: string | null
          status: Database["public"]["Enums"]["lead_status"]
          updated_at: string
          cancel_reason: string | null
          cancelled_at: string | null
          /** Причина отмены из списка (051) */
          cancel_reason_code: string | null
          /** Дата встречи — статус «Встреча» (051) */
          meeting_at: string | null
          /** Дата следующего контакта — статус «Перезвонить» (051) */
          next_contact_at: string | null
          /** Анкета лида (052): название точки, владелец, адрес, желаемый тариф (plans) */
          point_name: string | null
          owner_name: string | null
          address: string | null
          preferred_plan_id: string | null
          /** Окончание пробного периода — статус «Пробный период» (055) */
          trial_until: string | null
          /** Когда вернуться к клиенту — статус «Отложен» (059) */
          postponed_until: string | null
        }
        Insert: {
          assigned_to?: string | null
          client_name: string
          comment?: string | null
          country_code?: string
          created_at?: string
          created_by: string
          instagram?: string | null
          lead_id?: string
          linked_at?: string | null
          phone: string
          seller_id?: string | null
          seller_phone?: string | null
          status?: Database["public"]["Enums"]["lead_status"]
          updated_at?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancel_reason_code?: string | null
          meeting_at?: string | null
          next_contact_at?: string | null
          point_name?: string | null
          owner_name?: string | null
          address?: string | null
          preferred_plan_id?: string | null
          trial_until?: string | null
          postponed_until?: string | null
        }
        Update: {
          assigned_to?: string | null
          client_name?: string
          comment?: string | null
          country_code?: string
          created_at?: string
          created_by?: string
          instagram?: string | null
          lead_id?: string
          linked_at?: string | null
          phone?: string
          seller_id?: string | null
          seller_phone?: string | null
          status?: Database["public"]["Enums"]["lead_status"]
          updated_at?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancel_reason_code?: string | null
          meeting_at?: string | null
          next_contact_at?: string | null
          point_name?: string | null
          owner_name?: string | null
          address?: string | null
          preferred_plan_id?: string | null
          trial_until?: string | null
          postponed_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "leads_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "leads_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "leads_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "leads_seller_phone_fkey"
            columns: ["seller_phone"]
            isOneToOne: true
            referencedRelation: "sellers"
            referencedColumns: ["seller_phone"]
          },
          {
            foreignKeyName: "leads_preferred_plan_id_fkey"
            columns: ["preferred_plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["plan_id"]
          },
        ]
      }
      outlets: {
        Row: {
          created_at: string
          latitude: number
          longitude: number
          manager_id: string | null
          outlet_id: string
          seller_phone: string
          store_name: string
        }
        Insert: {
          created_at?: string
          latitude: number
          longitude: number
          manager_id?: string | null
          outlet_id?: string
          seller_phone: string
          store_name: string
        }
        Update: {
          created_at?: string
          latitude?: number
          longitude?: number
          manager_id?: string | null
          outlet_id?: string
          seller_phone?: string
          store_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "outlets_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "outlets_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "outlets_seller_phone_fkey"
            columns: ["seller_phone"]
            isOneToOne: false
            referencedRelation: "sellers"
            referencedColumns: ["seller_phone"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          date_time: string
          description: string | null
          payment_id: string
          status: string
          synced_at: string
          tran_type: string
          user_id: string | null
          user_name: string | null
          user_phone: string
        }
        Insert: {
          amount: number
          date_time: string
          description?: string | null
          payment_id: string
          status: string
          synced_at?: string
          tran_type: string
          user_id?: string | null
          user_name?: string | null
          user_phone: string
        }
        Update: {
          amount?: number
          date_time?: string
          description?: string | null
          payment_id?: string
          status?: string
          synced_at?: string
          tran_type?: string
          user_id?: string | null
          user_name?: string | null
          user_phone?: string
        }
        Relationships: []
      }
      plan_prices: {
        Row: {
          created_at: string
          created_by: string | null
          effective_from: string
          plan_id: string
          price: number
          price_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          plan_id: string
          price: number
          price_id?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          plan_id?: string
          price?: number
          price_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_prices_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "plan_prices_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "plan_prices_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["plan_id"]
          },
        ]
      }
      plans: {
        Row: {
          billing_period: string
          description: string | null
          is_active: boolean
          plan_id: string
          plan_name: string
          price: number
          updated_at: string
        }
        Insert: {
          billing_period?: string
          description?: string | null
          is_active?: boolean
          plan_id: string
          plan_name: string
          price: number
          updated_at?: string
        }
        Update: {
          billing_period?: string
          description?: string | null
          is_active?: boolean
          plan_id?: string
          plan_name?: string
          price?: number
          updated_at?: string
        }
        Relationships: []
      }
      plans_history: {
        Row: {
          changed_at: string
          changed_by: string | null
          history_id: string
          new_price: number
          old_price: number
          plan_id: string
          plan_name: string
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          history_id?: string
          new_price: number
          old_price: number
          plan_id: string
          plan_name: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          history_id?: string
          new_price?: number
          old_price?: number
          plan_id?: string
          plan_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "plans_history_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["plan_id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          permission: string
          role_id: string
        }
        Insert: {
          permission: string
          role_id: string
        }
        Update: {
          permission?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["role_id"]
          },
        ]
      }
      connection_participants: {
        Row: {
          id: string
          connection_id: string
          user_id: string
          added_by: string | null
          added_at: string
        }
        Insert: {
          id?: string
          connection_id: string
          user_id: string
          added_by?: string | null
          added_at?: string
        }
        Update: {
          id?: string
          connection_id?: string
          user_id?: string
          added_by?: string | null
          added_at?: string
        }
        Relationships: []
      }
      connection_maintenance_assignments: {
        Row: {
          id: string
          connection_id: string
          month_index: number
          user_id: string
          assigned_by: string | null
          assigned_at: string
          status: "planned" | "accrued"
          accrued_month: string | null
          accrued_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          connection_id: string
          month_index: number
          user_id: string
          assigned_by?: string | null
          assigned_at?: string
          status?: "planned" | "accrued"
          accrued_month?: string | null
          accrued_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          connection_id?: string
          month_index?: number
          user_id?: string
          assigned_by?: string | null
          assigned_at?: string
          status?: "planned" | "accrued"
          accrued_month?: string | null
          accrued_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      telegram_connection_confirmations: {
        Row: {
          id: string
          connection_id: string
          admin_user_id: string
          token_hash: string
          created_at: string
          expires_at: string
          used_at: string | null
        }
        Insert: {
          id?: string
          connection_id: string
          admin_user_id: string
          token_hash: string
          created_at?: string
          expires_at: string
          used_at?: string | null
        }
        Update: {
          id?: string
          connection_id?: string
          admin_user_id?: string
          token_hash?: string
          created_at?: string
          expires_at?: string
          used_at?: string | null
        }
        Relationships: []
      }
      /** Комментарии к лидам с историей (миграция 048) */
      sotka_sync_state: {
        Row: {
          /** sellers — курсор реестра продавцов (067) */
          key: string
          next_offset: number
          total: number | null
          last_run_at: string | null
          last_done_at: string | null
          last_full_at: string | null
          last_error: string | null
          updated_at: string
        }
        Insert: {
          key: string
          next_offset?: number
          total?: number | null
          last_run_at?: string | null
          last_done_at?: string | null
          last_full_at?: string | null
          last_error?: string | null
          updated_at?: string
        }
        Update: {
          key?: string
          next_offset?: number
          total?: number | null
          last_run_at?: string | null
          last_done_at?: string | null
          last_full_at?: string | null
          last_error?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      login_attempts: {
        Row: {
          /** SHA-256 от вида попытки и логина (076) */
          key: string
          attempts: string[]
          expires_at: string
        }
        Insert: {
          key: string
          attempts?: string[]
          expires_at: string
        }
        Update: {
          key?: string
          attempts?: string[]
          expires_at?: string
        }
        Relationships: []
      }
      mobile_operator_prefixes: {
        Row: {
          /** beeline | o | mega (060) */
          operator_id: string
          prefixes: string[]
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          operator_id: string
          prefixes?: string[]
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          operator_id?: string
          prefixes?: string[]
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      lead_events: {
        Row: {
          event_id: string
          lead_id: string
          actor_id: string | null
          event_type: string
          changes: Json
          created_at: string
        }
        Insert: {
          event_id?: string
          lead_id: string
          actor_id?: string | null
          event_type: string
          changes?: Json
          created_at?: string
        }
        Update: {
          event_id?: string
          lead_id?: string
          actor_id?: string | null
          event_type?: string
          changes?: Json
          created_at?: string
        }
        Relationships: []
      }
      lead_comments: {
        Row: {
          comment_id: string
          lead_id: string
          author_id: string | null
          body: string
          is_legacy: boolean
          created_at: string
        }
        Insert: {
          comment_id?: string
          lead_id: string
          author_id?: string | null
          body: string
          is_legacy?: boolean
          created_at?: string
        }
        Update: {
          comment_id?: string
          lead_id?: string
          author_id?: string | null
          body?: string
          is_legacy?: boolean
          created_at?: string
        }
        Relationships: []
      }
      /** Прохождение обучения по модулям (миграция 049) */
      onboarding_progress: {
        Row: {
          user_id: string
          tour_id: string
          status: "in_progress" | "completed" | "skipped"
          steps_seen: number
          total_steps: number
          tour_version: number
          started_at: string
          finished_at: string | null
          updated_at: string
        }
        Insert: {
          user_id: string
          tour_id: string
          status: "in_progress" | "completed" | "skipped"
          steps_seen?: number
          total_steps?: number
          tour_version?: number
          started_at?: string
          finished_at?: string | null
          updated_at?: string
        }
        Update: {
          user_id?: string
          tour_id?: string
          status?: "in_progress" | "completed" | "skipped"
          steps_seen?: number
          total_steps?: number
          tour_version?: number
          started_at?: string
          finished_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      roles: {
        Row: {
          base_role: Database["public"]["Enums"]["user_role"]
          code: string
          created_at: string
          description: string | null
          is_admin: boolean
          is_system: boolean
          name: string
          role_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          base_role?: Database["public"]["Enums"]["user_role"]
          code: string
          created_at?: string
          description?: string | null
          is_admin?: boolean
          is_system?: boolean
          name: string
          role_id?: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          base_role?: Database["public"]["Enums"]["user_role"]
          code?: string
          created_at?: string
          description?: string | null
          is_admin?: boolean
          is_system?: boolean
          name?: string
          role_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      sales_scripts: {
        Row: {
          script_id: string
          category: string
          stage: string
          title: string
          body: string
          tags: string[]
          sort_order: number
          is_active: boolean
          is_custom: boolean
          updated_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          script_id: string
          category: string
          stage?: string
          title: string
          body: string
          tags?: string[]
          sort_order?: number
          is_active?: boolean
          is_custom?: boolean
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          script_id?: string
          category?: string
          stage?: string
          title?: string
          body?: string
          tags?: string[]
          sort_order?: number
          is_active?: boolean
          is_custom?: boolean
          updated_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      sales_tariffs: {
        Row: {
          tariff_id: string
          name: string
          price: number
          period_days: number
          points: number
          employees: number
          messages_per_month: number | null
          modules: string[]
          features: string[]
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          tariff_id: string
          name: string
          price: number
          period_days?: number
          points: number
          employees: number
          messages_per_month?: number | null
          modules?: string[]
          features?: string[]
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          tariff_id?: string
          name?: string
          price?: number
          period_days?: number
          points?: number
          employees?: number
          messages_per_month?: number | null
          modules?: string[]
          features?: string[]
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      sellers: {
        Row: {
          balance: number
          brands: string | null
          employees_count: number
          hq_charges_total: number | null
          hq_topups_total: number | null
          hq_tx_synced_at: string | null
          subscription_state: 'active' | 'inactive' | 'unknown'
          hq_subscription_status: string | null
          hq_tariff: string | null
          hq_subscription_until: string | null
          hq_subscription_synced_at: string | null
          is_active: boolean
          is_deleted_from_source: boolean
          last_activity: string | null
          manager_id: string | null
          moderation: Database["public"]["Enums"]["seller_moderation_status"]
          organization_id: string | null
          outlets_count: number
          plan_id: string | null
          plan_name: string
          registered_at: string | null
          seller_id: string
          seller_name: string
          seller_phone: string
          store: string
          synced_at: string
        }
        Insert: {
          balance?: number
          brands?: string | null
          employees_count?: number
          hq_charges_total?: number | null
          hq_topups_total?: number | null
          hq_tx_synced_at?: string | null
          subscription_state?: 'active' | 'inactive' | 'unknown'
          hq_subscription_status?: string | null
          hq_tariff?: string | null
          hq_subscription_until?: string | null
          hq_subscription_synced_at?: string | null
          is_active?: boolean
          is_deleted_from_source?: boolean
          last_activity?: string | null
          manager_id?: string | null
          moderation?: Database["public"]["Enums"]["seller_moderation_status"]
          organization_id?: string | null
          outlets_count?: number
          plan_id?: string | null
          plan_name?: string
          registered_at?: string | null
          seller_id?: string
          seller_name: string
          seller_phone: string
          store?: string
          synced_at?: string
        }
        Update: {
          balance?: number
          brands?: string | null
          employees_count?: number
          hq_charges_total?: number | null
          hq_topups_total?: number | null
          hq_tx_synced_at?: string | null
          subscription_state?: 'active' | 'inactive' | 'unknown'
          hq_subscription_status?: string | null
          hq_tariff?: string | null
          hq_subscription_until?: string | null
          hq_subscription_synced_at?: string | null
          is_active?: boolean
          is_deleted_from_source?: boolean
          last_activity?: string | null
          manager_id?: string | null
          moderation?: Database["public"]["Enums"]["seller_moderation_status"]
          organization_id?: string | null
          outlets_count?: number
          plan_id?: string | null
          plan_name?: string
          registered_at?: string | null
          seller_id?: string
          seller_name?: string
          seller_phone?: string
          store?: string
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sellers_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "sellers_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["user_id"]
          },
          {
            foreignKeyName: "sellers_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["plan_id"]
          },
        ]
      }
      users: {
        Row: {
          address: string | null
          auth_id: string | null
          bio: string | null
          birth_date: string | null
          color: string
          created_at: string
          full_name: string
          short_name: string | null
          gender: string | null
          inn: string | null
          is_active: boolean
          last_active_at: string | null
          latitude: number | null
          login: string
          longitude: number | null
          phone: string | null
          role: Database["public"]["Enums"]["user_role"]
          role_id: string | null
          user_id: string
        }
        Insert: {
          address?: string | null
          auth_id?: string | null
          bio?: string | null
          birth_date?: string | null
          color?: string
          created_at?: string
          full_name: string
          short_name?: string | null
          gender?: string | null
          inn?: string | null
          is_active?: boolean
          last_active_at?: string | null
          latitude?: number | null
          login: string
          longitude?: number | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          role_id?: string | null
          user_id?: string
        }
        Update: {
          address?: string | null
          auth_id?: string | null
          bio?: string | null
          birth_date?: string | null
          color?: string
          created_at?: string
          full_name?: string
          short_name?: string | null
          gender?: string | null
          inn?: string | null
          is_active?: boolean
          last_active_at?: string | null
          latitude?: number | null
          login?: string
          longitude?: number | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          role_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "users_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["role_id"]
          },
        ]
      }
    }
    Views: {
      /** Реестр продавцов для серверного режима таблицы (070): читает только сервер */
      crm_sellers_registry: {
        Row: {
          seller_phone: string
          seller_name: string
          store: string
          plan_id: string | null
          plan_name: string
          balance: number
          moderation: Database["public"]["Enums"]["seller_moderation_status"]
          is_active: boolean
          registered_at: string | null
          last_activity: string | null
          employees_count: number
          outlets_count: number
          brands: string | null
          organization_id: string | null
          organization_seq: number | null
          manager_id: string | null
          synced_at: string
          is_deleted_from_source: boolean
          hq_topups_total: number | null
          hq_charges_total: number | null
          hq_tx_synced_at: string | null
          subscription_state: 'active' | 'inactive' | 'unknown'
          hq_subscription_status: string | null
          hq_tariff: string | null
          hq_subscription_until: string | null
          hq_subscription_synced_at: string | null
          manager_name: string | null
          manager_full_name: string | null
          manager_role: Database["public"]["Enums"]["user_role"] | null
          manager_login: string | null
          manager_color: string | null
          linked_lead_id: string | null
          linked_lead_client_name: string | null
          linked_lead_status: Database["public"]["Enums"]["lead_status"] | null
          linked_lead_created_at: string | null
          connection_id: string | null
          connection_manager_id: string | null
          connection_confirmation: Database["public"]["Enums"]["connection_confirmation_status"] | null
          connection_rejection_reason: string | null
        }
        Relationships: []
      }
      /** Реестр лидов для серверного режима таблицы (069): читает только сервер */
      crm_leads_registry: {
        Row: {
          lead_id: string
          lead_id_text: string
          client_name: string
          phone: string
          country_code: string
          /** Первые 3 цифры национального номера +996 — код оператора */
          phone_prefix: string | null
          status: Database["public"]["Enums"]["lead_status"]
          status_text: string
          instagram: string | null
          comment: string | null
          created_by: string
          assigned_to: string | null
          seller_phone: string | null
          linked_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancel_reason_code: string | null
          meeting_at: string | null
          next_contact_at: string | null
          postponed_until: string | null
          trial_until: string | null
          point_name: string | null
          owner_name: string | null
          address: string | null
          preferred_plan_id: string | null
          created_at: string
          updated_at: string
          /** Дата текущего статуса: встреча, звонок, возврат или конец пробного периода */
          next_step_at: string | null
          assigned_name: string | null
          assigned_full_name: string | null
          assigned_role: Database["public"]["Enums"]["user_role"] | null
          assigned_color: string | null
          created_name: string | null
          created_full_name: string | null
          created_role: Database["public"]["Enums"]["user_role"] | null
          created_color: string | null
        }
        Relationships: []
      }
      employees: {
        Row: {
          auth_id: string | null
          color: string | null
          created_at: string | null
          full_name: string | null
          is_active: boolean | null
          login: string | null
          phone: string | null
          role: Database["public"]["Enums"]["user_role"] | null
          role_id: string | null
          last_active_at: string | null
          user_id: string | null
        }
        Insert: {
          auth_id?: string | null
          color?: string | null
          created_at?: string | null
          full_name?: string | null
          is_active?: boolean | null
          login?: string | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"] | null
          role_id?: string | null
          last_active_at?: string | null
          user_id?: string | null
        }
        Update: {
          auth_id?: string | null
          color?: string | null
          created_at?: string | null
          full_name?: string | null
          is_active?: boolean | null
          login?: string | null
          phone?: string | null
          role?: Database["public"]["Enums"]["user_role"] | null
          role_id?: string | null
          last_active_at?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      connections_with_accruals: {
        Row: Database["public"]["Tables"]["connections"]["Row"] & {
          id: string
          bonus_connection_accrued: number
          bonus_maintenance_accrued: number
          total_bonuses_accrued: number
          maintenance_months_accrued_count: number
        }
        Relationships: []
      }
    }
    Functions: {
      create_crm_user: {
        Args: {
          p_full_name: string
          p_login: string
          p_password: string
          p_phone?: string
          p_role?: Database["public"]["Enums"]["user_role"]
        }
        Returns: string
      }
      get_analytics_summary: {
        Args: { p_end_date?: string; p_start_date?: string }
        Returns: Json
      }
      get_current_crm_user_id: { Args: never; Returns: string }
      get_current_user_permissions: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      has_permission: {
        Args: { p_key: string }
        Returns: boolean
      }
      get_current_user_role: {
        Args: never
        Returns: Database["public"]["Enums"]["user_role"]
      }
      // Счетчики (063): только service_role, область видимости — параметром
      crm_lead_counts: {
        Args: { p_user_id?: string | null; p_scope?: string; p_from?: string | null; p_to?: string | null }
        Returns: Json
      }
      crm_lead_matrix: { Args: never; Returns: Json }
      crm_seller_counts: {
        Args: { p_user_id?: string | null; p_scope?: string }
        Returns: Json
      }
      crm_seller_registry_facets: {
        Args: { p_scope_user?: string | null; p_me?: string | null; p_others?: boolean }
        Returns: Json
      }
      crm_lead_status_dynamics: {
        Args: { p_from?: string | null; p_to?: string | null; p_actor?: string | null }
        Returns: Json
      }
      crm_lead_status_leads: {
        Args: {
          p_actor: string
          p_from?: string | null
          p_to?: string | null
          p_status?: string | null
          p_lead_scope?: string | null
          p_limit?: number
          p_offset?: number
        }
        Returns: Json
      }
      crm_connection_counts: {
        Args: { p_user_id?: string | null }
        Returns: Json
      }
      crm_salary_month_totals: {
        Args: { p_month: string; p_user_id?: string | null }
        Returns: Json
      }
      crm_salary_months: {
        Args: { p_user_id?: string | null }
        Returns: Json
      }
      crm_plan_facts: {
        Args: { p_plans: Json }
        Returns: Json
      }
      crm_salary_kind: {
        Args: { p_operation_type: string; p_category: string; p_sign: string }
        Returns: string
      }
      crm_payroll_register: { Args: { p_month: string }; Returns: Json }
      crm_salary_balance: { Args: { p_user_id: string; p_month: string }; Returns: number }
      crm_bulk_payout: {
        Args: {
          p_items: Json
          p_month: string
          p_date?: string | null
          p_payment_method?: string | null
          p_comment?: string | null
          p_created_by?: string | null
        }
        Returns: Json
      }
      crm_preview_accruals: {
        Args: { p_mode: string; p_month: string; p_connection_ids?: string[] | null }
        Returns: Json
      }
      crm_preview_confirmation: {
        Args: { p_connection_ids: string[]; p_actor?: string | null }
        Returns: Json
      }
      crm_plan_is_paid: {
        Args: { p_plan_id: string | null }
        Returns: boolean
      }
      crm_connection_rates: {
        Args: { p_connection_id: string }
        Returns: {
          paid_plan: boolean
          plan_id: string | null
          plan_price: number
          connection_fee: number
          maintenance_fee: number
        }[]
      }
      crm_accrue_connections: {
        Args: { p_connection_ids: string[] | null; p_mode?: string; p_month?: string | null; p_actor?: string | null }
        Returns: Json
      }
      crm_delete_seller_connection: {
        Args: { p_seller_phone: string; p_connection_id?: string | null }
        Returns: number
      }
      crm_reject_connection: {
        Args: { p_connection_id: string; p_reason: string; p_actor: string }
        Returns: undefined
      }
      crm_save_connection_staff: {
        Args: {
          p_connection_id: string
          p_actor: string
          p_participants?: string[] | null
          p_confirm?: boolean
          p_maintenance?: Json
          p_expected_participants?: string[] | null
          p_expected_status?: string | null
        }
        Returns: undefined
      }
      crm_connect_seller: {
        Args: {
          p_seller_phone: string
          p_manager_id: string
          p_actor: string
          p_terms: Json
          p_participants?: string[] | null
          p_maintenance?: Json
          p_confirm?: boolean
          p_expect_unassigned?: boolean
          p_expected_connection_id?: string | null
          p_lead_id?: string | null
        }
        Returns: string
      }
      crm_transfer_seller: {
        Args: {
          p_connection_id: string
          p_manager_id: string
          p_actor: string
          p_maintenance?: Json
          p_expected_manager?: string | null
        }
        Returns: undefined
      }
      crm_take_login_attempt: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number }
        Returns: Json
      }
      crm_unlink_lead: {
        Args: { p_lead_id: string; p_allow_confirmed: boolean }
        Returns: Json
      }
      crm_recalc_connection: {
        Args: { p_connection_id: string; p_terms: Json; p_assigned_at?: string | null; p_accrual_month?: string | null }
        Returns: undefined
      }
      connections_with_paid_accruals: {
        Args: { p_connection_ids: string[] }
        Returns: string[]
      }
      connection_paid_accrual_ids: {
        Args: { p_connection_id: string }
        Returns: string[]
      }
      payroll_paid_accrual_ids: {
        Args: { p_employee: string }
        Returns: string[]
      }
      get_employee_rate_on_month: {
        Args: { p_month?: string; p_user_id: string }
        Returns: {
          connection_percent: number
          maintenance_percent: number
        }[]
      }
      accrue_all_connections_bonuses: {
        Args: {
          p_settlement_month?: string
        }
        Returns: Json
      }
      calculate_payout_accruals: {
        Args: {
          p_accrual_month: string
          p_employee_id?: string
        }
        Returns: Json
      }
      get_dashboard_kpi: {
        Args: {
          p_month?: string
          p_role?: string
          p_user_id?: string
        }
        Returns: Json
      }
      get_employee_payroll_sheet: {
        Args: {
          p_employee_id: string
          p_month?: string
        }
        Returns: Json
      }
      get_leads_funnel_stats: { Args: never; Returns: Json }
      get_payouts_summary: {
        Args: { p_accrual_month?: string; p_user_id?: string }
        Returns: Json
      }
      get_plan_price_on_date: {
        Args: { p_date?: string; p_plan_id: string }
        Returns: number
      }
      get_sellers_kpi_stats: { Args: never; Returns: Json }
      get_synthetic_email: { Args: { p_login: string }; Returns: string }
      link_lead_to_seller: {
        Args: {
          p_assigned_by?: string | null
          p_lead_id: string
          p_manager_id?: string | null
          p_seller_phone: string
          p_user_id?: string | null
          p_confirmation_status?: "pending" | "confirmed"
        }
        Returns: Json
      }
      process_employee_payout_atomic: {
        Args: {
          p_accrual_month: string
          p_amount: number
          p_comment: string
          p_created_by: string
          p_payment_method?: string | null
          p_payout_category: Database["public"]["Enums"]["payout_category_type"]
          p_payout_date: string
          p_user_id: string
          p_operation_type?: string
          p_settlement_month?: string
          p_accrual_ids?: string[]
          p_operation_sign?: string
          p_connection_id?: string
          p_seller_phone?: string
        }
        Returns: Json
      }
      process_unified_connection_accruals: {
        Args: {
          p_settlement_month?: string
        }
        Returns: Json
      }
      run_maintenance_billing: {
        Args: {
          p_billing_month?: string
        }
        Returns: Json
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
    }
    Enums: {
      client_lifecycle_status:
        | "новый"
        | "подключен"
        | "сопровождение"
        | "готов"
        | "отменен"
      lead_status: "Открыт" | "Нет ответа" | "Обработан" | "Назначен" | "Встреча" | "Перезвонить" | "Отложен" | "Пробный период" | "Подписан" | "Отмена"
      /** Подтверждение подключения администратором (миграция 037; VARCHAR с CHECK) */
      connection_confirmation_status: "pending" | "confirmed" | "rejected"
      maintenance_status: "начислено" | "выплачено" | "отменено"
      payout_category_type:
        | "аванс"
        | "выплата зп"
        | "бонус"
        | "прочие начисления"
        | "удержание"
      seller_moderation_status: "approved" | "pending" | "rejected" | "blocked"
      user_role: "admin" | "consultant" | "smm" | "supervisor"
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
      client_lifecycle_status: [
        "новый",
        "подключен",
        "сопровождение",
        "готов",
        "отменен",
      ],
      lead_status: ["Открыт", "Нет ответа", "Обработан", "Назначен", "Встреча", "Перезвонить", "Отложен", "Пробный период", "Подписан", "Отмена"],
      maintenance_status: ["начислено", "выплачено", "отменено"],
      payout_category_type: [
        "аванс",
        "выплата зп",
        "бонус",
        "прочие начисления",
        "удержание",
      ],
      seller_moderation_status: ["approved", "pending", "rejected", "blocked"],
      user_role: ["admin", "consultant", "smm", "supervisor"],
    },
  },
} as const

export type UserRole = Database['public']['Enums']['user_role'];
export type LeadStatus = Database['public']['Enums']['lead_status'];
export type ClientLifecycleStatus = Database['public']['Enums']['client_lifecycle_status'];
export type ConnectionConfirmationStatus = Database['public']['Enums']['connection_confirmation_status'];
export type MaintenanceStatus = Database['public']['Enums']['maintenance_status'];
export type PayoutCategoryType = Database['public']['Enums']['payout_category_type'];
export type SellerModerationStatus = Database['public']['Enums']['seller_moderation_status'];
