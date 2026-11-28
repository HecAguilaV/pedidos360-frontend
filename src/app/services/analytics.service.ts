import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface RecomendacionItem {
  itemId: string;
  itemName: string;
  category: string;
  score: number;
  interactions: number;
}

export interface TopProductMetric {
  itemId: string;
  itemName: string;
  category: string;
  interactions: number;
  score: number;
}

export interface FraudAlertEvent {
  alertId: string;
  entityKey: string;
  clientId: string;
  cardMasked: string;
  attemptCount: number;
  windowSeconds: number;
  blockedMinutes: number;
  reason: string;
  timestamp: number;
}

export interface StreamTelemetryEvent {
  topic: string;
  partition: number;
  offset: number;
  key: string;
  action: string;
  itemId: string;
  timestamp: number;
}

export interface AnalyticsMetricsSnapshot {
  totalEvents: number;
  totalViews: number;
  totalCartAdds: number;
  totalPurchases: number;
  totalFraudAlerts: number;
  dynamoDbConnected: boolean;
  topProducts: TopProductMetric[];
  recentFraudAlerts: FraudAlertEvent[];
  recentEvents: StreamTelemetryEvent[];
  timestamp: number;
}

export interface KafkaTopicSummary {
  name: string;
  partitions: number;
  replicationFactor: number;
  retentionMs?: string;
  cleanupPolicy?: string;
}

export interface KafkaPartitionLagSummary {
  topic: string;
  partition: number;
  currentOffset: number;
  logEndOffset: number;
  lag: number;
}

export interface KafkaConsumerGroupSummary {
  groupId: string;
  state: string;
  members: number;
  totalLag: number;
  coordinator?: string;
  partitions?: KafkaPartitionLagSummary[];
}

export interface KafkaDltRecord {
  topic: string;
  partition: number;
  offset: number;
  timestamp: number;
  key: string | null;
  payload: string;
  headers: Record<string, string>;
}

@Injectable({
  providedIn: 'root'
})
export class AnalyticsService {
  private readonly analyticsUrl = environment.analyticsApiUrl;
  private readonly kafkaAdminUrl = environment.kafkaAdminApiUrl;
  private readonly wsUrl = environment.analyticsWsUrl;

  readonly liveSnapshot = signal<AnalyticsMetricsSnapshot | null>(null);
  readonly wsConnected = signal<boolean>(false);

  private socket: WebSocket | null = null;
  private activeSubscribers = 0;

  constructor(private http: HttpClient) {}

  getRecomendaciones(userId = 'global'): Observable<RecomendacionItem[]> {
    return this.http.get<RecomendacionItem[]>(
      `${this.analyticsUrl}/recomendaciones?userId=${encodeURIComponent(userId)}`
    );
  }

  getMetrics(): Observable<AnalyticsMetricsSnapshot> {
    return this.http.get<AnalyticsMetricsSnapshot>(`${this.analyticsUrl}/metrics`);
  }

  runLoadTest(count = 100): Observable<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>(`${this.analyticsUrl}/load-test?count=${count}`, {});
  }

  listTopics(): Observable<KafkaTopicSummary[]> {
    return this.http.get<KafkaTopicSummary[]>(`${this.kafkaAdminUrl}/topics`);
  }

  createTopic(payload: {
    name: string;
    partitions: number;
    replicationFactor: number;
    retentionMs?: string;
  }): Observable<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>(`${this.kafkaAdminUrl}/topics`, payload);
  }

  updateTopic(
    name: string,
    payload: { partitions?: number; retentionMs?: string; cleanupPolicy?: string }
  ): Observable<Record<string, unknown>> {
    return this.http.put<Record<string, unknown>>(
      `${this.kafkaAdminUrl}/topics/${encodeURIComponent(name)}`,
      payload
    );
  }

  deleteTopic(name: string): Observable<Record<string, unknown>> {
    return this.http.delete<Record<string, unknown>>(
      `${this.kafkaAdminUrl}/topics/${encodeURIComponent(name)}`
    );
  }

  listConsumerGroups(): Observable<KafkaConsumerGroupSummary[]> {
    return this.http.get<KafkaConsumerGroupSummary[]>(`${this.kafkaAdminUrl}/consumer-groups`);
  }

  inspectDlt(topic: string, limit = 20): Observable<KafkaDltRecord[]> {
    return this.http.get<KafkaDltRecord[]>(
      `${this.kafkaAdminUrl}/dlt/${encodeURIComponent(topic)}?limit=${limit}`
    );
  }

  reprocessDlt(topic: string, limit = 20): Observable<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>(
      `${this.kafkaAdminUrl}/dlt/${encodeURIComponent(topic)}/reprocess?limit=${limit}`,
      {}
    );
  }

  connectWebSocket(): void {
    this.activeSubscribers++;
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (typeof WebSocket === 'undefined') {
      return;
    }
    // AWS API Gateway HTTP API (*.execute-api.*) does not proxy WebSockets; avoid noisy failed wss:// handshakes
    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      window.location.hostname.includes('.execute-api.')
    ) {
      this.wsConnected.set(false);
      return;
    }
    try {
      this.socket = new WebSocket(this.wsUrl);
      this.socket.onopen = () => {
        this.wsConnected.set(true);
      };
      this.socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as AnalyticsMetricsSnapshot;
          if (parsed && typeof parsed.totalEvents === 'number') {
            this.liveSnapshot.set(parsed);
          }
        } catch {
          // ignore malformed frames
        }
      };
      this.socket.onclose = () => {
        this.wsConnected.set(false);
        this.socket = null;
      };
      this.socket.onerror = () => {
        this.wsConnected.set(false);
      };
    } catch {
      this.wsConnected.set(false);
    }
  }

  disconnectWebSocket(): void {
    this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
    if (this.activeSubscribers === 0 && this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
      this.wsConnected.set(false);
    }
  }
}
