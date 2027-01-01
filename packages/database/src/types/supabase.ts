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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      ai_generations: {
        Row: {
          cache_creation_tokens: number
          cache_read_tokens: number
          created_at: string
          error_message: string | null
          feature: Database["public"]["Enums"]["ai_generation_feature"]
          id: string
          input_tokens: number
          latency_ms: number | null
          model: string
          output_tokens: number
          status: Database["public"]["Enums"]["ai_generation_status"]
          team_id: string | null
          user_id: string | null
        }
        Insert: {
          cache_creation_tokens?: number
          cache_read_tokens?: number
          created_at?: string
          error_message?: string | null
          feature: Database["public"]["Enums"]["ai_generation_feature"]
          id?: string
          input_tokens?: number
          latency_ms?: number | null
          model: string
          output_tokens?: number
          status: Database["public"]["Enums"]["ai_generation_status"]
          team_id?: string | null
          user_id?: string | null
        }
        Update: {
          cache_creation_tokens?: number
          cache_read_tokens?: number
          created_at?: string
          error_message?: string | null
          feature?: Database["public"]["Enums"]["ai_generation_feature"]
          id?: string
          input_tokens?: number
          latency_ms?: number | null
          model?: string
          output_tokens?: number
          status?: Database["public"]["Enums"]["ai_generation_status"]
          team_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_generations_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      app_error_log: {
        Row: {
          app_version: string | null
          area: string
          details: Json
          device_id: string | null
          game_id: string | null
          id: string
          message: string
          occurred_at: string
          source: string
          team_id: string | null
          user_id: string | null
        }
        Insert: {
          app_version?: string | null
          area: string
          details?: Json
          device_id?: string | null
          game_id?: string | null
          id?: string
          message: string
          occurred_at?: string
          source: string
          team_id?: string | null
          user_id?: string | null
        }
        Update: {
          app_version?: string | null
          area?: string
          details?: Json
          device_id?: string | null
          game_id?: string | null
          id?: string
          message?: string
          occurred_at?: string
          source?: string
          team_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      catcher_innings: {
        Row: {
          created_at: string
          game_date: string
          game_id: string
          id: string
          innings_caught: number
          player_id: string
          season_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          game_date: string
          game_id: string
          id?: string
          innings_caught?: number
          player_id: string
          season_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          game_date?: string
          game_id?: string
          id?: string
          innings_caught?: number
          player_id?: string
          season_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catcher_innings_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catcher_innings_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catcher_innings_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_members: {
        Row: {
          can_post: boolean
          channel_id: string
          id: string
          joined_at: string
          last_read_at: string | null
          user_id: string
        }
        Insert: {
          can_post?: boolean
          channel_id: string
          id?: string
          joined_at?: string
          last_read_at?: string | null
          user_id: string
        }
        Update: {
          can_post?: boolean
          channel_id?: string
          id?: string
          joined_at?: string
          last_read_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_members_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "channel_members_user_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_removed_members: {
        Row: {
          channel_id: string
          removed_at: string
          removed_by: string | null
          user_id: string
        }
        Insert: {
          channel_id: string
          removed_at?: string
          removed_by?: string | null
          user_id: string
        }
        Update: {
          channel_id?: string
          removed_at?: string
          removed_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_removed_members_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      channels: {
        Row: {
          channel_type: Database["public"]["Enums"]["channel_type"]
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          membership: string
          name: string | null
          team_id: string
          updated_at: string
        }
        Insert: {
          channel_type: Database["public"]["Enums"]["channel_type"]
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          membership?: string
          name?: string | null
          team_id: string
          updated_at?: string
        }
        Update: {
          channel_type?: Database["public"]["Enums"]["channel_type"]
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          membership?: string
          name?: string | null
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "channels_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      database_status_snapshots: {
        Row: {
          active_ms: number
          captured_at: string
          captured_on: string
          size_bytes: number
          stats_reset: string | null
          transactions: number
        }
        Insert: {
          active_ms: number
          captured_at: string
          captured_on: string
          size_bytes: number
          stats_reset?: string | null
          transactions: number
        }
        Update: {
          active_ms?: number
          captured_at?: string
          captured_on?: string
          size_bytes?: number
          stats_reset?: string | null
          transactions?: number
        }
        Relationships: []
      }
      drill_focus_catalog: {
        Row: {
          created_at: string
          description: string | null
          name: string
          parent_slug: string | null
          slug: string
          sort_order: number
          team_id: string | null
          visibility: Database["public"]["Enums"]["drill_focus_visibility"]
        }
        Insert: {
          created_at?: string
          description?: string | null
          name: string
          parent_slug?: string | null
          slug: string
          sort_order?: number
          team_id?: string | null
          visibility?: Database["public"]["Enums"]["drill_focus_visibility"]
        }
        Update: {
          created_at?: string
          description?: string | null
          name?: string
          parent_slug?: string | null
          slug?: string
          sort_order?: number
          team_id?: string | null
          visibility?: Database["public"]["Enums"]["drill_focus_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "drill_focus_catalog_parent_slug_fkey"
            columns: ["parent_slug"]
            isOneToOne: false
            referencedRelation: "drill_focus_catalog"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "drill_focus_catalog_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      drill_injury_contraindications: {
        Row: {
          created_at: string
          created_by: string | null
          drill_id: string
          id: string
          injury_slug: string
          reason: string | null
          severity: Database["public"]["Enums"]["drill_injury_severity"]
          team_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          drill_id: string
          id?: string
          injury_slug: string
          reason?: string | null
          severity?: Database["public"]["Enums"]["drill_injury_severity"]
          team_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          drill_id?: string
          id?: string
          injury_slug?: string
          reason?: string | null
          severity?: Database["public"]["Enums"]["drill_injury_severity"]
          team_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drill_injury_contraindications_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "drill_injury_contraindications_injury_slug_fkey"
            columns: ["injury_slug"]
            isOneToOne: false
            referencedRelation: "injury_flag_catalog"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "drill_injury_contraindications_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      facilities: {
        Row: {
          capacity: number | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          kind: Database["public"]["Enums"]["facility_kind"]
          name: string
          notes: string | null
          team_id: string
          updated_at: string
        }
        Insert: {
          capacity?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          kind: Database["public"]["Enums"]["facility_kind"]
          name: string
          notes?: string | null
          team_id: string
          updated_at?: string
        }
        Update: {
          capacity?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["facility_kind"]
          name?: string
          notes?: string | null
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "facilities_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      facility_bookings: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string
          facility_id: string
          id: string
          notes: string | null
          practice_id: string | null
          starts_at: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at: string
          facility_id: string
          id?: string
          notes?: string | null
          practice_id?: string | null
          starts_at: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string
          facility_id?: string
          id?: string
          notes?: string | null
          practice_id?: string | null
          starts_at?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "facility_bookings_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "facility_bookings_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      feature_overrides: {
        Row: {
          created_at: string
          enabled: boolean
          entity_id: string
          entity_type: string
          feature: string
          id: string
          note: string | null
          set_by: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          enabled: boolean
          entity_id: string
          entity_type: string
          feature: string
          id?: string
          note?: string | null
          set_by?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          entity_id?: string
          entity_type?: string
          feature?: string
          id?: string
          note?: string | null
          set_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feature_overrides_feature_fkey"
            columns: ["feature"]
            isOneToOne: false
            referencedRelation: "plan_features"
            referencedColumns: ["key"]
          },
        ]
      }
      game_coach_notes: {
        Row: {
          coach_notes: string | null
          created_at: string
          game_id: string
          id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          coach_notes?: string | null
          created_at?: string
          game_id: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          coach_notes?: string | null
          created_at?: string
          game_id?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "game_coach_notes_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: true
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
        ]
      }
      game_events: {
        Row: {
          created_by: string | null
          device_id: string
          event_type: string
          game_id: string
          id: string
          inning: number
          is_top_of_inning: boolean
          occurred_at: string
          payload: Json
          sequence_number: number
          synced_at: string
        }
        Insert: {
          created_by?: string | null
          device_id: string
          event_type: string
          game_id: string
          id?: string
          inning: number
          is_top_of_inning: boolean
          occurred_at: string
          payload?: Json
          sequence_number: number
          synced_at?: string
        }
        Update: {
          created_by?: string | null
          device_id?: string
          event_type?: string
          game_id?: string
          id?: string
          inning?: number
          is_top_of_inning?: boolean
          occurred_at?: string
          payload?: Json
          sequence_number?: number
          synced_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_events_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
        ]
      }
      game_lineups: {
        Row: {
          batting_order: number | null
          count_toward_stats: boolean
          created_at: string
          game_id: string
          guest_display_name: string | null
          id: string
          is_guest: boolean
          is_starter: boolean
          player_id: string
          starting_position:
            | Database["public"]["Enums"]["player_position"]
            | null
          updated_at: string
        }
        Insert: {
          batting_order?: number | null
          count_toward_stats?: boolean
          created_at?: string
          game_id: string
          guest_display_name?: string | null
          id?: string
          is_guest?: boolean
          is_starter?: boolean
          player_id: string
          starting_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
          updated_at?: string
        }
        Update: {
          batting_order?: number | null
          count_toward_stats?: boolean
          created_at?: string
          game_id?: string
          guest_display_name?: string | null
          id?: string
          is_guest?: boolean
          is_starter?: boolean
          player_id?: string
          starting_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_lineups_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_lineups_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      game_notes: {
        Row: {
          created_at: string
          game_id: string
          id: string
          overall_notes: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          game_id: string
          id?: string
          overall_notes?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          game_id?: string
          id?: string
          overall_notes?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "game_notes_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: true
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
        ]
      }
      game_player_notes: {
        Row: {
          athleticism: string | null
          attitude: string | null
          baserunning: string | null
          created_at: string
          fielding_catching: string | null
          game_id: string
          hitting: string | null
          id: string
          pitching: string | null
          player_id: string
          player_notes: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          athleticism?: string | null
          attitude?: string | null
          baserunning?: string | null
          created_at?: string
          fielding_catching?: string | null
          game_id: string
          hitting?: string | null
          id?: string
          pitching?: string | null
          player_id: string
          player_notes?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          athleticism?: string | null
          attitude?: string | null
          baserunning?: string | null
          created_at?: string
          fielding_catching?: string | null
          game_id?: string
          hitting?: string | null
          id?: string
          pitching?: string | null
          player_id?: string
          player_notes?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "game_player_notes_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_player_notes_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      game_reconciliations: {
        Row: {
          away_game_id: string
          computed_at: string
          computed_by: string | null
          conflicts: Json
          home_game_id: string
          id: string
          resolved_at: string | null
          resolved_by: string | null
          resolved_overrides: Json
        }
        Insert: {
          away_game_id: string
          computed_at?: string
          computed_by?: string | null
          conflicts?: Json
          home_game_id: string
          id?: string
          resolved_at?: string | null
          resolved_by?: string | null
          resolved_overrides?: Json
        }
        Update: {
          away_game_id?: string
          computed_at?: string
          computed_by?: string | null
          conflicts?: Json
          home_game_id?: string
          id?: string
          resolved_at?: string | null
          resolved_by?: string | null
          resolved_overrides?: Json
        }
        Relationships: [
          {
            foreignKeyName: "game_reconciliations_away_game_id_fkey"
            columns: ["away_game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_reconciliations_home_game_id_fkey"
            columns: ["home_game_id"]
            isOneToOne: true
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
        ]
      }
      game_rsvps: {
        Row: {
          created_at: string
          game_id: string
          id: string
          note: string | null
          player_id: string
          responded_at: string
          status: Database["public"]["Enums"]["rsvp_status"]
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          game_id: string
          id?: string
          note?: string | null
          player_id: string
          responded_at?: string
          status: Database["public"]["Enums"]["rsvp_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          game_id?: string
          id?: string
          note?: string | null
          player_id?: string
          responded_at?: string
          status?: Database["public"]["Enums"]["rsvp_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_rsvps_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_rsvps_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      games: {
        Row: {
          address: string | null
          away_score: number
          completed_at: string | null
          created_at: string
          created_by: string | null
          current_inning: number
          home_score: number
          id: string
          is_top_of_inning: boolean
          latitude: number | null
          location_type: Database["public"]["Enums"]["game_location_type"]
          longitude: number | null
          neutral_home_team: string | null
          notes: string | null
          opponent_name: string | null
          opponent_team_id: string | null
          outs: number
          paired_game_id: string | null
          place_id: string | null
          scheduled_at: string
          scorer_side: string | null
          scoring_settings_snapshot: Json | null
          season_id: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["game_status"]
          team_id: string
          time_zone: string | null
          tournament_id: string | null
          updated_at: string
          venue_name: string | null
          league_game_id: string | null
          result_source: string | null
        }
        Insert: {
          address?: string | null
          away_score?: number
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          current_inning?: number
          home_score?: number
          id?: string
          is_top_of_inning?: boolean
          latitude?: number | null
          location_type?: Database["public"]["Enums"]["game_location_type"]
          longitude?: number | null
          neutral_home_team?: string | null
          notes?: string | null
          opponent_name?: string | null
          opponent_team_id?: string | null
          outs?: number
          paired_game_id?: string | null
          place_id?: string | null
          scheduled_at: string
          scorer_side?: string | null
          scoring_settings_snapshot?: Json | null
          season_id?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["game_status"]
          team_id: string
          time_zone?: string | null
          tournament_id?: string | null
          updated_at?: string
          venue_name?: string | null
          league_game_id?: string | null
          result_source?: string | null
        }
        Update: {
          address?: string | null
          away_score?: number
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          current_inning?: number
          home_score?: number
          id?: string
          is_top_of_inning?: boolean
          latitude?: number | null
          location_type?: Database["public"]["Enums"]["game_location_type"]
          longitude?: number | null
          neutral_home_team?: string | null
          notes?: string | null
          opponent_name?: string | null
          opponent_team_id?: string | null
          outs?: number
          paired_game_id?: string | null
          place_id?: string | null
          scheduled_at?: string
          scorer_side?: string | null
          scoring_settings_snapshot?: Json | null
          season_id?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["game_status"]
          team_id?: string
          time_zone?: string | null
          tournament_id?: string | null
          updated_at?: string
          venue_name?: string | null
          league_game_id?: string | null
          result_source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "games_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "games_paired_game_id_fkey"
            columns: ["paired_game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "games_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "games_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "games_tournament_id_fkey"
            columns: ["tournament_id"]
            isOneToOne: false
            referencedRelation: "tournaments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "games_tournament_team_season_fkey"
            columns: ["tournament_id", "team_id", "season_id"]
            isOneToOne: false
            referencedRelation: "tournament_teams"
            referencedColumns: ["tournament_id", "team_id", "season_id"]
          },
          {
            foreignKeyName: "games_league_game_id_fkey"
            columns: ["league_game_id"]
            isOneToOne: false
            referencedRelation: "league_games"
            referencedColumns: ["id"]
          },
        ]
      }
      historical_player_game_stats: {
        Row: {
          bat_2b: number | null
          bat_3b: number | null
          bat_ab: number | null
          bat_bb: number | null
          bat_cs: number | null
          bat_h: number | null
          bat_hbp: number | null
          bat_hr: number | null
          bat_pa: number | null
          bat_r: number | null
          bat_rbi: number | null
          bat_sb: number | null
          bat_sf: number | null
          bat_sh: number | null
          bat_so: number | null
          batch_id: string
          external_game_id: string | null
          external_player_id: string | null
          fld_a: number | null
          fld_e: number | null
          fld_po: number | null
          game_date: string | null
          games_played: number
          id: string
          imported_at: string
          is_season_summary: boolean
          jersey_number: number | null
          league_id: string
          opponent_label: string | null
          opponent_team_id: string | null
          pit_balls: number | null
          pit_bb: number | null
          pit_bf: number | null
          pit_cg: number | null
          pit_er: number | null
          pit_g: number | null
          pit_gs: number | null
          pit_h: number | null
          pit_hbp: number | null
          pit_hr: number | null
          pit_ibb: number | null
          pit_ip_outs: number | null
          pit_l: number | null
          pit_pitches: number | null
          pit_r: number | null
          pit_so: number | null
          pit_strikes: number | null
          pit_sv: number | null
          pit_svo: number | null
          pit_w: number | null
          pit_wp: number | null
          player_id: string | null
          player_name: string
          season_id: string | null
          season_label: string | null
          season_year: number
          source_team_label: string | null
          team_id: string | null
        }
        Insert: {
          bat_2b?: number | null
          bat_3b?: number | null
          bat_ab?: number | null
          bat_bb?: number | null
          bat_cs?: number | null
          bat_h?: number | null
          bat_hbp?: number | null
          bat_hr?: number | null
          bat_pa?: number | null
          bat_r?: number | null
          bat_rbi?: number | null
          bat_sb?: number | null
          bat_sf?: number | null
          bat_sh?: number | null
          bat_so?: number | null
          batch_id: string
          external_game_id?: string | null
          external_player_id?: string | null
          fld_a?: number | null
          fld_e?: number | null
          fld_po?: number | null
          game_date?: string | null
          games_played?: number
          id?: string
          imported_at?: string
          is_season_summary?: boolean
          jersey_number?: number | null
          league_id: string
          opponent_label?: string | null
          opponent_team_id?: string | null
          pit_balls?: number | null
          pit_bb?: number | null
          pit_bf?: number | null
          pit_cg?: number | null
          pit_er?: number | null
          pit_g?: number | null
          pit_gs?: number | null
          pit_h?: number | null
          pit_hbp?: number | null
          pit_hr?: number | null
          pit_ibb?: number | null
          pit_ip_outs?: number | null
          pit_l?: number | null
          pit_pitches?: number | null
          pit_r?: number | null
          pit_so?: number | null
          pit_strikes?: number | null
          pit_sv?: number | null
          pit_svo?: number | null
          pit_w?: number | null
          pit_wp?: number | null
          player_id?: string | null
          player_name: string
          season_id?: string | null
          season_label?: string | null
          season_year: number
          source_team_label?: string | null
          team_id?: string | null
        }
        Update: {
          bat_2b?: number | null
          bat_3b?: number | null
          bat_ab?: number | null
          bat_bb?: number | null
          bat_cs?: number | null
          bat_h?: number | null
          bat_hbp?: number | null
          bat_hr?: number | null
          bat_pa?: number | null
          bat_r?: number | null
          bat_rbi?: number | null
          bat_sb?: number | null
          bat_sf?: number | null
          bat_sh?: number | null
          bat_so?: number | null
          batch_id?: string
          external_game_id?: string | null
          external_player_id?: string | null
          fld_a?: number | null
          fld_e?: number | null
          fld_po?: number | null
          game_date?: string | null
          games_played?: number
          id?: string
          imported_at?: string
          is_season_summary?: boolean
          jersey_number?: number | null
          league_id?: string
          opponent_label?: string | null
          opponent_team_id?: string | null
          pit_balls?: number | null
          pit_bb?: number | null
          pit_bf?: number | null
          pit_cg?: number | null
          pit_er?: number | null
          pit_g?: number | null
          pit_gs?: number | null
          pit_h?: number | null
          pit_hbp?: number | null
          pit_hr?: number | null
          pit_ibb?: number | null
          pit_ip_outs?: number | null
          pit_l?: number | null
          pit_pitches?: number | null
          pit_r?: number | null
          pit_so?: number | null
          pit_strikes?: number | null
          pit_sv?: number | null
          pit_svo?: number | null
          pit_w?: number | null
          pit_wp?: number | null
          player_id?: string | null
          player_name?: string
          season_id?: string | null
          season_label?: string | null
          season_year?: number
          source_team_label?: string | null
          team_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "historical_player_game_stats_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_player_game_stats_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_player_game_stats_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_player_game_stats_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_player_game_stats_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_player_game_stats_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      historical_games: {
        Row: {
          away_errors: number | null
          away_hits: number | null
          away_opponent_team_id: string | null
          away_runs: number | null
          away_source_label: string
          away_team_id: string | null
          batch_id: string
          external_game_id: string | null
          game_date: string | null
          game_time: string | null
          home_errors: number | null
          home_hits: number | null
          home_opponent_team_id: string | null
          home_runs: number | null
          home_source_label: string
          home_team_id: string | null
          id: string
          imported_at: string
          is_forfeit: boolean
          is_playoff: boolean
          league_id: string
          location: string | null
          outcome: string
          round: string | null
          season_label: string | null
          season_year: number
        }
        Insert: {
          away_errors?: number | null
          away_hits?: number | null
          away_opponent_team_id?: string | null
          away_runs?: number | null
          away_source_label: string
          away_team_id?: string | null
          batch_id: string
          external_game_id?: string | null
          game_date?: string | null
          game_time?: string | null
          home_errors?: number | null
          home_hits?: number | null
          home_opponent_team_id?: string | null
          home_runs?: number | null
          home_source_label: string
          home_team_id?: string | null
          id?: string
          imported_at?: string
          is_forfeit?: boolean
          is_playoff: boolean
          league_id: string
          location?: string | null
          outcome: string
          round?: string | null
          season_label?: string | null
          season_year: number
        }
        Update: {
          away_errors?: number | null
          away_hits?: number | null
          away_opponent_team_id?: string | null
          away_runs?: number | null
          away_source_label?: string
          away_team_id?: string | null
          batch_id?: string
          external_game_id?: string | null
          game_date?: string | null
          game_time?: string | null
          home_errors?: number | null
          home_hits?: number | null
          home_opponent_team_id?: string | null
          home_runs?: number | null
          home_source_label?: string
          home_team_id?: string | null
          id?: string
          imported_at?: string
          is_forfeit?: boolean
          is_playoff?: boolean
          league_id?: string
          location?: string | null
          outcome?: string
          round?: string | null
          season_label?: string | null
          season_year?: number
        }
        Relationships: [
          {
            foreignKeyName: "historical_games_away_opponent_team_id_fkey"
            columns: ["away_opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_games_away_team_id_fkey"
            columns: ["away_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_games_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_games_home_opponent_team_id_fkey"
            columns: ["home_opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_games_home_team_id_fkey"
            columns: ["home_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_games_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      historical_team_game_stats: {
        Row: {
          batch_id: string
          external_game_id: string | null
          game_date: string | null
          games_played: number
          id: string
          imported_at: string
          is_season_summary: boolean
          league_id: string
          losses: number | null
          opponent_label: string | null
          opponent_team_id: string | null
          runs_against: number | null
          runs_for: number | null
          season_id: string | null
          season_label: string | null
          season_year: number
          source_team_label: string | null
          team_id: string | null
          team_stats: Json
          ties: number | null
          wins: number | null
        }
        Insert: {
          batch_id: string
          external_game_id?: string | null
          game_date?: string | null
          games_played?: number
          id?: string
          imported_at?: string
          is_season_summary?: boolean
          league_id: string
          losses?: number | null
          opponent_label?: string | null
          opponent_team_id?: string | null
          runs_against?: number | null
          runs_for?: number | null
          season_id?: string | null
          season_label?: string | null
          season_year: number
          source_team_label?: string | null
          team_id?: string | null
          team_stats?: Json
          ties?: number | null
          wins?: number | null
        }
        Update: {
          batch_id?: string
          external_game_id?: string | null
          game_date?: string | null
          games_played?: number
          id?: string
          imported_at?: string
          is_season_summary?: boolean
          league_id?: string
          losses?: number | null
          opponent_label?: string | null
          opponent_team_id?: string | null
          runs_against?: number | null
          runs_for?: number | null
          season_id?: string | null
          season_label?: string | null
          season_year?: number
          source_team_label?: string | null
          team_id?: string | null
          team_stats?: Json
          ties?: number | null
          wins?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "historical_team_game_stats_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_team_game_stats_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_team_game_stats_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_team_game_stats_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "historical_team_game_stats_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      import_batches: {
        Row: {
          committed_at: string | null
          confirmed_categories: Database["public"]["Enums"]["import_category"][]
          counts: Json
          created_at: string
          created_by: string | null
          detected_categories: Database["public"]["Enums"]["import_category"][]
          error_log: Json
          file_name: string
          id: string
          league_id: string
          mapping: Json
          reconciliation: Json
          source_platform: Database["public"]["Enums"]["import_source_platform"]
          status: Database["public"]["Enums"]["import_status"]
          storage_path: string | null
        }
        Insert: {
          committed_at?: string | null
          confirmed_categories?: Database["public"]["Enums"]["import_category"][]
          counts?: Json
          created_at?: string
          created_by?: string | null
          detected_categories?: Database["public"]["Enums"]["import_category"][]
          error_log?: Json
          file_name: string
          id?: string
          league_id: string
          mapping?: Json
          reconciliation?: Json
          source_platform: Database["public"]["Enums"]["import_source_platform"]
          status?: Database["public"]["Enums"]["import_status"]
          storage_path?: string | null
        }
        Update: {
          committed_at?: string | null
          confirmed_categories?: Database["public"]["Enums"]["import_category"][]
          counts?: Json
          created_at?: string
          created_by?: string | null
          detected_categories?: Database["public"]["Enums"]["import_category"][]
          error_log?: Json
          file_name?: string
          id?: string
          league_id?: string
          mapping?: Json
          reconciliation?: Json
          source_platform?: Database["public"]["Enums"]["import_source_platform"]
          status?: Database["public"]["Enums"]["import_status"]
          storage_path?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "import_batches_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      injury_flag_catalog: {
        Row: {
          body_part: string
          created_at: string
          description: string | null
          name: string
          slug: string
          team_id: string | null
          visibility: Database["public"]["Enums"]["injury_flag_visibility"]
        }
        Insert: {
          body_part: string
          created_at?: string
          description?: string | null
          name: string
          slug: string
          team_id?: string | null
          visibility?: Database["public"]["Enums"]["injury_flag_visibility"]
        }
        Update: {
          body_part?: string
          created_at?: string
          description?: string | null
          name?: string
          slug?: string
          team_id?: string | null
          visibility?: Database["public"]["Enums"]["injury_flag_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "injury_flag_catalog_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      job_runs: {
        Row: {
          completed_at: string | null
          error: string | null
          id: number
          job: string
          request_id: number | null
          requested_at: string
          status_code: number | null
        }
        Insert: {
          completed_at?: string | null
          error?: string | null
          id?: never
          job: string
          request_id?: number | null
          requested_at?: string
          status_code?: number | null
        }
        Update: {
          completed_at?: string | null
          error?: string | null
          id?: never
          job?: string
          request_id?: number | null
          requested_at?: string
          status_code?: number | null
        }
        Relationships: []
      }
      lead_inquiries: {
        Row: {
          contact_name: string | null
          created_at: string
          id: string
          lead_id: string
          message: string | null
          organization: string | null
          plan_interest: string | null
          state: string | null
        }
        Insert: {
          contact_name?: string | null
          created_at?: string
          id?: string
          lead_id: string
          message?: string | null
          organization?: string | null
          plan_interest?: string | null
          state?: string | null
        }
        Update: {
          contact_name?: string | null
          created_at?: string
          id?: string
          lead_id?: string
          message?: string | null
          organization?: string | null
          plan_interest?: string | null
          state?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_inquiries_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          coaching_staff: string | null
          contact_name: string | null
          created_at: string
          email: string
          enriched: boolean | null
          enriched_at: string | null
          estimated_roster_size: string | null
          id: string
          key_talking_points: string | null
          lead_score: number | null
          league_district: string | null
          message: string | null
          organization: string | null
          outreach_email: string | null
          outreach_subject: string | null
          pitch_count_notes: string | null
          pitch_count_regulated: boolean | null
          plan_interest: string | null
          program_history: string | null
          program_summary: string | null
          program_type: string | null
          program_type_input: string | null
          school_enrollment: string | null
          score_reasoning: string | null
          state: string | null
          tech_adoption_signals: string | null
          updated_at: string
        }
        Insert: {
          coaching_staff?: string | null
          contact_name?: string | null
          created_at?: string
          email: string
          enriched?: boolean | null
          enriched_at?: string | null
          estimated_roster_size?: string | null
          id?: string
          key_talking_points?: string | null
          lead_score?: number | null
          league_district?: string | null
          message?: string | null
          organization?: string | null
          outreach_email?: string | null
          outreach_subject?: string | null
          pitch_count_notes?: string | null
          pitch_count_regulated?: boolean | null
          plan_interest?: string | null
          program_history?: string | null
          program_summary?: string | null
          program_type?: string | null
          program_type_input?: string | null
          school_enrollment?: string | null
          score_reasoning?: string | null
          state?: string | null
          tech_adoption_signals?: string | null
          updated_at?: string
        }
        Update: {
          coaching_staff?: string | null
          contact_name?: string | null
          created_at?: string
          email?: string
          enriched?: boolean | null
          enriched_at?: string | null
          estimated_roster_size?: string | null
          id?: string
          key_talking_points?: string | null
          lead_score?: number | null
          league_district?: string | null
          message?: string | null
          organization?: string | null
          outreach_email?: string | null
          outreach_subject?: string | null
          pitch_count_notes?: string | null
          pitch_count_regulated?: boolean | null
          plan_interest?: string | null
          program_history?: string | null
          program_summary?: string | null
          program_type?: string | null
          program_type_input?: string | null
          school_enrollment?: string | null
          score_reasoning?: string | null
          state?: string | null
          tech_adoption_signals?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      league_announcements: {
        Row: {
          body: string
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          image_path: string | null
          league_id: string
          link_url: string | null
          sort_order: number
          time_zone: string
          title: string
          updated_at: string
        }
        Insert: {
          body?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string | null
          league_id: string
          link_url?: string | null
          sort_order?: number
          time_zone: string
          title: string
          updated_at?: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string | null
          league_id?: string
          link_url?: string | null
          sort_order?: number
          time_zone?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_announcements_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_award_seasons: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          league_id: string
          season: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          league_id: string
          season: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          league_id?: string
          season?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_award_seasons_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_award_winners: {
        Row: {
          award_id: string
          award_is_champion: boolean
          award_recipient: string
          created_at: string
          created_by: string | null
          id: string
          league_id: string
          note: string
          opponent_team_id: string | null
          player_id: string | null
          player_name: string
          season: string
          team_id: string | null
          team_name: string
          updated_at: string
        }
        Insert: {
          award_id: string
          award_is_champion?: boolean
          award_recipient?: string
          created_at?: string
          created_by?: string | null
          id?: string
          league_id: string
          note?: string
          opponent_team_id?: string | null
          player_id?: string | null
          player_name?: string
          season: string
          team_id?: string | null
          team_name: string
          updated_at?: string
        }
        Update: {
          award_id?: string
          award_is_champion?: boolean
          award_recipient?: string
          created_at?: string
          created_by?: string | null
          id?: string
          league_id?: string
          note?: string
          opponent_team_id?: string | null
          player_id?: string | null
          player_name?: string
          season?: string
          team_id?: string | null
          team_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_award_winners_award_id_fkey"
            columns: ["award_id"]
            isOneToOne: false
            referencedRelation: "league_awards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_award_winners_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_award_winners_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_award_winners_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_award_winners_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      league_awards: {
        Row: {
          created_at: string
          created_by: string | null
          description: string
          id: string
          is_champion: boolean
          league_id: string
          name: string
          recipient: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string
          id?: string
          is_champion?: boolean
          league_id: string
          name: string
          recipient: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string
          id?: string
          is_champion?: boolean
          league_id?: string
          name?: string
          recipient?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_awards_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_channel_members: {
        Row: {
          can_post: boolean
          id: string
          joined_at: string
          last_read_at: string | null
          league_channel_id: string
          user_id: string
        }
        Insert: {
          can_post?: boolean
          id?: string
          joined_at?: string
          last_read_at?: string | null
          league_channel_id: string
          user_id: string
        }
        Update: {
          can_post?: boolean
          id?: string
          joined_at?: string
          last_read_at?: string | null
          league_channel_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_channel_members_league_channel_id_fkey"
            columns: ["league_channel_id"]
            isOneToOne: false
            referencedRelation: "league_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_channel_members_user_profiles_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      league_channels: {
        Row: {
          channel_type: Database["public"]["Enums"]["channel_type"]
          created_at: string
          created_by: string
          description: string | null
          id: string
          league_id: string
          name: string | null
          updated_at: string
        }
        Insert: {
          channel_type: Database["public"]["Enums"]["channel_type"]
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          league_id: string
          name?: string | null
          updated_at?: string
        }
        Update: {
          channel_type?: Database["public"]["Enums"]["channel_type"]
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          league_id?: string
          name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_channels_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_divisions: {
        Row: {
          created_at: string
          id: string
          league_id: string
          name: string
        }
        Insert: {
          created_at?: string
          id?: string
          league_id: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          league_id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_divisions_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_game_manual_batting_lines: {
        Row: {
          ab: number
          bb: number
          doubles: number
          h: number
          hbp: number
          hr: number
          id: string
          league_game_id: string
          player_id: string
          r: number
          rbi: number
          sb: number
          sf: number
          so: number
          team_id: string
          triples: number
        }
        Insert: {
          ab?: number
          bb?: number
          doubles?: number
          h?: number
          hbp?: number
          hr?: number
          id?: string
          league_game_id: string
          player_id: string
          r?: number
          rbi?: number
          sb?: number
          sf?: number
          so?: number
          team_id: string
          triples?: number
        }
        Update: {
          ab?: number
          bb?: number
          doubles?: number
          h?: number
          hbp?: number
          hr?: number
          id?: string
          league_game_id?: string
          player_id?: string
          r?: number
          rbi?: number
          sb?: number
          sf?: number
          so?: number
          team_id?: string
          triples?: number
        }
        Relationships: [
          {
            foreignKeyName: "league_game_manual_batting_lines_league_game_id_fkey"
            columns: ["league_game_id"]
            isOneToOne: false
            referencedRelation: "league_game_manual_results"
            referencedColumns: ["league_game_id"]
          },
          {
            foreignKeyName: "league_game_manual_batting_lines_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_game_manual_batting_lines_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      league_game_manual_results: {
        Row: {
          away_errors: number | null
          away_hits: number | null
          away_inning_runs: number[] | null
          away_runs: number | null
          entered_at: string
          entered_by: string
          forfeit_winner_team_id: string | null
          home_errors: number | null
          home_hits: number | null
          home_inning_runs: number[] | null
          home_runs: number | null
          kind: string
          league_game_id: string
          updated_at: string
        }
        Insert: {
          away_errors?: number | null
          away_hits?: number | null
          away_inning_runs?: number[] | null
          away_runs?: number | null
          entered_at?: string
          entered_by: string
          forfeit_winner_team_id?: string | null
          home_errors?: number | null
          home_hits?: number | null
          home_inning_runs?: number[] | null
          home_runs?: number | null
          kind: string
          league_game_id: string
          updated_at?: string
        }
        Update: {
          away_errors?: number | null
          away_hits?: number | null
          away_inning_runs?: number[] | null
          away_runs?: number | null
          entered_at?: string
          entered_by?: string
          forfeit_winner_team_id?: string | null
          home_errors?: number | null
          home_hits?: number | null
          home_inning_runs?: number[] | null
          home_runs?: number | null
          kind?: string
          league_game_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_game_manual_results_forfeit_winner_team_id_fkey"
            columns: ["forfeit_winner_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_game_manual_results_league_game_id_fkey"
            columns: ["league_game_id"]
            isOneToOne: true
            referencedRelation: "league_games"
            referencedColumns: ["id"]
          },
        ]
      }
      league_games: {
        Row: {
          away_game_id: string | null
          away_runs: number | null
          away_team_id: string
          created_at: string
          created_by: string | null
          duration_minutes: number
          ends_at: string
          field_id: string | null
          home_game_id: string | null
          home_runs: number | null
          home_team_id: string
          id: string
          league_id: string
          scheduled_at: string
          season: string
          status: string
          time_zone: string | null
          updated_at: string
          venue_name: string | null
        }
        Insert: {
          away_game_id?: string | null
          away_runs?: number | null
          away_team_id: string
          created_at?: string
          created_by?: string | null
          duration_minutes?: number
          ends_at?: string
          field_id?: string | null
          home_game_id?: string | null
          home_runs?: number | null
          home_team_id: string
          id?: string
          league_id: string
          scheduled_at: string
          season: string
          status?: string
          time_zone?: string | null
          updated_at?: string
          venue_name?: string | null
        }
        Update: {
          away_game_id?: string | null
          away_runs?: number | null
          away_team_id?: string
          created_at?: string
          created_by?: string | null
          duration_minutes?: number
          ends_at?: string
          field_id?: string | null
          home_game_id?: string | null
          home_runs?: number | null
          home_team_id?: string
          id?: string
          league_id?: string
          scheduled_at?: string
          season?: string
          status?: string
          time_zone?: string | null
          updated_at?: string
          venue_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "league_games_away_game_id_fkey"
            columns: ["away_game_id"]
            isOneToOne: true
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_games_away_team_id_fkey"
            columns: ["away_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_games_field_id_fkey"
            columns: ["field_id"]
            isOneToOne: false
            referencedRelation: "playing_fields"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_games_home_game_id_fkey"
            columns: ["home_game_id"]
            isOneToOne: true
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_games_home_team_id_fkey"
            columns: ["home_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_games_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_members: {
        Row: {
          division_id: string | null
          id: string
          is_active: boolean
          joined_at: string
          league_id: string
          opponent_team_id: string | null
          team_id: string | null
        }
        Insert: {
          division_id?: string | null
          id?: string
          is_active?: boolean
          joined_at?: string
          league_id: string
          opponent_team_id?: string | null
          team_id?: string | null
        }
        Update: {
          division_id?: string | null
          id?: string
          is_active?: boolean
          joined_at?: string
          league_id?: string
          opponent_team_id?: string | null
          team_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "league_members_division_id_fkey"
            columns: ["division_id"]
            isOneToOne: false
            referencedRelation: "league_divisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_members_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_members_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_members_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      league_messages: {
        Row: {
          body: string
          created_at: string
          deleted_at: string | null
          edited_at: string | null
          id: string
          is_pinned: boolean
          league_channel_id: string
          parent_id: string | null
          sender_id: string
        }
        Insert: {
          body: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          id?: string
          is_pinned?: boolean
          league_channel_id: string
          parent_id?: string | null
          sender_id: string
        }
        Update: {
          body?: string
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          id?: string
          is_pinned?: boolean
          league_channel_id?: string
          parent_id?: string | null
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_messages_league_channel_id_fkey"
            columns: ["league_channel_id"]
            isOneToOne: false
            referencedRelation: "league_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_messages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "league_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_messages_user_profiles_fk"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      league_player_merges: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          league_id: string
          seasons: string[] | null
          source_player_id: string
          target_player_id: string
          undone_at: string | null
          undone_by: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          league_id: string
          seasons?: string[] | null
          source_player_id: string
          target_player_id: string
          undone_at?: string | null
          undone_by?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          league_id?: string
          seasons?: string[] | null
          source_player_id?: string
          target_player_id?: string
          undone_at?: string | null
          undone_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "league_player_merges_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_player_merges_source_player_id_fkey"
            columns: ["source_player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_player_merges_target_player_id_fkey"
            columns: ["target_player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      league_player_stat_snapshot: {
        Row: {
          first_name: string
          innings_pitched_outs: number
          last_name: string
          league_id: string
          plate_appearances: number
          player_id: string
          public_opt_out: boolean
          season: string
          source: string
          stats: Json
          team_id: string | null
          opponent_team_id: string | null
          team_name: string
          updated_at: string
          scope: string
        }
        Insert: {
          first_name: string
          innings_pitched_outs?: number
          last_name: string
          league_id: string
          plate_appearances?: number
          player_id: string
          public_opt_out?: boolean
          season: string
          source?: string
          stats?: Json
          team_id?: string | null
          opponent_team_id?: string | null
          team_name: string
          updated_at?: string
          scope?: string
        }
        Update: {
          first_name?: string
          innings_pitched_outs?: number
          last_name?: string
          league_id?: string
          plate_appearances?: number
          player_id?: string
          public_opt_out?: boolean
          season?: string
          source?: string
          stats?: Json
          team_id?: string | null
          opponent_team_id?: string | null
          team_name?: string
          updated_at?: string
          scope?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_player_stat_snapshot_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_player_stat_snapshot_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_player_stat_snapshot_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      league_players: {
        Row: {
          first_seen_at: string
          league_id: string
          notes: string | null
          player_id: string
          public_opt_out: boolean
          registered_at: string
          registered_by: string | null
        }
        Insert: {
          first_seen_at?: string
          league_id: string
          notes?: string | null
          player_id: string
          public_opt_out?: boolean
          registered_at?: string
          registered_by?: string | null
        }
        Update: {
          first_seen_at?: string
          league_id?: string
          notes?: string | null
          player_id?: string
          public_opt_out?: boolean
          registered_at?: string
          registered_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "league_players_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      league_schedule_draft_games: {
        Row: {
          away_team_id: string
          draft_id: string
          duration_minutes: number
          field_id: string | null
          home_team_id: string
          id: string
          starts_at: string
        }
        Insert: {
          away_team_id: string
          draft_id: string
          duration_minutes: number
          field_id?: string | null
          home_team_id: string
          id?: string
          starts_at: string
        }
        Update: {
          away_team_id?: string
          draft_id?: string
          duration_minutes?: number
          field_id?: string | null
          home_team_id?: string
          id?: string
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_schedule_draft_games_away_team_id_fkey"
            columns: ["away_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_schedule_draft_games_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "league_schedule_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_schedule_draft_games_field_id_fkey"
            columns: ["field_id"]
            isOneToOne: false
            referencedRelation: "playing_fields"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_schedule_draft_games_home_team_id_fkey"
            columns: ["home_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      league_schedule_drafts: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          league_id: string
          published_at: string | null
          revision: number
          season: string
          settings: Json
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          league_id: string
          published_at?: string | null
          revision?: number
          season: string
          settings: Json
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          league_id?: string
          published_at?: string | null
          revision?: number
          season?: string
          settings?: Json
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_schedule_drafts_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_spotlight_snapshot: {
        Row: {
          blurb: string
          league_id: string
          season: string
          source: string
          subject_id: string
          subject_name: string
          team_name: string | null
          type: string
          updated_at: string
          window_days: number
        }
        Insert: {
          blurb?: string
          league_id: string
          season: string
          source?: string
          subject_id: string
          subject_name: string
          team_name?: string | null
          type: string
          updated_at?: string
          window_days?: number
        }
        Update: {
          blurb?: string
          league_id?: string
          season?: string
          source?: string
          subject_id?: string
          subject_name?: string
          team_name?: string | null
          type?: string
          updated_at?: string
          window_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "league_spotlight_snapshot_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_sponsor_ads: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          image_path: string
          league_id: string
          link_url: string | null
          sort_order: number
          sponsor_name: string
          starts_at: string | null
          time_zone: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path: string
          league_id: string
          link_url?: string | null
          sort_order?: number
          sponsor_name: string
          starts_at?: string | null
          time_zone: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string
          league_id?: string
          link_url?: string | null
          sort_order?: number
          sponsor_name?: string
          starts_at?: string | null
          time_zone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_sponsor_ads_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
        ]
      }
      league_staff: {
        Row: {
          direct_role: Database["public"]["Enums"]["league_role"] | null
          id: string
          is_active: boolean
          joined_at: string
          league_id: string
          org_granted: boolean
          role: Database["public"]["Enums"]["league_role"]
          user_id: string
        }
        Insert: {
          direct_role?: Database["public"]["Enums"]["league_role"] | null
          id?: string
          is_active?: boolean
          joined_at?: string
          league_id: string
          org_granted?: boolean
          role: Database["public"]["Enums"]["league_role"]
          user_id: string
        }
        Update: {
          direct_role?: Database["public"]["Enums"]["league_role"] | null
          id?: string
          is_active?: boolean
          joined_at?: string
          league_id?: string
          org_granted?: boolean
          role?: Database["public"]["Enums"]["league_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_staff_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_staff_user_profiles_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      league_standings_snapshot: {
        Row: {
          division_id: string | null
          league_id: string
          losses: number
          opponent_team_id: string | null
          runs_against: number
          runs_for: number
          season: string
          source: string
          streak: string
          team_id: string | null
          team_name: string
          ties: number
          updated_at: string
          win_pct: number
          wins: number
        }
        Insert: {
          division_id?: string | null
          league_id: string
          losses?: number
          opponent_team_id?: string | null
          runs_against?: number
          runs_for?: number
          season: string
          source?: string
          streak?: string
          team_id?: string | null
          team_name: string
          ties?: number
          updated_at?: string
          win_pct?: number
          wins?: number
        }
        Update: {
          division_id?: string | null
          league_id?: string
          losses?: number
          opponent_team_id?: string | null
          runs_against?: number
          runs_for?: number
          season?: string
          source?: string
          streak?: string
          team_id?: string | null
          team_name?: string
          ties?: number
          updated_at?: string
          win_pct?: number
          wins?: number
        }
        Relationships: [
          {
            foreignKeyName: "league_standings_snapshot_division_id_fkey"
            columns: ["division_id"]
            isOneToOne: false
            referencedRelation: "league_divisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_standings_snapshot_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_standings_snapshot_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_standings_snapshot_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      league_team_stat_snapshot: {
        Row: {
          league_id: string
          season: string
          source: string
          stats: Json
          team_id: string | null
          opponent_team_id: string | null
          team_name: string
          updated_at: string
        }
        Insert: {
          league_id: string
          season: string
          source?: string
          stats?: Json
          team_id?: string | null
          opponent_team_id?: string | null
          team_name: string
          updated_at?: string
        }
        Update: {
          league_id?: string
          season?: string
          source?: string
          stats?: Json
          team_id?: string | null
          opponent_team_id?: string | null
          team_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "league_team_stat_snapshot_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "league_team_stat_snapshot_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      leagues: {
        Row: {
          announcements_display: string
          created_at: string
          created_by: string
          current_season: string | null
          description: string | null
          home_theme: Json
          id: string
          leader_config: Json
          league_type: string | null
          level: string | null
          logo_url: string | null
          name: string
          organization_id: string
          players_may_be_minors: boolean
          registration_age_max: number | null
          registration_age_min: number | null
          scoring_settings: Json
          setup_completed_at: string | null
          slug: string
          sponsor_ads_display: string
          state_code: string | null
          updated_at: string
          visibility: string
          schedules_games: boolean
        }
        Insert: {
          announcements_display?: string
          created_at?: string
          created_by: string
          current_season?: string | null
          description?: string | null
          home_theme?: Json
          id?: string
          leader_config?: Json
          league_type?: string | null
          level?: string | null
          logo_url?: string | null
          name: string
          organization_id?: string | null
          players_may_be_minors?: boolean
          registration_age_max?: number | null
          registration_age_min?: number | null
          scoring_settings?: Json
          setup_completed_at?: string | null
          slug: string
          sponsor_ads_display?: string
          state_code?: string | null
          updated_at?: string
          visibility?: string
          schedules_games?: boolean
        }
        Update: {
          announcements_display?: string
          created_at?: string
          created_by?: string
          current_season?: string | null
          description?: string | null
          home_theme?: Json
          id?: string
          leader_config?: Json
          league_type?: string | null
          level?: string | null
          logo_url?: string | null
          name?: string
          organization_id?: string | null
          players_may_be_minors?: boolean
          registration_age_max?: number | null
          registration_age_min?: number | null
          scoring_settings?: Json
          setup_completed_at?: string | null
          slug?: string
          sponsor_ads_display?: string
          state_code?: string | null
          updated_at?: string
          visibility?: string
          schedules_games?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "leagues_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          channel_id: string
          composed_at: string | null
          created_at: string
          deleted_at: string | null
          edited_at: string | null
          id: string
          is_pinned: boolean
          parent_id: string | null
          sender_id: string | null
        }
        Insert: {
          body: string
          channel_id: string
          composed_at?: string | null
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          id?: string
          is_pinned?: boolean
          parent_id?: string | null
          sender_id?: string | null
        }
        Update: {
          body?: string
          channel_id?: string
          composed_at?: string | null
          created_at?: string
          deleted_at?: string | null
          edited_at?: string | null
          id?: string
          is_pinned?: boolean
          parent_id?: string | null
          sender_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_user_profile_fk"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      opponent_game_lineups: {
        Row: {
          batting_order: number | null
          created_at: string
          game_id: string
          id: string
          is_starter: boolean
          opponent_player_id: string
          starting_position:
            | Database["public"]["Enums"]["player_position"]
            | null
        }
        Insert: {
          batting_order?: number | null
          created_at?: string
          game_id: string
          id?: string
          is_starter?: boolean
          opponent_player_id: string
          starting_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
        }
        Update: {
          batting_order?: number | null
          created_at?: string
          game_id?: string
          id?: string
          is_starter?: boolean
          opponent_player_id?: string
          starting_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
        }
        Relationships: [
          {
            foreignKeyName: "opponent_game_lineups_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opponent_game_lineups_opponent_player_id_fkey"
            columns: ["opponent_player_id"]
            isOneToOne: false
            referencedRelation: "opponent_players"
            referencedColumns: ["id"]
          },
        ]
      }
      opponent_lineup_entries: {
        Row: {
          batting_order: number
          created_at: string
          game_id: string
          id: string
          jersey_number: number
          player_name: string | null
          position: Database["public"]["Enums"]["player_position"] | null
        }
        Insert: {
          batting_order: number
          created_at?: string
          game_id: string
          id?: string
          jersey_number: number
          player_name?: string | null
          position?: Database["public"]["Enums"]["player_position"] | null
        }
        Update: {
          batting_order?: number
          created_at?: string
          game_id?: string
          id?: string
          jersey_number?: number
          player_name?: string | null
          position?: Database["public"]["Enums"]["player_position"] | null
        }
        Relationships: [
          {
            foreignKeyName: "opponent_lineup_entries_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
        ]
      }
      opponent_players: {
        Row: {
          bats: string | null
          created_at: string
          first_name: string
          id: string
          is_active: boolean
          jersey_number: string | null
          last_name: string
          notes: string | null
          opponent_team_id: string
          primary_position:
            | Database["public"]["Enums"]["player_position"]
            | null
          throws: string | null
          updated_at: string
          is_fill_in: boolean
          linked_player_id: string | null
          placeholder_game_id: string | null
        }
        Insert: {
          bats?: string | null
          created_at?: string
          first_name: string
          id?: string
          is_active?: boolean
          jersey_number?: string | null
          last_name: string
          notes?: string | null
          opponent_team_id: string
          primary_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
          throws?: string | null
          updated_at?: string
          is_fill_in?: boolean
          linked_player_id?: string | null
          placeholder_game_id?: string | null
        }
        Update: {
          bats?: string | null
          created_at?: string
          first_name?: string
          id?: string
          is_active?: boolean
          jersey_number?: string | null
          last_name?: string
          notes?: string | null
          opponent_team_id?: string
          primary_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
          throws?: string | null
          updated_at?: string
          is_fill_in?: boolean
          linked_player_id?: string | null
          placeholder_game_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "opponent_players_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opponent_players_linked_player_id_fkey"
            columns: ["linked_player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opponent_players_placeholder_game_id_fkey"
            columns: ["placeholder_game_id"]
            isOneToOne: false
            referencedRelation: "league_games"
            referencedColumns: ["id"]
          },
        ]
      }
      opponent_scouting_cards: {
        Row: {
          ai_card: Json
          game_sample_count: number
          generated_at: string
          generated_by: string | null
          hitter_stats: Json
          id: string
          model: string
          opponent_team_id: string
          pitcher_stats: Json
          team_id: string
        }
        Insert: {
          ai_card: Json
          game_sample_count?: number
          generated_at?: string
          generated_by?: string | null
          hitter_stats?: Json
          id?: string
          model: string
          opponent_team_id: string
          pitcher_stats?: Json
          team_id: string
        }
        Update: {
          ai_card?: Json
          game_sample_count?: number
          generated_at?: string
          generated_by?: string | null
          hitter_stats?: Json
          id?: string
          model?: string
          opponent_team_id?: string
          pitcher_stats?: Json
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "opponent_scouting_cards_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opponent_scouting_cards_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      opponent_scouting_tags: {
        Row: {
          category: Database["public"]["Enums"]["opponent_scouting_category"]
          confidence: number | null
          created_at: string
          created_by: string | null
          evidence: Json
          id: string
          note: string | null
          opponent_team_id: string
          source: Database["public"]["Enums"]["opponent_scouting_source"]
          tag_value: string
          updated_at: string
        }
        Insert: {
          category: Database["public"]["Enums"]["opponent_scouting_category"]
          confidence?: number | null
          created_at?: string
          created_by?: string | null
          evidence?: Json
          id?: string
          note?: string | null
          opponent_team_id: string
          source: Database["public"]["Enums"]["opponent_scouting_source"]
          tag_value: string
          updated_at?: string
        }
        Update: {
          category?: Database["public"]["Enums"]["opponent_scouting_category"]
          confidence?: number | null
          created_at?: string
          created_by?: string | null
          evidence?: Json
          id?: string
          note?: string | null
          opponent_team_id?: string
          source?: Database["public"]["Enums"]["opponent_scouting_source"]
          tag_value?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "opponent_scouting_tags_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
        ]
      }
      opponent_teams: {
        Row: {
          abbreviation: string | null
          city: string | null
          created_at: string
          created_by: string | null
          id: string
          is_historical: boolean
          league_id: string | null
          linked_team_id: string | null
          logo_url: string | null
          name: string
          notes: string | null
          sponsor_ads_display: string
          state_code: string | null
          stats_visible: boolean
          team_id: string | null
          updated_at: string
        }
        Insert: {
          abbreviation?: string | null
          city?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_historical?: boolean
          league_id?: string | null
          linked_team_id?: string | null
          logo_url?: string | null
          name: string
          notes?: string | null
          sponsor_ads_display?: string
          state_code?: string | null
          stats_visible?: boolean
          team_id?: string | null
          updated_at?: string
        }
        Update: {
          abbreviation?: string | null
          city?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_historical?: boolean
          league_id?: string | null
          linked_team_id?: string | null
          logo_url?: string | null
          name?: string
          notes?: string | null
          sponsor_ads_display?: string
          state_code?: string | null
          stats_visible?: boolean
          team_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "opponent_teams_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opponent_teams_linked_team_id_fkey"
            columns: ["linked_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opponent_teams_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_announcements: {
        Row: {
          body: string
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          image_path: string | null
          link_url: string | null
          organization_id: string
          show_on_league_homes: boolean
          sort_order: number
          time_zone: string
          title: string
          updated_at: string
        }
        Insert: {
          body?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string | null
          link_url?: string | null
          organization_id: string
          show_on_league_homes?: boolean
          sort_order?: number
          time_zone: string
          title: string
          updated_at?: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string | null
          link_url?: string | null
          organization_id?: string
          show_on_league_homes?: boolean
          sort_order?: number
          time_zone?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_announcements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_home_hidden_leagues: {
        Row: {
          created_at: string
          hidden_by: string | null
          league_id: string
          organization_id: string
        }
        Insert: {
          created_at?: string
          hidden_by?: string | null
          league_id: string
          organization_id: string
        }
        Update: {
          created_at?: string
          hidden_by?: string | null
          league_id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_home_hidden_leagues_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: true
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_home_hidden_leagues_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_sponsor_ads: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          image_path: string
          link_url: string | null
          organization_id: string
          show_on_league_homes: boolean
          sort_order: number
          sponsor_name: string
          starts_at: string | null
          time_zone: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path: string
          link_url?: string | null
          organization_id: string
          show_on_league_homes?: boolean
          sort_order?: number
          sponsor_name: string
          starts_at?: string | null
          time_zone: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string
          link_url?: string | null
          organization_id?: string
          show_on_league_homes?: boolean
          sort_order?: number
          sponsor_name?: string
          starts_at?: string | null
          time_zone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_sponsor_ads_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_staff: {
        Row: {
          id: string
          is_active: boolean
          joined_at: string
          organization_id: string
          user_id: string
        }
        Insert: {
          id?: string
          is_active?: boolean
          joined_at?: string
          organization_id: string
          user_id: string
        }
        Update: {
          id?: string
          is_active?: boolean
          joined_at?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_staff_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          announcements_display: string
          auto_created: boolean
          created_at: string
          created_by: string
          home_layout: Json | null
          id: string
          logo_url: string | null
          name: string
          slug: string
          sponsor_ads_display: string
          state_code: string | null
          updated_at: string
        }
        Insert: {
          announcements_display?: string
          auto_created?: boolean
          created_at?: string
          created_by: string
          home_layout?: Json | null
          id?: string
          logo_url?: string | null
          name: string
          slug: string
          sponsor_ads_display?: string
          state_code?: string | null
          updated_at?: string
        }
        Update: {
          announcements_display?: string
          auto_created?: boolean
          created_at?: string
          created_by?: string
          home_layout?: Json | null
          id?: string
          logo_url?: string | null
          name?: string
          slug?: string
          sponsor_ads_display?: string
          state_code?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      parent_player_links: {
        Row: {
          created_at: string
          id: string
          parent_user_id: string
          player_id: string
          relationship: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          parent_user_id: string
          player_id: string
          relationship?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          parent_user_id?: string
          player_id?: string
          relationship?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "parent_player_links_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_compliance_rules: {
        Row: {
          age_max: number | null
          age_min: number | null
          applies_from: string | null
          applies_until: string | null
          created_at: string
          id: string
          is_active: boolean
          max_pitches_per_day: number
          max_pitches_per_week: number | null
          rest_day_thresholds: Json
          rule_name: string
          team_id: string | null
        }
        Insert: {
          age_max?: number | null
          age_min?: number | null
          applies_from?: string | null
          applies_until?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          max_pitches_per_day: number
          max_pitches_per_week?: number | null
          rest_day_thresholds: Json
          rule_name: string
          team_id?: string | null
        }
        Update: {
          age_max?: number | null
          age_min?: number | null
          applies_from?: string | null
          applies_until?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          max_pitches_per_day?: number
          max_pitches_per_week?: number | null
          rest_day_thresholds?: Json
          rule_name?: string
          team_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pitch_compliance_rules_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_count_alerts_sent: {
        Row: {
          alert_kind: string
          game_id: string
          id: string
          player_id: string
          sent_at: string
        }
        Insert: {
          alert_kind: string
          game_id: string
          id?: string
          player_id: string
          sent_at?: string
        }
        Update: {
          alert_kind?: string
          game_id?: string
          id?: string
          player_id?: string
          sent_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pitch_count_alerts_sent_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_count_alerts_sent_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      pitch_counts: {
        Row: {
          can_pitch_next_day: boolean | null
          created_at: string
          game_date: string
          game_id: string
          id: string
          pitch_count: number
          player_id: string
          required_rest_days: number | null
          season_id: string | null
          updated_at: string
        }
        Insert: {
          can_pitch_next_day?: boolean | null
          created_at?: string
          game_date: string
          game_id: string
          id?: string
          pitch_count?: number
          player_id: string
          required_rest_days?: number | null
          season_id?: string | null
          updated_at?: string
        }
        Update: {
          can_pitch_next_day?: boolean | null
          created_at?: string
          game_date?: string
          game_id?: string
          id?: string
          pitch_count?: number
          player_id?: string
          required_rest_days?: number | null
          season_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pitch_counts_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_counts_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_counts_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_feature_audit: {
        Row: {
          action: string
          actor: string | null
          enabled: boolean | null
          entity_id: string | null
          entity_type: string | null
          feature: string
          id: number
          note: string | null
          occurred_at: string
          tier: Database["public"]["Enums"]["subscription_tier"] | null
        }
        Insert: {
          action: string
          actor?: string | null
          enabled?: boolean | null
          entity_id?: string | null
          entity_type?: string | null
          feature: string
          id?: never
          note?: string | null
          occurred_at?: string
          tier?: Database["public"]["Enums"]["subscription_tier"] | null
        }
        Update: {
          action?: string
          actor?: string | null
          enabled?: boolean | null
          entity_id?: string | null
          entity_type?: string | null
          feature?: string
          id?: never
          note?: string | null
          occurred_at?: string
          tier?: Database["public"]["Enums"]["subscription_tier"] | null
        }
        Relationships: []
      }
      plan_features: {
        Row: {
          category: string
          description: string
          key: string
          label: string
          scope: string
          sort_order: number
        }
        Insert: {
          category: string
          description?: string
          key: string
          label: string
          scope?: string
          sort_order: number
        }
        Update: {
          category?: string
          description?: string
          key?: string
          label?: string
          scope?: string
          sort_order?: number
        }
        Relationships: []
      }
      plan_league_features: {
        Row: {
          feature: string
        }
        Insert: {
          feature: string
        }
        Update: {
          feature?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_league_features_feature_fkey"
            columns: ["feature"]
            isOneToOne: true
            referencedRelation: "plan_features"
            referencedColumns: ["key"]
          },
        ]
      }
      plan_tier_features: {
        Row: {
          feature: string
          tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Insert: {
          feature: string
          tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Update: {
          feature?: string
          tier?: Database["public"]["Enums"]["subscription_tier"]
        }
        Relationships: [
          {
            foreignKeyName: "plan_tier_features_feature_fkey"
            columns: ["feature"]
            isOneToOne: false
            referencedRelation: "plan_features"
            referencedColumns: ["key"]
          },
        ]
      }
      player_compliance_rule_overrides: {
        Row: {
          compliance_rule_id: string
          created_at: string
          created_by: string | null
          player_id: string
          reason: string | null
          updated_at: string
        }
        Insert: {
          compliance_rule_id: string
          created_at?: string
          created_by?: string | null
          player_id: string
          reason?: string | null
          updated_at?: string
        }
        Update: {
          compliance_rule_id?: string
          created_at?: string
          created_by?: string | null
          player_id?: string
          reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_compliance_rule_overrides_compliance_rule_id_fkey"
            columns: ["compliance_rule_id"]
            isOneToOne: false
            referencedRelation: "pitch_compliance_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_compliance_rule_overrides_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: true
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      player_document_type: {
        Row: {
          created_at: string
          description: string | null
          name: string
          requires_expiration: boolean
          slug: string
          team_id: string | null
          visibility: Database["public"]["Enums"]["player_document_visibility"]
        }
        Insert: {
          created_at?: string
          description?: string | null
          name: string
          requires_expiration?: boolean
          slug: string
          team_id?: string | null
          visibility?: Database["public"]["Enums"]["player_document_visibility"]
        }
        Update: {
          created_at?: string
          description?: string | null
          name?: string
          requires_expiration?: boolean
          slug?: string
          team_id?: string | null
          visibility?: Database["public"]["Enums"]["player_document_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "player_document_type_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_documents: {
        Row: {
          created_at: string
          document_type: string
          expires_on: string | null
          id: string
          is_current: boolean
          notes: string | null
          player_id: string
          signed_on: string | null
          storage_path: string
          team_id: string
          title: string
          updated_at: string
          uploaded_at: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string
          document_type: string
          expires_on?: string | null
          id?: string
          is_current?: boolean
          notes?: string | null
          player_id: string
          signed_on?: string | null
          storage_path: string
          team_id: string
          title: string
          updated_at?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          document_type?: string
          expires_on?: string | null
          id?: string
          is_current?: boolean
          notes?: string | null
          player_id?: string
          signed_on?: string | null
          storage_path?: string
          team_id?: string
          title?: string
          updated_at?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "player_documents_document_type_fkey"
            columns: ["document_type"]
            isOneToOne: false
            referencedRelation: "player_document_type"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "player_documents_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_documents_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_external_ids: {
        Row: {
          confidence: string | null
          created_at: string
          external_id: string
          id: string
          linked_by: string | null
          player_id: string
          service: string
        }
        Insert: {
          confidence?: string | null
          created_at?: string
          external_id: string
          id?: string
          linked_by?: string | null
          player_id: string
          service: string
        }
        Update: {
          confidence?: string | null
          created_at?: string
          external_id?: string
          id?: string
          linked_by?: string | null
          player_id?: string
          service?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_external_ids_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      player_highlight_videos: {
        Row: {
          created_at: string
          id: string
          provider: Database["public"]["Enums"]["highlight_video_provider"]
          sort_order: number
          title: string
          url: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          provider?: Database["public"]["Enums"]["highlight_video_provider"]
          sort_order?: number
          title: string
          url: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          provider?: Database["public"]["Enums"]["highlight_video_provider"]
          sort_order?: number
          title?: string
          url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_highlight_videos_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "player_profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      player_injury_flags: {
        Row: {
          created_at: string
          created_by: string | null
          effective_from: string
          effective_to: string | null
          id: string
          injury_slug: string
          notes: string | null
          player_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          injury_slug: string
          notes?: string | null
          player_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          injury_slug?: string
          notes?: string | null
          player_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_injury_flags_injury_slug_fkey"
            columns: ["injury_slug"]
            isOneToOne: false
            referencedRelation: "injury_flag_catalog"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "player_injury_flags_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      player_profile_photos: {
        Row: {
          caption: string | null
          created_at: string
          id: string
          sort_order: number
          storage_path: string
          user_id: string
        }
        Insert: {
          caption?: string | null
          created_at?: string
          id?: string
          sort_order?: number
          storage_path: string
          user_id: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          id?: string
          sort_order?: number
          storage_path?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_profile_photos_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "player_profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      player_notes: {
        Row: {
          author_name: string
          author_role: string
          author_user_id: string | null
          body: string
          created_at: string
          id: string
          personal_goal_id: string | null
          player_id: string
          season_goal_id: string | null
          section: string
          team_id: string
          updated_at: string
        }
        Insert: {
          author_name: string
          author_role: string
          author_user_id?: string | null
          body: string
          created_at?: string
          id?: string
          personal_goal_id?: string | null
          player_id: string
          season_goal_id?: string | null
          section: string
          team_id: string
          updated_at?: string
        }
        Update: {
          author_name?: string
          author_role?: string
          author_user_id?: string | null
          body?: string
          created_at?: string
          id?: string
          personal_goal_id?: string | null
          player_id?: string
          season_goal_id?: string | null
          section?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_notes_personal_goal_id_fkey"
            columns: ["personal_goal_id"]
            isOneToOne: false
            referencedRelation: "player_personal_goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_notes_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_notes_season_goal_id_fkey"
            columns: ["season_goal_id"]
            isOneToOne: false
            referencedRelation: "player_season_goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_notes_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_personal_goal_hidden_teams: {
        Row: {
          created_at: string
          team_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          team_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_personal_goal_hidden_teams_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_personal_goals: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          details: string | null
          id: string
          sort_order: number
          status: string
          target_date: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          details?: string | null
          id?: string
          sort_order?: number
          status?: string
          target_date?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          details?: string | null
          id?: string
          sort_order?: number
          status?: string
          target_date?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      player_pro_coverage: {
        Row: {
          covered_until: string
          updated_at: string
          user_id: string
        }
        Insert: {
          covered_until: string
          updated_at?: string
          user_id: string
        }
        Update: {
          covered_until?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      player_pro_coverage_sources: {
        Row: {
          covered_until: string
          team_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          covered_until: string
          team_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          covered_until?: string
          team_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_pro_coverage_sources_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_profiles: {
        Row: {
          achievements: string[]
          act_score: number | null
          bio: string | null
          created_at: string
          exit_velocity_mph: number | null
          field_visibility: Json
          gpa: number | null
          handle: string
          headline: string | null
          height_inches: number | null
          is_public: boolean
          pitch_velocity_mph: number | null
          pop_time_seconds: number | null
          profile_photo_url: string | null
          sat_score: number | null
          sixty_yard_dash_seconds: number | null
          target_majors: string[]
          updated_at: string
          updated_by: string | null
          user_id: string
          visibility: string
          weight_lbs: number | null
        }
        Insert: {
          achievements?: string[]
          act_score?: number | null
          bio?: string | null
          created_at?: string
          exit_velocity_mph?: number | null
          field_visibility?: Json
          gpa?: number | null
          handle: string
          headline?: string | null
          height_inches?: number | null
          is_public?: boolean
          pitch_velocity_mph?: number | null
          pop_time_seconds?: number | null
          profile_photo_url?: string | null
          sat_score?: number | null
          sixty_yard_dash_seconds?: number | null
          target_majors?: string[]
          updated_at?: string
          updated_by?: string | null
          user_id: string
          visibility?: string
          weight_lbs?: number | null
        }
        Update: {
          achievements?: string[]
          act_score?: number | null
          bio?: string | null
          created_at?: string
          exit_velocity_mph?: number | null
          field_visibility?: Json
          gpa?: number | null
          handle?: string
          headline?: string | null
          height_inches?: number | null
          is_public?: boolean
          pitch_velocity_mph?: number | null
          pop_time_seconds?: number | null
          profile_photo_url?: string | null
          sat_score?: number | null
          sixty_yard_dash_seconds?: number | null
          target_majors?: string[]
          updated_at?: string
          updated_by?: string | null
          user_id?: string
          visibility?: string
          weight_lbs?: number | null
        }
        Relationships: []
      }
      player_season_goals: {
        Row: {
          category: string
          created_at: string
          created_by: string | null
          created_by_role: string
          deleted_at: string | null
          details: string | null
          id: string
          metric: string | null
          player_id: string
          season_id: string
          sort_order: number
          status: string
          target_value: number | null
          team_id: string
          title: string
          updated_at: string
        }
        Insert: {
          category: string
          created_at?: string
          created_by?: string | null
          created_by_role: string
          deleted_at?: string | null
          details?: string | null
          id?: string
          metric?: string | null
          player_id: string
          season_id: string
          sort_order?: number
          status?: string
          target_value?: number | null
          team_id: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string | null
          created_by_role?: string
          deleted_at?: string | null
          details?: string | null
          id?: string
          metric?: string | null
          player_id?: string
          season_id?: string
          sort_order?: number
          status?: string
          target_value?: number | null
          team_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_season_goals_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_season_goals_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_season_goals_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_team_memberships: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          jersey_number: number | null
          joined_at: string
          left_at: string | null
          player_id: string
          team_id: string
          transfer_reason: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          jersey_number?: number | null
          joined_at?: string
          left_at?: string | null
          player_id: string
          team_id: string
          transfer_reason?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          jersey_number?: number | null
          joined_at?: string
          left_at?: string | null
          player_id?: string
          team_id?: string
          transfer_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "player_team_memberships_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_team_memberships_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      player_transfers: {
        Row: {
          created_at: string
          from_team_id: string | null
          id: string
          initiated_by: string
          league_id: string | null
          notes: string | null
          player_id: string
          reason: string | null
          season_id: string | null
          to_team_id: string | null
          transfer_type: Database["public"]["Enums"]["transfer_type"] | null
          transferred_at: string
        }
        Insert: {
          created_at?: string
          from_team_id?: string | null
          id?: string
          initiated_by: string
          league_id?: string | null
          notes?: string | null
          player_id: string
          reason?: string | null
          season_id?: string | null
          to_team_id?: string | null
          transfer_type?: Database["public"]["Enums"]["transfer_type"] | null
          transferred_at?: string
        }
        Update: {
          created_at?: string
          from_team_id?: string | null
          id?: string
          initiated_by?: string
          league_id?: string | null
          notes?: string | null
          player_id?: string
          reason?: string | null
          season_id?: string | null
          to_team_id?: string | null
          transfer_type?: Database["public"]["Enums"]["transfer_type"] | null
          transferred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_transfers_from_team_id_fkey"
            columns: ["from_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_transfers_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_transfers_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_transfers_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "player_transfers_to_team_id_fkey"
            columns: ["to_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      players: {
        Row: {
          bats: Database["public"]["Enums"]["bats_throws"] | null
          created_at: string
          date_of_birth: string | null
          disabled_at: string | null
          disabled_by: string | null
          email: string | null
          first_name: string
          graduation_year: number | null
          id: string
          is_active: boolean
          is_guest_only: boolean
          jersey_number: number | null
          last_name: string
          notes: string | null
          phone: string | null
          primary_position:
            | Database["public"]["Enums"]["player_position"]
            | null
          secondary_positions: Database["public"]["Enums"]["player_position"][]
          team_id: string | null
          throws: Database["public"]["Enums"]["bats_throws"] | null
          updated_at: string
          user_id: string | null
        }
        Insert: {
          bats?: Database["public"]["Enums"]["bats_throws"] | null
          created_at?: string
          date_of_birth?: string | null
          disabled_at?: string | null
          disabled_by?: string | null
          email?: string | null
          first_name: string
          graduation_year?: number | null
          id?: string
          is_active?: boolean
          is_guest_only?: boolean
          jersey_number?: number | null
          last_name: string
          notes?: string | null
          phone?: string | null
          primary_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
          secondary_positions?: Database["public"]["Enums"]["player_position"][]
          team_id?: string | null
          throws?: Database["public"]["Enums"]["bats_throws"] | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          bats?: Database["public"]["Enums"]["bats_throws"] | null
          created_at?: string
          date_of_birth?: string | null
          disabled_at?: string | null
          disabled_by?: string | null
          email?: string | null
          first_name?: string
          graduation_year?: number | null
          id?: string
          is_active?: boolean
          is_guest_only?: boolean
          jersey_number?: number | null
          last_name?: string
          notes?: string | null
          phone?: string | null
          primary_position?:
            | Database["public"]["Enums"]["player_position"]
            | null
          secondary_positions?: Database["public"]["Enums"]["player_position"][]
          team_id?: string | null
          throws?: Database["public"]["Enums"]["bats_throws"] | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "players_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      playing_fields: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          latitude: number | null
          league_id: string | null
          longitude: number | null
          name: string
          notes: string | null
          organization_id: string | null
          park_name: string | null
          place_id: string | null
          time_zone: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          latitude?: number | null
          league_id?: string | null
          longitude?: number | null
          name: string
          notes?: string | null
          organization_id?: string | null
          park_name?: string | null
          place_id?: string | null
          time_zone: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          latitude?: number | null
          league_id?: string | null
          longitude?: number | null
          name?: string
          notes?: string | null
          organization_id?: string | null
          park_name?: string | null
          place_id?: string | null
          time_zone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "playing_fields_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "playing_fields_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_attendance: {
        Row: {
          checked_in_at: string | null
          checked_in_by: string | null
          created_at: string
          id: string
          notes: string | null
          player_id: string
          practice_id: string
          status: Database["public"]["Enums"]["practice_attendance_status"]
          updated_at: string
        }
        Insert: {
          checked_in_at?: string | null
          checked_in_by?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          player_id: string
          practice_id: string
          status: Database["public"]["Enums"]["practice_attendance_status"]
          updated_at?: string
        }
        Update: {
          checked_in_at?: string | null
          checked_in_by?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          player_id?: string
          practice_id?: string
          status?: Database["public"]["Enums"]["practice_attendance_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_attendance_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_attendance_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_block_players: {
        Row: {
          block_id: string
          created_at: string
          id: string
          player_id: string
          rotation_group: number | null
        }
        Insert: {
          block_id: string
          created_at?: string
          id?: string
          player_id: string
          rotation_group?: number | null
        }
        Update: {
          block_id?: string
          created_at?: string
          id?: string
          player_id?: string
          rotation_group?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_block_players_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "practice_blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_block_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_blocks: {
        Row: {
          actual_duration_minutes: number | null
          assigned_coach_id: string | null
          block_type: Database["public"]["Enums"]["practice_block_type"]
          completed_at: string | null
          created_at: string
          drill_id: string | null
          facility_id: string | null
          field_spaces: Database["public"]["Enums"]["practice_field_space"][]
          id: string
          notes: string | null
          planned_duration_minutes: number
          position: number
          practice_id: string
          started_at: string | null
          status: Database["public"]["Enums"]["practice_block_status"]
          title: string
          updated_at: string
        }
        Insert: {
          actual_duration_minutes?: number | null
          assigned_coach_id?: string | null
          block_type: Database["public"]["Enums"]["practice_block_type"]
          completed_at?: string | null
          created_at?: string
          drill_id?: string | null
          facility_id?: string | null
          field_spaces?: Database["public"]["Enums"]["practice_field_space"][]
          id?: string
          notes?: string | null
          planned_duration_minutes: number
          position: number
          practice_id: string
          started_at?: string | null
          status?: Database["public"]["Enums"]["practice_block_status"]
          title: string
          updated_at?: string
        }
        Update: {
          actual_duration_minutes?: number | null
          assigned_coach_id?: string | null
          block_type?: Database["public"]["Enums"]["practice_block_type"]
          completed_at?: string | null
          created_at?: string
          drill_id?: string | null
          facility_id?: string | null
          field_spaces?: Database["public"]["Enums"]["practice_field_space"][]
          id?: string
          notes?: string | null
          planned_duration_minutes?: number
          position?: number
          practice_id?: string
          started_at?: string | null
          status?: Database["public"]["Enums"]["practice_block_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_blocks_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_blocks_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_blocks_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_deficits: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          name: string
          skill_categories: Database["public"]["Enums"]["practice_skill_category"][]
          slug: string
          team_id: string | null
          updated_at: string
          visibility: Database["public"]["Enums"]["practice_drill_visibility"]
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name: string
          skill_categories?: Database["public"]["Enums"]["practice_skill_category"][]
          slug: string
          team_id?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["practice_drill_visibility"]
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          name?: string
          skill_categories?: Database["public"]["Enums"]["practice_skill_category"][]
          slug?: string
          team_id?: string | null
          updated_at?: string
          visibility?: Database["public"]["Enums"]["practice_drill_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "practice_deficits_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_drill_attachments: {
        Row: {
          created_at: string
          drill_id: string
          id: string
          kind: string
          mime_type: string
          size_bytes: number | null
          storage_path: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string
          drill_id: string
          id?: string
          kind: string
          mime_type: string
          size_bytes?: number | null
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          drill_id?: string
          id?: string
          kind?: string
          mime_type?: string
          size_bytes?: number | null
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_drill_attachments_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_drill_deficit_tags: {
        Row: {
          created_at: string
          created_by: string | null
          deficit_id: string
          drill_id: string
          id: string
          priority: Database["public"]["Enums"]["practice_drill_deficit_priority"]
          team_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          deficit_id: string
          drill_id: string
          id?: string
          priority?: Database["public"]["Enums"]["practice_drill_deficit_priority"]
          team_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deficit_id?: string
          drill_id?: string
          id?: string
          priority?: Database["public"]["Enums"]["practice_drill_deficit_priority"]
          team_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_drill_deficit_tags_deficit_id_fkey"
            columns: ["deficit_id"]
            isOneToOne: false
            referencedRelation: "practice_deficits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_drill_deficit_tags_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_drill_deficit_tags_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_drill_focus_tags: {
        Row: {
          created_at: string
          created_by: string | null
          drill_id: string
          focus_slug: string
          id: string
          team_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          drill_id: string
          focus_slug: string
          id?: string
          team_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          drill_id?: string
          focus_slug?: string
          id?: string
          team_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_drill_focus_tags_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_drill_focus_tags_focus_slug_fkey"
            columns: ["focus_slug"]
            isOneToOne: false
            referencedRelation: "drill_focus_catalog"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "practice_drill_focus_tags_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_drills: {
        Row: {
          age_levels: Database["public"]["Enums"]["practice_age_level"][]
          coaching_points: string | null
          created_at: string
          created_by: string | null
          default_duration_minutes: number | null
          description: string | null
          diagram_url: string | null
          equipment: Database["public"]["Enums"]["practice_equipment"][]
          field_spaces: Database["public"]["Enums"]["practice_field_space"][]
          id: string
          max_players: number | null
          min_players: number | null
          name: string
          positions: string[]
          skill_categories: Database["public"]["Enums"]["practice_skill_category"][]
          source: string | null
          tags: string[]
          team_id: string | null
          updated_at: string
          video_url: string | null
          visibility: Database["public"]["Enums"]["practice_drill_visibility"]
        }
        Insert: {
          age_levels?: Database["public"]["Enums"]["practice_age_level"][]
          coaching_points?: string | null
          created_at?: string
          created_by?: string | null
          default_duration_minutes?: number | null
          description?: string | null
          diagram_url?: string | null
          equipment?: Database["public"]["Enums"]["practice_equipment"][]
          field_spaces?: Database["public"]["Enums"]["practice_field_space"][]
          id?: string
          max_players?: number | null
          min_players?: number | null
          name: string
          positions?: string[]
          skill_categories?: Database["public"]["Enums"]["practice_skill_category"][]
          source?: string | null
          tags?: string[]
          team_id?: string | null
          updated_at?: string
          video_url?: string | null
          visibility?: Database["public"]["Enums"]["practice_drill_visibility"]
        }
        Update: {
          age_levels?: Database["public"]["Enums"]["practice_age_level"][]
          coaching_points?: string | null
          created_at?: string
          created_by?: string | null
          default_duration_minutes?: number | null
          description?: string | null
          diagram_url?: string | null
          equipment?: Database["public"]["Enums"]["practice_equipment"][]
          field_spaces?: Database["public"]["Enums"]["practice_field_space"][]
          id?: string
          max_players?: number | null
          min_players?: number | null
          name?: string
          positions?: string[]
          skill_categories?: Database["public"]["Enums"]["practice_skill_category"][]
          source?: string | null
          tags?: string[]
          team_id?: string | null
          updated_at?: string
          video_url?: string | null
          visibility?: Database["public"]["Enums"]["practice_drill_visibility"]
        }
        Relationships: [
          {
            foreignKeyName: "practice_drills_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_notes: {
        Row: {
          coach_notes: string | null
          created_at: string
          id: string
          overall_notes: string | null
          practice_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          coach_notes?: string | null
          created_at?: string
          id?: string
          overall_notes?: string | null
          practice_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          coach_notes?: string | null
          created_at?: string
          id?: string
          overall_notes?: string | null
          practice_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_notes_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: true
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_notifications_sent: {
        Row: {
          id: string
          kind: Database["public"]["Enums"]["practice_notification_kind"]
          practice_id: string
          sent_at: string
          user_id: string
        }
        Insert: {
          id?: string
          kind: Database["public"]["Enums"]["practice_notification_kind"]
          practice_id: string
          sent_at?: string
          user_id: string
        }
        Update: {
          id?: string
          kind?: Database["public"]["Enums"]["practice_notification_kind"]
          practice_id?: string
          sent_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_notifications_sent_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_player_notes: {
        Row: {
          athleticism: string | null
          attitude: string | null
          baserunning: string | null
          created_at: string
          fielding_catching: string | null
          hitting: string | null
          id: string
          pitching: string | null
          player_id: string
          player_notes: string | null
          practice_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          athleticism?: string | null
          attitude?: string | null
          baserunning?: string | null
          created_at?: string
          fielding_catching?: string | null
          hitting?: string | null
          id?: string
          pitching?: string | null
          player_id: string
          player_notes?: string | null
          practice_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          athleticism?: string | null
          attitude?: string | null
          baserunning?: string | null
          created_at?: string
          fielding_catching?: string | null
          hitting?: string | null
          id?: string
          pitching?: string | null
          player_id?: string
          player_notes?: string | null
          practice_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_player_notes_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_player_notes_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: false
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_station_assignments: {
        Row: {
          block_id: string
          created_at: string
          id: string
          player_id: string
          rotation_index: number
          station_id: string
        }
        Insert: {
          block_id: string
          created_at?: string
          id?: string
          player_id: string
          rotation_index: number
          station_id: string
        }
        Update: {
          block_id?: string
          created_at?: string
          id?: string
          player_id?: string
          rotation_index?: number
          station_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_station_assignments_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "practice_blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_station_assignments_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_station_assignments_station_id_fkey"
            columns: ["station_id"]
            isOneToOne: false
            referencedRelation: "practice_stations"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_stations: {
        Row: {
          block_id: string
          coach_id: string | null
          created_at: string
          drill_id: string | null
          field_space:
            | Database["public"]["Enums"]["practice_field_space"]
            | null
          id: string
          name: string
          notes: string | null
          position: number
          rotation_count: number
          rotation_duration_minutes: number
          updated_at: string
        }
        Insert: {
          block_id: string
          coach_id?: string | null
          created_at?: string
          drill_id?: string | null
          field_space?:
            | Database["public"]["Enums"]["practice_field_space"]
            | null
          id?: string
          name: string
          notes?: string | null
          position: number
          rotation_count?: number
          rotation_duration_minutes: number
          updated_at?: string
        }
        Update: {
          block_id?: string
          coach_id?: string | null
          created_at?: string
          drill_id?: string | null
          field_space?:
            | Database["public"]["Enums"]["practice_field_space"]
            | null
          id?: string
          name?: string
          notes?: string | null
          position?: number
          rotation_count?: number
          rotation_duration_minutes?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_stations_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "practice_blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_stations_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_summaries: {
        Row: {
          coach_recap: string
          concerns: Json
          generated_at: string
          generated_by: string | null
          id: string
          model: string
          player_summaries: Json
          practice_id: string
          standout_players: Json
          team_id: string
        }
        Insert: {
          coach_recap: string
          concerns?: Json
          generated_at?: string
          generated_by?: string | null
          id?: string
          model: string
          player_summaries?: Json
          practice_id: string
          standout_players?: Json
          team_id: string
        }
        Update: {
          coach_recap?: string
          concerns?: Json
          generated_at?: string
          generated_by?: string | null
          id?: string
          model?: string
          player_summaries?: Json
          practice_id?: string
          standout_players?: Json
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_summaries_practice_id_fkey"
            columns: ["practice_id"]
            isOneToOne: true
            referencedRelation: "practices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_summaries_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_template_blocks: {
        Row: {
          block_type: Database["public"]["Enums"]["practice_block_type"]
          created_at: string
          drill_id: string | null
          duration_minutes: number
          field_spaces: Database["public"]["Enums"]["practice_field_space"][]
          id: string
          notes: string | null
          position: number
          template_id: string
          title: string
          updated_at: string
        }
        Insert: {
          block_type: Database["public"]["Enums"]["practice_block_type"]
          created_at?: string
          drill_id?: string | null
          duration_minutes: number
          field_spaces?: Database["public"]["Enums"]["practice_field_space"][]
          id?: string
          notes?: string | null
          position: number
          template_id: string
          title: string
          updated_at?: string
        }
        Update: {
          block_type?: Database["public"]["Enums"]["practice_block_type"]
          created_at?: string
          drill_id?: string | null
          duration_minutes?: number
          field_spaces?: Database["public"]["Enums"]["practice_field_space"][]
          id?: string
          notes?: string | null
          position?: number
          template_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_template_blocks_drill_id_fkey"
            columns: ["drill_id"]
            isOneToOne: false
            referencedRelation: "practice_drills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_template_blocks_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "practice_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_templates: {
        Row: {
          archived_at: string | null
          created_at: string
          created_by: string
          default_duration_minutes: number
          description: string | null
          id: string
          is_indoor_fallback: boolean
          kind: Database["public"]["Enums"]["practice_template_kind"]
          name: string
          paired_template_id: string | null
          season_phase: Database["public"]["Enums"]["practice_season_phase"]
          team_id: string
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          created_by: string
          default_duration_minutes?: number
          description?: string | null
          id?: string
          is_indoor_fallback?: boolean
          kind?: Database["public"]["Enums"]["practice_template_kind"]
          name: string
          paired_template_id?: string | null
          season_phase?: Database["public"]["Enums"]["practice_season_phase"]
          team_id: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          created_by?: string
          default_duration_minutes?: number
          description?: string | null
          id?: string
          is_indoor_fallback?: boolean
          kind?: Database["public"]["Enums"]["practice_template_kind"]
          name?: string
          paired_template_id?: string | null
          season_phase?: Database["public"]["Enums"]["practice_season_phase"]
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_templates_paired_template_id_fkey"
            columns: ["paired_template_id"]
            isOneToOne: false
            referencedRelation: "practice_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_templates_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      practices: {
        Row: {
          active_block_id: string | null
          address: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          duration_minutes: number | null
          id: string
          indoor_template_id: string | null
          is_quick_practice: boolean
          latitude: number | null
          linked_game_id: string | null
          location: string | null
          longitude: number | null
          place_id: string | null
          plan: string | null
          prep_focus_summary: string | null
          run_status: Database["public"]["Enums"]["practice_run_status"]
          scheduled_at: string
          started_at: string | null
          status: string
          team_id: string
          template_id: string | null
          total_planned_minutes: number
          updated_at: string
          weather_mode: Database["public"]["Enums"]["practice_weather_mode"]
        }
        Insert: {
          active_block_id?: string | null
          address?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          duration_minutes?: number | null
          id?: string
          indoor_template_id?: string | null
          is_quick_practice?: boolean
          latitude?: number | null
          linked_game_id?: string | null
          location?: string | null
          longitude?: number | null
          place_id?: string | null
          plan?: string | null
          prep_focus_summary?: string | null
          run_status?: Database["public"]["Enums"]["practice_run_status"]
          scheduled_at: string
          started_at?: string | null
          status?: string
          team_id: string
          template_id?: string | null
          total_planned_minutes?: number
          updated_at?: string
          weather_mode?: Database["public"]["Enums"]["practice_weather_mode"]
        }
        Update: {
          active_block_id?: string | null
          address?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          duration_minutes?: number | null
          id?: string
          indoor_template_id?: string | null
          is_quick_practice?: boolean
          latitude?: number | null
          linked_game_id?: string | null
          location?: string | null
          longitude?: number | null
          place_id?: string | null
          plan?: string | null
          prep_focus_summary?: string | null
          run_status?: Database["public"]["Enums"]["practice_run_status"]
          scheduled_at?: string
          started_at?: string | null
          status?: string
          team_id?: string
          template_id?: string | null
          total_planned_minutes?: number
          updated_at?: string
          weather_mode?: Database["public"]["Enums"]["practice_weather_mode"]
        }
        Relationships: [
          {
            foreignKeyName: "practices_active_block_in_practice_fkey"
            columns: ["active_block_id", "id"]
            isOneToOne: false
            referencedRelation: "practice_blocks"
            referencedColumns: ["id", "practice_id"]
          },
          {
            foreignKeyName: "practices_indoor_template_id_fkey"
            columns: ["indoor_template_id"]
            isOneToOne: false
            referencedRelation: "practice_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practices_linked_game_in_team_fkey"
            columns: ["linked_game_id", "team_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id", "team_id"]
          },
          {
            foreignKeyName: "practices_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practices_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "practice_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      push_tokens: {
        Row: {
          created_at: string
          id: string
          last_used_at: string | null
          platform: string
          token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          last_used_at?: string | null
          platform: string
          token: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          last_used_at?: string | null
          platform?: string
          token?: string
          user_id?: string
        }
        Relationships: []
      }
      registration_period_leagues: {
        Row: {
          capacity: number | null
          fee_cents: number | null
          id: string
          is_offered: boolean
          league_id: string
          payment_instructions: string | null
          period_id: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          capacity?: number | null
          fee_cents?: number | null
          id?: string
          is_offered?: boolean
          league_id: string
          payment_instructions?: string | null
          period_id: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          capacity?: number | null
          fee_cents?: number | null
          id?: string
          is_offered?: boolean
          league_id?: string
          payment_instructions?: string | null
          period_id?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "registration_period_leagues_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registration_period_leagues_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "registration_periods"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_periods: {
        Row: {
          age_as_of: string
          closes_at: string
          contact_email: string
          contact_phone: string | null
          created_at: string
          created_by: string | null
          id: string
          intro_text: string | null
          opens_at: string
          organization_id: string
          questions_revision: number
          season_name: string
          status: string
          time_zone: string
          updated_at: string
          waiver_text: string
        }
        Insert: {
          age_as_of: string
          closes_at: string
          contact_email: string
          contact_phone?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          intro_text?: string | null
          opens_at: string
          organization_id: string
          questions_revision?: number
          season_name: string
          status?: string
          time_zone: string
          updated_at?: string
          waiver_text: string
        }
        Update: {
          age_as_of?: string
          closes_at?: string
          contact_email?: string
          contact_phone?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          intro_text?: string | null
          opens_at?: string
          organization_id?: string
          questions_revision?: number
          season_name?: string
          status?: string
          time_zone?: string
          updated_at?: string
          waiver_text?: string
        }
        Relationships: [
          {
            foreignKeyName: "registration_periods_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_questions: {
        Row: {
          help_text: string | null
          id: string
          kind: string
          label: string
          league_ids: string[] | null
          options: string[]
          period_id: string
          required: boolean
          sort_order: number
        }
        Insert: {
          help_text?: string | null
          id?: string
          kind: string
          label: string
          league_ids?: string[] | null
          options?: string[]
          period_id: string
          required?: boolean
          sort_order?: number
        }
        Update: {
          help_text?: string | null
          id?: string
          kind?: string
          label?: string
          league_ids?: string[] | null
          options?: string[]
          period_id?: string
          required?: boolean
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "registration_questions_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "registration_periods"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_submissions: {
        Row: {
          created_at: string
          emergency_name: string
          emergency_phone: string
          id: string
          idempotency_key: string
          ip_hash: string | null
          parent_email: string
          parent_first_name: string
          parent_last_name: string
          parent_phone: string
          period_id: string
          waiver_accepted_at: string
          waiver_sha256: string
        }
        Insert: {
          created_at?: string
          emergency_name: string
          emergency_phone: string
          id?: string
          idempotency_key: string
          ip_hash?: string | null
          parent_email: string
          parent_first_name: string
          parent_last_name: string
          parent_phone: string
          period_id: string
          waiver_accepted_at?: string
          waiver_sha256: string
        }
        Update: {
          created_at?: string
          emergency_name?: string
          emergency_phone?: string
          id?: string
          idempotency_key?: string
          ip_hash?: string | null
          parent_email?: string
          parent_first_name?: string
          parent_last_name?: string
          parent_phone?: string
          period_id?: string
          waiver_accepted_at?: string
          waiver_sha256?: string
        }
        Relationships: [
          {
            foreignKeyName: "registration_submissions_period_id_fkey"
            columns: ["period_id"]
            isOneToOne: false
            referencedRelation: "registration_periods"
            referencedColumns: ["id"]
          },
        ]
      }
      registrations: {
        Row: {
          admin_note: string | null
          answers: Json
          created_at: string
          date_of_birth: string
          decided_at: string | null
          decided_by: string | null
          first_name: string
          gender: string | null
          id: string
          last_name: string
          ordinal: number
          paid: boolean
          paid_marked_at: string | null
          paid_marked_by: string | null
          period_league_id: string
          player_id: string | null
          status: string
          submission_id: string
          updated_at: string
          waitlisted: boolean
        }
        Insert: {
          admin_note?: string | null
          answers?: Json
          created_at?: string
          date_of_birth: string
          decided_at?: string | null
          decided_by?: string | null
          first_name: string
          gender?: string | null
          id?: string
          last_name: string
          ordinal?: number
          paid?: boolean
          paid_marked_at?: string | null
          paid_marked_by?: string | null
          period_league_id: string
          player_id?: string | null
          status?: string
          submission_id: string
          updated_at?: string
          waitlisted?: boolean
        }
        Update: {
          admin_note?: string | null
          answers?: Json
          created_at?: string
          date_of_birth?: string
          decided_at?: string | null
          decided_by?: string | null
          first_name?: string
          gender?: string | null
          id?: string
          last_name?: string
          ordinal?: number
          paid?: boolean
          paid_marked_at?: string | null
          paid_marked_by?: string | null
          period_league_id?: string
          player_id?: string | null
          status?: string
          submission_id?: string
          updated_at?: string
          waitlisted?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "registrations_period_league_id_fkey"
            columns: ["period_league_id"]
            isOneToOne: false
            referencedRelation: "registration_period_leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registrations_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registrations_submission_id_fkey"
            columns: ["submission_id"]
            isOneToOne: false
            referencedRelation: "registration_submissions"
            referencedColumns: ["id"]
          },
        ]
      }
      season_compliance_rules: {
        Row: {
          compliance_rule_id: string
          season_id: string
        }
        Insert: {
          compliance_rule_id: string
          season_id: string
        }
        Update: {
          compliance_rule_id?: string
          season_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "season_compliance_rules_compliance_rule_id_fkey"
            columns: ["compliance_rule_id"]
            isOneToOne: false
            referencedRelation: "pitch_compliance_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "season_compliance_rules_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: true
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      season_rosters: {
        Row: {
          added_at: string
          id: string
          player_id: string
          season_id: string
        }
        Insert: {
          added_at?: string
          id?: string
          player_id: string
          season_id: string
        }
        Update: {
          added_at?: string
          id?: string
          player_id?: string
          season_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "season_rosters_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "season_rosters_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      seasons: {
        Row: {
          created_at: string
          end_date: string | null
          id: string
          is_active: boolean
          name: string
          start_date: string
          team_id: string
        }
        Insert: {
          created_at?: string
          end_date?: string | null
          id?: string
          is_active?: boolean
          name: string
          start_date: string
          team_id: string
        }
        Update: {
          created_at?: string
          end_date?: string | null
          id?: string
          is_active?: boolean
          name?: string
          start_date?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "seasons_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      site_settings: {
        Row: {
          accent_color: string
          cta_button_text: string
          form_headline: string
          form_subtext: string
          hero_headline: string
          hero_subtext: string
          id: string
          logo_url: string | null
          primary_color: string
          secondary_color: string
          site_name: string
          updated_at: string
        }
        Insert: {
          accent_color?: string
          cta_button_text?: string
          form_headline?: string
          form_subtext?: string
          hero_headline?: string
          hero_subtext?: string
          id?: string
          logo_url?: string | null
          primary_color?: string
          secondary_color?: string
          site_name?: string
          updated_at?: string
        }
        Update: {
          accent_color?: string
          cta_button_text?: string
          form_headline?: string
          form_subtext?: string
          hero_headline?: string
          hero_subtext?: string
          id?: string
          logo_url?: string | null
          primary_color?: string
          secondary_color?: string
          site_name?: string
          updated_at?: string
        }
        Relationships: []
      }
      stripe_team_billing: {
        Row: {
          cancel_at_period_end: boolean
          checkout_attempt_id: string
          checkout_price_id: string
          checkout_session_id: string | null
          checkout_started_at: string
          current_period_end: string | null
          past_due_since: string | null
          stripe_customer_id: string | null
          stripe_status: string
          stripe_subscription_id: string | null
          subscription_id: string | null
          sync_version: number
          team_id: string
          updated_at: string
        }
        Insert: {
          cancel_at_period_end?: boolean
          checkout_attempt_id?: string
          checkout_price_id: string
          checkout_session_id?: string | null
          checkout_started_at?: string
          current_period_end?: string | null
          past_due_since?: string | null
          stripe_customer_id?: string | null
          stripe_status?: string
          stripe_subscription_id?: string | null
          subscription_id?: string | null
          sync_version?: number
          team_id: string
          updated_at?: string
        }
        Update: {
          cancel_at_period_end?: boolean
          checkout_attempt_id?: string
          checkout_price_id?: string
          checkout_session_id?: string | null
          checkout_started_at?: string
          current_period_end?: string | null
          past_due_since?: string | null
          stripe_customer_id?: string | null
          stripe_status?: string
          stripe_subscription_id?: string | null
          subscription_id?: string | null
          sync_version?: number
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stripe_team_billing_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: true
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stripe_team_billing_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: true
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          billing_contact_email: string | null
          billing_contact_name: string | null
          created_at: string
          ends_at: string | null
          entity_type: Database["public"]["Enums"]["billable_entity_type"]
          id: string
          league_id: string | null
          organization_id: string | null
          monthly_price_cents: number | null
          includes_player_pro: boolean
          player_pro_grace_days: number
          notes: string | null
          starts_at: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          team_id: string | null
          tier: Database["public"]["Enums"]["subscription_tier"]
          trial_ends_at: string | null
          trial_starts_at: string | null
          updated_at: string
          user_id: string | null
          zoho_account_id: string | null
          zoho_contact_id: string | null
          zoho_deal_id: string | null
        }
        Insert: {
          billing_contact_email?: string | null
          billing_contact_name?: string | null
          created_at?: string
          ends_at?: string | null
          entity_type: Database["public"]["Enums"]["billable_entity_type"]
          id?: string
          league_id?: string | null
          organization_id?: string | null
          monthly_price_cents?: number | null
          includes_player_pro?: boolean
          player_pro_grace_days?: number
          notes?: string | null
          starts_at?: string | null
          status?: Database["public"]["Enums"]["subscription_status"]
          team_id?: string | null
          tier?: Database["public"]["Enums"]["subscription_tier"]
          trial_ends_at?: string | null
          trial_starts_at?: string | null
          updated_at?: string
          user_id?: string | null
          zoho_account_id?: string | null
          zoho_contact_id?: string | null
          zoho_deal_id?: string | null
        }
        Update: {
          billing_contact_email?: string | null
          billing_contact_name?: string | null
          created_at?: string
          ends_at?: string | null
          entity_type?: Database["public"]["Enums"]["billable_entity_type"]
          id?: string
          league_id?: string | null
          organization_id?: string | null
          monthly_price_cents?: number | null
          includes_player_pro?: boolean
          player_pro_grace_days?: number
          notes?: string | null
          starts_at?: string | null
          status?: Database["public"]["Enums"]["subscription_status"]
          team_id?: string | null
          tier?: Database["public"]["Enums"]["subscription_tier"]
          trial_ends_at?: string | null
          trial_starts_at?: string | null
          updated_at?: string
          user_id?: string | null
          zoho_account_id?: string | null
          zoho_contact_id?: string | null
          zoho_deal_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_events: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          description: string | null
          ends_at: string | null
          event_type: Database["public"]["Enums"]["team_event_type"]
          id: string
          latitude: number | null
          location: string | null
          longitude: number | null
          place_id: string | null
          starts_at: string
          team_id: string
          title: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          ends_at?: string | null
          event_type?: Database["public"]["Enums"]["team_event_type"]
          id?: string
          latitude?: number | null
          location?: string | null
          longitude?: number | null
          place_id?: string | null
          starts_at: string
          team_id: string
          title: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          ends_at?: string | null
          event_type?: Database["public"]["Enums"]["team_event_type"]
          id?: string
          latitude?: number | null
          location?: string | null
          longitude?: number | null
          place_id?: string | null
          starts_at?: string
          team_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_events_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_integrations: {
        Row: {
          config: Json
          connected_at: string
          connected_by: string | null
          id: string
          is_active: boolean
          service: string
          team_id: string
          updated_at: string
        }
        Insert: {
          config?: Json
          connected_at?: string
          connected_by?: string | null
          id?: string
          is_active?: boolean
          service: string
          team_id: string
          updated_at?: string
        }
        Update: {
          config?: Json
          connected_at?: string
          connected_by?: string | null
          id?: string
          is_active?: boolean
          service?: string
          team_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_integrations_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_invitations: {
        Row: {
          accepted_at: string | null
          email: string
          first_name: string | null
          id: string
          invited_at: string
          invited_by: string | null
          jersey_number: number | null
          last_name: string | null
          phone: string | null
          player_ids: string[] | null
          role: Database["public"]["Enums"]["team_role"]
          status: string
          team_id: string
        }
        Insert: {
          accepted_at?: string | null
          email: string
          first_name?: string | null
          id?: string
          invited_at?: string
          invited_by?: string | null
          jersey_number?: number | null
          last_name?: string | null
          phone?: string | null
          player_ids?: string[] | null
          role: Database["public"]["Enums"]["team_role"]
          status?: string
          team_id: string
        }
        Update: {
          accepted_at?: string | null
          email?: string
          first_name?: string | null
          id?: string
          invited_at?: string
          invited_by?: string | null
          jersey_number?: number | null
          last_name?: string | null
          phone?: string | null
          player_ids?: string[] | null
          role?: Database["public"]["Enums"]["team_role"]
          status?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_invitations_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_members: {
        Row: {
          id: string
          is_active: boolean
          jersey_number: number | null
          joined_at: string
          role: Database["public"]["Enums"]["team_role"]
          team_id: string
          user_id: string
        }
        Insert: {
          id?: string
          is_active?: boolean
          jersey_number?: number | null
          joined_at?: string
          role: Database["public"]["Enums"]["team_role"]
          team_id: string
          user_id: string
        }
        Update: {
          id?: string
          is_active?: boolean
          jersey_number?: number | null
          joined_at?: string
          role?: Database["public"]["Enums"]["team_role"]
          team_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_members_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      team_sponsor_ads: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          image_path: string
          link_url: string | null
          opponent_team_id: string | null
          sort_order: number
          sponsor_name: string
          starts_at: string | null
          team_id: string | null
          time_zone: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path: string
          link_url?: string | null
          opponent_team_id?: string | null
          sort_order?: number
          sponsor_name: string
          starts_at?: string | null
          team_id?: string | null
          time_zone: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          image_path?: string
          link_url?: string | null
          opponent_team_id?: string | null
          sort_order?: number
          sponsor_name?: string
          starts_at?: string | null
          team_id?: string | null
          time_zone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_sponsor_ads_opponent_team_id_fkey"
            columns: ["opponent_team_id"]
            isOneToOne: false
            referencedRelation: "opponent_teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_sponsor_ads_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          level: string
          logo_url: string | null
          mascot: string | null
          name: string
          organization: string | null
          practice_notification_lead_minutes: number
          primary_color: string | null
          secondary_color: string | null
          sponsor_ads_display: string
          state_code: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          level?: string
          logo_url?: string | null
          mascot?: string | null
          name: string
          organization?: string | null
          practice_notification_lead_minutes?: number
          primary_color?: string | null
          secondary_color?: string | null
          sponsor_ads_display?: string
          state_code?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          level?: string
          logo_url?: string | null
          mascot?: string | null
          name?: string
          organization?: string | null
          practice_notification_lead_minutes?: number
          primary_color?: string | null
          secondary_color?: string | null
          sponsor_ads_display?: string
          state_code?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      terms_acceptances: {
        Row: {
          accepted_at: string
          platform: string
          user_id: string
          version: string
        }
        Insert: {
          accepted_at?: string
          platform: string
          user_id: string
          version: string
        }
        Update: {
          accepted_at?: string
          platform?: string
          user_id?: string
          version?: string
        }
        Relationships: []
      }
      training_module_completions: {
        Row: {
          completed_at: string
          curriculum_version: string
          id: string
          module_slug: string
          user_id: string
        }
        Insert: {
          completed_at?: string
          curriculum_version: string
          id?: string
          module_slug: string
          user_id: string
        }
        Update: {
          completed_at?: string
          curriculum_version?: string
          id?: string
          module_slug?: string
          user_id?: string
        }
        Relationships: []
      }
      training_sessions: {
        Row: {
          external_session_id: string | null
          id: string
          imported_at: string
          imported_by: string | null
          metrics: Json
          occurred_at: string
          player_id: string
          service: string
          team_id: string
        }
        Insert: {
          external_session_id?: string | null
          id?: string
          imported_at?: string
          imported_by?: string | null
          metrics: Json
          occurred_at: string
          player_id: string
          service: string
          team_id: string
        }
        Update: {
          external_session_id?: string | null
          id?: string
          imported_at?: string
          imported_by?: string | null
          metrics?: Json
          occurred_at?: string
          player_id?: string
          service?: string
          team_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_sessions_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "training_sessions_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      user_certifications: {
        Row: {
          certified_at: string
          curriculum_version: string
          id: string
          user_id: string
        }
        Insert: {
          certified_at?: string
          curriculum_version: string
          id?: string
          user_id: string
        }
        Update: {
          certified_at?: string
          curriculum_version?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string | null
          first_name: string
          has_set_password: boolean
          id: string
          is_platform_admin: boolean
          last_name: string
          phone: string | null
          tournament_mode_enabled: boolean
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          first_name?: string
          has_set_password?: boolean
          id: string
          is_platform_admin?: boolean
          last_name?: string
          phone?: string | null
          tournament_mode_enabled?: boolean
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          first_name?: string
          has_set_password?: boolean
          id?: string
          is_platform_admin?: boolean
          last_name?: string
          phone?: string | null
          tournament_mode_enabled?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      weakness_deficit_map: {
        Row: {
          deficit_slug: string
          weakness_code: string
        }
        Insert: {
          deficit_slug: string
          weakness_code: string
        }
        Update: {
          deficit_slug?: string
          weakness_code?: string
        }
        Relationships: []
      }
      tournament_mode_permission_audit: {
        Row: {
          changed_at: string
          changed_by: string | null
          id: string
          new_value: boolean
          old_value: boolean
          user_id: string
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          id?: string
          new_value: boolean
          old_value: boolean
          user_id: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          id?: string
          new_value?: boolean
          old_value?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tournament_mode_permission_audit_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tournament_mode_permission_audit_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tournament_teams: {
        Row: {
          is_tournament_only: boolean
          registered_at: string
          season_id: string
          team_id: string
          tournament_id: string
        }
        Insert: {
          is_tournament_only?: boolean
          registered_at?: string
          season_id: string
          team_id: string
          tournament_id: string
        }
        Update: {
          is_tournament_only?: boolean
          registered_at?: string
          season_id?: string
          team_id?: string
          tournament_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tournament_teams_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tournament_teams_season_team_fkey"
            columns: ["season_id", "team_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id", "team_id"]
          },
          {
            foreignKeyName: "tournament_teams_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tournament_teams_tournament_id_fkey"
            columns: ["tournament_id"]
            isOneToOne: false
            referencedRelation: "tournaments"
            referencedColumns: ["id"]
          },
        ]
      }
      tournaments: {
        Row: {
          created_at: string
          created_by: string
          end_date: string
          id: string
          name: string
          request_id: string
          request_payload: Json
          scoring_settings: Json
          start_date: string
          status: string
        }
        Insert: {
          created_at?: string
          created_by: string
          end_date: string
          id?: string
          name: string
          request_id: string
          request_payload: Json
          scoring_settings: Json
          start_date: string
          status?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          end_date?: string
          id?: string
          name?: string
          request_id?: string
          request_payload?: Json
          scoring_settings?: Json
          start_date?: string
          status?: string
        }
        Relationships: []
      }
    },
    Views: {
      v_pitcher_rolling_7d: {
        Row: {
          game_date: string | null
          games_7d: number | null
          pitches_7d: number | null
          player_id: string | null
          season_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pitch_counts_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pitch_counts_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      v_player_injury_flags_public: {
        Row: {
          created_at: string | null
          effective_from: string | null
          effective_to: string | null
          id: string | null
          injury_slug: string | null
          player_id: string | null
        }
        Insert: {
          created_at?: string | null
          effective_from?: string | null
          effective_to?: string | null
          id?: string | null
          injury_slug?: string | null
          player_id?: string | null
        }
        Update: {
          created_at?: string | null
          effective_from?: string | null
          effective_to?: string | null
          id?: string | null
          injury_slug?: string | null
          player_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "player_injury_flags_injury_slug_fkey"
            columns: ["injury_slug"]
            isOneToOne: false
            referencedRelation: "injury_flag_catalog"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "player_injury_flags_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      v_practice_volume_by_focus: {
        Row: {
          first_worked_at: string | null
          focus_slug: string | null
          last_worked_at: string | null
          session_count: number | null
          team_id: string | null
          total_actual_minutes: number | null
          total_planned_minutes: number | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_drill_focus_tags_focus_slug_fkey"
            columns: ["focus_slug"]
            isOneToOne: false
            referencedRelation: "drill_focus_catalog"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "practices_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
    },
    Functions: {
      apply_stripe_team_subscription: {
        Args: {
          p_attempt_id: string
          p_cancel_at_period_end: boolean
          p_customer_id: string
          p_expected_version: number
          p_monthly_price_cents: number
          p_paid: boolean
          p_period_end: string
          p_stripe_status: string
          p_stripe_subscription_id: string
          p_team_id: string
          p_tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Returns: string
      }
      expire_stripe_team_checkout: {
        Args: {
          p_attempt_id: string
          p_forget_customer?: boolean
          p_team_id: string
        }
        Returns: undefined
      }
      reserve_stripe_team_checkout: {
        Args: { p_actor_id: string; p_price_id: string; p_team_id: string }
        Returns: Json
      }
      set_manual_subscription_plan: {
        Args: {
          p_create_only?: boolean
          p_details?: Json
          p_entity_id: string
          p_entity_type: string
          p_status: Database["public"]["Enums"]["subscription_status"]
          p_subscription_id?: string
          p_tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Returns: string
      }
      insert_league_award: {
        Args: {
          p_actor: string
          p_description: string
          p_league_id: string
          p_name: string
          p_recipient: string
        }
        Returns: string
      }
      insert_organization_promotion: {
        Args: {
          p_actor: string
          p_fields: Json
          p_kind: string
          p_max: number
          p_organization_id: string
        }
        Returns: string
      }
      insert_team_sponsor_ad: {
        Args: {
          p_actor: string
          p_fields: Json
          p_max: number
          p_owner_id: string
          p_owner_kind: string
        }
        Returns: string
      }
      import_game_box_score: {
        Args: {
          p_actor: string
          p_away_score: number
          p_catcher_innings: Json
          p_device_id: string
          p_events: Json
          p_expected_updated_at: string
          p_game_id: string
          p_home_score: number
          p_pitch_counts: Json
        }
        Returns: string
      }
      import_game_box_score_with_players: {
        Args: {
          p_actor: string
          p_away_score: number
          p_catcher_innings: Json
          p_device_id: string
          p_events: Json
          p_expected_updated_at: string
          p_game_id: string
          p_home_score: number
          p_new_players: Json
          p_pitch_counts: Json
        }
        Returns: string
      }
      remove_game_import: {
        Args: {
          p_actor: string
          p_device_id: string
          p_expected_updated_at: string
          p_game_id: string
        }
        Returns: string
      }
      move_team_sponsor_ad: {
        Args: {
          p_direction: string
          p_id: string
          p_owner_id: string
          p_owner_kind: string
        }
        Returns: boolean
      }
      set_organization_home_league_hidden: {
        Args: {
          p_actor: string
          p_hidden: boolean
          p_league_id: string
          p_organization_id: string
        }
        Returns: boolean
      }
      tournament_lineup_state_before_event: {
        Args: {
          p_before_sequence: number
          p_game_id: string
          p_is_opponent: boolean
        }
        Returns: Json
      }

      sync_cancelled_tournament_lineup_change: {
        Args: { p_change: Json; p_void: Json }
        Returns: undefined
      }
      billable_teams: {
        Args: { p_organization_id: string }
        Returns: {
          counted: boolean
          league_id: string
          league_name: string
          reason: string | null
          team_id: string
          team_name: string
        }[]
      }
      can_edit_block: { Args: { p_block_id: string }; Returns: boolean }
      start_tournament_game: {
        Args: {
          p_game_id: string
          p_occurred_at: string
          p_payload: Json
          p_user_id: string
        }
        Returns: string
      }
      start_tournament_game_for_user: {
        Args: {
          p_event_id: string
          p_game_id: string
          p_occurred_at: string
          p_payload: Json
          p_sequence_number: number
        }
        Returns: {
          event_id: string
          sequence_number: number
        }[]
      }
      add_opponent_roster_players: {
        Args: { p_actor: string; p_opponent_team_id: string; p_players: Json }
        Returns: number
      }
      add_roster_players: {
        Args: { p_actor: string; p_players: Json; p_team_id: string }
        Returns: number
      }
      admin_database_status: { Args: never; Returns: Json }
      admin_job_health: {
        Args: never
        Returns: {
          calls_24h: number
          enabled: boolean
          failures_24h: number
          job: string
          last_ok: boolean
          last_run_at: string
          last_status: number
          last_success_at: string
        }[]
      }
      check_roster_entry_players: {
        Args: { p_players: Json }
        Returns: undefined
      }
      create_league_games: {
        Args: {
          p_actor: string
          p_draft_id?: string
          p_expected_revision?: number
          p_games: Json
          p_league_id: string
          p_season: string
        }
        Returns: Json
      }
      create_league_player_merge: {
        Args: {
          p_actor: string
          p_league_id: string
          p_seasons: string[] | null
          p_source: string
          p_target: string
        }
        Returns: string
      }
      create_tournament: {
        Args: { p_input: Json }
        Returns: {
          season_id: string
          team_id: string
          tournament_id: string
        }[]
      }
      deactivate_playing_field: { Args: { p_field_id: string }; Returns: Json }
      deleted_game_ids: { Args: { p_game_ids: string[] }; Returns: string[] }
      discard_league_schedule_draft: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_league_id: string
        }
        Returns: Json
      }
      expire_import_uploads: {
        Args: { p_limit?: number; p_older_than_days: number }
        Returns: {
          path: string
        }[]
      }
      find_auth_user_id_by_email: { Args: { p_email: string }; Returns: string }
      fn_commit_historical_games: {
        Args: { p_actor: string; p_batch_id: string; p_rows: Json }
        Returns: Json
      }
      fn_commit_historical_import: {
        Args: {
          p_actor: string
          p_batch_id: string
          p_details: Json
          p_game_rows?: Json
          p_player_rows: Json
          p_team_rows: Json
        }
        Returns: Json
      }
      fn_commit_historical_player_stats: {
        Args: { p_actor: string; p_batch_id: string; p_rows: Json }
        Returns: Json
      }
      fn_commit_historical_rosters: {
        Args: { p_actor: string; p_batch_id: string; p_rows: Json }
        Returns: Json
      }
      fn_commit_historical_team_stats: {
        Args: { p_actor: string; p_batch_id: string; p_rows: Json }
        Returns: Json
      }
      fn_create_historical_opponent_team: {
        Args: {
          p_abbrev: string
          p_actor: string
          p_league_id: string
          p_name: string
        }
        Returns: {
          abbreviation: string | null
          city: string | null
          created_at: string
          created_by: string | null
          id: string
          is_historical: boolean
          league_id: string | null
          linked_team_id: string | null
          logo_url: string | null
          name: string
          notes: string | null
          state_code: string | null
          stats_visible: boolean
          team_id: string | null
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "opponent_teams"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_create_league_player: {
        Args: {
          p_actor: string
          p_bats: Database["public"]["Enums"]["bats_throws"]
          p_date_of_birth: string
          p_first_name: string
          p_graduation_year: number
          p_jersey_number: number
          p_last_name: string
          p_league_id: string
          p_notes: string
          p_primary_position: Database["public"]["Enums"]["player_position"]
          p_team_id: string
          p_throws: Database["public"]["Enums"]["bats_throws"]
        }
        Returns: {
          bats: Database["public"]["Enums"]["bats_throws"] | null
          created_at: string
          date_of_birth: string | null
          disabled_at: string | null
          disabled_by: string | null
          email: string | null
          first_name: string
          graduation_year: number | null
          id: string
          is_active: boolean
          is_guest_only: boolean
          jersey_number: number | null
          last_name: string
          notes: string | null
          phone: string | null
          primary_position:
            | Database["public"]["Enums"]["player_position"]
            | null
          secondary_positions: Database["public"]["Enums"]["player_position"][]
          team_id: string | null
          throws: Database["public"]["Enums"]["bats_throws"] | null
          updated_at: string
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "players"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_combine_league_history_player: {
        Args: {
          p_actor: string
          p_league_id: string
          p_source: string
          p_target: string
          p_use_source_name: boolean
        }
        Returns: Json
      }
      fn_register_historical_league_player: {
        Args: {
          p_actor: string
          p_date_of_birth: string
          p_jersey_number: number
          p_league_id: string
          p_player_id: string
          p_primary_position: Database["public"]["Enums"]["player_position"]
          p_team_id: string
        }
        Returns: {
          bats: Database["public"]["Enums"]["bats_throws"] | null
          created_at: string
          date_of_birth: string | null
          disabled_at: string | null
          disabled_by: string | null
          email: string | null
          first_name: string
          graduation_year: number | null
          id: string
          is_active: boolean
          is_guest_only: boolean
          jersey_number: number | null
          last_name: string
          notes: string | null
          phone: string | null
          primary_position:
            | Database["public"]["Enums"]["player_position"]
            | null
          secondary_positions: Database["public"]["Enums"]["player_position"][]
          team_id: string | null
          throws: Database["public"]["Enums"]["bats_throws"] | null
          updated_at: string
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "players"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_release_player: {
        Args: {
          p_actor: string
          p_effective_at: string
          p_league_id: string
          p_player_id: string
          p_reason: string
        }
        Returns: {
          created_at: string
          from_team_id: string | null
          id: string
          initiated_by: string
          league_id: string | null
          notes: string | null
          player_id: string
          reason: string | null
          season_id: string | null
          to_team_id: string | null
          transfer_type: Database["public"]["Enums"]["transfer_type"] | null
          transferred_at: string
        }
        SetofOptions: {
          from: "*"
          to: "player_transfers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_replace_game_lineup: {
        Args: { p_game_id: string; p_rows: Json }
        Returns: undefined
      }
      fn_rollback_import_batch: {
        Args: { p_actor: string; p_batch_id: string }
        Returns: undefined
      }
      fn_update_guest_player: {
        Args: {
          p_first_name: string
          p_jersey_number: number | null
          p_last_name: string
          p_player_id: string
        }
        Returns: boolean
      }
      fn_update_historical_league_player: {
        Args: {
          p_actor: string
          p_changes: Json
          p_league_id: string
          p_player_id: string
        }
        Returns: boolean
      }
      fn_start_game: {
        Args: { p_game_id: string }
        Returns: undefined
      }
      fn_transfer_player: {
        Args: {
          p_accept_jersey_clear: boolean
          p_actor: string
          p_effective_at: string
          p_league_id: string
          p_player_id: string
          p_reason: string
          p_season_id: string
          p_to_team_id: string
        }
        Returns: {
          created_at: string
          from_team_id: string | null
          id: string
          initiated_by: string
          league_id: string | null
          notes: string | null
          player_id: string
          reason: string | null
          season_id: string | null
          to_team_id: string | null
          transfer_type: Database["public"]["Enums"]["transfer_type"] | null
          transferred_at: string
        }
        SetofOptions: {
          from: "*"
          to: "player_transfers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      is_tournament_member: {
        Args: { p_tournament_id: string; p_user_id: string }
        Returns: boolean
      }
      add_channel_members: {
        Args: { p_actor: string; p_channel_id: string; p_user_ids: string[] }
        Returns: number
      }
      can_post_in_channel: { Args: { p_channel_id: string }; Returns: boolean }
      create_team_channel: {
        Args: {
          p_actor: string
          p_channel_type: string
          p_description: string | null
          p_member_ids: string[]
          p_membership: string
          p_name: string
          p_team_id: string
        }
        Returns: string
      }
      delete_team_channel: {
        Args: { p_actor: string; p_channel_id: string }
        Returns: undefined
      }
      readable_channel_ids: { Args: never; Returns: string[] }
      remove_channel_member: {
        Args: { p_actor: string; p_channel_id: string; p_user_id: string }
        Returns: undefined
      }
      sync_team_channel_membership: {
        Args: { p_team_id: string; p_user_id: string }
        Returns: undefined
      }
      update_channel_settings: {
        Args: { p_actor: string; p_changes: Json; p_channel_id: string }
        Returns: undefined
      }
      mark_channel_read: {
        Args: { p_channel_id: string; p_message_id: string }
        Returns: undefined
      }
      set_tournament_mode_permission: {
        Args: { p_enabled: boolean; p_user_id: string }
        Returns: undefined
      }
      get_league_role: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: Database["public"]["Enums"]["league_role"]
      }
      get_leagues_for_team: { Args: { p_team_id: string }; Returns: string[] }
      get_team_role: {
        Args: { p_team_id: string; p_user_id: string }
        Returns: Database["public"]["Enums"]["team_role"]
      }
      historical_import_check_team: {
        Args: {
          p_league_id: string
          p_opponent_team_id: string
          p_team_id: string
        }
        Returns: undefined
      }
      is_channel_member: {
        Args: { p_channel_id: string; p_user_id: string }
        Returns: boolean
      }
      is_any_league_coach: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      is_any_league_scorer: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      is_coach: {
        Args: { p_team_id: string; p_user_id: string }
        Returns: boolean
      }
      is_game_scorer: {
        Args: { p_game_id: string; p_user_id: string }
        Returns: boolean
      }
      is_guest_only_player: {
        Args: { p_player_id: string }
        Returns: boolean
      }
      is_head_coach_or_ad: {
        Args: { p_team_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_admin: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_admin_for_team: {
        Args: { p_team_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_channel_member: {
        Args: { p_league_channel_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_coach: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_coach_for_player: {
        Args: { p_player_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_game_row: { Args: { p_game_id: string }; Returns: boolean }
      is_league_history_player: {
        Args: { p_league_id: string; p_player_id: string }
        Returns: boolean
      }
      is_league_scorer: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_scorer_for_player: {
        Args: { p_player_id: string; p_user_id: string }
        Returns: boolean
      }
      league_game_staff: {
        Args: { p_game_id: string; p_user_id: string }
        Returns: boolean
      }
      league_home_game_staff: {
        Args: { p_game_id: string; p_user_id: string }
        Returns: boolean
      }
      can_league_use_field: {
        Args: { p_league_id: string; p_field_id: string }
        Returns: boolean
      }
      can_manage_league_import: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: boolean
      }
      can_manage_league_placeholder: {
        Args: {
          p_placeholder_game_id: string
          p_opponent_team_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      is_league_member: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: boolean
      }
      is_league_staff: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: boolean
      }
      is_organization_admin: {
        Args: { p_organization_id: string; p_user_id: string }
        Returns: boolean
      }
      is_platform_admin: { Args: never; Returns: boolean }
      is_player_pro: { Args: { uid: string }; Returns: boolean }
      is_player_owner: {
        Args: { p_player_id: string; p_user_id: string }
        Returns: boolean
      }
      league_channel_eligible_members: {
        Args: { p_league_id: string }
        Returns: {
          user_id: string
          can_post: boolean
        }[]
      }
      save_registration_period: {
        Args: {
          p_actor: string
          p_expected_updated_at: string
          p_leagues: Json
          p_organization_id: string
          p_period: Json
          p_period_id: string
        }
        Returns: Json
      }
      save_league_registration_settings: {
        Args: {
          p_actor: string
          p_expected_updated_at: string
          p_league_id: string
          p_period_league_id: string
          p_settings: Json
        }
        Returns: Json
      }
      replace_registration_questions: {
        Args: { p_period_id: string; p_questions: Json }
        Returns: undefined
      }
      submit_registration: {
        Args: {
          p_contact: Json
          p_idempotency_key: string
          p_ip_hash: string | null
          p_period_id: string
          p_players: Json
        }
        Returns: Json
      }
      accept_registration: {
        Args: {
          p_actor: string
          p_expected_updated_at: string
          p_player_id: string | null
          p_registration_id: string
        }
        Returns: string
      }
      registration_match_candidates: {
        Args: { p_registration_ids: string[] }
        Returns: {
          date_of_birth: string | null
          first_name: string
          last_name: string
          league_name: string | null
          player_id: string
          registration_id: string
          same_birthdate: boolean
          team_name: string | null
        }[]
      }
      replace_league_import_snapshot: {
        Args: {
          p_league_id: string
          p_season: string
          p_expected_batch_ids: string[]
          p_players: Json
          p_standings: Json
          p_team_stats: Json
        }
        Returns: undefined
      }
      switch_team_active_season: {
        Args: { p_team_id: string; p_season_id: string; p_hold_for_league_id?: string | null }
        Returns: string | null
      }
      league_snapshot_seasons: {
        Args: { p_league_id: string }
        Returns: {
          season: string
          has_live_play: boolean
          has_import: boolean
        }[]
      }
      league_players_name_managed: {
        Args: { p_league_id: string; p_player_ids: string[] }
        Returns: string[]
      }
      league_player_identities: {
        Args: { p_since?: string }
        Returns: {
          id: string
          team_id: string | null
          first_name: string
          last_name: string
          jersey_number: number | null
          primary_position:
            | Database["public"]["Enums"]["player_position"]
            | null
          bats: Database["public"]["Enums"]["bats_throws"] | null
          throws: Database["public"]["Enums"]["bats_throws"] | null
          is_active: boolean
          is_guest_only: boolean
          updated_at: string
        }[]
      }
      match_player_by_external_id: {
        Args: { p_external_id: string; p_service: string }
        Returns: string
      }
      move_league_award: {
        Args: { p_award_id: string; p_direction: string }
        Returns: undefined
      }
      move_league_promotion: {
        Args: { p_direction: string; p_id: string; p_kind: string; p_league_id: string }
        Returns: boolean
      }
      move_league_to_organization: {
        Args: { p_league_id: string; p_organization_id?: string }
        Returns: string
      }
      move_organization_promotion: {
        Args: {
          p_direction: string
          p_id: string
          p_kind: string
          p_organization_id: string
        }
        Returns: boolean
      }
      player_documents_path_uuid: {
        Args: { p_name: string; p_segment: number }
        Returns: string
      }
      player_pro_status: {
        Args: { p_user_ids: string[] }
        Returns: {
          grace_until: string | null
          is_pro: boolean
          source: string
          source_name: string | null
          user_id: string
        }[]
      }
      practice_reorder_blocks: {
        Args: { p_order: string[]; p_practice_id: string }
        Returns: undefined
      }
      preview_plan_change: {
        Args: {
          p_entity_id: string
          p_entity_type: string
          p_player_pro: boolean
          p_tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Returns: Json
      }
      recompute_catcher_innings_for_game: {
        Args: { p_game_id: string }
        Returns: undefined
      }
      recount_pitch_counts: {
        Args: { p_game_id: string }
        Returns: {
          max_pitches_per_day: number
          max_pitches_per_week: number
          pitch_count: number
          pitches_7d: number
          pitches_on_day: number
          player_id: string
          required_rest_days: number
        }[]
      }
      remove_league_schedule_draft_game: {
        Args: { p_draft_game_id: string; p_draft_id?: string; p_league_id: string }
        Returns: Json
      }
      replace_league_schedule_draft: {
        Args: {
          p_actor: string
          p_games: Json
          p_league_id: string
          p_season: string
          p_settings: Json
        }
        Returns: Json
      }
      resolve_compliance_rule_for_player: {
        Args: { p_game_date?: string; p_player_id: string }
        Returns: string
      }
      resolve_team_compliance_rule: {
        Args: { p_on?: string; p_team_id: string }
        Returns: {
          age_max: number | null
          age_min: number | null
          applies_from: string | null
          applies_until: string | null
          created_at: string
          id: string
          is_active: boolean
          max_pitches_per_day: number
          max_pitches_per_week: number | null
          rest_day_thresholds: Json
          rule_name: string
          team_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "pitch_compliance_rules"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      save_league_schedule_draft_game: {
        Args: {
          p_draft_game_id: string
          p_draft_id?: string
          p_game: Json
          p_league_id: string
        }
        Returns: Json
      }
      server_time: { Args: never; Returns: string }
      admin_search_entities: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_query: string
          p_types?: string[] | null
        }
        Returns: {
          entity_id: string
          entity_type: string
          name: string
          subtitle: string | null
          total_count: number
        }[]
      }
      entity_feature_covering_plans: {
        Args: { p_entity_ids: string[]; p_entity_type: string; p_feature: string }
        Returns: {
          by_addon: boolean
          by_tier: boolean
          entity_id: string
          grace_days: number
          owner_id: string
          owner_name: string
          owner_type: string
          tier: Database["public"]["Enums"]["subscription_tier"]
        }[]
      }
      entity_override_chain: {
        Args: { p_entity_id: string; p_entity_type: string }
        Returns: {
          entity_id: string
          entity_type: string
          level: number
          name: string
        }[]
      }
      entity_plans: {
        Args: { p_entity_ids: string[]; p_entity_type: string }
        Returns: {
          entity_id: string
          source_entity_id: string | null
          source_entity_type: string | null
          source_name: string | null
          status: Database["public"]["Enums"]["subscription_status"] | null
          tier: Database["public"]["Enums"]["subscription_tier"]
        }[]
      }
      resolve_entity_features: {
        Args: { p_entity_ids: string[]; p_entity_type: string }
        Returns: {
          enabled: boolean
          entity_id: string
          feature: string
          source: string
          source_entity_id: string | null
          source_entity_type: string | null
          source_name: string | null
          tier: Database["public"]["Enums"]["subscription_tier"]
        }[]
      }
      set_feature_override: {
        Args: {
          p_actor: string
          p_enabled: boolean | null
          p_entity_id: string
          p_entity_type: string
          p_expect_absent?: boolean
          p_expected_updated_at?: string | null
          p_feature: string
          p_note: string | null
        }
        Returns: {
          id: string | null
          updated_at: string | null
        }[]
      }
      set_tier_feature: {
        Args: {
          p_actor: string
          p_feature: string
          p_included: boolean
          p_tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Returns: boolean
      }
      set_reconciliation_override: {
        Args: {
          p_key: string
          p_reconciliation_id: string
          p_resolved_by: string
          p_use_away: boolean
        }
        Returns: undefined
      }
      set_subscription_plan: {
        Args: {
          p_create_only?: boolean
          p_details?: Json
          p_entity_id: string
          p_entity_type: string
          p_status: Database["public"]["Enums"]["subscription_status"]
          p_subscription_id?: string
          p_tier: Database["public"]["Enums"]["subscription_tier"]
        }
        Returns: string
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      sync_league_channel_membership: {
        Args: { p_league_id: string; p_user_id: string }
        Returns: undefined
      }
      sync_league_roster_record: {
        Args: { p_league_id: string; p_team_id: string }
        Returns: string
      }
      sync_organization_league_staff: {
        Args: { p_league_id: string }
        Returns: undefined
      }
      team_game_usage: {
        Args: { p_team_id: string; p_year: number }
        Returns: number
      }
      undo_league_player_merge: {
        Args: { p_actor: string; p_league_id: string; p_merge_id: string }
        Returns: undefined
      }
      unread_channel_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          channel_id: string
          team_id: string
          channel_type: string
          unread: number
        }[]
      }
      update_league_game: {
        Args: {
          p_changes: Json
          p_game_changes: Json
          p_league_game_id: string
        }
        Returns: undefined
      }
      update_playing_field: {
        Args: { p_changes: Json; p_field_id: string }
        Returns: Json
      }
      use_league_plan: {
        Args: {
          p_expected_updated_at: string
          p_subscription_id: string
          p_team_id: string
        }
        Returns: undefined
      }
    }
    Enums: {
      ai_generation_feature:
        | "practice_generator"
        | "practice_summary"
        | "scouting_card"
        | "drill_recommendation"
      ai_generation_status: "success" | "error"
      bats_throws: "right" | "left" | "switch"
      billable_entity_type: "team" | "league" | "player" | "organization"
      channel_type: "announcement" | "topic" | "direct"
      drill_focus_visibility: "system" | "team"
      drill_injury_severity: "hard" | "caution"
      facility_kind:
        | "cage"
        | "field"
        | "bullpen"
        | "gym"
        | "classroom"
        | "weight_room"
        | "other"
      game_location_type: "home" | "away" | "neutral"
      game_status:
        | "scheduled"
        | "in_progress"
        | "completed"
        | "cancelled"
        | "postponed"
      highlight_video_provider: "youtube" | "hudl" | "vimeo" | "other"
      import_category:
        | "rosters"
        | "player_stats"
        | "team_stats"
        | "game_scores"
      import_source_platform: "home_team"
      import_status:
        | "analyzing"
        | "previewed"
        | "committing"
        | "completed"
        | "failed"
        | "rolled_back"
      injury_flag_visibility: "system" | "team"
      league_role: "league_admin" | "league_manager"
      opponent_scouting_category:
        | "pitch_mix"
        | "pitcher_handedness"
        | "batter_profile"
        | "approach"
        | "baserunning"
        | "defense"
      opponent_scouting_source: "manual" | "auto_derived"
      player_document_visibility: "system" | "team"
      player_position:
        | "pitcher"
        | "catcher"
        | "first_base"
        | "second_base"
        | "third_base"
        | "shortstop"
        | "left_field"
        | "center_field"
        | "right_field"
        | "designated_hitter"
        | "utility"
        | "infield"
        | "outfield"
      practice_age_level:
        | "8u"
        | "10u"
        | "12u"
        | "14u"
        | "high_school_jv"
        | "high_school_varsity"
        | "college"
        | "adult"
        | "all"
      practice_attendance_status: "present" | "absent" | "late" | "excused"
      practice_block_status: "pending" | "active" | "completed" | "skipped"
      practice_block_type:
        | "warmup"
        | "individual_skill"
        | "team_defense"
        | "situational"
        | "conditioning"
        | "bullpen"
        | "scrimmage"
        | "stretch"
        | "meeting"
        | "water_break"
        | "custom"
      practice_drill_deficit_priority: "primary" | "secondary"
      practice_drill_visibility: "system" | "team"
      practice_equipment:
        | "baseballs"
        | "tees"
        | "nets"
        | "cones"
        | "bases"
        | "catchers_gear"
        | "radar_gun"
        | "pitching_machine"
        | "l_screen"
        | "weights"
        | "agility_ladder"
        | "medicine_ball"
        | "bat"
        | "helmet"
        | "none"
      practice_field_space:
        | "full_field"
        | "infield"
        | "outfield"
        | "cage_1"
        | "cage_2"
        | "bullpen_1"
        | "bullpen_2"
        | "gym"
        | "classroom"
        | "open_space"
      practice_notification_kind: "pre_practice"
      practice_run_status: "not_started" | "running" | "completed"
      practice_season_phase:
        | "preseason"
        | "in_season"
        | "playoff"
        | "offseason"
        | "any"
      practice_skill_category:
        | "hitting"
        | "pitching"
        | "fielding"
        | "baserunning"
        | "team_defense"
        | "conditioning"
        | "agility"
        | "mental"
      practice_template_kind:
        | "weekly_recurring"
        | "seasonal"
        | "quick_90"
        | "custom"
      practice_weather_mode:
        | "outdoor"
        | "indoor_gym"
        | "classroom"
        | "cancelled"
      rsvp_status: "attending" | "not_attending" | "maybe"
      subscription_status:
        | "active"
        | "trial"
        | "past_due"
        | "cancelled"
        | "expired"
      subscription_tier: "free" | "starter" | "pro" | "all_star" | "enterprise"
      team_event_type: "meeting" | "scrimmage" | "travel" | "other"
      team_role:
        | "head_coach"
        | "assistant_coach"
        | "player"
        | "parent"
        | "athletic_director"
        | "scorekeeper"
        | "staff"
      transfer_type: "initial_assignment" | "trade" | "release" | "reassignment"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      ai_generation_feature: [
        "practice_generator",
        "practice_summary",
        "scouting_card",
        "drill_recommendation",
      ],
      ai_generation_status: ["success", "error"],
      bats_throws: ["right", "left", "switch"],
      billable_entity_type: ["team", "league", "player", "organization"],
      channel_type: ["announcement", "topic", "direct"],
      drill_focus_visibility: ["system", "team"],
      drill_injury_severity: ["hard", "caution"],
      facility_kind: [
        "cage",
        "field",
        "bullpen",
        "gym",
        "classroom",
        "weight_room",
        "other",
      ],
      game_location_type: ["home", "away", "neutral"],
      game_status: [
        "scheduled",
        "in_progress",
        "completed",
        "cancelled",
        "postponed",
      ],
      highlight_video_provider: ["youtube", "hudl", "vimeo", "other"],
      import_category: ["rosters", "player_stats", "team_stats", "game_scores"],
      import_source_platform: ["home_team"],
      import_status: [
        "analyzing",
        "previewed",
        "committing",
        "completed",
        "failed",
        "rolled_back",
      ],
      injury_flag_visibility: ["system", "team"],
      league_role: ["league_admin", "league_manager"],
      opponent_scouting_category: [
        "pitch_mix",
        "pitcher_handedness",
        "batter_profile",
        "approach",
        "baserunning",
        "defense",
      ],
      opponent_scouting_source: ["manual", "auto_derived"],
      player_document_visibility: ["system", "team"],
      player_position: [
        "pitcher",
        "catcher",
        "first_base",
        "second_base",
        "third_base",
        "shortstop",
        "left_field",
        "center_field",
        "right_field",
        "designated_hitter",
        "utility",
        "infield",
        "outfield",
      ],
      practice_age_level: [
        "8u",
        "10u",
        "12u",
        "14u",
        "high_school_jv",
        "high_school_varsity",
        "college",
        "adult",
        "all",
      ],
      practice_attendance_status: ["present", "absent", "late", "excused"],
      practice_block_status: ["pending", "active", "completed", "skipped"],
      practice_block_type: [
        "warmup",
        "individual_skill",
        "team_defense",
        "situational",
        "conditioning",
        "bullpen",
        "scrimmage",
        "stretch",
        "meeting",
        "water_break",
        "custom",
      ],
      practice_drill_deficit_priority: ["primary", "secondary"],
      practice_drill_visibility: ["system", "team"],
      practice_equipment: [
        "baseballs",
        "tees",
        "nets",
        "cones",
        "bases",
        "catchers_gear",
        "radar_gun",
        "pitching_machine",
        "l_screen",
        "weights",
        "agility_ladder",
        "medicine_ball",
        "bat",
        "helmet",
        "none",
      ],
      practice_field_space: [
        "full_field",
        "infield",
        "outfield",
        "cage_1",
        "cage_2",
        "bullpen_1",
        "bullpen_2",
        "gym",
        "classroom",
        "open_space",
      ],
      practice_notification_kind: ["pre_practice"],
      practice_run_status: ["not_started", "running", "completed"],
      practice_season_phase: [
        "preseason",
        "in_season",
        "playoff",
        "offseason",
        "any",
      ],
      practice_skill_category: [
        "hitting",
        "pitching",
        "fielding",
        "baserunning",
        "team_defense",
        "conditioning",
        "agility",
        "mental",
      ],
      practice_template_kind: [
        "weekly_recurring",
        "seasonal",
        "quick_90",
        "custom",
      ],
      practice_weather_mode: [
        "outdoor",
        "indoor_gym",
        "classroom",
        "cancelled",
      ],
      rsvp_status: ["attending", "not_attending", "maybe"],
      subscription_status: [
        "active",
        "trial",
        "past_due",
        "cancelled",
        "expired",
      ],
      subscription_tier: ["free", "starter", "pro", "all_star", "enterprise"],
      team_event_type: ["meeting", "scrimmage", "travel", "other"],
      team_role: [
        "head_coach",
        "assistant_coach",
        "player",
        "parent",
        "athletic_director",
        "scorekeeper",
        "staff",
      ],
      transfer_type: ["initial_assignment", "trade", "release", "reassignment"],
    },
  },
} as const
