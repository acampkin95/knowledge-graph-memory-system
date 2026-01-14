import { promises as fs } from 'fs';
import { existsSync } from 'fs';
import { join, dirname } from 'path';
import type { LogEntry, Logger, QueryFilters, TimeRange, LogStats } from '../types/session.js';

export interface SessionLoggerConfig {
  basePath: string;
  projectId: string;
  rotationSchedule?: 'daily' | 'weekly' | 'monthly';
  retentionDays?: number;
}

export class SessionLogger implements Logger {
  private config: SessionLoggerConfig;
  private currentPath: string | null = null;
  private currentDate: string | null = null;
  private writeQueue: LogEntry[] = [];
  private flushInterval: NodeJS.Timeout | null = null;

  constructor(config: SessionLoggerConfig) {
    this.config = {
      rotationSchedule: 'daily',
      retentionDays: 30,
      ...config,
    };
    
    this.startFlushInterval();
  }

  private startFlushInterval(): void {
    this.flushInterval = setInterval(() => {
      this.flush().catch(console.error);
    }, 1000);
  }

  private async ensureDirectory(path: string): Promise<void> {
    const dir = dirname(path);
    if (!existsSync(dir)) {
      await fs.mkdir(dir, { recursive: true });
    }
  }

  private getLogPath(date: string): string {
    return join(
      this.config.basePath,
      'sessions',
      this.config.projectId,
      `${date}.jsonl`
    );
  }

  private getCurrentDate(): string {
    const now = new Date();
    const schedule = this.config.rotationSchedule || 'daily';
    
    switch (schedule) {
      case 'daily':
        return now.toISOString().split('T')[0]!;
      case 'weekly': {
        const weekNum = Math.floor(now.getTime() / (7 * 24 * 60 * 60 * 1000));
        return `${now.getFullYear()}-W${weekNum}`;
      }
      case 'monthly':
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
  }

  private async checkRotation(): Promise<void> {
    const currentDate = this.getCurrentDate();
    
    if (currentDate !== this.currentDate) {
      await this.flush();
      this.currentDate = currentDate;
      this.currentPath = this.getLogPath(currentDate);
      await this.ensureDirectory(this.currentPath);
    }
  }

  async append(entry: LogEntry): Promise<void> {
    await this.checkRotation();
    this.writeQueue.push(entry);
    
    if (this.writeQueue.length >= 10) {
      await this.flush();
    }
  }

  private async flush(): Promise<void> {
    if (this.writeQueue.length === 0 || !this.currentPath) {
      return;
    }

    const entries = this.writeQueue.splice(0);
    const lines = entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';

    try {
      await fs.appendFile(this.currentPath, lines, 'utf-8');
    } catch (error) {
      console.error('[SessionLogger] Failed to write logs:', error);
      this.writeQueue.unshift(...entries);
    }
  }

  async query(filters: QueryFilters): Promise<LogEntry[]> {
    const results: LogEntry[] = [];
    const { startDate, endDate, agentId, sessionId, type, limit } = filters;

    const logFiles = await this.getLogFiles(startDate, endDate);

    for (const filePath of logFiles) {
      const content = await fs.readFile(filePath, 'utf-8');
      const lines = content.split('\n').filter((line) => line.trim());

      for (const line of lines) {
        try {
          const entry: LogEntry = JSON.parse(line);

          if (agentId && entry.agent_id !== agentId) continue;
          if (sessionId && entry.session_id !== sessionId) continue;
          if (type && entry.type !== type) continue;

          results.push(entry);

          if (limit && results.length >= limit) {
            return results;
          }
        } catch (error) {
          console.error('[SessionLogger] Failed to parse log line:', error);
        }
      }
    }

    return results;
  }

  async stats(timeRange: TimeRange): Promise<LogStats> {
    const entries = await this.query({
      startDate: timeRange.start,
      endDate: timeRange.end,
    });

    const byAgent: Record<string, number> = {};
    const byType: Record<LogEntry['type'], number> = {} as any;
    let totalTokens = 0;
    let totalLatency = 0;
    let latencyCount = 0;

    for (const entry of entries) {
      byAgent[entry.agent_id] = (byAgent[entry.agent_id] || 0) + 1;
      byType[entry.type] = (byType[entry.type] || 0) + 1;

      if (entry.tokens) {
        totalTokens += entry.tokens.in + entry.tokens.out;
      }

      if (entry.latency_ms !== undefined) {
        totalLatency += entry.latency_ms;
        latencyCount++;
      }
    }

    return {
      totalEntries: entries.length,
      byAgent,
      byType,
      totalTokens,
      avgLatency: latencyCount > 0 ? totalLatency / latencyCount : 0,
    };
  }

  private async getLogFiles(startDate?: Date, endDate?: Date): Promise<string[]> {
    const sessionDir = join(this.config.basePath, 'sessions', this.config.projectId);

    if (!existsSync(sessionDir)) {
      return [];
    }

    const files = await fs.readdir(sessionDir);
    const logFiles: string[] = [];

    for (const file of files) {
      if (!file.endsWith('.jsonl')) continue;

      const filePath = join(sessionDir, file);
      const fileDate = this.parseDateFromFilename(file);

      if (!fileDate) continue;

      if (startDate && fileDate < startDate) continue;
      if (endDate && fileDate > endDate) continue;

      logFiles.push(filePath);
    }

    return logFiles.sort();
  }

  private parseDateFromFilename(filename: string): Date | null {
    const match = filename.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match && match[1]) {
      return new Date(match[1]);
    }
    return null;
  }

  async cleanup(): Promise<void> {
    if (this.flushInterval) {
      clearInterval(this.flushInterval);
      this.flushInterval = null;
    }
    await this.flush();
  }

  async enforceRetention(): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - (this.config.retentionDays || 30));

    const sessionDir = join(this.config.basePath, 'sessions', this.config.projectId);

    if (!existsSync(sessionDir)) {
      return 0;
    }

    const files = await fs.readdir(sessionDir);
    let deletedCount = 0;

    for (const file of files) {
      if (!file.endsWith('.jsonl')) continue;

      const fileDate = this.parseDateFromFilename(file);
      if (fileDate && fileDate < cutoffDate) {
        const filePath = join(sessionDir, file);
        await fs.unlink(filePath);
        deletedCount++;
      }
    }

    return deletedCount;
  }
}
