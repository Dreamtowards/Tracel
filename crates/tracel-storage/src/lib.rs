//! Local SQLite persistence and bounded system-observation queries.
mod compact;
mod history;
mod intervals;
mod rollups;
pub mod timeline_query;
pub use history::{
    overview as history_overview, preview as history_cpu_preview,
    preview_cached as history_cpu_preview_cached, HistoryCpuPreview, HistoryDay, HistoryOverview,
};
pub use timeline_query::{
    timeline_analysis, timeline_view, TimelineAnalysisRequest, TimelineAnalysisResponse,
    TimelineApp, TimelineAppAnalysis, TimelineContextSpan, TimelineForegroundBar,
    TimelineGpuTrack, TimelineMediaAnalysis, TimelineMediaBar, TimelineMetricBucket,
    TimelineMetricExtrema, TimelineMetricMaxima, TimelineMetricStats, TimelinePresenceBar,
    TimelineSpan, TimelineViewRequest, TimelineViewResponse,
};
mod sqlite;
#[cfg(test)]
mod lod_tests;
pub use intervals::{Interval, StateIntervals};
pub use sqlite::{ArchivePage, SqliteStore, StoredObservation};
use tracel_core::{MetricSample, TimeRange};

pub struct Migration {
    pub version: u32,
    pub sql: &'static str,
}

pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        sql: include_str!("../migrations/0001_system_samples.sql"),
    },
    Migration {
        version: 2,
        sql: include_str!("../migrations/0002_observations.sql"),
    },
    Migration {
        version: 3,
        sql: include_str!("../migrations/0003_activity.sql"),
    },
    Migration {
        version: 4,
        sql: include_str!("../migrations/0004_intervals.sql"),
    },
    Migration {
        version: 5,
        sql: include_str!("../migrations/0005_hardware.sql"),
    },
    Migration {
        version: 6,
        sql: include_str!("../migrations/0006_audio_input.sql"),
    },
    Migration {
        version: 7,
        sql: include_str!("../migrations/0007_compact_metrics.sql"),
    },
    Migration {
        version: 8,
        sql: include_str!("../migrations/0008_error_sets.sql"),
    },
    Migration {
        version: 9,
        sql: include_str!("../migrations/0009_cpu_overview.sql"),
    },
    Migration {
        version: 10,
        sql: include_str!("../migrations/0010_history_tiles.sql"),
    },
    Migration {
        version: 11,
        sql: include_str!("../migrations/0011_lod_rollups.sql"),
    },
];

/// Implementations must apply migrations and commit batches atomically.
/// Range reads return overlapping observations, including missing samples.
pub trait MetricStore {
    type Error;
    fn write_batch(&mut self, samples: &[MetricSample]) -> Result<(), Self::Error>;
    fn read_range(&self, range: TimeRange) -> Result<Vec<MetricSample>, Self::Error>;
}
