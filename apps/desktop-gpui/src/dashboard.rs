use crate::{
    history::{History, HistorySource, Range},
    source::now_ms,
};
use gpui::{prelude::*, *};
use std::{
    cell::Cell,
    path::PathBuf,
    rc::Rc,
    sync::Arc,
    time::{Duration, Instant},
};

pub struct Dashboard {
    source: HistorySource,
    path: PathBuf,
    range: Range,
    data: Option<Arc<History>>,
    loading: bool,
    error: Option<String>,
    live: bool,
    hover: Option<(usize, u64)>,
    selection: Option<(u64, u64)>,
    bounds: Rc<Cell<Bounds<Pixels>>>,
    focus: FocusHandle,
    rendered: bool,
    _tick: Task<()>,
}
fn time(at: u64, format: &str) -> String {
    chrono::DateTime::from_timestamp_millis(at as i64)
        .map(|v| v.with_timezone(&chrono::Local).format(format).to_string())
        .unwrap_or_default()
}
impl Dashboard {
    fn new(path: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let range = Range::ending(now_ms(), 3_600_000);
        let source = HistorySource::new(path.clone());
        source.request(range);
        let tick = cx.spawn(async move |view, cx| {
            let mut refreshed = Instant::now();
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(100))
                    .await;
                if view
                    .update(cx, |this, cx| {
                        if let Some(result) = this.source.take() {
                            this.loading = false;
                            match result {
                                Ok(data) => {
                                    this.range = data.range;
                                    this.data = Some(data);
                                    this.error = None;
                                }
                                Err(e) => {
                                    this.error = Some(e);
                                    this.data = None;
                                }
                            }
                            cx.notify();
                        }
                        if this.live
                            && !this.loading
                            && refreshed.elapsed() >= Duration::from_secs(2)
                        {
                            refreshed = Instant::now();
                            this.request(Range::ending(now_ms(), this.range.duration()), cx);
                        }
                    })
                    .is_err()
                {
                    break;
                }
            }
        });
        let focus = cx.focus_handle();
        focus.focus(window);
        Self {
            source,
            path,
            range,
            data: None,
            loading: true,
            error: None,
            live: true,
            hover: None,
            selection: None,
            bounds: Rc::new(Cell::new(Bounds::default())),
            focus,
            rendered: false,
            _tick: tick,
        }
    }
    fn request(&mut self, range: Range, cx: &mut Context<Self>) {
        self.range = range;
        self.loading = true;
        self.hover = None;
        self.selection = None;
        self.error = None;
        // Do not draw the old query under a new time axis.
        if self.data.as_ref().is_some_and(|d| d.range != range) {
            self.data = None;
        }
        self.source.request(range);
        cx.notify();
    }
    fn zoom(&mut self, factor: f64, anchor: f64, cx: &mut Context<Self>) {
        self.live = false;
        self.request(self.range.zoom(factor, anchor, now_ms()), cx);
    }
    fn pan(&mut self, fraction: f64, cx: &mut Context<Self>) {
        self.live = false;
        self.request(self.range.pan(fraction, now_ms()), cx);
    }
    fn pointer_time(&self, x: Pixels) -> u64 {
        let b = self.bounds.get();
        let fraction =
            (f32::from(x - b.origin.x) / f32::from(b.size.width).max(1.0)).clamp(0.0, 1.0);
        self.range.start + (self.range.duration() as f64 * fraction as f64) as u64
    }
    fn lane(&self, index: usize, data: Arc<History>, cx: &mut Context<Self>) -> impl IntoElement {
        let lane = &data.lanes[index];
        let label = lane.name.clone();
        let range = self.range;
        let bounds = self.bounds.clone();
        let hover = self.hover.map(|(_, at)| at);
        let selection = self.selection;
        let color = lane.color;
        let numeric = lane.numeric;
        div()
            .h(px(if numeric { 100. } else { 42. }))
            .flex_shrink_0()
            .flex()
            .border_b_1()
            .border_color(rgb(0x252930))
            .child(
                div()
                    .w(px(156.))
                    .flex_shrink_0()
                    .px_4()
                    .py_3()
                    .overflow_hidden()
                    .child(div().text_color(rgb(0xc7cbd3)).child(label))
                    .when(numeric, |d| {
                        d.child(div().text_xs().text_color(rgb(0x747e91)).child("0 — 100%"))
                    }),
            )
            .child(
                div()
                    .id(("plot", index))
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .cursor_crosshair()
                    .on_mouse_move(cx.listener(move |this, event: &MouseMoveEvent, _, cx| {
                        let at = this.pointer_time(event.position.x);
                        this.hover = Some((index, at));
                        if event.pressed_button == Some(MouseButton::Left) {
                            if let Some((start, _)) = this.selection {
                                this.selection = Some((start, at));
                            }
                        }
                        cx.notify();
                    }))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|this, event: &MouseDownEvent, _, cx| {
                            let at = this.pointer_time(event.position.x);
                            this.selection = Some((at, at));
                            this.live = false;
                            cx.notify();
                        }),
                    )
                    .on_scroll_wheel(cx.listener(|this, event: &ScrollWheelEvent, _, cx| {
                        if event.modifiers.control {
                            let b = this.bounds.get();
                            let anchor = (f32::from(event.position.x - b.origin.x)
                                / f32::from(b.size.width).max(1.0))
                                as f64;
                            let delta = event.delta.pixel_delta(px(20.)).y;
                            this.zoom(if delta > px(0.) { 0.8 } else { 1.25 }, anchor, cx);
                            cx.stop_propagation();
                        }
                    }))
                    .child(
                        canvas(
                            move |b, _, _| {
                                bounds.set(b);
                            },
                            move |b, _, window, _| {
                                let lane = &data.lanes[index];
                                let width = f32::from(b.size.width);
                                let height = f32::from(b.size.height);
                                let x = |at: u64| {
                                    f32::from(b.origin.x)
                                        + ((at.saturating_sub(range.start)) as f64
                                            / range.duration() as f64
                                            * width as f64)
                                            as f32
                                };
                                let mut rect =
                                    |left: f32, top: f32, w: f32, h: f32, color: Rgba| {
                                        window.paint_quad(quad(
                                            Bounds::new(
                                                point(px(left), px(top)),
                                                size(px(w.max(0.5)), px(h.max(0.5))),
                                            ),
                                            px(0.),
                                            color,
                                            px(0.),
                                            transparent_black(),
                                            Default::default(),
                                        ));
                                    };
                                for tick in 0..=6 {
                                    rect(
                                        f32::from(b.origin.x) + width * tick as f32 / 6.,
                                        f32::from(b.origin.y),
                                        1.,
                                        height,
                                        rgba(0xffffff0a),
                                    );
                                }
                                if numeric {
                                    let columns = lane.bins.len();
                                    for (i, &(sum, duration, min, max)) in
                                        lane.bins.iter().enumerate()
                                    {
                                        if duration > 0.0 {
                                            let v = (sum / duration) as f32;
                                            let left = f32::from(b.origin.x)
                                                + i as f32 * width / columns as f32;
                                            let base = f32::from(b.origin.y) + height - 12.;
                                            let scale = (height - 24.) / 100.;
                                            let mut fill = rgb(color);
                                            fill.a = 0.18;
                                            rect(
                                                left,
                                                base - v * scale,
                                                width / columns as f32,
                                                (v * scale).max(1.),
                                                fill,
                                            );
                                            rect(
                                                left,
                                                base - max as f32 * scale,
                                                width / columns as f32,
                                                ((max - min) as f32 * scale).max(1.5),
                                                rgb(color),
                                            );
                                        }
                                    }
                                } else {
                                    for span in &lane.spans {
                                        rect(
                                            x(span.start),
                                            f32::from(b.origin.y) + 11.,
                                            x(span.end) - x(span.start),
                                            20.,
                                            rgb(color),
                                        );
                                    }
                                }
                                if let Some((a, z)) = selection {
                                    let (a, z) = (a.min(z), a.max(z));
                                    rect(
                                        x(a),
                                        f32::from(b.origin.y),
                                        x(z) - x(a),
                                        height,
                                        rgba(0x99b2ff24),
                                    );
                                }
                                if let Some(at) = hover {
                                    rect(
                                        x(at),
                                        f32::from(b.origin.y),
                                        1.,
                                        height,
                                        rgba(0xe4eaff99),
                                    );
                                }
                            },
                        )
                        .size_full(),
                    ),
            )
    }
}
impl Render for Dashboard {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.rendered = true;
        let data = self.data.clone();
        let range = self.range;
        let selected = self
            .selection
            .map(|(a, b)| (a.min(b), a.max(b)))
            .filter(|(a, b)| b - a >= 1000);
        let detail = self
            .hover
            .and_then(|(row, at)| {
                data.as_ref().and_then(|d| d.lanes.get(row)).map(|lane| {
                    format!(
                        "{}  ·  {}",
                        time(at, "%H:%M:%S"),
                        lane.at(at).map(|s| s.label.as_str()).unwrap_or("未采集")
                    )
                })
            })
            .unwrap_or_else(|| "悬停查看原始值 · 拖动选取区间 · Ctrl + 滚轮缩放".into());
        let cpu = data.as_ref().and_then(|d| d.lanes[0].mean());
        let ram = data.as_ref().and_then(|d| d.lanes[1].mean());
        div().size_full().flex().bg(rgb(0x13161c)).font_family("Microsoft YaHei UI").text_sm().text_color(rgb(0xe1e5ed))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(|this,event:&KeyDownEvent,_,cx|match event.keystroke.key.as_str(){
                "left"=>this.pan(-0.5,cx),"right"=>this.pan(0.5,cx),"-"=>this.zoom(2.0,0.5,cx),"="|"+"=>this.zoom(0.5,0.5,cx),"escape"=>{this.selection=None;cx.notify();},_=>{}
            }))
            .child(div().w(px(180.)).flex_shrink_0().p_5().flex().flex_col().gap_5().border_r_1().border_color(rgb(0x292e38))
                .child(div().text_lg().child("Tracel"))
                .child(div().text_xs().text_color(rgb(0x768198)).child("ACTIVITY / GPUI"))
                .child(div().p_3().rounded_lg().bg(rgb(0x242e43)).child("时间线"))
                .child(crate::button("island","打开灵动岛").on_click(cx.listener(|this,_,_,cx|{crate::open_island(this.path.clone(),cx,false);})))
                .child(div().flex_1())
                .child(div().text_xs().text_color(rgb(0x768198)).child("本地档案 · 只读\n采集仍由 Tauri 负责")))
            .child(div().flex_1().min_w_0().h_full().flex().flex_col()
                .child(div().p_5().flex_shrink_0().flex().justify_between().items_center()
                    .child(div().child(div().text_xl().child("活动时间线")).child(div().mt_1().text_xs().text_color(rgb(0x8590a3)).child(format!("{} — {}",time(range.start,"%Y/%m/%d %H:%M"),time(range.end,"%m/%d %H:%M")))))
                    .child(div().flex().gap_2()
                        .child(crate::button("back","←").on_click(cx.listener(|this,_,_,cx|this.pan(-0.5,cx))))
                        .child(crate::button("next","→").on_click(cx.listener(|this,_,_,cx|this.pan(0.5,cx))))
                        .child(crate::button("zoom-in","＋").on_click(cx.listener(|this,_,_,cx|this.zoom(0.5,0.5,cx))))
                        .child(crate::button("zoom-out","－").on_click(cx.listener(|this,_,_,cx|this.zoom(2.0,0.5,cx))))
                        .child(crate::button("live",if self.live{"● 实时"}else{"返回实时"}).on_click(cx.listener(|this,_,_,cx|{this.live=true;this.request(Range::ending(now_ms(),this.range.duration()),cx);})))) )
                .child(div().px_5().pb_4().flex_shrink_0().flex().gap_3()
                    .children([(0,"15 分钟",900_000),(1,"1 小时",3_600_000),(2,"6 小时",21_600_000),(3,"24 小时",86_400_000)].into_iter().map(|(id,label,duration)|{
                        crate::button(["range15","range1","range6","range24"][id],label).on_click(cx.listener(move |this,_,_,cx|{this.request(Range::ending(this.range.end,duration),cx);}))
                    }))
                    .child(crate::button("latest","最近记录").on_click(cx.listener(|this,_,_,cx|{if let Some(last)=this.data.as_ref().and_then(|d|d.last){this.live=false;this.request(Range::ending(last.min(now_ms()),this.range.duration()),cx);}})))
                    .child(crate::button("first","最早记录").on_click(cx.listener(|this,_,_,cx|{if let Some(first)=this.data.as_ref().and_then(|d|d.first){this.live=false;this.request(Range::ending((first+this.range.duration()).min(now_ms()),this.range.duration()),cx);}}))) )
                .child(div().mx_5().mb_4().p_4().flex_shrink_0().rounded_lg().bg(rgb(0x1b202a)).flex().gap_6()
                    .child(format!("CPU 均值 {} · 覆盖 {:.0}%",crate::source::percent(cpu),data.as_ref().map_or(0.0,|d|d.lanes[0].covered_ms as f64/range.duration() as f64*100.0)))
                    .child(format!("RAM 均值 {} · 覆盖 {:.0}%",crate::source::percent(ram),data.as_ref().map_or(0.0,|d|d.lanes[1].covered_ms as f64/range.duration() as f64*100.0)))
                    .child(format!("{} 条样本 · {} 个应用",data.as_ref().map_or(0,|d|d.samples),data.as_ref().map_or(0,|d|d.app_count)))
                    .child(if self.loading{"加载中…"}else{""}))
                .child(div().h(px(32.)).flex_shrink_0().flex().pr_5().border_b_1().border_color(rgb(0x303643))
                    .child(div().w(px(156.)).flex_shrink_0().px_4().text_xs().text_color(rgb(0x8590a3)).child("轨道 / 本地时间"))
                    .child(div().flex_1().flex().justify_between().text_xs().text_color(rgb(0x8590a3))
                        .children((0..=6).map(|i|div().child(time(range.start+range.duration()*i/6,"%H:%M"))))))
                .child(div().id("timeline-scroll").pr_5().flex_1().min_h_0().overflow_y_scroll()
                    .when_some(data.clone(),|d,data|d.children(data.lanes.iter().enumerate().map(|(i,_)|self.lane(i,data.clone(),cx))))
                    .when(self.error.is_some(),|d|d.child(div().p_6().text_color(rgb(0xe3b776)).child(format!("无法读取活动档案\n{}\n请检查档案路径；GPUI 不会创建数据库或启动采集。",self.error.as_deref().unwrap_or_default()))))
                    .when(data.as_ref().is_some_and(|d|d.samples==0 && d.lanes.iter().all(|l|l.spans.is_empty())),|d|d.child(div().p_6().text_color(rgb(0x8590a3)).child("此区间没有记录。可移到最早记录，或在 Tauri 中启用采集。"))))
                .child(div().px_4().py_3().flex_shrink_0().border_t_1().border_color(rgb(0x303643)).text_xs().flex().gap_3()
                    .child(div().flex_1().overflow_hidden().child(detail))
                    .when_some(selected,|d,(a,b)|d.child(crate::button("selection",&format!("选区 {:.1} 分钟 · 放大",(b-a) as f64/60000.)).on_click(cx.listener(move |this,_,_,cx|{this.live=false;let duration=(b-a).max(60_000);this.request(Range::ending((a+duration).min(now_ms()),duration),cx);}))))))
    }
}
pub fn open(path: PathBuf, cx: &mut App, smoke: bool) {
    let bounds = Bounds::centered(None, size(px(1200.), px(800.)), cx);
    let handle = cx
        .open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: Some(size(px(900.), px(600.))),
                app_id: Some("com.tracel.gpui-main".into()),
                ..Default::default()
            },
            move |window, cx| {
                window.set_window_title(if std::env::args_os().any(|a| a == "--smoke-fixture") {
                    "Tracel GPUI · SMOKE TEST FIXTURE"
                } else {
                    "Tracel GPUI · 活动时间线"
                });
                cx.new(|cx| Dashboard::new(path, window, cx))
            },
        )
        .expect("Open GPUI timeline");
    if smoke {
        cx.spawn(async move |cx| {
        cx.background_executor().timer(Duration::from_secs(2)).await;
        handle.update(cx,|view,_,cx|{assert!(view.rendered);view.live=false;view.zoom(0.5,0.5,cx);}).expect("Timeline zoom");
        cx.background_executor().timer(Duration::from_secs(2)).await;
        handle.update(cx,|view,_,cx|{assert_eq!(view.range.duration(),1_800_000);view.pan(-0.5,cx);}).expect("Timeline pan");
        cx.background_executor().timer(Duration::from_secs(2)).await;
        handle.update(cx,|view,_,_|{
            assert!(!view.loading,"Query must finish");assert!(view.rendered);
            if std::env::args_os().any(|a|a=="--smoke-fixture") {
                let data=view.data.as_ref().expect("Fixture must load, not an error state");
                assert!(data.samples>0);assert!(data.lanes[0].spans.len()>0);assert!(data.lanes[2].spans.len()>0);assert!(data.app_count>0);
            }
            eprintln!("GPUI timeline smoke passed: rendered, zoomed, navigated and finished query");
        }).expect("Timeline state");
        cx.update(|cx|cx.quit()).expect("Timeline shutdown");
    }).detach();
    }
}
