use super::Status;
use crate::telemetry::now_ms;
use std::{
    collections::{HashMap, VecDeque},
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tracel_quota::{Snapshot, Store, PERIOD_MS};

const MAX_RUNNING: usize = 2;
const MAX_RETRY_MS: u64 = 30 * 60_000;

pub(super) enum Action {
    Check(String, mpsc::Sender<()>),
    Enable(String, bool, mpsc::Sender<Result<(), String>>),
    Finished(String, Snapshot),
    Stop,
}

pub(super) fn start(
    store: Result<Store, String>,
    status: Arc<Mutex<Status>>,
    cancelled: Arc<AtomicBool>,
    probe: impl Fn(&str, Arc<AtomicBool>) -> Snapshot + Send + Sync + 'static,
    actions: mpsc::Sender<Action>,
    receive: mpsc::Receiver<Action>,
) -> std::io::Result<JoinHandle<()>> {
    let now = Instant::now();
    let scheduled = status
        .lock()
        .unwrap()
        .enabled
        .iter()
        .map(|id| (id.clone(), now))
        .collect();
    let worker = Worker {
        store,
        status,
        cancelled,
        probe: Arc::new(probe),
        actions,
        scheduled,
        failures: HashMap::new(),
        manual: VecDeque::new(),
        running: HashMap::new(),
    };
    thread::Builder::new()
        .name("tracel-quota".into())
        .spawn(move || worker.run(receive))
}

struct Worker<F> {
    store: Result<Store, String>,
    status: Arc<Mutex<Status>>,
    cancelled: Arc<AtomicBool>,
    probe: Arc<F>,
    actions: mpsc::Sender<Action>,
    scheduled: HashMap<String, Instant>,
    failures: HashMap<String, u32>,
    manual: VecDeque<String>,
    running: HashMap<String, JoinHandle<()>>,
}

impl<F> Worker<F>
where
    F: Fn(&str, Arc<AtomicBool>) -> Snapshot + Send + Sync + 'static,
{
    fn run(mut self, receive: mpsc::Receiver<Action>) {
        while !self.cancelled.load(Ordering::Relaxed) {
            // Apply queued settings and completions before starting more work.
            match receive.try_recv() {
                Ok(action) => {
                    if !self.handle(action) {
                        break;
                    }
                    continue;
                }
                Err(mpsc::TryRecvError::Disconnected) => break,
                Err(mpsc::TryRecvError::Empty) => {}
            }
            if self.running.len() < MAX_RUNNING {
                let now = Instant::now();
                let next = self.manual.pop_front().or_else(|| {
                    self.next_automatic()
                        .filter(|(_, due)| *due <= now)
                        .map(|(id, _)| id)
                });
                if let Some(provider) = next {
                    self.launch(provider);
                    continue;
                }
                if let Some((_, due)) = self.next_automatic() {
                    match receive.recv_timeout(due.saturating_duration_since(now)) {
                        Ok(action) => {
                            if !self.handle(action) {
                                break;
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                    continue;
                }
            }
            match receive.recv() {
                Ok(action) => {
                    if !self.handle(action) {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        self.cancelled.store(true, Ordering::Relaxed);
        for (_, thread) in self.running.drain() {
            let _ = thread.join();
        }
        let mut status = self.status.lock().unwrap();
        status.busy.clear();
        status.queued.clear();
        status.next_check_at.clear();
    }

    fn next_automatic(&self) -> Option<(String, Instant)> {
        self.scheduled
            .iter()
            .filter(|(id, _)| !self.running.contains_key(id.as_str()))
            .min_by_key(|(id, due)| (**due, id.as_str()))
            .map(|(id, due)| (id.clone(), *due))
    }

    fn handle(&mut self, action: Action) -> bool {
        if self.cancelled.load(Ordering::Relaxed) {
            return false;
        }
        match action {
            Action::Check(provider, reply) => {
                let mut status = self.status.lock().unwrap();
                if !status.busy.contains(&provider) {
                    status.busy.push(provider.clone());
                    status.queued.push(provider.clone());
                    self.manual.push_back(provider);
                }
                let _ = reply.send(());
            }
            Action::Enable(provider, enabled, reply) => {
                let _ = reply.send(self.set_enabled(provider, enabled));
            }
            Action::Finished(provider, snapshot) => {
                if let Some(thread) = self.running.remove(&provider) {
                    let _ = thread.join();
                    self.complete(provider, snapshot);
                }
            }
            Action::Stop => return false,
        }
        true
    }

    fn set_enabled(&mut self, provider: String, enabled: bool) -> Result<(), String> {
        if self.status.lock().unwrap().enabled.contains(&provider) == enabled {
            return Ok(());
        }
        self.store
            .as_ref()
            .map_err(Clone::clone)?
            .set_enabled(&provider, enabled)?;
        let mut status = self.status.lock().unwrap();
        status.next_check_at.remove(&provider);
        self.scheduled.remove(&provider);
        self.failures.remove(&provider);
        if enabled {
            if !self.running.contains_key(&provider) {
                self.scheduled.insert(provider.clone(), Instant::now());
            }
            status.enabled.push(provider);
        } else {
            status.enabled.retain(|id| id != &provider);
        }
        status.revision += 1;
        Ok(())
    }

    fn launch(&mut self, provider: String) {
        self.scheduled.remove(&provider);
        {
            let mut status = self.status.lock().unwrap();
            status.queued.retain(|id| id != &provider);
            status.next_check_at.remove(&provider);
            if !status.busy.contains(&provider) {
                status.busy.push(provider.clone());
            }
        }
        let id = provider.clone();
        let probe = self.probe.clone();
        let cancelled = self.cancelled.clone();
        let actions = self.actions.clone();
        match thread::Builder::new()
            .name(format!("tracel-quota-{provider}"))
            .spawn(move || {
                let snapshot = catch_unwind(AssertUnwindSafe(|| probe(&id, cancelled)))
                    .unwrap_or_else(|_| job_error(&id, "collector_failed", "额度查询异常退出"));
                let _ = actions.send(Action::Finished(id, snapshot));
            }) {
            Ok(thread) => {
                self.running.insert(provider, thread);
            }
            Err(_) => self.complete(
                provider.clone(),
                job_error(&provider, "collector_unavailable", "无法启动额度查询"),
            ),
        }
    }

    fn complete(&mut self, provider: String, snapshot: Snapshot) {
        let succeeded = snapshot.reading.is_some();
        let stored = self
            .store
            .as_ref()
            .map_err(Clone::clone)
            .and_then(|db| db.append(&snapshot));
        let mut status = self.status.lock().unwrap();
        match stored {
            Ok(id) => {
                status.history_cursor = id;
                status.first_observation_at = Some(
                    status
                        .first_observation_at
                        .map_or(snapshot.at, |first| first.min(snapshot.at)),
                );
                status.storage_error = None;
            }
            Err(error) => status.storage_error = Some(error),
        }
        status.busy.retain(|id| id != &provider);
        status.record_attempt(snapshot);
        status.revision += 1;
        if status.enabled.contains(&provider) {
            let failures = self.failures.entry(provider.clone()).or_default();
            *failures = if succeeded {
                0
            } else {
                failures.saturating_add(1)
            };
            let delay = retry_delay_ms(*failures);
            self.scheduled.insert(
                provider.clone(),
                Instant::now() + Duration::from_millis(delay),
            );
            status
                .next_check_at
                .insert(provider, now_ms().saturating_add(delay));
        }
    }
}

fn job_error(provider: &str, code: &str, message: &str) -> Snapshot {
    Snapshot {
        provider: provider.into(),
        at: now_ms(),
        duration_ms: 0,
        executable: None,
        reading: None,
        error_code: Some(code.into()),
        error: Some(message.into()),
    }
}

fn retry_delay_ms(failures: u32) -> u64 {
    (PERIOD_MS * (1 << failures.saturating_sub(1).min(3))).min(MAX_RETRY_MS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_keep_the_first_interval_then_back_off_to_thirty_minutes() {
        let minutes: Vec<_> = (0..=6)
            .map(|failures| retry_delay_ms(failures) / 60_000)
            .collect();
        assert_eq!(minutes, [5, 5, 10, 20, 30, 30, 30]);
    }
}
