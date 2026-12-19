import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
} from "@maplibre/maplibre-react-native";
import React, { useEffect, useRef, useState } from "react";
import { AppRegistry, PixelRatio, Platform, View } from "react-native";

const host = Platform.OS === "ios" ? "127.0.0.1" : "10.0.2.2";
const next = "http://" + host + ":7357/next/react-native-" + Platform.OS;
const view = ({ lon, lat, zoom, pitch, bearing }) => ({
  center: [lon, lat],
  zoom,
  pitch,
  bearing,
});

function Trial({ job, finish }) {
  const camera = useRef(null);
  const [data, setData] = useState(
    '{"type":"FeatureCollection","features":[]}',
  );
  const [opacity, setOpacity] = useState(1);
  const [run] = useState(() => {
    const zero = performance.now();
    const now = () => performance.now() - zero;
    let styled = false,
      index = 0,
      scheduled;
    const trace = {
      protocol: 1,
      environment:
        Platform.OS +
        " " +
        Platform.Version +
        " React Native " +
        PixelRatio.get() +
        "x",
      frames: [],
      sent: [],
      errors: [],
      ready: null,
      start: null,
    };
    const tick = () => {
      trace.start ??= now();
      const elapsed = now() - trace.start;
      while (index < job.samples.length && job.samples[index].at <= elapsed) {
        const i = index++;
        const s = job.samples[i],
          following = job.samples[index];
        if (following?.action === s.action && following.at <= elapsed) continue;
        trace.sent.push({ index: i, time: now() });
        if (s.camera) camera.current.jumpTo(view(s.camera));
        else if (s.data !== undefined) setData(s.data);
        else setOpacity(s.opacity);
      }
      if (elapsed >= job.duration + 1000) {
        trace.end = now();
        finish(trace);
      } else scheduled = requestAnimationFrame(tick);
    };
    let timer;
    return {
      style: () => {
        styled = true;
      },
      frame: () => {
        if (styled && trace.end === undefined) trace.frames.push(now());
      },
      ready: () => {
        if (trace.ready !== null) return;
        trace.ready = now();
        timer = setTimeout(() => {
          scheduled = requestAnimationFrame(tick);
        }, 500);
      },
      error: () => trace.errors.push("Map load failed"),
      cancel: () => {
        clearTimeout(timer);
        if (scheduled !== undefined) cancelAnimationFrame(scheduled);
      },
    };
  });
  useEffect(() => run.cancel, [run]);
  return (
    <Map
      style={{ width: job.width, height: job.height, flex: 0 }}
      mapStyle={job.style}
      onDidFinishLoadingStyle={run.style}
      onDidFinishLoadingMap={run.ready}
      onDidFinishRenderingFrame={run.frame}
      onDidFinishRenderingFrameFully={run.frame}
      onDidFailLoadingMap={run.error}
    >
      <Camera ref={camera} initialViewState={view(job.initial)} />
      {job.samples.some(
        (s) => s.data !== undefined || s.opacity !== undefined,
      ) && (
        <GeoJSONSource id="observations" data={data}>
          <Layer
            type="circle"
            id="observations"
            paint={{
              "circle-radius": 4,
              "circle-color": "#e64a19",
              "circle-opacity": opacity,
            }}
          />
        </GeoJSONSource>
      )}
    </Map>
  );
}

function App() {
  const [job, setJob] = useState(null);
  useEffect(() => {
    if (job) return;
    let stopped = false,
      timer;
    async function poll() {
      try {
        const response = await fetch(next);
        if (response.status === 200) {
          const incoming = await response.json();
          if (!stopped) setJob(incoming);
          return;
        }
      } catch {
        /* Controller may still be starting. */
      }
      if (!stopped) timer = setTimeout(poll, 500);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [job]);
  async function finish(trace) {
    try {
      await fetch(job.style.replace(/style\.json$/, "trace"), {
        method: "POST",
        body: JSON.stringify(trace),
      });
    } finally {
      setJob(null);
    }
  }
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      {job && <Trial key={job.style} job={job} finish={finish} />}
    </View>
  );
}

AppRegistry.registerComponent("MapBench", () => App);
