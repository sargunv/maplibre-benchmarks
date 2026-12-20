//! One process and one clock per trial. The C adapter calls the public ABI
//! linked from the exact same release as the direct Rust runtime.
extern crate maplibre_native_c as _;
use mln_engine::{
    camera::{CameraOptions, CameraUpdate},
    map::MapMode,
};
use mln_runtime::{
    AttachOptions, EventMask, EventType, FrameDemand, FrameDisposition, Map, MapOptions,
    RenderTarget, Runtime,
};
use mln_style::{geo::LatLng, size::Size};
use serde::Deserialize;
use serde_json::json;
use std::{
    ffi::{CString, c_char},
    sync::{Condvar, Mutex},
    thread::sleep,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
struct Camera {
    lon: f64,
    lat: f64,
    zoom: f64,
    bearing: f64,
    pitch: f64,
}
#[derive(Deserialize)]
struct Sample {
    at: f64,
    action: usize,
    camera: Option<Camera>,
    data: Option<String>,
    opacity: Option<f64>,
    radar: Option<u8>,
}
#[derive(Deserialize)]
struct Job {
    protocol: u8,
    style: String,
    #[serde(rename = "warmStyle")]
    warm_style: Option<String>,
    checkpoint: Option<String>,
    #[serde(default, rename = "repeatActions")]
    repeat_actions: bool,
    width: u32,
    height: u32,
    initial: Camera,
    duration: f64,
    samples: Vec<Sample>,
}

unsafe extern "C" {
    fn bench_create(width: u32, height: u32);
    fn bench_style(url: *const c_char);
    fn bench_camera(lon: f64, lat: f64, zoom: f64, bearing: f64, pitch: f64);
    fn bench_change(data: bool, json: *const c_char);
    fn bench_radar(layer: *const c_char, opacity: *const c_char);
    fn bench_frame();
    fn bench_close();
}

// Setup and teardown serialize completion callbacks. No command is pending
// when measurement begins.
static COMPLETE: Mutex<Option<i32>> = Mutex::new(None);
static WAKE: Condvar = Condvar::new();
#[unsafe(no_mangle)]
extern "C" fn complete_command(status: i32) {
    *COMPLETE.lock().unwrap() = Some(status);
    WAKE.notify_one();
}
#[unsafe(no_mangle)]
extern "C" fn await_command() {
    let result = WAKE
        .wait_timeout_while(COMPLETE.lock().unwrap(), Duration::from_secs(30), |s| {
            s.is_none()
        })
        .unwrap()
        .0
        .take();
    assert_eq!(result, Some(0));
}

#[derive(Default)]
struct Events {
    frames: Vec<f64>,
    ready: Option<f64>,
    styled: Option<f64>,
    full: Option<f64>,
    errors: Vec<String>,
}
static EPOCH: Mutex<Option<Instant>> = Mutex::new(None);
static EVENTS: std::sync::LazyLock<Mutex<Events>> = std::sync::LazyLock::new(Default::default);
fn now() -> f64 {
    EPOCH.lock().unwrap().unwrap().elapsed().as_secs_f64() * 1000.0
}

#[unsafe(no_mangle)]
extern "C" fn record_event(kind: u32, full: bool) {
    if EPOCH.lock().unwrap().is_none() {
        return;
    }
    let mut log = EVENTS.lock().unwrap();
    if kind == EventType::MapStyleLoaded as u32 {
        log.styled.get_or_insert_with(now);
    }
    if kind == EventType::MapRenderFrameFinished as u32 && log.styled.is_some() {
        let at = now();
        log.frames.push(at);
        if full {
            log.full.get_or_insert(at);
        }
    }
    if kind == EventType::MapLoadingFinished as u32 {
        log.ready.get_or_insert_with(now);
    }
    if kind == EventType::MapLoadingFailed as u32 || kind == EventType::MapRenderError as u32 {
        log.errors.push(format!("Map error event {kind}"))
    }
}

enum View {
    C,
    Rust(Runtime, Map),
}
impl View {
    fn new(api: &str, job: &Job) -> Self {
        if api == "c" {
            // SAFETY: the driver owns a single map from create to close. All C calls
            // are on this thread and strings are copied before the call returns.
            unsafe { bench_create(job.width, job.height) }
            return Self::C;
        }
        assert_eq!(api, "rust");
        let runtime = Runtime::new(&Default::default()).unwrap();
        runtime
            .set_event_handler(|events| {
                for e in events {
                    let full = matches!(&e.kind,mln_runtime::RuntimeEventKind::Map(mln_engine::map::MapEvent::RenderFrameFinished(status)) if status.mode == mln_engine::RenderMode::Full);
                    record_event(e.kind.event_type() as u32,full)
                }
            })
            .unwrap()
            .wait()
            .unwrap();
        let size = Size::new(job.width, job.height);
        let options = MapOptions {
            map: mln_engine::map::MapOptions {
                size,
                map_mode: MapMode::Continuous,
                ..Default::default()
            },
            event_mask: EventMask::NONE
                | EventType::MapStyleLoaded
                | EventType::MapLoadingFinished
                | EventType::MapRenderFrameFinished
                | EventType::MapLoadingFailed
                | EventType::MapRenderError,
            ..Default::default()
        };
        let (map, created) = runtime.create_map(options).unwrap();
        created.wait().unwrap();
        map.attach_target(
            RenderTarget::Offscreen { size, device: None },
            AttachOptions::default(),
        )
        .unwrap()
        .wait()
        .unwrap();
        Self::Rust(runtime, map)
    }
    fn style(&self, url: &str) {
        match self {
            Self::C => unsafe { bench_style(CString::new(url).unwrap().as_ptr()) },
            Self::Rust(_, map) => drop(map.set_style_url(url).unwrap()),
        }
    }
    fn camera(&self, c: &Camera) {
        match self {
            Self::C => unsafe { bench_camera(c.lon, c.lat, c.zoom, c.bearing, c.pitch) },
            Self::Rust(_, map) => drop(
                map.update_camera(CameraUpdate {
                    camera: CameraOptions {
                        center: Some(LatLng::new(c.lat, c.lon).unwrap()),
                        zoom: Some(c.zoom),
                        bearing: Some(c.bearing),
                        pitch: Some(c.pitch),
                        ..Default::default()
                    },
                    ..Default::default()
                })
                .unwrap(),
            ),
        }
    }
    fn apply(&self, s: &Sample, radar: &mut u8) {
        if let Some(next) = s.radar {
            for (index, opacity) in [(*radar, "0"), (next, "0.84")] {
                let layer = format!("radar-{index}");
                match self {
                    Self::C => unsafe {
                        bench_radar(
                            CString::new(layer).unwrap().as_ptr(),
                            CString::new(opacity).unwrap().as_ptr(),
                        )
                    },
                    Self::Rust(_, map) => drop(
                        map.set_style_layer_property(&layer, "raster-opacity", opacity.to_owned())
                            .unwrap(),
                    ),
                }
            }
            *radar = next;
        }
        if let Some(c) = &s.camera {
            self.camera(c);
        }
        if s.data.is_none() && s.opacity.is_none() {
            return;
        }
        let json = s
            .data
            .clone()
            .unwrap_or_else(|| s.opacity.unwrap().to_string());
        match self {
            Self::C => unsafe {
                bench_change(s.data.is_some(), CString::new(json).unwrap().as_ptr())
            },
            Self::Rust(_, map) if s.data.is_some() => {
                drop(map.set_geojson_source_data("observations", json).unwrap())
            }
            Self::Rust(_, map) => drop(
                map.set_style_layer_property("observations", "circle-opacity", json)
                    .unwrap(),
            ),
        }
    }
    fn frame(&self) {
        match self {
            Self::C => unsafe { bench_frame() },
            Self::Rust(_, map) => {
                assert!(
                    !map.drain_frame_results()
                        .unwrap()
                        .iter()
                        .any(|r| r.disposition == FrameDisposition::Failed)
                );
                map.demand_frame(FrameDemand::default()).unwrap();
            }
        }
    }
    fn close(self) {
        match self {
            Self::C => unsafe { bench_close() },
            Self::Rust(runtime, map) => {
                map.release().unwrap().wait().unwrap();
                runtime.release().unwrap().wait().unwrap();
            }
        }
    }
}

fn main() {
    let args: Vec<_> = std::env::args().collect();
    let job: Job = ureq::get(&args[2])
        .call()
        .unwrap()
        .body_mut()
        .read_json()
        .unwrap();
    assert_eq!(job.protocol, 1);
    let mut trace = run(&args[1], &job, &job.style, false);
    if let Some(url) = &job.warm_style {
        trace["warm"] = run(&args[1], &job, url, true);
    }
    if let Some(base) = &job.checkpoint {
        ureq::get(format!("{base}/disposed")).call().unwrap();
    }
    println!("{trace}");
}

fn run(api: &str, job: &Job, url: &str, warm: bool) -> serde_json::Value {
    let created = Instant::now();
    let view = View::new(api, job);
    view.camera(&job.initial);
    let epoch = Instant::now();
    let init = epoch.duration_since(created).as_secs_f64() * 1000.;
    *EPOCH.lock().unwrap() = Some(epoch);
    view.style(url);
    let mut tick = 0.0;
    let mut pump = |target: f64| {
        while now() < target {
            if now() >= tick * 1000.0 / 60.0 {
                view.frame();
                tick = (tick + 1.0_f64).max((now() * 60.0 / 1000.0).floor() + 1.0);
            }
            sleep(Duration::from_secs_f64(
                ((tick * 1000.0 / 60.0).min(target) - now()).max(0.0) / 1000.0,
            ));
        }
    };
    let ready = loop {
        if let Some(time) = EVENTS.lock().unwrap().ready {
            break time;
        }
        assert!(
            now() < 60000.0 && EVENTS.lock().unwrap().errors.is_empty(),
            "map loading failed"
        );
        pump(now() + 20.0);
    };
    pump(ready + 500.0);
    if let Some(base) = &job.checkpoint {
        ureq::get(format!("{base}/loaded")).call().unwrap();
    }
    let start = now();
    let mut sent = Vec::new();
    let mut radar = 0;
    if !warm || job.repeat_actions {
        for (index, s) in job.samples.iter().enumerate() {
            pump(start + s.at);
            let time = now();
            if job
                .samples
                .get(index + 1)
                .is_some_and(|next| next.action == s.action && time >= start + next.at)
            {
                continue;
            }
            view.apply(s, &mut radar);
            sent.push(json!({"index":index,"time":time}));
        }
        pump(start + job.duration + 1000.0);
    }
    let end = now();
    view.close();
    *EPOCH.lock().unwrap() = None;
    let mut events = std::mem::take(&mut *EVENTS.lock().unwrap());
    events.frames.retain(|time| *time <= end);
    let mut value = json!({"init":init,"styled":events.styled,"protocol":1,"ready":ready,"start":start,"end":end,"frames":events.frames,"sent":sent,"errors":events.errors,"environment":format!("{} {}",std::env::consts::OS,std::env::consts::ARCH)});
    if let Some(full) = events.full {
        value["full"] = json!(full);
    }
    value
}
