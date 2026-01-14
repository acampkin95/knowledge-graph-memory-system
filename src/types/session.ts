export enum LogLevel {
  DEBUG = 'debug',
  INFO = 'info',
  WARN = 'warn',
  ERROR = 'error'
}

export interface LogEntry {
  ts: string;
  agent_id: string;
  session_id: string;
  type: 'thought' | 'action' | 'observation' | 'tool_call' | 'tool_result' | 'error';
  content: unknown;
  tokens?: {
    in: number;
    out: number;
  };
  model?: string;
  latency_ms?: number;
  parent_id?: string;
}

export interface Logger {
  append(entry: LogEntry): Promise<void>;
  query(filters: QueryFilters): Promise<LogEntry[]>;
  stats(timeRange: TimeRange): Promise<LogStats>;
}

export interface QueryFilters {
  startDate?: Date;
  endDate?: Date;
  agentId?: string;
  sessionId?: string;
  type?: LogEntry['type'];
  limit?: number;
}

export interface TimeRange {
  start: Date;
  end: Date;
}

export interface LogStats {
  totalEntries: number;
  byAgent: Record<string, number>;
  byType: Record<LogEntry['type'], number>;
  totalTokens: number;
  avgLatency: number;
}
