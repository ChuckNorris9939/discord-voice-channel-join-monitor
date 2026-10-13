// Shapes of the backend responses (see the /api routes in main.py).

export interface Session {
  username: string;
  /** null when no proxy header was sent (direct/local access) */
  groups: string[] | null;
  can_join_logs: boolean;
  can_settings: boolean;
  can_bot_control: boolean;
  can_recordings: boolean;
  bot_version: string;
  pycord_version: string;
  testing_mode: boolean;
}

export interface GarminHealth {
  autojoin: boolean;
  recording: boolean;
  duration: string;
  buffer: string;
  errors: string;
  processing: string;
  stt_output?: boolean;
}

export interface DirStats {
  exists: boolean;
  file_count: number;
  total_size_mb: number;
}

export interface StatusData {
  voice_events: number;
  recordings: number;
  online_users: number;
  garmin_health: GarminHealth;
  cleanup_stats: {
    aligned_recordings: DirStats;
    garmin_output: DirStats;
  };
}

export interface Overview {
  status: StatusData;
  uptime: string;
  bot_ready: boolean;
  latency_ms: number | null;
}

/** [user_id, username, display_name_global, display_name_server,
 *  channel_id, channel_name, event_type, timestamp] - all strings, because
 *  Discord IDs exceed JavaScript's safe integer range. */
export type LogRow = [string, string, string, string, string, string, string, string];

export interface LogsResponse {
  logs: LogRow[];
  total_rows: number;
  truncated: boolean;
  max_rows: number;
}

export interface Recording {
  filename: string;
  size_mb: number;
  modified: string;
  modified_timestamp: number;
  recording_type: "mixed" | "individual";
  user_info: string;
  username: string | null;
}

export interface RecordingGroup {
  base_filename: string;
  modified_timestamp: number;
  recordings: Recording[];
}

export interface SettingsResponse {
  /** Keyed by the lowercase form field name; post back as-is. */
  values: Record<string, string>;
  token_display: string;
  detected_groups: string[] | null;
  detected_user: string;
  vosk_models: string[];
  message?: string;
}

/** voice_stats.collect_statistics() - see voice_stats.py for the full shape. */
export interface Statistics {
  has_data: boolean;
  timezone: string;
  generated_at: string;
  period: {
    key: string;
    label: string;
    start: string;
    end: string;
    options: { key: string; label: string }[];
    custom_from: string;
    custom_to: string;
  };
  kpis: Record<string, string | number>;
  [section: string]: unknown;
}
