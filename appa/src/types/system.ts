export interface ProcessMetric {
  pid: string;
  name: string;
  cpu_usage: number;
  memory: number;
}

export interface SystemMetrics {
  cpu_usage: number;
  ram_used: number;
  ram_total: number;
  disk_used: number;
  disk_total: number;
  network_received: number;
  network_transmitted: number;
  temperature?: number | null;
  battery?: {
    percent: number;
    state: string;
  } | null;
  processes: ProcessMetric[];
  host_name: string;
  os_name: string;
  cpu_name: string;
  cpu_cores: number;
  uptime_seconds: number;
  process_count: number;
  disk_count: number;
}

export interface MetricPoint {
  time: string;
  cpu: number;
  ram: number;
  disk: number;
  temp?: number | null;
}
