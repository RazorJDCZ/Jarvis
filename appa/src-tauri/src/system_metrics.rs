use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use sysinfo::{Components, Disks, Networks, System};

#[derive(Debug, Serialize)]
pub struct ProcessMetric {
    pub pid: String,
    pub name: String,
    pub cpu_usage: f32,
    pub memory: u64,
}

#[derive(Debug, Serialize)]
pub struct BatteryMetric {
    pub percent: f32,
    pub state: String,
}

#[derive(Debug, Serialize)]
pub struct SystemMetrics {
    pub cpu_usage: f32,
    pub ram_used: u64,
    pub ram_total: u64,
    pub disk_used: u64,
    pub disk_total: u64,
    pub network_received: u64,
    pub network_transmitted: u64,
    pub temperature: Option<f32>,
    pub battery: Option<BatteryMetric>,
    pub processes: Vec<ProcessMetric>,
    pub host_name: String,
    pub os_name: String,
    pub cpu_name: String,
    pub cpu_cores: usize,
    pub uptime_seconds: u64,
    pub process_count: usize,
    pub disk_count: usize,
}

struct MetricsSampler {
    system: System,
    disks: Disks,
    networks: Networks,
    components: Components,
    sampled: bool,
}

impl MetricsSampler {
    fn new() -> Self {
        Self {
            system: System::new_all(),
            disks: Disks::new_with_refreshed_list(),
            networks: Networks::new_with_refreshed_list(),
            components: Components::new_with_refreshed_list(),
            sampled: false,
        }
    }

    fn refresh(&mut self) {
        if self.sampled {
            self.system.refresh_cpu();
            self.system.refresh_memory();
            self.system.refresh_processes();
            self.disks.refresh();
            self.networks.refresh();
            self.components.refresh();
        } else {
            self.sampled = true;
        }
    }

    fn snapshot(&mut self) -> SystemMetrics {
        self.refresh();

        let disk_count = self.disks.len();
        let disk_total = self
            .disks
            .iter()
            .map(|disk| disk.total_space())
            .sum::<u64>();
        let disk_available = self
            .disks
            .iter()
            .map(|disk| disk.available_space())
            .sum::<u64>();
        let disk_used = disk_total.saturating_sub(disk_available);

        let network_received = self
            .networks
            .values()
            .map(|data| data.total_received())
            .sum::<u64>();
        let network_transmitted = self
            .networks
            .values()
            .map(|data| data.total_transmitted())
            .sum::<u64>();

        let temperatures = self
            .components
            .iter()
            .map(|component| component.temperature())
            .filter(|temperature| temperature.is_finite())
            .collect::<Vec<f32>>();
        let temperature = if temperatures.is_empty() {
            None
        } else {
            Some(temperatures.iter().sum::<f32>() / temperatures.len() as f32)
        };

        let process_count = self.system.processes().len();
        let mut processes = self
            .system
            .processes()
            .iter()
            .map(|(pid, process)| ProcessMetric {
                pid: pid.to_string(),
                name: process.name().to_string(),
                cpu_usage: process.cpu_usage(),
                memory: process.memory(),
            })
            .collect::<Vec<ProcessMetric>>();
        processes.sort_by(|a, b| {
            b.cpu_usage
                .partial_cmp(&a.cpu_usage)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        processes.truncate(8);

        let cpu_name = self
            .system
            .cpus()
            .first()
            .map(|cpu| cpu.brand().trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "Procesador no identificado".to_string());

        SystemMetrics {
            cpu_usage: self.system.global_cpu_info().cpu_usage(),
            ram_used: self.system.used_memory(),
            ram_total: self.system.total_memory(),
            disk_used,
            disk_total,
            network_received,
            network_transmitted,
            temperature,
            battery: None,
            processes,
            host_name: System::host_name().unwrap_or_else(|| "Equipo local".to_string()),
            os_name: System::long_os_version().unwrap_or_else(|| "Windows".to_string()),
            cpu_name,
            cpu_cores: self.system.cpus().len(),
            uptime_seconds: System::uptime(),
            process_count,
            disk_count,
        }
    }
}

static METRICS_SAMPLER: OnceLock<Mutex<MetricsSampler>> = OnceLock::new();

#[tauri::command]
pub fn get_system_metrics() -> Result<SystemMetrics, String> {
    METRICS_SAMPLER
        .get_or_init(|| Mutex::new(MetricsSampler::new()))
        .lock()
        .map_err(|_| "No se pudo acceder al muestreador de métricas.".to_string())
        .map(|mut sampler| sampler.snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_metrics_include_machine_context() {
        let metrics = get_system_metrics().expect("local system metrics");
        assert!(!metrics.host_name.trim().is_empty());
        assert!(!metrics.os_name.trim().is_empty());
        assert!(!metrics.cpu_name.trim().is_empty());
        assert!(metrics.cpu_cores > 0);
        assert!(metrics.ram_total > 0);
        assert!(metrics.process_count > 0);
        assert!(metrics.processes.len() <= 8);
        assert!(metrics.disk_used <= metrics.disk_total);
    }
}
