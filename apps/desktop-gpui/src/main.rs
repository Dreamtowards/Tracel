#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod dashboard;
mod history;
mod native;
mod smoke;
mod source;

use gpui::{prelude::*, *};
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

struct Island {
    source: source::Source,
    expanded: bool,
    glass: bool,
    _tick: Task<()>,
    transition: Option<Task<()>>,
    radius: f32,
    rendered: bool,
}

impl Island {
    fn new(path: PathBuf, cx: &mut Context<Self>) -> Self {
        let tick = cx.spawn(async move |view, cx| loop {
            cx.background_executor().timer(Duration::from_secs(1)).await;
            if view.update(cx, |_, cx| cx.notify()).is_err() {
                break;
            }
        });
        Self {
            source: source::Source::start(path),
            expanded: false,
            glass: true,
            _tick: tick,
            transition: None,
            radius: 32.0,
            rendered: false,
        }
    }

    fn toggle(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.expanded = !self.expanded;
        let start = f32::from(window.viewport_size().height);
        let target = if self.expanded { 340.0 } else { 72.0 };
        let from_radius = self.radius;
        let to_radius = if self.expanded { 24.0 } else { 32.0 };
        self.transition = Some(cx.spawn_in(window, async move |view, cx| {
            let began = Instant::now();
            loop {
                let t = (began.elapsed().as_secs_f32() / 0.22).min(1.0);
                let eased = 1.0 - (1.0 - t).powi(3);
                if view
                    .update_in(cx, |this, window, cx| {
                        this.radius = from_radius + (to_radius - from_radius) * eased;
                        window.resize(size(px(380.), px(start + (target - start) * eased)));
                        cx.notify();
                    })
                    .is_err()
                {
                    break;
                }
                if t >= 1.0 {
                    break;
                }
                cx.background_executor()
                    .timer(Duration::from_millis(16))
                    .await;
            }
        }));
        cx.notify();
    }
}

fn button(id: &'static str, label: &str) -> Stateful<Div> {
    div()
        .id(id)
        .px_3()
        .py_1()
        .rounded_full()
        .cursor_pointer()
        .bg(rgba(0xffffff12))
        .hover(|style| style.bg(rgba(0xffffff28)))
        .child(label.to_owned())
}

impl Render for Island {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.rendered = true;
        let snapshot = self.source.snapshot.lock().unwrap();
        let sample = snapshot.sample.as_ref().filter(|s| {
            source::now_ms()
                .checked_sub(s.captured_at_ms)
                .is_some_and(|age| age <= 6000)
        });
        let cpu = source::percent(sample.and_then(|s| s.cpu_percent));
        let ram = source::percent(
            sample
                .and_then(|s| s.memory_used_bytes.zip(s.memory_total_bytes))
                .filter(|(_, total)| *total > 0)
                .map(|(used, total)| used as f64 / total as f64 * 100.0),
        );
        let status = if snapshot.error.is_some() {
            "无法读取档案 · 请启动 Tauri 并启用采集"
        } else if sample.is_none() {
            "暂无近期数据 · Tauri 需保持采集"
        } else {
            "已记录数据 · 只读 · 每 2 秒刷新"
        };
        let error = snapshot.error.clone();
        drop(snapshot);
        div()
            .size_full()
            .p_2()
            .font_family("Microsoft YaHei UI")
            .text_sm()
            .text_color(rgb(0xf4f4f5))
            .child(
                div()
                    .size_full()
                    .rounded(px(self.radius))
                    .overflow_hidden()
                    .bg(if self.glass {
                        rgba(0x18181cdd)
                    } else {
                        rgba(0x18181cff)
                    })
                    .border_1()
                    .border_color(rgba(0xffffff24))
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .h(px(56.))
                            .flex_shrink_0()
                            .px_4()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(
                                div()
                                    .id("drag")
                                    .flex_1()
                                    .cursor_move()
                                    .on_mouse_down(MouseButton::Left, |_, window, _| {
                                        window.start_window_move()
                                    })
                                    .child(chrono::Local::now().format("%H:%M:%S").to_string()),
                            )
                            .child(
                                button("expand", if self.expanded { "收起" } else { "展开" })
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        this.toggle(window, cx);
                                    })),
                            )
                            .child(button("quit", "×").on_click(|_, _, cx| cx.quit())),
                    )
                    .when(self.expanded, |surface| {
                        surface.child(
                            div()
                                .px_4()
                                .pb_4()
                                .flex()
                                .flex_col()
                                .gap_3()
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(rgb(0xa1a1aa))
                                        .child("TRACEL  /  GPUI 实验版"),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .gap_4()
                                        .text_xl()
                                        .child(format!("CPU  {cpu}"))
                                        .child(format!("RAM  {ram}")),
                                )
                                .child(div().text_xs().child(status))
                                .when_some(error, |view, error| {
                                    view.child(
                                        div().text_xs().text_color(rgb(0xfbbf24)).child(error),
                                    )
                                })
                                .child(
                                    button(
                                        "glass",
                                        if self.glass {
                                            "材质：半透明"
                                        } else {
                                            "材质：实色"
                                        },
                                    )
                                    .on_click(cx.listener(
                                        |this, _, _, cx| {
                                            this.glass = !this.glass;
                                            cx.notify();
                                        },
                                    )),
                                )
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(rgb(0xa1a1aa))
                                        .child("拖动时钟移动窗口 · × 退出"),
                                ),
                        )
                    }),
            )
    }
}

fn main() {
    let fixture = std::env::args_os()
        .any(|arg| arg == "--smoke-fixture")
        .then(smoke::Fixture::new);
    let path = fixture
        .as_ref()
        .map(|f| f.0.clone())
        .or_else(|| {
            std::env::args_os()
                .skip(1)
                .find(|arg| arg != "--smoke-test" && arg != "--island" && arg != "--smoke-fixture")
                .map(PathBuf::from)
        })
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
                .join("com.tracel.activity")
                .join("activity.sqlite3")
        });
    let smoke = std::env::args_os().any(|arg| arg == "--smoke-test");
    let island = std::env::args_os().any(|arg| arg == "--island");
    Application::new().run(move |cx: &mut App| {
        if island {
            open_island(path, cx, smoke);
        } else {
            dashboard::open(path, cx, smoke);
        }
    });
}

fn open_island(path: PathBuf, cx: &mut App, smoke: bool) {
    let bounds = Bounds::centered(None, size(px(380.), px(72.)), cx);
    let handle = cx
        .open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: None,
                kind: WindowKind::PopUp,
                focus: false,
                is_resizable: false,
                is_minimizable: false,
                window_background: WindowBackgroundAppearance::Transparent,
                app_id: Some("com.tracel.gpui-experiment".into()),
                ..Default::default()
            },
            move |window, cx| {
                window.set_window_title("Tracel GPUI · 实验版");
                native::shape(window, 32.0, cx);
                cx.new(|cx| {
                    cx.observe_window_bounds(window, |this: &mut Island, window, cx| {
                        native::shape(window, this.radius, cx);
                    })
                    .detach();
                    Island::new(path, cx)
                })
            },
        )
        .expect("Open GPUI island");
    if smoke {
        cx.spawn(async move |cx| {
                for _ in 0..4 {
                    cx.background_executor()
                        .timer(Duration::from_millis(600))
                        .await;
                    handle
                        .update(cx, |this, window, cx| this.toggle(window, cx))
                        .expect("Smoke window update");
                }
                cx.background_executor()
                    .timer(Duration::from_millis(600))
                    .await;
                handle.update(cx, |this, window, _| {
                    assert!(this.rendered, "Window must render before smoke success");
                    assert!(!this.expanded);
                    assert!((f32::from(window.viewport_size().height) - 72.0).abs() < 2.0,
                        "Collapse animation must reach the native target size");
                    eprintln!("GPUI smoke passed: rendered, expanded/collapsed twice, native size restored");
                }).expect("Smoke final window state");
                cx.update(|cx| cx.quit()).expect("Smoke shutdown");
            })
            .detach();
    }
}
